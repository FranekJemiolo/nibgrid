import type { MutableRefObject } from 'react';
import { repository } from '../../db/database';
import { appendChildNode, getAncestorPath } from '../../domain/dag';
import type { HeroSheetPack } from '../../domain/heroSheet';
import { compilePrompt, type PromptSheetLayout } from '../../domain/promptCompiler';
import type { AdherenceLevel, Project, ProviderConfig, SpriteNode } from '../../domain/schemas';
import {
  buildSpriteAnimationArtifacts,
  selectDefaultAnimationNodeIds,
} from '../../export/animationExporter';
import { CanvasHistory } from '../../processing/history';
import {
  buildHeroSheetRecordFromRgba,
  synthesizeTurnaroundViews,
} from '../../processing/heroConsistency';
import { runAutoPixelPolishPipeline } from '../../processing/pixelPolish';
import {
  base64ToUint8,
  decodePngBytesToRgba,
  encodeRgbaToPngBytes,
  rgbaToPngBlob,
  uint8ToBase64,
} from '../../processing/png';
import type {
  ExportAnimatedGifBridgeOptions,
  NibgridAgentBridge,
} from '../../providers/antigravityProvider';
import { ProviderError } from '../../providers/errors';
import { getProviderForTask } from '../../providers/taskRouter';
import type { GoldenReferencePayload } from '../../providers/types';
import { useAppStore } from '../../store/useAppStore';
import { decodeBlobToRgba } from './spriteStudioCanvasHelpers';

type StudioTaskRouterOpts = NonNullable<Parameters<typeof getProviderForTask>[1]>;

export async function runToggleAutoPolishAction(params: {
  readonly enabled: boolean;
  readonly activeProject: Project | null;
  readonly activeViewportNode: SpriteNode | null;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly sketchBufferRef: MutableRefObject<Uint8ClampedArray>;
  readonly historyRef: MutableRefObject<CanvasHistory>;
  readonly syncHistoryFlags: () => void;
  readonly renderSketchCanvas: () => void;
  readonly refreshSpriteNodes: (projectId: string) => Promise<void>;
  readonly setAutoPolishEnabled: (val: boolean) => void;
  readonly setPolishSummary: (val: string | null) => void;
  readonly setStatusMessage: (val: string | null) => void;
}): Promise<void> {
  const {
    enabled,
    activeProject,
    activeViewportNode,
    targetWidth,
    targetHeight,
    sketchBufferRef,
    historyRef,
    syncHistoryFlags,
    renderSketchCanvas,
    refreshSpriteNodes,
    setAutoPolishEnabled,
    setPolishSummary,
    setStatusMessage,
  } = params;
  setAutoPolishEnabled(enabled);
  if (!enabled) {
    setPolishSummary(null);
    return;
  }
  if (!activeProject) return;

  const polished = runAutoPixelPolishPipeline(
    sketchBufferRef.current,
    targetWidth,
    targetHeight,
    activeProject.artBible.palette,
  );
  sketchBufferRef.current = polished.data;
  historyRef.current.push(polished.data);
  syncHistoryFlags();
  renderSketchCanvas();

  if (activeViewportNode) {
    const pngBytes = encodeRgbaToPngBytes(polished.data, targetWidth, targetHeight);
    const blobRecord = await repository.storeBlobDeduplicated(pngBytes, 'image/png');
    await repository.saveSpriteNode({
      ...activeViewportNode,
      processedBlobId: blobRecord.id,
    });
    await repository.cleanupOrphanedBlobs();
    await refreshSpriteNodes(activeProject.id);
  }

  const summary = `Palette-Locked · ${polished.detectedScale}x grid · ${polished.strippedPixels} orphan px cleaned`;
  setPolishSummary(summary);
  setStatusMessage(`Auto-Polish applied (${summary}).`);
}

export function buildAgentBridgeForProject(params: {
  readonly activeProject: Project;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly spriteNodes: readonly SpriteNode[];
  readonly activeViewportNode: SpriteNode | null;
  readonly selectedProviderId: string;
  readonly getBriefText: () => string;
  readonly onImportAgentSprite: (file: Blob, promptDeltaOverride?: string) => Promise<string>;
}): NibgridAgentBridge {
  const {
    activeProject,
    targetWidth,
    targetHeight,
    spriteNodes,
    activeViewportNode,
    selectedProviderId,
    getBriefText,
    onImportAgentSprite,
  } = params;
  return {
    getBrief: getBriefText,
    getState: () => ({
      projectId: activeProject.id,
      projectName: activeProject.name,
      targetWidth,
      targetHeight,
      nodeCount: spriteNodes.length,
      activeNodeId: activeViewportNode?.id ?? null,
      selectedProviderId,
    }),
    importPngBase64: async (base64Png: string, promptDeltaOverride?: string) => {
      const cleanBase64 = base64Png.replace(/^data:image\/[^;]+;base64,/, '');
      const bytes = base64ToUint8(cleanBase64);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return onImportAgentSprite(
        new Blob([copy.buffer], { type: 'image/png' }),
        promptDeltaOverride,
      );
    },
    exportAnimatedGifBase64: async (options: ExportAnimatedGifBridgeOptions = {}) => {
      const selectedIds = selectDefaultAnimationNodeIds(spriteNodes);
      const orderedNodes = selectedIds
        .map((id) => spriteNodes.find((n) => n.id === id))
        .filter((n): n is SpriteNode => n !== undefined);
      const result = await buildSpriteAnimationArtifacts(orderedNodes, activeProject.artBible, {
        targetSize: options.targetSize ?? Math.min(256, targetWidth),
        autoCutout: options.autoCutout ?? true,
        tolerance: options.tolerance ?? 12,
        paletteSnap: activeProject.artBible.palette.length > 0,
        fps: options.fps ?? 6,
        pingPong: options.pingPong ?? true,
      });
      return {
        gifBase64: uint8ToBase64(result.gifBytes),
        spritesheetPngBase64: uint8ToBase64(result.spritesheetPngBytes),
        frameCount: result.frames.length,
        width: result.width,
        height: result.height,
      };
    },
  };
}

export async function runLockHeroSheetAction(params: {
  readonly activeProject: Project | null;
  readonly activeViewportNode: SpriteNode | null;
  readonly activeHeroSheet: HeroSheetPack | null;
  readonly heroSheets: readonly HeroSheetPack[];
  readonly setHeroSheets: (sheets: HeroSheetPack[]) => void;
  readonly setStatusMessage: (msg: string | null) => void;
}): Promise<void> {
  const {
    activeProject,
    activeViewportNode,
    activeHeroSheet,
    heroSheets,
    setHeroSheets,
    setStatusMessage,
  } = params;
  if (!activeProject || !activeViewportNode) return;
  const blobRec = await repository.getBlob(
    activeViewportNode.processedBlobId ?? activeViewportNode.imageBlobId,
  );
  if (!blobRec) return;
  const rawBytes = new Uint8Array(await blobRec.bytes.arrayBuffer());
  const decoded = await decodePngBytesToRgba(rawBytes);
  const views = synthesizeTurnaroundViews({
    width: decoded.width,
    height: decoded.height,
    data: decoded.rgba,
  });
  const frontRec = await repository.storeBlobDeduplicated(
    encodeRgbaToPngBytes(views.front.data, views.front.width, views.front.height),
    'image/png',
  );
  const sideRec = await repository.storeBlobDeduplicated(
    encodeRgbaToPngBytes(views.side.data, views.side.width, views.side.height),
    'image/png',
  );
  const backRec = await repository.storeBlobDeduplicated(
    encodeRgbaToPngBytes(views.back.data, views.back.width, views.back.height),
    'image/png',
  );
  const slug =
    activeProject.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'hero';
  const sheet = buildHeroSheetRecordFromRgba({
    id: activeHeroSheet?.id,
    projectId: activeProject.id,
    characterSlug: slug,
    displayName: activeProject.name,
    sprite: views.front,
    turnaround: {
      frontBlobId: frontRec.id,
      sideBlobId: sideRec.id,
      backBlobId: backRec.id,
    },
    artBiblePaletteHex: activeProject.artBible.palette,
    consistencyThreshold: activeHeroSheet?.consistencyThreshold,
  });
  const saved = await repository.saveHeroSheet(sheet);
  setHeroSheets([saved, ...heroSheets.filter((h) => h.id !== saved.id)]);
  setStatusMessage('Locked Hero Sheet turnaround (front/side/back) & palette.');
}

export async function runStudioInpaintAction(ctx: {
  readonly activeProject: Project | null;
  readonly isGenerating: boolean;
  readonly activeViewportNode: SpriteNode | null;
  readonly maskPixelCount: number;
  readonly providers: readonly ProviderConfig[];
  readonly routingTable: StudioTaskRouterOpts['routingTable'];
  readonly providerAvailability: StudioTaskRouterOpts['availability'];
  readonly selectedProviderId: string;
  readonly adherence: AdherenceLevel;
  readonly promptDelta: string;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly seed: number;
  readonly spriteNodes: readonly SpriteNode[];
  readonly generationAbortRef: MutableRefObject<AbortController | null>;
  readonly maskBufferRef: MutableRefObject<Uint8Array>;
  readonly sketchBufferRef: MutableRefObject<Uint8ClampedArray>;
  readonly lastLoadedNodeIdRef: MutableRefObject<string | null>;
  readonly historyRef: MutableRefObject<CanvasHistory>;
  readonly loadGoldenReferencePayloads: () => Promise<GoldenReferencePayload[]>;
  readonly setLastRoutingNotice: (notice: string | null) => void;
  readonly checkAndReserveBudget: (usd: number) => boolean;
  readonly recordCostLedgerEntry: (entry: {
    projectId: string;
    task: 'sprite-inpaint';
    providerId: string;
    modelId: string;
    estimatedUsd: number;
    actualUsd: number;
    latencyMs: number;
    status: 'completed';
  }) => void;
  readonly setIsGenerating: (val: boolean) => void;
  readonly setProviderError: (err: { message: string; remediation?: string } | null) => void;
  readonly setStatusMessage: (msg: string | null) => void;
  readonly syncHistoryFlags: () => void;
  readonly renderSketchCanvas: () => void;
  readonly renderMaskCanvas: () => void;
  readonly setActiveNodeId: (id: string | null) => void;
  readonly setForkParentId: (id: string | null) => void;
  readonly refreshSpriteNodes: (projectId: string) => Promise<void>;
}): Promise<void> {
  const {
    activeProject,
    isGenerating,
    activeViewportNode,
    maskPixelCount,
    providers,
    routingTable,
    providerAvailability,
    selectedProviderId,
    adherence,
    promptDelta,
    targetWidth,
    targetHeight,
    seed,
    spriteNodes,
    generationAbortRef,
    maskBufferRef,
    sketchBufferRef,
    lastLoadedNodeIdRef,
    historyRef,
    loadGoldenReferencePayloads,
    setLastRoutingNotice,
    checkAndReserveBudget,
    recordCostLedgerEntry,
    setIsGenerating,
    setProviderError,
    setStatusMessage,
    syncHistoryFlags,
    renderSketchCanvas,
    renderMaskCanvas,
    setActiveNodeId,
    setForkParentId,
    refreshSpriteNodes,
  } = ctx;

  if (!activeProject || isGenerating || !activeViewportNode || maskPixelCount === 0) return;
  const resolvedTask = getProviderForTask('sprite-inpaint', {
    providers,
    routingTable,
    availability: providerAvailability,
    overrideProviderId: selectedProviderId,
  });
  const providerConfig = resolvedTask.config;
  const adapter = resolvedTask.adapter;
  setLastRoutingNotice(resolvedTask.fallbackNotice);

  const compiled = compilePrompt(activeProject.artBible, { adherence, promptDelta });
  const budgetEst = adapter.estimateCost({
    config: providerConfig,
    artBible: activeProject.artBible,
    sketchRgba: new Uint8ClampedArray(4),
    sketchWidth: targetWidth,
    sketchHeight: targetHeight,
    sketchSha256: activeViewportNode.sketchSha256,
    seed,
    adherence,
    promptDelta,
    compiledPrompt: compiled.fullCompiledPrompt,
    variantCount: 1,
  });
  if (!checkAndReserveBudget(budgetEst.estimatedUsd)) {
    setStatusMessage(useAppStore.getState().budgetBanner ?? 'Project budget cap reached.');
    return;
  }

  const startedProjectId = activeProject.id;
  const abortController = new AbortController();
  const isStaleOrAborted = () =>
    abortController.signal.aborted || useAppStore.getState().activeProject?.id !== startedProjectId;

  generationAbortRef.current = abortController;
  setIsGenerating(true);
  setProviderError(null);
  setStatusMessage('Inpainting masked region...');

  try {
    const maskRgba = new Uint8ClampedArray(targetWidth * targetHeight * 4);
    for (let i = 0; i < maskBufferRef.current.length; i++) {
      if (maskBufferRef.current[i] === 1) {
        const px = i * 4;
        maskRgba[px] = 255;
        maskRgba[px + 1] = 255;
        maskRgba[px + 2] = 255;
        maskRgba[px + 3] = 255;
      } else {
        maskRgba[i * 4 + 3] = 255;
      }
    }
    const maskBlob = rgbaToPngBlob(maskRgba, targetWidth, targetHeight);
    const goldenReferenceImages = await loadGoldenReferencePayloads();

    if (isStaleOrAborted()) return;

    const inpaintStart = performance.now();
    const outputs = await adapter.inpaint(
      {
        config: providerConfig,
        artBible: activeProject.artBible,
        sketchRgba: sketchBufferRef.current,
        baseImageRgba: sketchBufferRef.current,
        mask: maskBufferRef.current,
        sketchWidth: targetWidth,
        sketchHeight: targetHeight,
        sketchSha256: activeViewportNode.sketchSha256,
        seed,
        adherence,
        promptDelta,
        compiledPrompt: compiled.fullCompiledPrompt,
        variantCount: 1,
        goldenReferenceImages,
        parentNode: activeViewportNode,
      },
      abortController.signal,
    );
    const inpaintLatencyMs = Math.max(0, Math.round(performance.now() - inpaintStart));
    recordCostLedgerEntry({
      projectId: startedProjectId,
      task: 'sprite-inpaint',
      providerId: providerConfig.id,
      modelId: providerConfig.modelId,
      estimatedUsd: budgetEst.estimatedUsd,
      actualUsd: budgetEst.estimatedUsd,
      latencyMs: inpaintLatencyMs,
      status: 'completed',
    });

    if (isStaleOrAborted()) return;

    const inpaintOutput = outputs[0];
    if (!inpaintOutput) {
      throw new Error('Provider returned zero inpaint outputs.');
    }

    const maskBlobRecord = await repository.storeBlob(maskBlob, 'image/png');
    const imageBlobRecord = await repository.storeBlob(inpaintOutput.blob, 'image/png');
    if (isStaleOrAborted()) {
      await repository.cleanupOrphanedBlobs();
      return;
    }

    const inpaintNode: SpriteNode = {
      id: globalThis.crypto.randomUUID(),
      projectId: startedProjectId,
      parentId: activeViewportNode.id,
      kind: 'inpaint',
      imageBlobId: imageBlobRecord.id,
      maskBlobId: maskBlobRecord.id,
      sketchSha256: activeViewportNode.sketchSha256,
      generationMeta: {
        providerId: providerConfig.id,
        modelId: providerConfig.modelId,
        seed: inpaintOutput.seed,
        adherence,
        promptDelta: promptDelta || 'masked inpaint refinement',
        compiledPrompt: compiled.fullCompiledPrompt,
        createdAt: new Date().toISOString(),
        ...(inpaintOutput.interactionId ? { interactionId: inpaintOutput.interactionId } : {}),
        ...(inpaintOutput.parentInteractionId
          ? { parentInteractionId: inpaintOutput.parentInteractionId }
          : {}),
        ...(inpaintOutput.interactionExpiresAt
          ? { interactionExpiresAt: inpaintOutput.interactionExpiresAt }
          : {}),
        ...(inpaintOutput.usedStatefulChain !== undefined
          ? { usedStatefulChain: inpaintOutput.usedStatefulChain }
          : {}),
      },
    };

    appendChildNode(spriteNodes, inpaintNode);
    await repository.saveSpriteNode(inpaintNode);
    if (isStaleOrAborted()) return;

    lastLoadedNodeIdRef.current = inpaintNode.id;
    let displayRgba: Uint8ClampedArray;
    if (inpaintOutput.width === targetWidth && inpaintOutput.height === targetHeight) {
      displayRgba = new Uint8ClampedArray(inpaintOutput.rgba);
    } else {
      const resized = await decodeBlobToRgba(
        inpaintOutput.blob,
        targetWidth,
        targetHeight,
        'stretch',
      );
      if (isStaleOrAborted()) return;
      displayRgba = resized.rgba;
    }
    lastLoadedNodeIdRef.current = inpaintNode.id;
    sketchBufferRef.current = displayRgba;
    historyRef.current.reset(displayRgba);
    maskBufferRef.current = new Uint8Array(targetWidth * targetHeight);
    syncHistoryFlags();
    renderSketchCanvas();
    renderMaskCanvas();
    setActiveNodeId(inpaintNode.id);
    setForkParentId(inpaintNode.id);

    await refreshSpriteNodes(startedProjectId);
    setStatusMessage(`Created inpaint child node (seed #${inpaintNode.generationMeta.seed}).`);
  } catch (error) {
    if (
      abortController.signal.aborted ||
      (error instanceof ProviderError && error.code === 'ABORTED')
    ) {
      if (useAppStore.getState().activeProject?.id === startedProjectId) {
        setStatusMessage('Inpainting cancelled.');
      }
    } else if (useAppStore.getState().activeProject?.id === startedProjectId) {
      if (error instanceof ProviderError) {
        setProviderError({ message: error.message, remediation: error.remediation });
      } else {
        setProviderError({
          message: error instanceof Error ? error.message : 'Inpainting failed.',
        });
      }
      setStatusMessage(null);
    }
  } finally {
    if (generationAbortRef.current === abortController) {
      generationAbortRef.current = null;
    }
    if (useAppStore.getState().activeProject?.id === startedProjectId) {
      setIsGenerating(false);
    }
  }
}

export async function runImportAgentSpriteAction(ctx: {
  readonly file: Blob;
  readonly customPromptDelta?: string;
  readonly activeProject: Project | null;
  readonly providers: readonly ProviderConfig[];
  readonly selectedProviderId: string;
  readonly spriteNodes: readonly SpriteNode[];
  readonly activeParentNode: SpriteNode | null;
  readonly activeViewportNode: SpriteNode | null;
  readonly maskPixelCount: number;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly sheetMode: PromptSheetLayout;
  readonly promptDelta: string;
  readonly adherence: AdherenceLevel;
  readonly seed: number;
  readonly sketchBufferRef: MutableRefObject<Uint8ClampedArray>;
  readonly maskBufferRef: MutableRefObject<Uint8Array>;
  readonly lastLoadedNodeIdRef: MutableRefObject<string | null>;
  readonly historyRef: MutableRefObject<CanvasHistory>;
  readonly persistRootSketchNode: (
    rgba: Uint8ClampedArray,
    label: string,
  ) => Promise<SpriteNode | undefined>;
  readonly renderMaskCanvas: () => void;
  readonly syncHistoryFlags: () => void;
  readonly renderSketchCanvas: () => void;
  readonly setActiveNodeId: (id: string | null) => void;
  readonly setForkParentId: (id: string | null) => void;
  readonly refreshSpriteNodes: (projectId: string) => Promise<void>;
  readonly setStatusMessage: (msg: string | null) => void;
}): Promise<string> {
  const {
    file,
    customPromptDelta,
    activeProject,
    providers,
    selectedProviderId,
    spriteNodes,
    activeParentNode,
    activeViewportNode,
    maskPixelCount,
    targetWidth,
    targetHeight,
    sheetMode,
    promptDelta,
    adherence,
    seed,
    sketchBufferRef,
    maskBufferRef,
    lastLoadedNodeIdRef,
    historyRef,
    persistRootSketchNode,
    renderMaskCanvas,
    syncHistoryFlags,
    renderSketchCanvas,
    setActiveNodeId,
    setForkParentId,
    refreshSpriteNodes,
    setStatusMessage,
  } = ctx;

  if (!activeProject) {
    throw new Error('No active project open in Sprite Studio.');
  }
  const providerConfig = providers.find((p) => p.id === selectedProviderId) ?? providers[0];
  if (!providerConfig) {
    throw new Error('No provider configured in Provider Vault.');
  }

  const startedProjectId = activeProject.id;
  let workingNodes = [...spriteNodes];
  let parentNode = activeParentNode;

  if (!parentNode) {
    const savedRoot = await persistRootSketchNode(sketchBufferRef.current, 'sketch root');
    if (!savedRoot) {
      throw new Error('Failed to persist root sketch node.');
    }
    workingNodes = [savedRoot];
    parentNode = savedRoot;
  }

  const decoded = await decodeBlobToRgba(file, targetWidth, targetHeight, 'stretch');
  if (useAppStore.getState().activeProject?.id !== startedProjectId) {
    return '';
  }

  const normalizedBlob =
    sheetMode !== 'single' && !maskPixelCount
      ? rgbaToPngBlob(decoded.sourceRgba, decoded.sourceWidth, decoded.sourceHeight)
      : rgbaToPngBlob(decoded.rgba, targetWidth, targetHeight);
  const imageBlobRecord = await repository.storeBlob(normalizedBlob, 'image/png');

  const isInpaintImport = maskPixelCount > 0 && Boolean(activeViewportNode);
  let maskBlobId: string | undefined;
  if (isInpaintImport) {
    const maskRgba = new Uint8ClampedArray(targetWidth * targetHeight * 4);
    for (let i = 0; i < maskBufferRef.current.length; i++) {
      if (maskBufferRef.current[i] === 1) {
        const px = i * 4;
        maskRgba[px] = 255;
        maskRgba[px + 1] = 255;
        maskRgba[px + 2] = 255;
        maskRgba[px + 3] = 255;
      } else {
        maskRgba[i * 4 + 3] = 255;
      }
    }
    const maskBlobRecord = await repository.storeBlob(
      rgbaToPngBlob(maskRgba, targetWidth, targetHeight),
      'image/png',
    );
    maskBlobId = maskBlobRecord.id;
  }

  const ancestry = getAncestorPath(workingNodes, parentNode.id);
  const rootSketchSha = ancestry[0]?.sketchSha256 ?? parentNode.sketchSha256;
  const effectiveDelta =
    customPromptDelta?.trim() || promptDelta.trim() || 'antigravity-ide import';
  const compiled = compilePrompt(activeProject.artBible, {
    adherence,
    promptDelta: effectiveDelta,
    sheetLayout: isInpaintImport ? 'single' : sheetMode,
  });

  const importedNode: SpriteNode = {
    id: globalThis.crypto.randomUUID(),
    projectId: startedProjectId,
    parentId: parentNode.id,
    kind: isInpaintImport ? 'inpaint' : 'generation',
    imageBlobId: imageBlobRecord.id,
    maskBlobId,
    sketchSha256: rootSketchSha,
    ...(!isInpaintImport && sheetMode !== 'single'
      ? {
          turnaroundMeta: {
            isTurnaroundSheet: true,
            turnaroundLayout: sheetMode,
          },
        }
      : {}),
    generationMeta: {
      providerId: providerConfig.id,
      modelId: providerConfig.modelId,
      seed,
      adherence,
      promptDelta: effectiveDelta,
      compiledPrompt: compiled.fullCompiledPrompt,
      createdAt: new Date().toISOString(),
    },
  };

  appendChildNode(workingNodes, importedNode);
  await repository.saveSpriteNode(importedNode);
  if (useAppStore.getState().activeProject?.id !== startedProjectId) {
    return '';
  }

  lastLoadedNodeIdRef.current = importedNode.id;
  sketchBufferRef.current = decoded.rgba;
  historyRef.current.reset(decoded.rgba);
  if (isInpaintImport) {
    maskBufferRef.current = new Uint8Array(targetWidth * targetHeight);
    renderMaskCanvas();
  }
  syncHistoryFlags();
  renderSketchCanvas();
  setActiveNodeId(importedNode.id);
  setForkParentId(importedNode.id);

  await refreshSpriteNodes(startedProjectId);
  setStatusMessage(`Imported Antigravity IDE sprite node (seed #${seed}).`);
  return importedNode.id;
}
