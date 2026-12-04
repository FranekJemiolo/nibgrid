import {
  useCallback,
  useEffect,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { repository } from '../../db/database';
import {
  createDefaultNineSliceConfig,
  createDefaultPostProcessConfig,
  createDefaultPuppetAnimConfig,
  type AssetClass,
  type CollisionLayerShape,
  type InpaintHistoryEntry,
  type NineSliceConfig,
  type PostProcessConfig,
  type Project,
  type PuppetAnimConfig,
  type SeamlessTileConfig,
  type SocketDefinition,
  type SpriteNode,
} from '../../domain/schemas';
import type { DetectedGrid } from '../../processing/demixel';
import { maskToOverlayRgba } from '../../processing/inpaintMask';
import type { PaletteVariant } from '../../processing/paletteLut';
import { encodeRgbaToPngBytes, rgbaToPngBlob } from '../../processing/png';
import { computeArtBibleHash } from '../../processing/projectAudit';
import type { RgbaBuffer } from '../../processing/types';
import { useAppStore, type InspectorTab } from '../../store/useAppStore';
import {
  createMonotonicRequestGuard,
  runPostProcessInWorker,
} from '../../workers/postprocessClient';
import {
  decodeBlobFlexible,
  paletteVariantsToConfig,
  type DecodedImage,
  type ProcessedArtifactCache,
} from './postProcessHelpers';

export interface UseInspectorPipelineParams {
  readonly activeProject: Project | null | undefined;
  readonly targetNodeId: string | undefined;
  readonly targetImageBlobId: string | undefined;
  readonly inspectorTab: InspectorTab;
  readonly config: PostProcessConfig;
  readonly pipelineKey: string;
  readonly rawSize: { readonly width: number; readonly height: number };
  readonly rawLoadRev: number;
  readonly puppetConfig: PuppetAnimConfig;
  readonly nineSliceConfig: NineSliceConfig;
  readonly lutVariants: readonly PaletteVariant[];
  readonly collisionShapes: readonly CollisionLayerShape[];
  readonly sockets: readonly SocketDefinition[];
  readonly setRawSize: Dispatch<SetStateAction<{ width: number; height: number }>>;
  readonly setRawLoadRev: Dispatch<SetStateAction<number>>;
  readonly setProcessedSize: Dispatch<SetStateAction<{ width: number; height: number }>>;
  readonly setIsProcessing: Dispatch<SetStateAction<boolean>>;
  readonly setProcessedReady: Dispatch<SetStateAction<boolean>>;
  readonly setAiProgress: Dispatch<SetStateAction<{ phase: string; progress: number } | null>>;
  readonly setWorkerError: Dispatch<SetStateAction<string | null>>;
  readonly setRawSheetBuffer: Dispatch<SetStateAction<RgbaBuffer | null>>;
  readonly setActiveSpriteBuffer: Dispatch<SetStateAction<RgbaBuffer | null>>;
  readonly setFoundryStats: Dispatch<
    SetStateAction<{
      detectedGrid?: DetectedGrid;
      orphanStats?: { removedIslands: number; cleanedSpecks: number };
    }>
  >;
  readonly rawCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  readonly processedCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  readonly maskOverlayCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  readonly rawImageRef: MutableRefObject<DecodedImage | null>;
  readonly processedArtifactRef: MutableRefObject<ProcessedArtifactCache | null>;
  readonly preservedPipelineKeyRef: MutableRefObject<string | null>;
  readonly inpaintMaskRef: MutableRefObject<Uint8Array>;
  readonly manualPixelEditCountRef: MutableRefObject<number>;
  readonly inpaintHistoryRef: MutableRefObject<InpaintHistoryEntry[]>;
  readonly requestGuardRef: MutableRefObject<ReturnType<typeof createMonotonicRequestGuard>>;
  readonly latestNodeRef: MutableRefObject<SpriteNode | undefined>;
  readonly latestProjectRef: MutableRefObject<Project | null | undefined>;
  readonly latestConfigRef: MutableRefObject<PostProcessConfig>;
  readonly latestAssetClassRef: MutableRefObject<AssetClass>;
  readonly latestPuppetRef: MutableRefObject<PuppetAnimConfig>;
  readonly latestSeamlessRef: MutableRefObject<SeamlessTileConfig>;
  readonly latestNineSliceRef: MutableRefObject<NineSliceConfig>;
  readonly latestLutVariantsRef: MutableRefObject<PaletteVariant[]>;
  readonly latestCollisionShapesRef: MutableRefObject<CollisionLayerShape[]>;
  readonly latestSocketsRef: MutableRefObject<SocketDefinition[]>;
  readonly refreshSpriteNodes: (projectId: string) => Promise<void>;
}

export function useInspectorPipeline(params: UseInspectorPipelineParams) {
  const {
    activeProject,
    targetNodeId,
    targetImageBlobId,
    inspectorTab,
    config,
    pipelineKey,
    rawSize,
    rawLoadRev,
    puppetConfig,
    nineSliceConfig,
    lutVariants,
    collisionShapes,
    sockets,
    setRawSize,
    setRawLoadRev,
    setProcessedSize,
    setIsProcessing,
    setProcessedReady,
    setAiProgress,
    setWorkerError,
    setRawSheetBuffer,
    setActiveSpriteBuffer,
    setFoundryStats,
    rawCanvasRef,
    processedCanvasRef,
    maskOverlayCanvasRef,
    rawImageRef,
    processedArtifactRef,
    preservedPipelineKeyRef,
    inpaintMaskRef,
    manualPixelEditCountRef,
    inpaintHistoryRef,
    requestGuardRef,
    latestNodeRef,
    latestProjectRef,
    latestConfigRef,
    latestAssetClassRef,
    latestPuppetRef,
    latestSeamlessRef,
    latestNineSliceRef,
    latestLutVariantsRef,
    latestCollisionShapesRef,
    latestSocketsRef,
    refreshSpriteNodes,
  } = params;

  const drawCanvasBuffer = useCallback(
    (canvas: HTMLCanvasElement | null, rgba: Uint8ClampedArray, width: number, height: number) => {
      if (!canvas) return;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.imageSmoothingEnabled = activeProject?.artBible.artMode === 'hd-2d';
      ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
    },
    [activeProject?.artBible.artMode],
  );

  // Persist puppet animation / 9-slice panel / LUT / collision / sockets metadata onto SpriteNode
  useEffect(() => {
    const nodeSnapshot = latestNodeRef.current;
    if (!activeProject || !targetNodeId || !nodeSnapshot) return;
    const puppetChanged =
      JSON.stringify(nodeSnapshot.puppetAnim ?? createDefaultPuppetAnimConfig()) !==
      JSON.stringify(puppetConfig);
    const sliceChanged =
      nineSliceConfig.enabled &&
      JSON.stringify(nodeSnapshot.nineSlice ?? createDefaultNineSliceConfig()) !==
        JSON.stringify(nineSliceConfig);
    const nextLutConfig =
      lutVariants.length > 0
        ? paletteVariantsToConfig(lutVariants, nodeSnapshot.paletteLut)
        : undefined;
    const lutChanged =
      lutVariants.length > 0 &&
      JSON.stringify(nodeSnapshot.paletteLut ?? null) !== JSON.stringify(nextLutConfig);
    const collisionChanged =
      JSON.stringify(nodeSnapshot.collisionShapes ?? []) !== JSON.stringify(collisionShapes);
    const socketsChanged = JSON.stringify(nodeSnapshot.sockets ?? []) !== JSON.stringify(sockets);
    if (!puppetChanged && !sliceChanged && !lutChanged && !collisionChanged && !socketsChanged) {
      return;
    }
    const timer = window.setTimeout(() => {
      const currentNode = latestNodeRef.current;
      if (!currentNode || currentNode.id !== targetNodeId) return;
      void repository
        .patchSpriteNode(targetNodeId, (existing) => {
          const persistedLut =
            latestLutVariantsRef.current.length > 0
              ? paletteVariantsToConfig(latestLutVariantsRef.current, existing.paletteLut)
              : existing.paletteLut;
          return {
            ...existing,
            assetClass: latestAssetClassRef.current,
            puppetAnim: latestPuppetRef.current,
            ...(latestNineSliceRef.current.enabled
              ? { nineSlice: latestNineSliceRef.current }
              : {}),
            ...(persistedLut ? { paletteLut: persistedLut } : {}),
            ...(latestCollisionShapesRef.current.length > 0
              ? { collisionShapes: latestCollisionShapesRef.current }
              : { collisionShapes: [] }),
            ...(latestSocketsRef.current.length > 0
              ? { sockets: latestSocketsRef.current }
              : { sockets: [] }),
          };
        })
        .then(() => refreshSpriteNodes(activeProject.id));
    }, 120);
    return () => window.clearTimeout(timer);
  }, [
    puppetConfig,
    nineSliceConfig,
    lutVariants,
    collisionShapes,
    sockets,
    activeProject,
    targetNodeId,
    refreshSpriteNodes,
    latestNodeRef,
    latestLutVariantsRef,
    latestAssetClassRef,
    latestPuppetRef,
    latestNineSliceRef,
    latestCollisionShapesRef,
    latestSocketsRef,
  ]);

  // Load raw source image (and persisted processed edits) from Dexie when targetNode changes
  useEffect(() => {
    if (!targetNodeId || !targetImageBlobId) return;
    let cancelled = false;
    setRawSheetBuffer(null);
    setProcessedReady(false);

    void repository.getBlob(targetImageBlobId).then(async (blobRecord) => {
      if (cancelled || !blobRecord) return;
      const decoded = await decodeBlobFlexible(blobRecord.bytes);
      if (cancelled) return;
      rawImageRef.current = decoded;
      setRawSize({ width: decoded.width, height: decoded.height });
      setRawSheetBuffer({ width: decoded.width, height: decoded.height, data: decoded.rgba });
      drawCanvasBuffer(rawCanvasRef.current, decoded.rgba, decoded.width, decoded.height);

      const nodeSnapshot = latestNodeRef.current;
      const projectSnapshot = latestProjectRef.current;
      const hasPersistedPixelEdits = Boolean(
        nodeSnapshot?.id === targetNodeId &&
        nodeSnapshot.processedBlobId &&
        ((nodeSnapshot.manualPixelEditCount ?? 0) > 0 ||
          (nodeSnapshot.inpaintHistory?.length ?? 0) > 0),
      );

      if (hasPersistedPixelEdits && nodeSnapshot?.processedBlobId && projectSnapshot) {
        const procBlob = await repository.getBlob(nodeSnapshot.processedBlobId);
        if (!cancelled && procBlob) {
          const procDecoded = await decodeBlobFlexible(procBlob.bytes);
          if (!cancelled) {
            const effectiveCfg =
              nodeSnapshot.postProcessConfig ??
              createDefaultPostProcessConfig(
                projectSnapshot.artBible.targetWidth,
                projectSnapshot.artBible.targetHeight,
              );
            const scopePipelineKey = JSON.stringify({ ...effectiveCfg, pivotNorm: undefined });
            preservedPipelineKeyRef.current = `${targetNodeId}:${scopePipelineKey}`;
            const pngBytes = encodeRgbaToPngBytes(
              procDecoded.rgba,
              procDecoded.width,
              procDecoded.height,
            );
            processedArtifactRef.current = {
              rgba: procDecoded.rgba,
              width: procDecoded.width,
              height: procDecoded.height,
              pngBytes,
              pipelineKey: scopePipelineKey,
            };
            inpaintMaskRef.current = new Uint8Array(procDecoded.width * procDecoded.height);
            setProcessedSize({ width: procDecoded.width, height: procDecoded.height });
            setActiveSpriteBuffer({
              width: procDecoded.width,
              height: procDecoded.height,
              data: procDecoded.rgba,
            });
            drawCanvasBuffer(
              processedCanvasRef.current,
              procDecoded.rgba,
              procDecoded.width,
              procDecoded.height,
            );
            setProcessedReady(true);
            setRawLoadRev((rev) => rev + 1);
            return;
          }
        }
      }

      preservedPipelineKeyRef.current = null;
      setActiveSpriteBuffer({ width: decoded.width, height: decoded.height, data: decoded.rgba });
      setRawLoadRev((rev) => rev + 1);
    });

    return () => {
      cancelled = true;
    };
  }, [
    targetNodeId,
    targetImageBlobId,
    drawCanvasBuffer,
    setRawSheetBuffer,
    setProcessedReady,
    rawImageRef,
    setRawSize,
    rawCanvasRef,
    latestNodeRef,
    latestProjectRef,
    preservedPipelineKeyRef,
    processedArtifactRef,
    inpaintMaskRef,
    setProcessedSize,
    setActiveSpriteBuffer,
    processedCanvasRef,
    setRawLoadRev,
  ]);

  // Execute post-processing pipeline in Dedicated Worker whenever pixel pipeline params change
  useEffect(() => {
    if (!activeProject || !targetNodeId) return;
    if (
      preservedPipelineKeyRef.current === `${targetNodeId}:${pipelineKey}` &&
      processedArtifactRef.current
    ) {
      setProcessedReady(true);
      return;
    }
    let cancelled = false;
    const guard = requestGuardRef.current;
    const startedProjectId = activeProject.id;
    setProcessedReady(false);

    const timer = window.setTimeout(() => {
      const raw = rawImageRef.current;
      if (!raw || cancelled) return;

      const token = guard.next();
      const activeConfig = latestConfigRef.current;
      setIsProcessing(true);
      setWorkerError(null);
      if (activeConfig.bgRemoval !== 'ai-rembg') {
        setAiProgress(null);
      }

      void runPostProcessInWorker({
        rgba: raw.rgba,
        width: raw.width,
        height: raw.height,
        config: activeConfig,
        paletteHex: activeProject.artBible.palette,
        onProgress: (phase, progress) => {
          if (!cancelled && guard.isCurrent(token)) {
            setAiProgress({ phase, progress });
          }
        },
      })
        .then(async (result) => {
          if (cancelled || !guard.isCurrent(token)) return;
          processedArtifactRef.current = {
            rgba: result.rgba,
            width: result.width,
            height: result.height,
            pngBytes: result.pngBytes,
            pipelineKey,
          };
          setProcessedSize({ width: result.width, height: result.height });
          setActiveSpriteBuffer({ width: result.width, height: result.height, data: result.rgba });
          setFoundryStats({
            detectedGrid: result.detectedGrid,
            orphanStats: result.orphanStats,
          });
          drawCanvasBuffer(processedCanvasRef.current, result.rgba, result.width, result.height);
          setAiProgress(null);

          const nodeSnapshot = latestNodeRef.current;
          if (
            !nodeSnapshot ||
            nodeSnapshot.id !== targetNodeId ||
            cancelled ||
            !guard.isCurrent(token) ||
            useAppStore.getState().activeProject?.id !== startedProjectId
          ) {
            setIsProcessing(false);
            return;
          }
          const processedBlob = rgbaToPngBlob(result.rgba, result.width, result.height);
          await repository.patchSpriteNodeWithProcessedBlob(
            nodeSnapshot.id,
            processedBlob,
            (existing, processedBlobId) => ({
              ...existing,
              assetClass: latestAssetClassRef.current,
              processedBlobId,
              postProcessConfig: latestConfigRef.current,
              puppetAnim: latestPuppetRef.current,
              recipeArtBibleHash: computeArtBibleHash(activeProject.artBible),
              ...(latestSeamlessRef.current.isSeamlessTile
                ? { seamlessTile: latestSeamlessRef.current }
                : {}),
              ...(latestNineSliceRef.current.enabled
                ? { nineSlice: latestNineSliceRef.current }
                : {}),
              ...(latestLutVariantsRef.current.length > 0
                ? {
                    paletteLut: paletteVariantsToConfig(
                      latestLutVariantsRef.current,
                      existing.paletteLut,
                    ),
                  }
                : {}),
              ...(latestCollisionShapesRef.current.length > 0
                ? { collisionShapes: latestCollisionShapesRef.current }
                : {}),
              ...(latestSocketsRef.current.length > 0 ? { sockets: latestSocketsRef.current } : {}),
            }),
          );
          if (
            !cancelled &&
            guard.isCurrent(token) &&
            useAppStore.getState().activeProject?.id === startedProjectId
          ) {
            await refreshSpriteNodes(startedProjectId);
          }
          if (!cancelled && guard.isCurrent(token)) {
            setIsProcessing(false);
            setProcessedReady(true);
          }
        })
        .catch((error: unknown) => {
          if (cancelled || !guard.isCurrent(token)) return;
          setWorkerError(
            error instanceof Error ? error.message : 'Post-processing pipeline failed.',
          );
          setAiProgress(null);
          setIsProcessing(false);
          setProcessedReady(true);
        });
    }, 60);

    return () => {
      cancelled = true;
      guard.invalidate();
      window.clearTimeout(timer);
    };
  }, [
    pipelineKey,
    rawSize.width,
    rawSize.height,
    rawLoadRev,
    activeProject,
    targetNodeId,
    drawCanvasBuffer,
    refreshSpriteNodes,
    preservedPipelineKeyRef,
    processedArtifactRef,
    setProcessedReady,
    requestGuardRef,
    rawImageRef,
    latestConfigRef,
    setIsProcessing,
    setWorkerError,
    setAiProgress,
    setProcessedSize,
    setActiveSpriteBuffer,
    setFoundryStats,
    processedCanvasRef,
    latestNodeRef,
    latestAssetClassRef,
    latestPuppetRef,
    latestSeamlessRef,
    latestNineSliceRef,
    latestLutVariantsRef,
    latestCollisionShapesRef,
    latestSocketsRef,
  ]);

  // Re-paint Raw/Processed canvases whenever switching back to Screen 4A tab
  useEffect(() => {
    if (inspectorTab !== 'postprocess') return;
    if (rawImageRef.current) {
      drawCanvasBuffer(
        rawCanvasRef.current,
        rawImageRef.current.rgba,
        rawImageRef.current.width,
        rawImageRef.current.height,
      );
    }
    if (processedArtifactRef.current) {
      drawCanvasBuffer(
        processedCanvasRef.current,
        processedArtifactRef.current.rgba,
        processedArtifactRef.current.width,
        processedArtifactRef.current.height,
      );
      if (
        maskOverlayCanvasRef.current &&
        inpaintMaskRef.current.length ===
          processedArtifactRef.current.width * processedArtifactRef.current.height
      ) {
        const overlay = maskToOverlayRgba(
          inpaintMaskRef.current,
          processedArtifactRef.current.width,
          processedArtifactRef.current.height,
        );
        drawCanvasBuffer(maskOverlayCanvasRef.current, overlay.data, overlay.width, overlay.height);
      }
    }
  }, [
    inspectorTab,
    drawCanvasBuffer,
    rawImageRef,
    rawCanvasRef,
    processedArtifactRef,
    processedCanvasRef,
    maskOverlayCanvasRef,
    inpaintMaskRef,
  ]);

  // Persist pivot changes immediately without re-running pixel post-processing
  useEffect(() => {
    const nodeSnapshot = latestNodeRef.current;
    if (!activeProject || !targetNodeId || !nodeSnapshot) return;
    if (
      nodeSnapshot.postProcessConfig &&
      nodeSnapshot.postProcessConfig.pivotNorm.x === config.pivotNorm.x &&
      nodeSnapshot.postProcessConfig.pivotNorm.y === config.pivotNorm.y
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void repository.patchSpriteNode(targetNodeId, (existing) => ({
        ...existing,
        postProcessConfig: latestConfigRef.current,
      }));
    }, 80);
    return () => window.clearTimeout(timer);
  }, [
    config.pivotNorm.x,
    config.pivotNorm.y,
    activeProject,
    targetNodeId,
    latestNodeRef,
    latestConfigRef,
  ]);

  const applyAndCommitProcessedBuffer = useCallback(
    (
      rgba: Uint8ClampedArray,
      width: number,
      height: number,
      opts: {
        commitToDb: boolean;
        editCount?: number;
        history?: readonly InpaintHistoryEntry[];
      },
    ) => {
      const copy = new Uint8ClampedArray(rgba);
      const pngBytes = encodeRgbaToPngBytes(copy, width, height);
      processedArtifactRef.current = {
        rgba: copy,
        width,
        height,
        pngBytes,
        pipelineKey,
      };
      if (targetNodeId) {
        preservedPipelineKeyRef.current = `${targetNodeId}:${pipelineKey}`;
      }
      requestGuardRef.current.invalidate();
      drawCanvasBuffer(processedCanvasRef.current, copy, width, height);
      setProcessedSize({ width, height });
      setProcessedReady(true);
      setActiveSpriteBuffer({ width, height, data: copy });

      if (!opts.commitToDb || !targetNodeId || !activeProject) return;
      const blob = rgbaToPngBlob(copy, width, height);
      const nextEditCount = opts.editCount ?? manualPixelEditCountRef.current;
      const nextHistory = opts.history ?? inpaintHistoryRef.current;
      void repository
        .commitProcessedSpritePixels(targetNodeId, blob, {
          manualPixelEditCount: nextEditCount,
          inpaintHistory: nextHistory,
          postProcessConfig: latestConfigRef.current,
          recipeArtBibleHash: computeArtBibleHash(activeProject.artBible),
          assetClass: latestAssetClassRef.current,
        })
        .then(() => refreshSpriteNodes(activeProject.id))
        .catch((err: unknown) => {
          setWorkerError(err instanceof Error ? err.message : 'Failed to persist pixel edit.');
        });
    },
    [
      activeProject,
      drawCanvasBuffer,
      pipelineKey,
      refreshSpriteNodes,
      targetNodeId,
      processedArtifactRef,
      preservedPipelineKeyRef,
      requestGuardRef,
      processedCanvasRef,
      setProcessedSize,
      setProcessedReady,
      setActiveSpriteBuffer,
      manualPixelEditCountRef,
      inpaintHistoryRef,
      latestConfigRef,
      latestAssetClassRef,
      setWorkerError,
    ],
  );

  return { drawCanvasBuffer, applyAndCommitProcessedBuffer };
}
