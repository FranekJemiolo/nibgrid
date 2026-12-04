import {
  useCallback,
  useEffect,
  useMemo,
  type Dispatch,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type SetStateAction,
} from 'react';
import { repository } from '../../db/database';
import type {
  InpaintHistoryEntry,
  Project,
  ProviderConfig,
  SpriteNode,
} from '../../domain/schemas';
import { countMaskedPixels, paintMaskLine, paintMaskPixel } from '../../processing/inpaintMask';
import {
  PixelUndoStack,
  floodFillRgba,
  hexToRgbaColor,
  mapClientToTexel,
  plotBresenhamLine,
  plotPixel,
  rgbaColorToHex,
  samplePixelRgba,
  type PixelBrushSize,
  type PixelTool,
} from '../../processing/pixelEditorCore';
import type { RgbaBuffer } from '../../processing/types';
import { estimateInpaintCost, runRegionInpaint } from '../../providers/inpaintAdapter';
import { AUTO_ROUTE_PROVIDER_ID, getProviderForTask } from '../../providers/taskRouter';
import { useAppStore, type InspectorTab } from '../../store/useAppStore';
import { isEditableInputTarget } from './postProcessHelpers';

type RouterOptions = NonNullable<Parameters<typeof getProviderForTask>[1]>;

export interface UseInspectorPixelToolsParams {
  readonly activeProject: Project | null | undefined;
  readonly targetNode: SpriteNode | undefined;
  readonly inspectorTab: InspectorTab;
  readonly providers: readonly ProviderConfig[];
  readonly routingTable: RouterOptions['routingTable'];
  readonly providerAvailability: RouterOptions['availability'];
  readonly processedSize: { readonly width: number; readonly height: number };
  readonly activePixelTool: PixelTool | null;
  readonly setActivePixelTool: Dispatch<SetStateAction<PixelTool | null>>;
  readonly mirrorX: boolean;
  readonly setMirrorX: Dispatch<SetStateAction<boolean>>;
  readonly brushSize: PixelBrushSize;
  readonly activeColorHex: string;
  readonly setActiveColorHex: Dispatch<SetStateAction<string>>;
  readonly setPivotPlaceMode: Dispatch<SetStateAction<boolean>>;
  readonly setUndoState: Dispatch<SetStateAction<{ canUndo: boolean; canRedo: boolean }>>;
  readonly setMaskedPixelCount: Dispatch<SetStateAction<number>>;
  readonly inpaintPrompt: string;
  readonly inpaintProviderId: string;
  readonly setInpaintProviderId: Dispatch<SetStateAction<string>>;
  readonly inpaintSnapPalette: boolean;
  readonly setInpaintBusy: Dispatch<SetStateAction<boolean>>;
  readonly setInpaintStatus: Dispatch<SetStateAction<string | null>>;
  readonly setInpaintError: Dispatch<SetStateAction<string | null>>;
  readonly setManualPixelEditCount: Dispatch<SetStateAction<number>>;
  readonly setInpaintHistory: Dispatch<SetStateAction<InpaintHistoryEntry[]>>;
  readonly pixelUndoStackRef: MutableRefObject<PixelUndoStack>;
  readonly inpaintMaskRef: MutableRefObject<Uint8Array>;
  readonly manualPixelEditCountRef: MutableRefObject<number>;
  readonly inpaintHistoryRef: MutableRefObject<InpaintHistoryEntry[]>;
  readonly strokeSnapshotRef: MutableRefObject<Uint8ClampedArray | null>;
  readonly strokeDirtyRef: MutableRefObject<boolean>;
  readonly lastTexelRef: MutableRefObject<{ x: number; y: number } | null>;
  readonly activeStrokeToolRef: MutableRefObject<PixelTool | null>;
  readonly processedCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  readonly syncUndoState: () => void;
  readonly redrawMaskOverlay: (mask: Uint8Array, width: number, height: number) => void;
  readonly ensureInpaintMaskSized: (width: number, height: number) => Uint8Array;
  readonly getWorkingProcessedBuffer: () => RgbaBuffer | null;
  readonly applyAndCommitProcessedBuffer: (
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    opts: {
      commitToDb: boolean;
      editCount?: number;
      history?: readonly InpaintHistoryEntry[];
    },
  ) => void;
  readonly drawCanvasBuffer: (
    canvas: HTMLCanvasElement | null,
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
  ) => void;
  readonly setHoverTexel: Dispatch<SetStateAction<{ x: number; y: number } | null>>;
  readonly handlePivotSurfacePointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  readonly handlePivotSurfacePointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void;
  readonly handlePivotSurfacePointerUp: (e: ReactPointerEvent<HTMLDivElement>) => void;
  readonly setLastRoutingNotice: (notice: string | null) => void;
  readonly checkAndReserveBudget: (usd: number, task?: 'sprite-inpaint') => boolean;
  readonly recordCostLedgerEntry: (entry: {
    projectId: string;
    task: 'sprite-inpaint';
    providerId: string;
    modelId: string;
    estimatedUsd: number;
    actualUsd: number;
    latencyMs: number;
    status: 'completed' | 'failed';
  }) => void;
}

export function useInspectorPixelTools(params: UseInspectorPixelToolsParams) {
  const {
    activeProject,
    targetNode,
    inspectorTab,
    providers,
    routingTable,
    providerAvailability,
    processedSize,
    activePixelTool,
    setActivePixelTool,
    mirrorX,
    setMirrorX,
    brushSize,
    activeColorHex,
    setActiveColorHex,
    setPivotPlaceMode,
    setMaskedPixelCount,
    inpaintPrompt,
    inpaintProviderId,
    setInpaintProviderId,
    inpaintSnapPalette,
    setInpaintBusy,
    setInpaintStatus,
    setInpaintError,
    setManualPixelEditCount,
    setInpaintHistory,
    pixelUndoStackRef,
    inpaintMaskRef,
    manualPixelEditCountRef,
    inpaintHistoryRef,
    strokeSnapshotRef,
    strokeDirtyRef,
    lastTexelRef,
    activeStrokeToolRef,
    processedCanvasRef,
    syncUndoState,
    redrawMaskOverlay,
    ensureInpaintMaskSized,
    getWorkingProcessedBuffer,
    applyAndCommitProcessedBuffer,
    drawCanvasBuffer,
    setHoverTexel,
    handlePivotSurfacePointerDown,
    handlePivotSurfacePointerMove,
    handlePivotSurfacePointerUp,
    setLastRoutingNotice,
    checkAndReserveBudget,
    recordCostLedgerEntry,
  } = params;

  const handleSelectPixelTool = useCallback(
    (tool: PixelTool | null) => {
      setActivePixelTool(tool);
      if (tool !== null) {
        setPivotPlaceMode(false);
      }
    },
    [setActivePixelTool, setPivotPlaceMode],
  );

  const handlePixelUndo = useCallback(() => {
    const buf = getWorkingProcessedBuffer();
    if (!buf) return;
    const restored = pixelUndoStackRef.current.undo(buf.data);
    if (!restored) return;
    syncUndoState();
    applyAndCommitProcessedBuffer(restored, buf.width, buf.height, {
      commitToDb: true,
    });
  }, [applyAndCommitProcessedBuffer, getWorkingProcessedBuffer, pixelUndoStackRef, syncUndoState]);

  const handlePixelRedo = useCallback(() => {
    const buf = getWorkingProcessedBuffer();
    if (!buf) return;
    const restored = pixelUndoStackRef.current.redo(buf.data);
    if (!restored) return;
    syncUndoState();
    applyAndCommitProcessedBuffer(restored, buf.width, buf.height, {
      commitToDb: true,
    });
  }, [applyAndCommitProcessedBuffer, getWorkingProcessedBuffer, pixelUndoStackRef, syncUndoState]);

  const handleClearInpaintMask = useCallback(() => {
    inpaintMaskRef.current.fill(0);
    setMaskedPixelCount(0);
    setInpaintStatus(null);
    setInpaintError(null);
    redrawMaskOverlay(inpaintMaskRef.current, processedSize.width, processedSize.height);
  }, [
    inpaintMaskRef,
    processedSize.height,
    processedSize.width,
    redrawMaskOverlay,
    setInpaintError,
    setInpaintStatus,
    setMaskedPixelCount,
  ]);

  const inpaintProviders = useMemo(() => {
    const candidates = providers.filter(
      (p) =>
        p.enabled &&
        (p.kind === 'mock' ||
          p.kind === 'gemini' ||
          p.kind === 'antigravity-bridge' ||
          p.kind === 'comfyui' ||
          p.kind === 'antigravity-agent'),
    );
    return candidates.length > 0 ? candidates : providers;
  }, [providers]);

  useEffect(() => {
    if (inpaintProviderId === AUTO_ROUTE_PROVIDER_ID) return;
    if (inpaintProviders.length === 0) return;
    if (inpaintProviders.some((p) => p.id === inpaintProviderId)) return;
    const liveCandidate =
      inpaintProviders.find((p) => p.kind === 'gemini' && p.apiKey.trim().length > 0) ??
      inpaintProviders.find((p) => p.kind === 'antigravity-bridge') ??
      inpaintProviders[0];
    if (liveCandidate) {
      setInpaintProviderId(liveCandidate.id);
    }
  }, [inpaintProviderId, inpaintProviders, setInpaintProviderId]);

  const handleRunRegionInpaint = useCallback(async () => {
    if (!activeProject || !targetNode) return;
    const buf = getWorkingProcessedBuffer();
    if (!buf) return;
    const mask = ensureInpaintMaskSized(buf.width, buf.height);
    const maskedCount = countMaskedPixels(mask);
    if (maskedCount === 0) return;

    const resolvedTask = getProviderForTask('sprite-inpaint', {
      providers: inpaintProviders,
      routingTable,
      availability: providerAvailability,
      overrideProviderId: inpaintProviderId,
    });
    const provider = resolvedTask.config;
    setLastRoutingNotice(resolvedTask.fallbackNotice);
    const est = estimateInpaintCost(provider.kind);
    if (!checkAndReserveBudget(est.estimatedUsd, 'sprite-inpaint')) {
      setInpaintError(useAppStore.getState().budgetBanner ?? 'Project budget cap reached.');
      return;
    }

    setInpaintBusy(true);
    setInpaintError(null);
    setInpaintStatus(null);
    const startedAt = performance.now();

    try {
      const goldenReferencePngs = await Promise.all(
        activeProject.artBible.goldenReferenceBlobIds.slice(0, 3).map(async (blobId) => {
          const rec = await repository.getBlob(blobId);
          if (!rec) return null;
          return {
            mimeType: rec.mimeType || 'image/png',
            bytes: new Uint8Array(await rec.bytes.arrayBuffer()),
          };
        }),
      );

      const res = await runRegionInpaint(
        buf,
        mask,
        inpaintPrompt,
        activeProject.artBible,
        provider,
        {
          snapToPalette: inpaintSnapPalette,
          seed: targetNode.generationMeta.seed,
          goldenReferencePngs: goldenReferencePngs.filter(
            (item): item is NonNullable<typeof item> => item !== null,
          ),
        },
      );
      recordCostLedgerEntry({
        projectId: activeProject.id,
        task: 'sprite-inpaint',
        providerId: provider.id,
        modelId: provider.modelId,
        estimatedUsd: est.estimatedUsd,
        actualUsd: provider.kind === 'mock' ? 0 : est.estimatedUsd,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        status: 'completed',
      });

      pixelUndoStackRef.current.pushBeforeEdit(buf.data);
      syncUndoState();

      mask.fill(0);
      setMaskedPixelCount(0);
      redrawMaskOverlay(mask, buf.width, buf.height);

      const nextEntry: InpaintHistoryEntry = {
        prompt: inpaintPrompt.trim() || 'refine painted area matching Art Bible style',
        maskedPixels: res.maskedPixels,
        timestamp: Date.now(),
      };
      const nextHistory = [...inpaintHistoryRef.current, nextEntry];
      inpaintHistoryRef.current = nextHistory;
      setInpaintHistory(nextHistory);

      applyAndCommitProcessedBuffer(res.buffer.data, res.buffer.width, res.buffer.height, {
        commitToDb: true,
        history: nextHistory,
      });
      setInpaintStatus(`Inpainted ${res.maskedPixels} px via ${res.providerLabel}`);
    } catch (err) {
      recordCostLedgerEntry({
        projectId: activeProject.id,
        task: 'sprite-inpaint',
        providerId: provider.id,
        modelId: provider.modelId,
        estimatedUsd: est.estimatedUsd,
        actualUsd: 0,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        status: 'failed',
      });
      setInpaintError(err instanceof Error ? err.message : 'Region inpaint failed.');
    } finally {
      setInpaintBusy(false);
    }
  }, [
    activeProject,
    applyAndCommitProcessedBuffer,
    checkAndReserveBudget,
    ensureInpaintMaskSized,
    getWorkingProcessedBuffer,
    inpaintHistoryRef,
    inpaintPrompt,
    inpaintProviderId,
    inpaintProviders,
    inpaintSnapPalette,
    pixelUndoStackRef,
    providerAvailability,
    recordCostLedgerEntry,
    redrawMaskOverlay,
    routingTable,
    setInpaintBusy,
    setInpaintError,
    setInpaintHistory,
    setInpaintStatus,
    setLastRoutingNotice,
    setMaskedPixelCount,
    syncUndoState,
    targetNode,
  ]);

  useEffect(() => {
    if (inspectorTab !== 'postprocess') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableInputTarget(e.target) || isEditableInputTarget(document.activeElement)) return;
      if (e.altKey) return;

      const isMod = e.metaKey || e.ctrlKey;
      if (isMod) {
        if (e.key.toLowerCase() === 'z') {
          e.preventDefault();
          if (e.shiftKey) {
            handlePixelRedo();
          } else {
            handlePixelUndo();
          }
        }
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'b') {
        e.preventDefault();
        handleSelectPixelTool('pencil');
      } else if (key === 'e') {
        e.preventDefault();
        handleSelectPixelTool('eraser');
      } else if (key === 'i') {
        e.preventDefault();
        handleSelectPixelTool('eyedropper');
      } else if (key === 'g') {
        e.preventDefault();
        handleSelectPixelTool('fill');
      } else if (key === 'k') {
        e.preventDefault();
        handleSelectPixelTool('mask-brush');
      } else if (key === 'm') {
        e.preventDefault();
        setMirrorX((prev) => !prev);
      } else if (key === 'v' || e.key === 'Escape') {
        if (activePixelTool !== null) {
          e.preventDefault();
          handleSelectPixelTool(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activePixelTool,
    handlePixelRedo,
    handlePixelUndo,
    handleSelectPixelTool,
    inspectorTab,
    setMirrorX,
  ]);

  const handleCanvasSurfacePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (activePixelTool === null) {
      handlePivotSurfacePointerDown(e);
      return;
    }
    if (e.button !== 0) return;
    const buf = getWorkingProcessedBuffer();
    if (!buf) return;

    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointer dispatches may lack active pointerId capture
    }

    const pt = mapClientToTexel(
      e.clientX,
      e.clientY,
      e.currentTarget.getBoundingClientRect(),
      buf.width,
      buf.height,
    );
    setHoverTexel(pt);

    if (activePixelTool === 'eyedropper') {
      const sampled = samplePixelRgba(buf, pt.x, pt.y);
      if (sampled && sampled[3] > 0) {
        setActiveColorHex(rgbaColorToHex(sampled));
      }
      return;
    }

    if (activePixelTool === 'fill') {
      const prevCopy = new Uint8ClampedArray(buf.data);
      const fillRgba = hexToRgbaColor(activeColorHex, 255);
      const filled = floodFillRgba(buf, pt.x, pt.y, fillRgba);
      if (filled > 0) {
        pixelUndoStackRef.current.pushBeforeEdit(prevCopy);
        syncUndoState();
        const nextEdits = manualPixelEditCountRef.current + 1;
        manualPixelEditCountRef.current = nextEdits;
        setManualPixelEditCount(nextEdits);
        applyAndCommitProcessedBuffer(buf.data, buf.width, buf.height, {
          commitToDb: true,
          editCount: nextEdits,
        });
      }
      return;
    }

    if (activePixelTool === 'mask-brush' || activePixelTool === 'mask-eraser') {
      const mask = ensureInpaintMaskSized(buf.width, buf.height);
      activeStrokeToolRef.current = activePixelTool;
      lastTexelRef.current = pt;
      paintMaskPixel(
        mask,
        buf.width,
        buf.height,
        pt.x,
        pt.y,
        activePixelTool === 'mask-brush' ? 1 : 0,
        brushSize,
        mirrorX,
      );
      setMaskedPixelCount(countMaskedPixels(mask));
      setInpaintError(null);
      setInpaintStatus(null);
      redrawMaskOverlay(mask, buf.width, buf.height);
      return;
    }

    strokeSnapshotRef.current = new Uint8ClampedArray(buf.data);
    strokeDirtyRef.current = true;
    activeStrokeToolRef.current = activePixelTool;
    lastTexelRef.current = pt;
    const strokeColor =
      activePixelTool === 'eraser' ? ([0, 0, 0, 0] as const) : hexToRgbaColor(activeColorHex, 255);
    plotPixel(buf, pt.x, pt.y, {
      color: strokeColor,
      mirrorX,
      brushSize,
    });
    drawCanvasBuffer(processedCanvasRef.current, buf.data, buf.width, buf.height);
  };

  const handleCanvasSurfacePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (activePixelTool === null) {
      handlePivotSurfacePointerMove(e);
      return;
    }
    const buf = getWorkingProcessedBuffer();
    if (!buf) return;
    const pt = mapClientToTexel(
      e.clientX,
      e.clientY,
      e.currentTarget.getBoundingClientRect(),
      buf.width,
      buf.height,
    );
    setHoverTexel(pt);

    const strokeTool = activeStrokeToolRef.current;
    const prevPt = lastTexelRef.current;
    if (!strokeTool || !prevPt) return;

    if (strokeTool === 'mask-brush' || strokeTool === 'mask-eraser') {
      const mask = ensureInpaintMaskSized(buf.width, buf.height);
      paintMaskLine(
        mask,
        buf.width,
        buf.height,
        prevPt.x,
        prevPt.y,
        pt.x,
        pt.y,
        strokeTool === 'mask-brush' ? 1 : 0,
        brushSize,
        mirrorX,
      );
      lastTexelRef.current = pt;
      setMaskedPixelCount(countMaskedPixels(mask));
      redrawMaskOverlay(mask, buf.width, buf.height);
      return;
    }

    if (strokeTool === 'pencil' || strokeTool === 'eraser') {
      const strokeColor =
        strokeTool === 'eraser' ? ([0, 0, 0, 0] as const) : hexToRgbaColor(activeColorHex, 255);
      plotBresenhamLine(buf, prevPt.x, prevPt.y, pt.x, pt.y, {
        color: strokeColor,
        mirrorX,
        brushSize,
      });
      lastTexelRef.current = pt;
      drawCanvasBuffer(processedCanvasRef.current, buf.data, buf.width, buf.height);
    }
  };

  const handleCanvasSurfacePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (activePixelTool === null && !activeStrokeToolRef.current) {
      handlePivotSurfacePointerUp(e);
      return;
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore capture release errors on synthetic events
      }
    }

    const strokeTool = activeStrokeToolRef.current;
    activeStrokeToolRef.current = null;
    lastTexelRef.current = null;

    if (strokeTool && strokeDirtyRef.current && strokeSnapshotRef.current) {
      const snapshot = strokeSnapshotRef.current;
      strokeSnapshotRef.current = null;
      strokeDirtyRef.current = false;
      const buf = getWorkingProcessedBuffer();
      if (buf) {
        pixelUndoStackRef.current.pushBeforeEdit(snapshot);
        syncUndoState();
        const nextEdits = manualPixelEditCountRef.current + 1;
        manualPixelEditCountRef.current = nextEdits;
        setManualPixelEditCount(nextEdits);
        applyAndCommitProcessedBuffer(buf.data, buf.width, buf.height, {
          commitToDb: true,
          editCount: nextEdits,
        });
      }
    }
  };

  return {
    inpaintProviders,
    handleSelectPixelTool,
    handlePixelUndo,
    handlePixelRedo,
    handleClearInpaintMask,
    handleRunRegionInpaint,
    handleCanvasSurfacePointerDown,
    handleCanvasSurfacePointerMove,
    handleCanvasSurfacePointerUp,
  };
}
