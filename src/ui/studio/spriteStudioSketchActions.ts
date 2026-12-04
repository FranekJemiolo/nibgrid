import type { MutableRefObject } from 'react';
import { selectStyleLockAnchors } from '../../ai/styleLockGate';
import { OFFLINE_MOCK_PROVIDER_ID, db, repository } from '../../db/database';
import { commitZeroTouchAssetToDb } from '../../sync/autoPipelineCommit';
import { deleteLeafNode } from '../../domain/dag';
import { compilePrompt, type PromptSheetLayout } from '../../domain/promptCompiler';
import type { AdherenceLevel, Project, SpriteNode } from '../../domain/schemas';
import { toAssetSlug, triggerBlobDownload } from '../../export/zipPackager';
import { sha256Bytes } from '../../processing/hash';
import { CanvasHistory } from '../../processing/history';
import { encodeRgbaToPngBytes, rgbaToPngBlob } from '../../processing/png';
import {
  buildAntigravityPromptBrief,
  type ExportAnimatedGifBridgeOptions,
  type NibgridAgentBridge,
} from '../../providers/antigravityProvider';
import type { GoldenReferencePayload } from '../../providers/types';
import { useAppStore } from '../../store/useAppStore';
import { normalizeSketchInWorker } from '../../workers/normalizeClient';
import { decodeBlobToRgba } from './spriteStudioCanvasHelpers';

export async function persistRootSketchNodeHelper(params: {
  readonly rgba: Uint8ClampedArray;
  readonly label: string;
  readonly activeProject: Project | null;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly lastLoadedNodeIdRef: MutableRefObject<string | null>;
  readonly setActiveNodeId: (id: string | null) => void;
  readonly setForkParentId: (id: string | null) => void;
  readonly refreshSpriteNodes: (projectId: string) => Promise<void>;
}): Promise<SpriteNode | undefined> {
  const {
    rgba,
    label,
    activeProject,
    targetWidth,
    targetHeight,
    lastLoadedNodeIdRef,
    setActiveNodeId,
    setForkParentId,
    refreshSpriteNodes,
  } = params;
  if (!activeProject) return undefined;
  const targetProjectId = activeProject.id;
  const pngBlob = rgbaToPngBlob(rgba, targetWidth, targetHeight);
  const blobRecord = await repository.storeBlob(pngBlob, 'image/png');
  const currentNodes = await repository.listSpriteNodes(targetProjectId);
  if (useAppStore.getState().activeProject?.id !== targetProjectId) {
    return undefined;
  }

  const existingSketchRoot = currentNodes.find((n) => n.kind === 'sketch' && n.parentId === null);
  const hasChildren =
    existingSketchRoot && currentNodes.some((n) => n.parentId === existingSketchRoot.id);

  const nodeId =
    existingSketchRoot && !hasChildren ? existingSketchRoot.id : globalThis.crypto.randomUUID();

  const node: SpriteNode = {
    id: nodeId,
    projectId: targetProjectId,
    parentId: null,
    kind: 'sketch',
    imageBlobId: blobRecord.id,
    sketchSha256: blobRecord.sha256,
    generationMeta: {
      providerId: OFFLINE_MOCK_PROVIDER_ID,
      modelId: 'sketch-input',
      seed: 0,
      adherence: 'strict',
      promptDelta: label,
      compiledPrompt: label,
      createdAt:
        existingSketchRoot && !hasChildren
          ? existingSketchRoot.generationMeta.createdAt
          : new Date().toISOString(),
    },
  };

  lastLoadedNodeIdRef.current = node.id;
  await repository.saveSpriteNode(node);
  if (useAppStore.getState().activeProject?.id !== targetProjectId) {
    return undefined;
  }
  setActiveNodeId(node.id);
  setForkParentId(node.id);
  await refreshSpriteNodes(targetProjectId);
  return node;
}

export function registerWindowAgentBridge(
  agentBridgeRef: MutableRefObject<NibgridAgentBridge | null>,
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.__NIBGRID_AGENT_BRIDGE__ = {
    getBrief: () => agentBridgeRef.current?.getBrief() ?? '',
    getState: () => {
      if (!agentBridgeRef.current) {
        throw new Error('No active Sprite Studio project mounted.');
      }
      return agentBridgeRef.current.getState();
    },
    importPngBase64: async (base64Png: string, promptDeltaOverride?: string) => {
      if (!agentBridgeRef.current) {
        throw new Error('No active Sprite Studio project mounted.');
      }
      return agentBridgeRef.current.importPngBase64(base64Png, promptDeltaOverride);
    },
    exportAnimatedGifBase64: async (options?: ExportAnimatedGifBridgeOptions) => {
      if (!agentBridgeRef.current) {
        throw new Error('No active Sprite Studio project mounted.');
      }
      return agentBridgeRef.current.exportAnimatedGifBase64(options);
    },
  };
  return () => {
    delete window.__NIBGRID_AGENT_BRIDGE__;
  };
}

export async function runAutoAssembleActiveSpriteAction(params: {
  readonly activeProject: Project | null;
  readonly activeViewportNode: SpriteNode | null;
  readonly autoAssembling: boolean;
  readonly setAutoAssembling: (val: boolean) => void;
  readonly setProviderError: (err: { message: string; remediation?: string } | null) => void;
  readonly setStatusMessage: (msg: string | null) => void;
  readonly refreshSpriteNodes: (projectId: string) => Promise<void>;
  readonly refreshEntities: (projectId: string) => Promise<void>;
  readonly refreshAudioAssets: (projectId: string) => Promise<void>;
}): Promise<void> {
  const {
    activeProject,
    activeViewportNode,
    autoAssembling,
    setAutoAssembling,
    setProviderError,
    setStatusMessage,
    refreshSpriteNodes,
    refreshEntities,
    refreshAudioAssets,
  } = params;
  if (!activeProject || !activeViewportNode || autoAssembling) return;
  setAutoAssembling(true);
  setProviderError(null);
  try {
    const res = await commitZeroTouchAssetToDb(db, activeProject, activeViewportNode);
    await Promise.all([
      refreshSpriteNodes(activeProject.id),
      refreshEntities(activeProject.id),
      refreshAudioAssets(activeProject.id),
    ]);
    setStatusMessage(
      `Auto-Assembled "${res.entity.slug}" (${res.pipelineResult.summarySteps.join(' · ')})`,
    );
  } catch (err) {
    setProviderError({
      message: err instanceof Error ? err.message : 'Auto-assemble entity failed.',
    });
  } finally {
    setAutoAssembling(false);
  }
}

export async function loadGoldenReferencePayloadsHelper(
  activeProject: Project | null,
  spriteNodes: readonly SpriteNode[],
): Promise<GoldenReferencePayload[]> {
  if (!activeProject) return [];
  const anchorIds = selectStyleLockAnchors(
    activeProject.artBible.goldenReferenceBlobIds,
    spriteNodes,
    2,
  );
  const results: GoldenReferencePayload[] = [];
  for (const blobId of anchorIds) {
    const record = await repository.getBlob(blobId);
    if (record) {
      const bytes = new Uint8Array(await record.bytes.arrayBuffer());
      results.push({ mimeType: record.mimeType || 'image/png', bytes });
    }
  }
  return results;
}

export async function runUploadSketchAction(params: {
  readonly file: File;
  readonly activeProject: Project | null;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly rawSourceRef: MutableRefObject<{
    rgba: Uint8ClampedArray;
    width: number;
    height: number;
  } | null>;
  readonly preNormalizeCanvasRef: MutableRefObject<Uint8ClampedArray | null>;
  readonly sketchBufferRef: MutableRefObject<Uint8ClampedArray>;
  readonly historyRef: MutableRefObject<CanvasHistory>;
  readonly pendingSketchUploadRef: MutableRefObject<Promise<SpriteNode | null> | null>;
  readonly setIsNormalized: (val: boolean) => void;
  readonly syncHistoryFlags: () => void;
  readonly renderSketchCanvas: () => void;
  readonly persistRootSketchNode: (
    rgba: Uint8ClampedArray,
    label: string,
  ) => Promise<SpriteNode | undefined>;
  readonly setStatusMessage: (msg: string | null) => void;
}): Promise<void> {
  const {
    file,
    activeProject,
    targetWidth,
    targetHeight,
    rawSourceRef,
    preNormalizeCanvasRef,
    sketchBufferRef,
    historyRef,
    pendingSketchUploadRef,
    setIsNormalized,
    syncHistoryFlags,
    renderSketchCanvas,
    persistRootSketchNode,
    setStatusMessage,
  } = params;

  const startedProjectId = activeProject?.id;
  const uploadPromise = (async (): Promise<SpriteNode | null> => {
    try {
      const decoded = await decodeBlobToRgba(file, targetWidth, targetHeight, 'contain-white');
      if (!startedProjectId || useAppStore.getState().activeProject?.id !== startedProjectId) {
        return null;
      }
      rawSourceRef.current = {
        rgba: decoded.sourceRgba,
        width: decoded.sourceWidth,
        height: decoded.sourceHeight,
      };
      preNormalizeCanvasRef.current = new Uint8ClampedArray(decoded.rgba);
      sketchBufferRef.current = decoded.rgba;
      historyRef.current.push(decoded.rgba);
      setIsNormalized(false);
      syncHistoryFlags();
      renderSketchCanvas();
      const saved = await persistRootSketchNode(decoded.rgba, `uploaded sketch: ${file.name}`);
      if (useAppStore.getState().activeProject?.id === startedProjectId) {
        setStatusMessage(
          `Loaded sketch "${file.name}" (${decoded.sourceWidth}×${decoded.sourceHeight}).`,
        );
      }
      return saved ?? null;
    } catch (error) {
      if (!startedProjectId || useAppStore.getState().activeProject?.id === startedProjectId) {
        setStatusMessage(
          error instanceof Error ? error.message : 'Failed to decode uploaded sketch.',
        );
      }
      return null;
    }
  })();

  pendingSketchUploadRef.current = uploadPromise;
  try {
    await uploadPromise;
  } finally {
    if (pendingSketchUploadRef.current === uploadPromise) {
      pendingSketchUploadRef.current = null;
    }
  }
}

export async function runToggleNormalizeAction(params: {
  readonly isNormalizing: boolean;
  readonly isNormalized: boolean;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly pendingSketchUploadRef: MutableRefObject<Promise<SpriteNode | null> | null>;
  readonly preNormalizeCanvasRef: MutableRefObject<Uint8ClampedArray | null>;
  readonly sketchBufferRef: MutableRefObject<Uint8ClampedArray>;
  readonly rawSourceRef: MutableRefObject<{
    rgba: Uint8ClampedArray;
    width: number;
    height: number;
  } | null>;
  readonly historyRef: MutableRefObject<CanvasHistory>;
  readonly setIsNormalized: (val: boolean) => void;
  readonly setIsNormalizing: (val: boolean) => void;
  readonly syncHistoryFlags: () => void;
  readonly renderSketchCanvas: () => void;
  readonly persistRootSketchNode: (
    rgba: Uint8ClampedArray,
    label: string,
  ) => Promise<SpriteNode | undefined>;
  readonly setStatusMessage: (msg: string | null) => void;
}): Promise<void> {
  const {
    isNormalizing,
    isNormalized,
    targetWidth,
    targetHeight,
    pendingSketchUploadRef,
    preNormalizeCanvasRef,
    sketchBufferRef,
    rawSourceRef,
    historyRef,
    setIsNormalized,
    setIsNormalizing,
    syncHistoryFlags,
    renderSketchCanvas,
    persistRootSketchNode,
    setStatusMessage,
  } = params;

  if (isNormalizing) return;
  if (pendingSketchUploadRef.current) {
    await pendingSketchUploadRef.current;
  }

  if (isNormalized && preNormalizeCanvasRef.current) {
    const restored = new Uint8ClampedArray(preNormalizeCanvasRef.current);
    sketchBufferRef.current = restored;
    historyRef.current.push(restored);
    setIsNormalized(false);
    syncHistoryFlags();
    renderSketchCanvas();
    await persistRootSketchNode(restored, 'raw sketch');
    setStatusMessage('Restored pre-normalization sketch.');
    return;
  }

  setIsNormalizing(true);
  setStatusMessage('Normalizing in Web Worker...');
  try {
    preNormalizeCanvasRef.current = new Uint8ClampedArray(sketchBufferRef.current);
    const source = rawSourceRef.current ?? {
      rgba: new Uint8ClampedArray(sketchBufferRef.current),
      width: targetWidth,
      height: targetHeight,
    };
    const result = await normalizeSketchInWorker({
      rgba: source.rgba,
      width: source.width,
      height: source.height,
      targetWidth,
      targetHeight,
      marginRatio: 0.1,
    });

    const verifyDigest = await sha256Bytes(
      encodeRgbaToPngBytes(result.normalizedRgba, targetWidth, targetHeight),
    );
    if (verifyDigest !== result.sha256) {
      throw new Error('Normalized buffer SHA-256 verification failed.');
    }

    sketchBufferRef.current = result.normalizedRgba;
    historyRef.current.push(result.normalizedRgba);
    setIsNormalized(true);
    syncHistoryFlags();
    renderSketchCanvas();
    await persistRootSketchNode(result.normalizedRgba, 'normalized sketch');
    setStatusMessage(`Normalized & centered (${result.sha256.slice(0, 8)}…).`);
  } catch (error) {
    setStatusMessage(error instanceof Error ? error.message : 'Normalization failed.');
  } finally {
    setIsNormalizing(false);
  }
}

export async function runDeleteLeafNodeAction(params: {
  readonly activeProject: Project | null;
  readonly nodeId: string;
  readonly spriteNodes: readonly SpriteNode[];
  readonly activeNodeId: string | null;
  readonly forkParentId: string | null;
  readonly lastLoadedNodeIdRef: MutableRefObject<string | null>;
  readonly setActiveNodeId: (id: string | null) => void;
  readonly setForkParentId: (id: string | null) => void;
  readonly refreshSpriteNodes: (projectId: string) => Promise<void>;
  readonly setStatusMessage: (msg: string | null) => void;
}): Promise<void> {
  const {
    activeProject,
    nodeId,
    spriteNodes,
    activeNodeId,
    forkParentId,
    lastLoadedNodeIdRef,
    setActiveNodeId,
    setForkParentId,
    refreshSpriteNodes,
    setStatusMessage,
  } = params;
  if (!activeProject) return;
  try {
    const target = spriteNodes.find((n) => n.id === nodeId);
    deleteLeafNode(spriteNodes, nodeId);
    await repository.deleteSpriteNode(nodeId);
    if (activeNodeId === nodeId) {
      const nextActive = target?.parentId ?? null;
      lastLoadedNodeIdRef.current = null;
      setActiveNodeId(nextActive);
      setForkParentId(nextActive);
    }
    if (forkParentId === nodeId) {
      setForkParentId(target?.parentId ?? null);
    }
    await refreshSpriteNodes(activeProject.id);
    setStatusMessage('Deleted leaf node and pruned orphaned blobs.');
  } catch (error) {
    setStatusMessage(error instanceof Error ? error.message : 'Cannot delete node.');
  }
}

export function buildSpriteStudioBriefHelper(params: {
  readonly activeProject: Project | null;
  readonly maskPixelCount: number;
  readonly activeViewportNode: SpriteNode | null;
  readonly adherence: AdherenceLevel;
  readonly promptDelta: string;
  readonly sheetMode: PromptSheetLayout;
  readonly seed: number;
}): string {
  const {
    activeProject,
    maskPixelCount,
    activeViewportNode,
    adherence,
    promptDelta,
    sheetMode,
    seed,
  } = params;
  if (!activeProject) return '';
  const mode = maskPixelCount > 0 && activeViewportNode ? 'inpaint' : 'generate';
  const compiled = compilePrompt(activeProject.artBible, {
    adherence,
    promptDelta,
    sheetLayout: mode === 'generate' ? sheetMode : 'single',
  });
  return buildAntigravityPromptBrief({
    projectName: activeProject.name,
    artBible: activeProject.artBible,
    adherence,
    seed,
    promptDelta,
    compiledPrompt: compiled.fullCompiledPrompt,
    negativePrompt: compiled.negativePrompt,
    mode,
  });
}

export function downloadAgentSketchPngHelper(params: {
  readonly activeProject: Project | null;
  readonly rgba: Uint8ClampedArray;
  readonly targetWidth: number;
  readonly targetHeight: number;
}): string | null {
  const { activeProject, rgba, targetWidth, targetHeight } = params;
  if (!activeProject) return null;
  const pngBlob = rgbaToPngBlob(rgba, targetWidth, targetHeight);
  const filename = `${toAssetSlug(activeProject.name)}-sketch.png`;
  triggerBlobDownload(pngBlob, filename);
  return filename;
}
