import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { repository } from '../../db/database';
import { forkFromAncestor } from '../../domain/dag';
import type { HeroSheetPack } from '../../domain/heroSheet';
import type { PromptSheetLayout } from '../../domain/promptCompiler';
import type { SpriteNode } from '../../domain/schemas';
import { CanvasHistory } from '../../processing/history';
import type { NibgridAgentBridge } from '../../providers/antigravityProvider';
import type { BridgeCritiqueResponse } from '../../providers/bridgeContract';
import { useAppStore } from '../../store/useAppStore';
import { AnimationStudioModal } from './AnimationStudioModal';
import { CompareSplitModal } from './CompareSplitModal';
import { DagTreeDock } from './DagTreeDock';
import { GenerationInspector } from './GenerationInspector';
import {
  attachStudioShortcuts,
  createBlankWhiteRgba,
  decodeBlobToRgba,
  interpolateLine,
  paintDiskOnMask,
  paintDiskOnRgba,
  type StudioTool,
  type ViewportBackdrop,
} from './spriteStudioCanvasHelpers';
import { runStudioGenerateAction } from './spriteStudioGenerateActions';
import {
  buildAgentBridgeForProject,
  runImportAgentSpriteAction,
  runLockHeroSheetAction,
  runStudioInpaintAction,
  runToggleAutoPolishAction,
} from './spriteStudioInpaintActions';
import {
  SpriteStudioLeftToolsPane,
  SpriteStudioViewportPane,
  StudioErrorBanner,
  StudioTopBar,
} from './SpriteStudioPanels';
import {
  buildSpriteStudioBriefHelper,
  downloadAgentSketchPngHelper,
  loadGoldenReferencePayloadsHelper,
  persistRootSketchNodeHelper,
  registerWindowAgentBridge,
  runAutoAssembleActiveSpriteAction,
  runDeleteLeafNodeAction,
  runToggleNormalizeAction,
  runUploadSketchAction,
} from './spriteStudioSketchActions';

export type { StudioTool, ViewportBackdrop };

export function SpriteStudio() {
  const {
    activeProject,
    spriteNodes,
    providers,
    selectedProviderId,
    setSelectedProviderId,
    routingTable,
    providerAvailability,
    setLastRoutingNotice,
    checkAndReserveBudget,
    recordCostLedgerEntry,
    studioAdherence: adherence,
    setStudioAdherence: setAdherence,
    studioVariantCount: variantCount,
    setStudioVariantCount: setVariantCount,
    refreshSpriteNodes,
    refreshEntities,
    refreshAudioAssets,
    navigate,
  } = useAppStore();

  const targetWidth = activeProject?.artBible.targetWidth ?? 128;
  const targetHeight = activeProject?.artBible.targetHeight ?? 128;

  const [tool, setTool] = useState<StudioTool>('sketch-pen');
  const [brushSize, setBrushSize] = useState(4);
  const [zoomPercent, setZoomPercent] = useState(300);
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [showPixelGrid, setShowPixelGrid] = useState(true);
  const [backdrop, setBackdrop] = useState<ViewportBackdrop>('checkerboard');
  const [showMask, setShowMask] = useState(true);
  const [isNormalized, setIsNormalized] = useState(false);
  const [isNormalizing, setIsNormalizing] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [maskPixelCount, setMaskPixelCount] = useState(0);
  const [activeNodeId, setActiveNodeId] = useState<string | null>(null);
  const [forkParentId, setForkParentId] = useState<string | null>(null);
  const [promptDelta, setPromptDelta] = useState('');
  const [sheetMode, setSheetMode] = useState<PromptSheetLayout>('single');
  const [seed, setSeed] = useState(1024);
  const [isGenerating, setIsGenerating] = useState(false);
  const [autoAssembling, setAutoAssembling] = useState(false);
  const [compareNodes, setCompareNodes] = useState<{ leftId: string; rightId: string } | null>(
    null,
  );
  const [animationStudioOpen, setAnimationStudioOpen] = useState(false);
  const [bridgeCritique, setBridgeCritique] = useState<BridgeCritiqueResponse | null>(null);
  const [chainNotice, setChainNotice] = useState<string | null>(null);
  const [autoPolishEnabled, setAutoPolishEnabled] = useState(false);
  const [polishSummary, setPolishSummary] = useState<string | null>(null);
  const [heroSheets, setHeroSheets] = useState<HeroSheetPack[]>([]);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [providerError, setProviderError] = useState<{
    message: string;
    remediation?: string;
  } | null>(null);

  const generationAbortRef = useRef<AbortController | null>(null);
  const pendingSketchUploadRef = useRef<Promise<SpriteNode | null> | null>(null);

  useEffect(() => {
    const projectId = activeProject?.id;
    if (!projectId) {
      setHeroSheets([]);
      return;
    }
    let cancelled = false;
    void repository.listHeroSheets(projectId).then((sheets) => {
      if (!cancelled) {
        setHeroSheets(sheets);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeProject?.id]);

  const activeHeroSheet = heroSheets.find((s) => s.locked) ?? heroSheets[0] ?? null;

  useEffect(() => {
    const abortRef = generationAbortRef;
    return () => {
      abortRef.current?.abort();
    };
  }, [activeProject?.id]);

  const sketchCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const sketchBufferRef = useRef<Uint8ClampedArray>(
    createBlankWhiteRgba(targetWidth, targetHeight),
  );
  const maskBufferRef = useRef<Uint8Array>(new Uint8Array(targetWidth * targetHeight));
  const historyRef = useRef<CanvasHistory>(new CanvasHistory(sketchBufferRef.current, 20));
  const rawSourceRef = useRef<{
    rgba: Uint8ClampedArray;
    width: number;
    height: number;
  } | null>(null);
  const preNormalizeCanvasRef = useRef<Uint8ClampedArray | null>(null);
  const lastLoadedNodeIdRef = useRef<string | null>(null);

  const drawingRef = useRef<{
    active: boolean;
    lastX: number;
    lastY: number;
    panStartClientX: number;
    panStartClientY: number;
    panStartOffsetX: number;
    panStartOffsetY: number;
  }>({
    active: false,
    lastX: 0,
    lastY: 0,
    panStartClientX: 0,
    panStartClientY: 0,
    panStartOffsetX: 0,
    panStartOffsetY: 0,
  });

  const syncHistoryFlags = useCallback(() => {
    setCanUndo(historyRef.current.canUndo());
    setCanRedo(historyRef.current.canRedo());
  }, []);

  const renderSketchCanvas = useCallback(() => {
    const canvas = sketchCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = activeProject?.artBible.artMode === 'hd-2d';
    const buf = sketchBufferRef.current;
    if (buf.length !== targetWidth * targetHeight * 4) return;
    const imageData = new ImageData(new Uint8ClampedArray(buf), targetWidth, targetHeight);
    ctx.putImageData(imageData, 0, 0);
  }, [targetWidth, targetHeight, activeProject?.artBible.artMode]);

  const renderMaskCanvas = useCallback(() => {
    const canvas = maskCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = activeProject?.artBible.artMode === 'hd-2d';
    const mask = maskBufferRef.current;
    if (mask.length !== targetWidth * targetHeight) return;

    const rgba = new Uint8ClampedArray(targetWidth * targetHeight * 4);
    let count = 0;
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] === 1) {
        count++;
        const px = i * 4;
        rgba[px] = 239;
        rgba[px + 1] = 68;
        rgba[px + 2] = 68;
        rgba[px + 3] = 140;
      }
    }
    setMaskPixelCount(count);
    const imageData = new ImageData(rgba, targetWidth, targetHeight);
    ctx.putImageData(imageData, 0, 0);
  }, [targetWidth, targetHeight, activeProject?.artBible.artMode]);

  useEffect(() => {
    const blank = createBlankWhiteRgba(targetWidth, targetHeight);
    sketchBufferRef.current = blank;
    maskBufferRef.current = new Uint8Array(targetWidth * targetHeight);
    historyRef.current = new CanvasHistory(blank, 20);
    rawSourceRef.current = null;
    preNormalizeCanvasRef.current = null;
    lastLoadedNodeIdRef.current = null;
    setActiveNodeId(null);
    setForkParentId(null);
    setCompareNodes(null);
    setAnimationStudioOpen(false);
    setIsNormalized(false);
    syncHistoryFlags();
    renderSketchCanvas();
    renderMaskCanvas();
  }, [
    activeProject?.id,
    targetWidth,
    targetHeight,
    renderSketchCanvas,
    renderMaskCanvas,
    syncHistoryFlags,
  ]);

  useEffect(() => {
    if (!activeProject || spriteNodes.length === 0) return;
    if (
      activeNodeId &&
      lastLoadedNodeIdRef.current === activeNodeId &&
      !spriteNodes.some((n) => n.id === activeNodeId)
    ) {
      return;
    }
    const targetNode =
      (activeNodeId ? spriteNodes.find((n) => n.id === activeNodeId) : undefined) ??
      spriteNodes[spriteNodes.length - 1];
    if (!targetNode || lastLoadedNodeIdRef.current === targetNode.id) return;

    let cancelled = false;
    void repository.getBlob(targetNode.imageBlobId).then(async (blobRecord) => {
      if (cancelled || !blobRecord) return;
      const decoded = await decodeBlobToRgba(
        blobRecord.bytes,
        targetWidth,
        targetHeight,
        'stretch',
      );
      if (cancelled) return;
      lastLoadedNodeIdRef.current = targetNode.id;
      sketchBufferRef.current = decoded.rgba;
      historyRef.current.reset(decoded.rgba);
      setActiveNodeId(targetNode.id);
      setForkParentId((prev) => prev ?? targetNode.id);
      syncHistoryFlags();
      renderSketchCanvas();
    });
    return () => {
      cancelled = true;
    };
  }, [
    activeProject,
    spriteNodes,
    activeNodeId,
    targetWidth,
    targetHeight,
    renderSketchCanvas,
    syncHistoryFlags,
  ]);

  const persistRootSketchNode = useCallback(
    async (rgba: Uint8ClampedArray, label: string) =>
      persistRootSketchNodeHelper({
        rgba,
        label,
        activeProject,
        targetWidth,
        targetHeight,
        lastLoadedNodeIdRef,
        setActiveNodeId,
        setForkParentId,
        refreshSpriteNodes,
      }),
    [activeProject, targetWidth, targetHeight, refreshSpriteNodes],
  );

  const clientToCanvasCoords = (clientX: number, clientY: number): { x: number; y: number } => {
    const stage = stageRef.current;
    if (!stage) return { x: 0, y: 0 };
    const rect = stage.getBoundingClientRect();
    const normX = (clientX - rect.left) / Math.max(1, rect.width);
    const normY = (clientY - rect.top) / Math.max(1, rect.height);
    return {
      x: Math.max(0, Math.min(targetWidth - 1, Math.floor(normX * targetWidth))),
      y: Math.max(0, Math.min(targetHeight - 1, Math.floor(normY * targetHeight))),
    };
  };

  const applyStrokeSegment = (x0: number, y0: number, x1: number, y1: number) => {
    const radius = Math.max(0.5, brushSize / 2);
    if (tool === 'sketch-pen' || tool === 'sketch-eraser') {
      const colorVal = tool === 'sketch-pen' ? 0 : 255;
      interpolateLine(x0, y0, x1, y1, (x, y) =>
        paintDiskOnRgba(sketchBufferRef.current, targetWidth, targetHeight, x, y, radius, colorVal),
      );
      renderSketchCanvas();
    } else if (tool === 'mask-brush' || tool === 'mask-eraser') {
      const maskVal: 0 | 1 = tool === 'mask-brush' ? 1 : 0;
      interpolateLine(x0, y0, x1, y1, (x, y) =>
        paintDiskOnMask(maskBufferRef.current, targetWidth, targetHeight, x, y, radius, maskVal),
      );
      renderMaskCanvas();
    }
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);

    if (tool === 'pan' || event.button === 1 || event.shiftKey) {
      drawingRef.current = {
        ...drawingRef.current,
        active: true,
        panStartClientX: event.clientX,
        panStartClientY: event.clientY,
        panStartOffsetX: panOffset.x,
        panStartOffsetY: panOffset.y,
      };
      return;
    }

    const { x, y } = clientToCanvasCoords(event.clientX, event.clientY);
    drawingRef.current = {
      ...drawingRef.current,
      active: true,
      lastX: x,
      lastY: y,
    };
    applyStrokeSegment(x, y, x, y);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drawingRef.current.active) return;

    if (tool === 'pan' || event.shiftKey) {
      const dx = event.clientX - drawingRef.current.panStartClientX;
      const dy = event.clientY - drawingRef.current.panStartClientY;
      setPanOffset({
        x: drawingRef.current.panStartOffsetX + dx,
        y: drawingRef.current.panStartOffsetY + dy,
      });
      return;
    }

    const { x, y } = clientToCanvasCoords(event.clientX, event.clientY);
    applyStrokeSegment(drawingRef.current.lastX, drawingRef.current.lastY, x, y);
    drawingRef.current.lastX = x;
    drawingRef.current.lastY = y;
  };

  const handlePointerUp = async () => {
    if (!drawingRef.current.active) return;
    drawingRef.current.active = false;

    if (tool === 'sketch-pen' || tool === 'sketch-eraser') {
      historyRef.current.push(sketchBufferRef.current);
      rawSourceRef.current = {
        rgba: new Uint8ClampedArray(sketchBufferRef.current),
        width: targetWidth,
        height: targetHeight,
      };
      setIsNormalized(false);
      syncHistoryFlags();
      await persistRootSketchNode(sketchBufferRef.current, 'hand-drawn sketch');
    }
  };

  const handleUndo = useCallback(() => {
    const prev = historyRef.current.undo();
    if (!prev) return;
    sketchBufferRef.current = prev;
    syncHistoryFlags();
    renderSketchCanvas();
  }, [renderSketchCanvas, syncHistoryFlags]);

  const handleRedo = useCallback(() => {
    const next = historyRef.current.redo();
    if (!next) return;
    sketchBufferRef.current = next;
    syncHistoryFlags();
    renderSketchCanvas();
  }, [renderSketchCanvas, syncHistoryFlags]);

  const toolBeforeSpaceRef = useRef<StudioTool | null>(null);
  const currentToolRef = useRef(tool);
  currentToolRef.current = tool;

  useEffect(
    () =>
      attachStudioShortcuts({
        currentToolRef,
        toolBeforeSpaceRef,
        onUndo: handleUndo,
        onRedo: handleRedo,
        onSetTool: setTool,
        onToggleGrid: () => setShowPixelGrid((prev) => !prev),
      }),
    [handleUndo, handleRedo],
  );

  const handleClearSketch = async () => {
    const blank = createBlankWhiteRgba(targetWidth, targetHeight);
    sketchBufferRef.current = blank;
    rawSourceRef.current = null;
    preNormalizeCanvasRef.current = null;
    setIsNormalized(false);
    historyRef.current.push(blank);
    syncHistoryFlags();
    renderSketchCanvas();
    await persistRootSketchNode(blank, 'blank canvas');
  };

  const handleClearMask = () => {
    maskBufferRef.current = new Uint8Array(targetWidth * targetHeight);
    renderMaskCanvas();
  };

  const handleUploadSketch = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await runUploadSketchAction({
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
    });
  };

  const handleToggleNormalize = async () => {
    await runToggleNormalizeAction({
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
    });
  };

  const activeViewportNode =
    (activeNodeId ? spriteNodes.find((n) => n.id === activeNodeId) : undefined) ??
    spriteNodes[spriteNodes.length - 1] ??
    null;

  const activeParentNode =
    (forkParentId ? spriteNodes.find((n) => n.id === forkParentId) : undefined) ??
    activeViewportNode;

  const handleSelectNode = (nodeId: string) => {
    setActiveNodeId(nodeId);
    setForkParentId(nodeId);
  };

  const handleForkNode = (nodeId: string) => {
    try {
      const ancestor = forkFromAncestor(spriteNodes, nodeId);
      setForkParentId(ancestor.id);
      setStatusMessage(
        `Fork parent set to ${ancestor.kind} (seed #${ancestor.generationMeta.seed}).`,
      );
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'Failed to fork node.');
    }
  };

  const handleCompareNode = (nodeId: string) => {
    if (spriteNodes.length < 2) return;
    const clicked =
      spriteNodes.find((n) => n.id === nodeId) ?? spriteNodes[spriteNodes.length - 1]!;
    const fallbackLeft =
      spriteNodes.find((n) => n.id === clicked.parentId) ??
      spriteNodes.find((n) => n.id !== clicked.id) ??
      clicked;
    setCompareNodes({ leftId: fallbackLeft.id, rightId: clicked.id });
  };

  const handleDeleteLeafNode = async (nodeId: string) => {
    await runDeleteLeafNodeAction({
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
    });
  };

  const loadGoldenReferencePayloads = useCallback(
    async () => loadGoldenReferencePayloadsHelper(activeProject, spriteNodes),
    [activeProject, spriteNodes],
  );

  const handleToggleAutoPolish = async (enabled: boolean) => {
    await runToggleAutoPolishAction({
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
    });
  };

  const handleGenerate = async () => {
    await runStudioGenerateAction({
      activeProject,
      isGenerating,
      providers,
      routingTable,
      providerAvailability,
      selectedProviderId,
      adherence,
      promptDelta,
      sheetMode,
      targetWidth,
      targetHeight,
      seed,
      variantCount,
      forkParentId,
      activeNodeId,
      activeViewportNode,
      activeHeroSheet,
      autoPolishEnabled,
      pendingSketchUploadRef,
      generationAbortRef,
      sketchBufferRef,
      lastLoadedNodeIdRef,
      historyRef,
      persistRootSketchNode,
      loadGoldenReferencePayloads,
      setLastRoutingNotice,
      checkAndReserveBudget,
      recordCostLedgerEntry,
      setIsGenerating,
      setProviderError,
      setStatusMessage,
      setChainNotice,
      setBridgeCritique,
      setPolishSummary,
      syncHistoryFlags,
      renderSketchCanvas,
      setActiveNodeId,
      setForkParentId,
      refreshSpriteNodes,
    });
  };

  const handleLockHeroSheet = async () => {
    await runLockHeroSheetAction({
      activeProject,
      activeViewportNode,
      activeHeroSheet,
      heroSheets,
      setHeroSheets,
      setStatusMessage,
    });
  };

  const handleUnlockHeroSheet = async () => {
    if (!activeHeroSheet) return;
    await repository.deleteHeroSheet(activeHeroSheet.id);
    setHeroSheets((prev) => prev.filter((h) => h.id !== activeHeroSheet.id));
    setStatusMessage('Unlocked Hero Sheet reference.');
  };

  const handleChangeConsistencyThreshold = async (threshold: number) => {
    if (!activeHeroSheet) return;
    const updated = await repository.saveHeroSheet({
      ...activeHeroSheet,
      consistencyThreshold: threshold,
      updatedAt: new Date().toISOString(),
    });
    setHeroSheets((prev) => prev.map((h) => (h.id === updated.id ? updated : h)));
  };

  const handleInpaint = async () => {
    await runStudioInpaintAction({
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
    });
  };

  const getAgentBriefText = useCallback(
    () =>
      buildSpriteStudioBriefHelper({
        activeProject,
        maskPixelCount,
        activeViewportNode,
        adherence,
        promptDelta,
        sheetMode,
        seed,
      }),
    [activeProject, maskPixelCount, activeViewportNode, adherence, promptDelta, sheetMode, seed],
  );

  const handleCopyAgentBrief = async () => {
    const brief = getAgentBriefText();
    if (!brief) return;
    try {
      await navigator.clipboard.writeText(brief);
      setStatusMessage('Copied Antigravity Agent prompt brief & constraints to clipboard.');
    } catch {
      setStatusMessage('Prompt brief ready (clipboard unavailable in headless context).');
    }
  };

  const handleDownloadSketchForAgent = () => {
    const filename = downloadAgentSketchPngHelper({
      activeProject,
      rgba: sketchBufferRef.current,
      targetWidth,
      targetHeight,
    });
    if (filename) {
      setStatusMessage(`Downloaded sketch PNG "${filename}" for Antigravity Agent.`);
    }
  };

  const handleImportAgentSprite = useCallback(
    async (file: Blob, customPromptDelta?: string): Promise<string> =>
      runImportAgentSpriteAction({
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
      }),
    [
      activeProject,
      providers,
      selectedProviderId,
      spriteNodes,
      activeParentNode,
      activeViewportNode,
      maskPixelCount,
      persistRootSketchNode,
      targetWidth,
      targetHeight,
      promptDelta,
      adherence,
      seed,
      renderMaskCanvas,
      syncHistoryFlags,
      renderSketchCanvas,
      refreshSpriteNodes,
      sheetMode,
    ],
  );

  const agentBridgeRef = useRef<NibgridAgentBridge | null>(null);
  agentBridgeRef.current = activeProject
    ? buildAgentBridgeForProject({
        activeProject,
        targetWidth,
        targetHeight,
        spriteNodes,
        activeViewportNode,
        selectedProviderId,
        getBriefText: getAgentBriefText,
        onImportAgentSprite: handleImportAgentSprite,
      })
    : null;

  useEffect(() => registerWindowAgentBridge(agentBridgeRef), []);

  if (!activeProject) {
    return null;
  }

  const isPixelArt = activeProject.artBible.artMode === 'pixel-art';
  const canvasImageRendering = isPixelArt ? 'pixelated' : 'auto';
  const scale = zoomPercent / 100;
  const displayWidth = Math.round(targetWidth * scale);
  const displayHeight = Math.round(targetHeight * scale);
  const backdropClass =
    backdrop === 'checkerboard'
      ? 'bg-checkerboard'
      : backdrop === 'dark'
        ? 'bg-slate-950'
        : 'bg-slate-100';

  const handleAutoAssembleActiveSprite = async () => {
    await runAutoAssembleActiveSpriteAction({
      activeProject,
      activeViewportNode,
      autoAssembling,
      setAutoAssembling,
      setProviderError,
      setStatusMessage,
      refreshSpriteNodes,
      refreshEntities,
      refreshAudioAssets,
    });
  };

  return (
    <div data-testid="sprite-studio" className="flex flex-1 flex-col overflow-hidden">
      <StudioTopBar
        project={activeProject}
        targetWidth={targetWidth}
        targetHeight={targetHeight}
        statusMessage={statusMessage}
        activeViewportNode={activeViewportNode}
        autoAssembling={autoAssembling}
        onAutoAssemble={handleAutoAssembleActiveSprite}
        onOpenPostProcess={(nodeId) =>
          void navigate({ screen: 'inspector', projectId: activeProject.id, nodeId })
        }
        onOpenBible={() => void navigate({ screen: 'bible', projectId: activeProject.id })}
      />

      <StudioErrorBanner providerError={providerError} onDismiss={() => setProviderError(null)} />

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[240px_1fr_340px]">
        <SpriteStudioLeftToolsPane
          isNormalized={isNormalized}
          isNormalizing={isNormalizing}
          tool={tool}
          brushSize={brushSize}
          canUndo={canUndo}
          canRedo={canRedo}
          maskPixelCount={maskPixelCount}
          showMask={showMask}
          onUploadSketch={handleUploadSketch}
          onToggleNormalize={handleToggleNormalize}
          onSelectTool={setTool}
          onChangeBrushSize={setBrushSize}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onClearSketch={handleClearSketch}
          onToggleMaskVisibility={() => setShowMask((prev) => !prev)}
          onClearMask={handleClearMask}
        />

        <SpriteStudioViewportPane
          zoomPercent={zoomPercent}
          showPixelGrid={showPixelGrid}
          backdrop={backdrop}
          backdropClass={backdropClass}
          displayWidth={displayWidth}
          displayHeight={displayHeight}
          panOffset={panOffset}
          targetWidth={targetWidth}
          targetHeight={targetHeight}
          showMask={showMask}
          scale={scale}
          canvasImageRendering={canvasImageRendering}
          stageRef={stageRef}
          sketchCanvasRef={sketchCanvasRef}
          maskCanvasRef={maskCanvasRef}
          onZoomOut={() => setZoomPercent((z) => Math.max(50, z - 50))}
          onZoomIn={() => setZoomPercent((z) => Math.min(800, z + 50))}
          onResetView={() => {
            setZoomPercent(300);
            setPanOffset({ x: 0, y: 0 });
          }}
          onToggleGrid={() => setShowPixelGrid((g) => !g)}
          onSelectBackdrop={setBackdrop}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={() => void handlePointerUp()}
          onPointerCancel={() => {
            drawingRef.current.active = false;
          }}
        />

        <GenerationInspector
          artBible={activeProject.artBible}
          providers={providers}
          selectedProviderId={selectedProviderId}
          onSelectProvider={setSelectedProviderId}
          adherence={adherence}
          onChangeAdherence={setAdherence}
          promptDelta={promptDelta}
          onChangePromptDelta={setPromptDelta}
          sheetMode={sheetMode}
          onChangeSheetMode={setSheetMode}
          seed={seed}
          onChangeSeed={setSeed}
          variantCount={variantCount}
          onChangeVariantCount={setVariantCount}
          activeParentNode={activeParentNode}
          activeViewportNode={activeViewportNode}
          maskPixelCount={maskPixelCount}
          isGenerating={isGenerating}
          onGenerate={() => void handleGenerate()}
          onInpaint={() => void handleInpaint()}
          onCancel={() => generationAbortRef.current?.abort()}
          onCopyAgentBrief={() => void handleCopyAgentBrief()}
          onDownloadSketchForAgent={handleDownloadSketchForAgent}
          onImportAgentSpriteFile={(file) => void handleImportAgentSprite(file)}
          bridgeCritique={bridgeCritique}
          chainNotice={chainNotice}
          onApplySuggestedDelta={(delta) => setPromptDelta(delta)}
          autoPolishEnabled={autoPolishEnabled}
          onToggleAutoPolish={(enabled) => void handleToggleAutoPolish(enabled)}
          polishSummary={polishSummary}
          activeHeroSheet={activeHeroSheet}
          canLockHeroSheet={Boolean(activeViewportNode)}
          onLockHeroSheet={() => void handleLockHeroSheet()}
          onUnlockHeroSheet={() => void handleUnlockHeroSheet()}
          onChangeConsistencyThreshold={(t) => void handleChangeConsistencyThreshold(t)}
        />
      </div>

      <DagTreeDock
        nodes={spriteNodes}
        artMode={activeProject.artBible.artMode}
        activeNodeId={activeViewportNode?.id ?? null}
        forkParentId={activeParentNode?.id ?? null}
        onSelectNode={handleSelectNode}
        onForkNode={handleForkNode}
        onCompareNode={handleCompareNode}
        onOpenInspector={(targetNodeId) =>
          void navigate({
            screen: 'inspector',
            projectId: activeProject.id,
            nodeId: targetNodeId,
          })
        }
        onOpenSandbox={(targetNodeId) =>
          void navigate({
            screen: 'inspector',
            projectId: activeProject.id,
            nodeId: targetNodeId,
            initialTab: 'sandbox',
          })
        }
        onOpenAnimationStudio={() => setAnimationStudioOpen(true)}
        onDeleteLeafNode={(id) => void handleDeleteLeafNode(id)}
      />

      {compareNodes && (
        <CompareSplitModal
          nodes={spriteNodes}
          artMode={activeProject.artBible.artMode}
          initialLeftId={compareNodes.leftId}
          initialRightId={compareNodes.rightId}
          onClose={() => setCompareNodes(null)}
        />
      )}

      {animationStudioOpen && (
        <AnimationStudioModal
          nodes={spriteNodes}
          artBible={activeProject.artBible}
          projectName={activeProject.name}
          onClose={() => setAnimationStudioOpen(false)}
        />
      )}
    </div>
  );
}
