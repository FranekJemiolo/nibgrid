import { strToU8 } from 'fflate';
import {
  createDefaultPaletteLutConfig,
  type AssetClass,
  type AutoTileConfig,
  type BitmapFontConfig,
  type CollisionLayerShape,
  type InpaintHistoryEntry,
  type NineSliceConfig,
  type NormalMapConfig,
  type PaletteLutConfig,
  type ParallaxSceneConfig,
  type PoseClipDefinitionSchemaType,
  type PostProcessConfig,
  type Project,
  type PuppetAnimConfig,
  type SeamlessTileConfig,
  type ShaderConfig,
  type SocketDefinition,
  type SpriteNode,
  type UiKitStyleConfigSchemaType,
  type VfxFlipbookConfig,
} from '../../domain/schemas';
import { buildColliderExportFiles } from '../../export/colliderExporters';
import { exportBundleToDirectory } from '../../export/fsAccess';
import { buildNineSliceExportFiles } from '../../export/nineSliceExporters';
import { buildAssetRecipe, computePivotPx } from '../../export/recipeBuilder';
import { buildSocketExportFiles } from '../../export/socketExporters';
import { packageSpriteZip, toAssetSlug, triggerBlobDownload } from '../../export/zipPackager';
import {
  computeEvaluatedSocketsForSprite,
  type EvaluatedSocketFrame,
} from '../../processing/attachmentSockets';
import { parseHexRgb } from '../../processing/backgroundKey';
import { bakeNormalMapCpu } from '../../processing/distanceField';
import type { PaletteVariant } from '../../processing/paletteLut';
import { runPostProcessPipeline } from '../../processing/pipeline';
import { decodePngBytesToRgba, encodeRgbaToPngBytes } from '../../processing/png';
import { computeArtBibleHash } from '../../processing/projectAudit';
import { buildAlphaClippedMesh, type SpriteMesh } from '../../processing/spriteMesh';
import type { RgbaBuffer } from '../../processing/types';
import { buildPuppetStripArtifacts } from '../../webgl/puppetRenderer';
import type { CanvasBackdropMode } from '../primitives/CanvasHud';

export type InspectorBackdrop = CanvasBackdropMode;

export interface DecodedImage {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface ProcessedArtifactCache {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  pngBytes: Uint8Array;
  pipelineKey: string;
}

export async function decodeBlobFlexible(blob: Blob): Promise<DecodedImage> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  try {
    return await decodePngBytesToRgba(bytes);
  } catch {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    try {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2D context unavailable');
      ctx.drawImage(bitmap, 0, 0);
      const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      return {
        rgba: new Uint8ClampedArray(data.data),
        width: bitmap.width,
        height: bitmap.height,
      };
    } finally {
      bitmap.close();
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

export function paletteVariantsFromNode(node?: SpriteNode): PaletteVariant[] {
  const saved = node?.paletteLut?.variants;
  if (!saved || saved.length === 0) return [];
  return saved.map((v) => ({
    id: v.id,
    name: v.name,
    rampTransforms: v.rampTransforms,
    overrides: Object.fromEntries(
      Object.entries(v.overrides).map(([k, hex]) => [Number(k), parseHexRgb(hex)]),
    ),
  }));
}

export function isEditableInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable ||
    Boolean(target.closest('[contenteditable="true"]'))
  );
}

export function rgbToUpperHex(r: number, g: number, b: number): string {
  const h = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${h(r)}${h(g)}${h(b)}`;
}

export function paletteVariantsToConfig(
  variants: readonly PaletteVariant[],
  prev?: PaletteLutConfig,
): PaletteLutConfig {
  const base = prev ?? createDefaultPaletteLutConfig();
  return {
    ...base,
    variantCount: Math.max(1, variants.length + 1),
    variants: variants.map((v) => ({
      id: v.id,
      name: v.name,
      rampTransforms: [...v.rampTransforms],
      overrides: Object.fromEntries(
        Object.entries(v.overrides).map(([k, rgb]) => [k, rgbToUpperHex(rgb.r, rgb.g, rgb.b)]),
      ),
    })),
  };
}

export function buildInspectorRecipeAndSlugHelper(params: {
  readonly activeProject: Project;
  readonly targetNode: SpriteNode;
  readonly targetNodeId: string | undefined;
  readonly config: PostProcessConfig;
  readonly pipelineKey: string;
  readonly rawSize: { readonly width: number; readonly height: number };
  readonly rawImage: DecodedImage | null;
  readonly cachedArtifact: ProcessedArtifactCache | null;
  readonly onCacheArtifact: (artifact: ProcessedArtifactCache) => void;
  readonly normalConfig: NormalMapConfig;
  readonly seamlessConfig: SeamlessTileConfig;
  readonly bakedNormal: { readonly buffer: RgbaBuffer; readonly key: string } | null;
  readonly puppetConfig: PuppetAnimConfig;
  readonly nineSliceConfig: NineSliceConfig;
  readonly collisionShapes: readonly CollisionLayerShape[];
  readonly sockets: readonly SocketDefinition[];
  readonly autoTileConfig: AutoTileConfig;
  readonly vfxFlipbookConfig: VfxFlipbookConfig;
  readonly parallaxSceneConfig: ParallaxSceneConfig;
  readonly bitmapFontConfig: BitmapFontConfig;
  readonly shaderConfig: ShaderConfig;
  readonly uiKitConfig: UiKitStyleConfigSchemaType;
  readonly poseClip: PoseClipDefinitionSchemaType;
  readonly manualPixelEditCount: number;
  readonly inpaintHistory: readonly InpaintHistoryEntry[];
  readonly assetClass: AssetClass;
}) {
  const {
    activeProject,
    targetNode,
    targetNodeId,
    config,
    pipelineKey,
    rawSize,
    rawImage,
    cachedArtifact,
    onCacheArtifact,
    normalConfig,
    seamlessConfig,
    bakedNormal,
    puppetConfig,
    nineSliceConfig,
    collisionShapes,
    sockets,
    autoTileConfig,
    vfxFlipbookConfig,
    parallaxSceneConfig,
    bitmapFontConfig,
    shaderConfig,
    uiKitConfig,
    poseClip,
    manualPixelEditCount,
    inpaintHistory,
    assetClass,
  } = params;

  let artifact: ProcessedArtifactCache;
  if (cachedArtifact && cachedArtifact.pipelineKey === pipelineKey) {
    artifact = cachedArtifact;
  } else {
    if (!rawImage) {
      throw new Error('Source sprite image is still loading.');
    }
    const effective =
      config.bgRemoval === 'ai-rembg' ? { ...config, bgRemoval: 'none' as const } : config;
    const res = runPostProcessPipeline(
      rawImage.rgba,
      rawImage.width,
      rawImage.height,
      effective,
      activeProject.artBible.palette,
    );
    const pngBytes = encodeRgbaToPngBytes(res.rgba, res.width, res.height);
    artifact = {
      rgba: res.rgba,
      width: res.width,
      height: res.height,
      pngBytes,
      pipelineKey,
    };
    onCacheArtifact(artifact);
  }

  const slug = toAssetSlug(
    `${activeProject.name}-${targetNode.kind}-${targetNode.generationMeta.seed}`,
  );

  let normalPngBytes: Uint8Array | undefined;
  if (normalConfig.enabled) {
    const expectedKey = `${targetNodeId ?? ''}:${pipelineKey}:${normalConfig.bevelRadiusPx}:${normalConfig.bevelProfile}:${normalConfig.bevelStrength}:${normalConfig.detailStrength}:${normalConfig.convention}:${seamlessConfig.isSeamlessTile ? 'repeat' : 'clamp'}`;
    if (
      bakedNormal &&
      bakedNormal.key === expectedKey &&
      bakedNormal.buffer.width === artifact.width &&
      bakedNormal.buffer.height === artifact.height
    ) {
      normalPngBytes = encodeRgbaToPngBytes(
        bakedNormal.buffer.data,
        bakedNormal.buffer.width,
        bakedNormal.buffer.height,
      );
    } else {
      const cpuNormal = bakeNormalMapCpu(
        { width: artifact.width, height: artifact.height, data: artifact.rgba },
        {
          bevelRadiusPx: normalConfig.bevelRadiusPx,
          bevelProfile: normalConfig.bevelProfile,
          bevelStrength: seamlessConfig.isSeamlessTile ? 0 : normalConfig.bevelStrength,
          detailStrength: normalConfig.detailStrength,
          convention: normalConfig.convention,
          seamlessWrap: seamlessConfig.isSeamlessTile,
        },
      );
      normalPngBytes = encodeRgbaToPngBytes(cpuNormal.data, cpuNormal.width, cpuNormal.height);
    }
  }

  const extraFiles: Record<string, Uint8Array> = {};
  let puppetMeta:
    (PuppetAnimConfig & { stripFilename: string; atlasJsonFilename: string }) | undefined;
  let cachedMesh: SpriteMesh | undefined;
  const spriteBuf: RgbaBuffer = {
    width: artifact.width,
    height: artifact.height,
    data: artifact.rgba,
  };

  if (puppetConfig.pins.length > 0) {
    const mesh = buildAlphaClippedMesh(spriteBuf, { artMode: activeProject.artBible.artMode });
    cachedMesh = mesh;
    const normalBuf = normalConfig.enabled
      ? bakeNormalMapCpu(spriteBuf, {
          bevelRadiusPx: normalConfig.bevelRadiusPx,
          bevelProfile: normalConfig.bevelProfile,
          bevelStrength: normalConfig.bevelStrength,
          detailStrength: normalConfig.detailStrength,
          convention: normalConfig.convention,
        })
      : undefined;
    const stripRes = buildPuppetStripArtifacts(spriteBuf, mesh, slug, {
      preset: puppetConfig.preset,
      mode: puppetConfig.mode,
      pins: puppetConfig.pins,
      frameCount: puppetConfig.frameCount,
      amplitudePx: puppetConfig.amplitudePx,
      fps: puppetConfig.fps,
      loop: puppetConfig.loop,
      pingPong: puppetConfig.pingPong,
      paddingPx: puppetConfig.paddingPx,
      reLockPolish: puppetConfig.reLockPolish,
      artMode: activeProject.artBible.artMode,
      pivotNorm: config.pivotNorm,
      paletteHex: activeProject.artBible.palette,
      normalMap: normalBuf,
      normalInvertY: normalConfig.convention === 'opengl' ? 1 : -1,
    });

    const stripFilename = `${slug}_${stripRes.stripFilenameSuffix}`;
    const atlasJsonFilename = `${slug}_${stripRes.jsonFilenameSuffix}`;
    extraFiles[stripFilename] = encodeRgbaToPngBytes(
      stripRes.stripBuffer.data,
      stripRes.stripBuffer.width,
      stripRes.stripBuffer.height,
    );
    extraFiles[atlasJsonFilename] = strToU8(stripRes.atlasJson);
    if (stripRes.normalStripBuffer) {
      extraFiles[`${stripFilename.replace(/_strip\.png$/, '_n_strip.png')}`] = encodeRgbaToPngBytes(
        stripRes.normalStripBuffer.data,
        stripRes.normalStripBuffer.width,
        stripRes.normalStripBuffer.height,
      );
    }
    puppetMeta = {
      ...puppetConfig,
      stripFilename,
      atlasJsonFilename,
    };
  }

  if (nineSliceConfig.enabled) {
    Object.assign(extraFiles, buildNineSliceExportFiles(slug, nineSliceConfig));
  }

  if (collisionShapes.length > 0) {
    Object.assign(extraFiles, buildColliderExportFiles(slug, collisionShapes));
  }

  let evaluatedSocketsByFrame: EvaluatedSocketFrame[][] | undefined;
  if (sockets.length > 0) {
    const exportPivotPx = computePivotPx(config.pivotNorm, artifact.width, artifact.height);
    const { evaluatedByFrame } = computeEvaluatedSocketsForSprite({
      sprite: spriteBuf,
      artMode: activeProject.artBible.artMode,
      pivotPx: exportPivotPx,
      puppetConfig,
      sockets,
      ...(cachedMesh ? { cachedMesh } : {}),
    });
    evaluatedSocketsByFrame = evaluatedByFrame;
    Object.assign(
      extraFiles,
      buildSocketExportFiles(slug, puppetConfig.fps, sockets, evaluatedByFrame),
    );
  }

  const recipe = buildAssetRecipe({
    project: activeProject,
    node: targetNode,
    postProcess: config,
    filename: `${slug}.png`,
    outputWidth: artifact.width,
    outputHeight: artifact.height,
    normalizedWidth: rawSize.width,
    normalizedHeight: rawSize.height,
    ...(normalConfig.enabled ? { normalMap: { ...normalConfig, filename: `${slug}_n.png` } } : {}),
    ...(puppetMeta ? { puppetAnim: puppetMeta } : {}),
    ...(seamlessConfig.isSeamlessTile || targetNode.seamlessTile?.isSeamlessTile
      ? { seamlessTile: seamlessConfig.isSeamlessTile ? seamlessConfig : targetNode.seamlessTile }
      : {}),
    ...(nineSliceConfig.enabled || targetNode.nineSlice?.enabled
      ? { nineSlice: nineSliceConfig.enabled ? nineSliceConfig : targetNode.nineSlice }
      : {}),
    ...(collisionShapes.length > 0 ? { collisionShapes } : {}),
    ...(sockets.length > 0 ? { sockets } : {}),
    ...(targetNode.autoTile ? { autoTile: autoTileConfig } : {}),
    ...(targetNode.vfxFlipbook ? { vfxFlipbook: vfxFlipbookConfig } : {}),
    ...(targetNode.parallaxScene ? { parallaxScene: parallaxSceneConfig } : {}),
    ...(targetNode.bitmapFont ? { bitmapFont: bitmapFontConfig } : {}),
    ...(targetNode.shaderConfig ? { shaderConfig } : {}),
    ...(targetNode.uiKitConfig ? { uiKitConfig } : {}),
    ...(targetNode.poseClip ? { poseClip } : {}),
    ...(manualPixelEditCount > 0 ? { manualPixelEditCount } : {}),
    ...(inpaintHistory.length > 0 ? { inpaintHistory } : {}),
    recipeArtBibleHash: computeArtBibleHash(activeProject.artBible),
    assetClass,
  });

  return { artifact, slug, recipe, normalPngBytes, extraFiles, evaluatedSocketsByFrame };
}

export function triggerInspectorPngDownload(
  bundle: ReturnType<typeof buildInspectorRecipeAndSlugHelper>,
): string {
  const copy = new Uint8Array(bundle.artifact.pngBytes.byteLength);
  copy.set(bundle.artifact.pngBytes);
  triggerBlobDownload(new Blob([copy.buffer], { type: 'image/png' }), `${bundle.slug}.png`);
  return `Downloaded ${bundle.slug}.png (${bundle.artifact.width}×${bundle.artifact.height})`;
}

export function triggerInspectorZipDownload(
  bundle: ReturnType<typeof buildInspectorRecipeAndSlugHelper>,
  targetNode: SpriteNode | undefined,
  shaderConfig: ShaderConfig,
  socketFps: number,
): string {
  const zipBytes = packageSpriteZip({
    slug: bundle.slug,
    pngBytes: bundle.artifact.pngBytes,
    recipe: bundle.recipe,
    normalPngBytes: bundle.normalPngBytes,
    extraFiles: bundle.extraFiles,
    ...(bundle.evaluatedSocketsByFrame
      ? { evaluatedSocketsByFrame: bundle.evaluatedSocketsByFrame }
      : {}),
    ...(targetNode?.shaderConfig ? { shaderBundle: shaderConfig } : {}),
    socketFps,
  });
  const copy = new Uint8Array(zipBytes.byteLength);
  copy.set(zipBytes);
  triggerBlobDownload(new Blob([copy.buffer], { type: 'application/zip' }), `${bundle.slug}.zip`);
  const extraCount = Object.keys(bundle.extraFiles).length;
  return `Downloaded ${bundle.slug}.zip (${bundle.slug}.png${bundle.normalPngBytes ? ` + ${bundle.slug}_n.png` : ''}${extraCount > 0 ? ` + ${extraCount} engine file${extraCount === 1 ? '' : 's'}` : ''} + ${bundle.slug}.recipe.json)`;
}

export async function exportInspectorBundleToFolder(
  bundle: ReturnType<typeof buildInspectorRecipeAndSlugHelper>,
): Promise<string> {
  const { directoryName } = await exportBundleToDirectory({
    slug: bundle.slug,
    pngBytes: bundle.artifact.pngBytes,
    recipe: bundle.recipe,
    normalPngBytes: bundle.normalPngBytes,
    extraFiles: bundle.extraFiles,
  });
  return `Wrote ${bundle.slug}.png${bundle.normalPngBytes ? ` + ${bundle.slug}_n.png` : ''} + ${bundle.slug}.recipe.json to "${directoryName}"`;
}
