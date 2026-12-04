import { OFFLINE_MOCK_PROVIDER_ID, repository } from '../../db/database';
import type {
  ArtMode,
  ParallaxLayerConfig,
  ParallaxSceneConfig,
  PostProcessConfig,
  Project,
  ProviderConfig,
  SpriteNode,
} from '../../domain/schemas';
import {
  packageParallaxZip,
  type ParallaxExportLayer,
  type ParallaxExportOptions,
} from '../../export/parallaxExporters';
import { buildAssetRecipe } from '../../export/recipeBuilder';
import { hexToRgbTuple, processSingleParallaxLayer } from '../../processing/parallaxCompositor';
import { decodePngBytesToRgba, rgbaToPngBlob } from '../../processing/png';
import { computeArtBibleHash } from '../../processing/projectAudit';
import type { RgbaBuffer } from '../../processing/types';
import type { GeneratedParallaxBandArtifact } from '../../providers/parallaxGenerator';

export const VIEWPORT_PRESETS: readonly {
  readonly w: number;
  readonly h: number;
  readonly label: string;
}[] = [
  { w: 320, h: 180, label: '320×180' },
  { w: 480, h: 270, label: '480×270' },
  { w: 640, h: 360, label: '640×360' },
];

export async function decodeBlobToBuffer(blob: Blob): Promise<RgbaBuffer> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  try {
    const decoded = await decodePngBytesToRgba(bytes);
    return { width: decoded.width, height: decoded.height, data: decoded.rgba };
  } catch {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    try {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2D canvas context unavailable.');
      ctx.drawImage(bitmap, 0, 0);
      const imageData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      return {
        width: bitmap.width,
        height: bitmap.height,
        data: new Uint8ClampedArray(imageData.data),
      };
    } finally {
      bitmap.close();
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

export function makeOffscreenCanvas(
  buf: RgbaBuffer,
  existing?: HTMLCanvasElement,
): HTMLCanvasElement {
  const canvas = existing ?? document.createElement('canvas');
  canvas.width = Math.max(1, buf.width);
  canvas.height = Math.max(1, buf.height);
  const ctx = canvas.getContext('2d');
  if (ctx && buf.width > 0 && buf.height > 0) {
    ctx.putImageData(new ImageData(new Uint8ClampedArray(buf.data), buf.width, buf.height), 0, 0);
  }
  return canvas;
}

export function pickDefaultProviderId(providers: readonly ProviderConfig[]): string {
  const enabledGemini = providers.find(
    (p) => p.enabled && p.kind === 'gemini' && p.apiKey.trim().length > 0,
  );
  if (enabledGemini) return enabledGemini.id;
  const enabledBridge = providers.find((p) => p.enabled && p.kind === 'antigravity-bridge');
  if (enabledBridge) return enabledBridge.id;
  const enabledMock = providers.find((p) => p.id === OFFLINE_MOCK_PROVIDER_ID);
  return enabledMock?.id ?? providers[0]?.id ?? OFFLINE_MOCK_PROVIDER_ID;
}

export function artifactToLayerConfig(
  artifact: GeneratedParallaxBandArtifact,
  index: number,
): ParallaxLayerConfig {
  return {
    id: artifact.band.id || `band-${index + 1}`,
    name: artifact.band.name,
    role: artifact.band.role,
    sourceKind: 'ai-band',
    scrollRatioX: artifact.band.scrollRatioX,
    yOffsetPx: artifact.band.yOffsetPx,
    seamBlendPx: artifact.band.seamBlendPx,
    depthHaze: artifact.band.depthHaze,
    visible: true,
    stripChromaKey: artifact.stripChromaKey,
    subjectPrompt: artifact.band.subjectPrompt,
  };
}

export function collectProcessedExportLayers(params: {
  readonly parallaxConfig: ParallaxSceneConfig;
  readonly paletteHex: readonly string[];
  readonly processedBuffers: ReadonlyMap<string, { readonly buffer: RgbaBuffer }>;
  readonly rawBuffers: ReadonlyMap<string, { readonly buffer: RgbaBuffer }>;
}): ParallaxExportLayer[] {
  const { parallaxConfig, paletteHex, processedBuffers, rawBuffers } = params;
  const horizonRgb = hexToRgbTuple(parallaxConfig.horizonHex);
  const visibleOrAll = parallaxConfig.layers.some((l) => l.visible)
    ? parallaxConfig.layers.filter((l) => l.visible)
    : parallaxConfig.layers;

  const out: ParallaxExportLayer[] = [];
  for (const layer of visibleOrAll) {
    const cached = processedBuffers.get(layer.id);
    if (cached) {
      out.push({
        id: layer.id,
        name: layer.name,
        ...(layer.role ? { role: layer.role } : {}),
        scrollRatioX: layer.scrollRatioX,
        yOffsetPx: layer.yOffsetPx,
        seamBlendPx: layer.seamBlendPx,
        depthHaze: layer.depthHaze,
        buffer: cached.buffer,
      });
      continue;
    }
    const raw = rawBuffers.get(layer.id);
    if (raw) {
      const processed = processSingleParallaxLayer(
        {
          id: layer.id,
          name: layer.name,
          ...(layer.role ? { role: layer.role } : {}),
          source: raw.buffer,
          scrollRatioX: layer.scrollRatioX,
          yOffsetPx: layer.yOffsetPx,
          seamBlendPx: layer.seamBlendPx,
          depthHaze: layer.depthHaze,
          visible: layer.visible,
          stripChromaKey: layer.stripChromaKey,
        },
        {
          horizonRgb,
          contrastDampening: parallaxConfig.contrastDampening,
          paletteHex,
          snapToPalette: parallaxConfig.snapToPalette,
        },
      );
      out.push({
        id: layer.id,
        name: layer.name,
        ...(layer.role ? { role: layer.role } : {}),
        scrollRatioX: layer.scrollRatioX,
        yOffsetPx: layer.yOffsetPx,
        seamBlendPx: layer.seamBlendPx,
        depthHaze: layer.depthHaze,
        buffer: processed.buffer,
      });
    }
  }
  return out;
}

export function buildParallaxZipPayload(params: {
  readonly slug: string;
  readonly project: Project;
  readonly targetNode: SpriteNode;
  readonly postProcessConfig: PostProcessConfig;
  readonly rawWidth: number;
  readonly rawHeight: number;
  readonly parallaxConfig: ParallaxSceneConfig;
  readonly exportLayers: readonly ParallaxExportLayer[];
  readonly exportOpts: ParallaxExportOptions;
}): Uint8Array {
  const recipe = buildAssetRecipe({
    project: params.project,
    node: params.targetNode,
    postProcess: params.postProcessConfig,
    filename: `${params.slug}.png`,
    outputWidth: params.parallaxConfig.viewportWidth,
    outputHeight: params.parallaxConfig.viewportHeight,
    normalizedWidth: params.rawWidth,
    normalizedHeight: params.rawHeight,
    recipeArtBibleHash: computeArtBibleHash(params.project.artBible),
    assetClass: params.targetNode.assetClass ?? 'tile',
    parallaxScene: params.parallaxConfig,
  });

  return packageParallaxZip({
    slug: params.slug,
    layers: [...params.exportLayers],
    opts: params.exportOpts,
    recipe,
  });
}

export function drawParallaxPreviewFrame(params: {
  readonly canvas: HTMLCanvasElement;
  readonly cfg: ParallaxSceneConfig;
  readonly artMode: ArtMode;
  readonly cameraX: number;
  readonly processedBuffers: ReadonlyMap<string, { readonly canvas: HTMLCanvasElement }>;
  readonly foregroundCanvas: HTMLCanvasElement | null;
}): void {
  const { canvas, cfg, artMode, cameraX, processedBuffers, foregroundCanvas } = params;
  const vw = cfg.viewportWidth;
  const vh = cfg.viewportHeight;
  if (canvas.width !== vw || canvas.height !== vh) {
    canvas.width = vw;
    canvas.height = vh;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.imageSmoothingEnabled = artMode !== 'pixel-art';
  const skyGrad = ctx.createLinearGradient(0, 0, 0, vh);
  skyGrad.addColorStop(0, cfg.skyTopHex);
  skyGrad.addColorStop(1, cfg.horizonHex);
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, vw, vh);

  for (const layer of cfg.layers) {
    if (!layer.visible) continue;
    const entry = processedBuffers.get(layer.id);
    if (!entry || entry.canvas.width <= 0 || entry.canvas.height <= 0) continue;

    const lw = entry.canvas.width;
    const lh = entry.canvas.height;
    const shiftX = Math.round(cameraX * layer.scrollRatioX);
    const wrappedOffset = ((shiftX % lw) + lw) % lw;
    const dstY = Math.round(vh - lh + layer.yOffsetPx);

    for (let drawX = -wrappedOffset; drawX < vw; drawX += lw) {
      ctx.drawImage(entry.canvas, drawX, dstY);
    }
  }

  if (cfg.showForegroundDummy && foregroundCanvas) {
    const drawX = Math.round((vw - foregroundCanvas.width) / 2);
    const drawY = Math.max(0, vh - foregroundCanvas.height - 6);
    ctx.drawImage(foregroundCanvas, drawX, drawY);
  }
}

export async function persistParallaxSceneBlobs(params: {
  readonly parallaxConfig: ParallaxSceneConfig;
  readonly masterKeyframeBytes: Uint8Array | null;
  readonly dirtyMaster: boolean;
  readonly rawBuffers: ReadonlyMap<string, { readonly buffer: RgbaBuffer }>;
  readonly dirtyLayerIds: Set<string>;
  readonly onClearDirtyMaster: () => void;
}): Promise<ParallaxSceneConfig> {
  let masterBlobId = params.parallaxConfig.masterKeyframeBlobId;
  if (params.masterKeyframeBytes && (params.dirtyMaster || !masterBlobId)) {
    const masterBytesCopy = new Uint8Array(params.masterKeyframeBytes);
    const rec = await repository.storeBlob(
      new Blob([masterBytesCopy.buffer], { type: 'image/png' }),
      'image/png',
    );
    masterBlobId = rec.id;
    params.onClearDirtyMaster();
  }

  const persistedLayers: ParallaxLayerConfig[] = [];
  for (const layer of params.parallaxConfig.layers) {
    const rawEntry = params.rawBuffers.get(layer.id);
    const needsBlobStore =
      Boolean(rawEntry) && (params.dirtyLayerIds.has(layer.id) || !layer.blobId);
    if (rawEntry && needsBlobStore) {
      const rec = await repository.storeBlob(
        rgbaToPngBlob(rawEntry.buffer.data, rawEntry.buffer.width, rawEntry.buffer.height),
        'image/png',
      );
      params.dirtyLayerIds.delete(layer.id);
      persistedLayers.push({ ...layer, blobId: rec.id });
    } else {
      persistedLayers.push(layer);
    }
  }

  return {
    ...params.parallaxConfig,
    ...(masterBlobId ? { masterKeyframeBlobId: masterBlobId } : {}),
    layers: persistedLayers,
  };
}
