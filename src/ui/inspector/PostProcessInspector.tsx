import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  createDefaultAutoTileConfig,
  createDefaultBitmapFontConfig,
  createDefaultNineSliceConfig,
  createDefaultNormalMapConfig,
  createDefaultParallaxSceneConfig,
  createDefaultPoseClip,
  createDefaultPostProcessConfig,
  createDefaultPuppetAnimConfig,
  createDefaultSeamlessTileConfig,
  createDefaultShaderConfig,
  createDefaultUiKitConfig,
  createDefaultVfxFlipbookConfig,
  type AssetClass,
  type AutoTileConfig,
  type BitmapFontConfig,
  type CollisionLayerShape,
  type InpaintHistoryEntry,
  type NineSliceConfig,
  type NormalMapConfig,
  type ParallaxSceneConfig,
  type PoseClipDefinitionSchemaType,
  type PostProcessConfig,
  type PuppetAnimConfig,
  type SeamlessTileConfig,
  type ShaderConfig,
  type SocketDefinition,
  type SpriteNode,
  type UiKitStyleConfigSchemaType,
  type VfxFlipbookConfig,
} from '../../domain/schemas';
import { supportsFileSystemAccess } from '../../export/fsAccess';
import { computePivotPx } from '../../export/recipeBuilder';
import { toAssetSlug } from '../../export/zipPackager';
import type { DetectedGrid } from '../../processing/demixel';
import { maskToOverlayRgba } from '../../processing/inpaintMask';
import type { PaletteVariant } from '../../processing/paletteLut';
import {
  PixelUndoStack,
  type PixelBrushSize,
  type PixelTool,
} from '../../processing/pixelEditorCore';
import { encodeRgbaToPngBytes } from '../../processing/png';
import type { RgbaBuffer } from '../../processing/types';
import { AUTO_ROUTE_PROVIDER_ID } from '../../providers/taskRouter';
import { useUxModeStore } from '../../state/uxModeStore';
import { useAppStore, type InspectorTab } from '../../store/useAppStore';
import { createMonotonicRequestGuard } from '../../workers/postprocessClient';
import { LightingBakerPanel } from '../lighting/LightingBakerPanel';
import { PipBiomePreview } from './PipBiomePreview';
import { PostProcessCleanupAside, PostProcessExportBar } from './PostProcessCleanupAside';
import { PostProcessCleanupStage } from './PostProcessCleanupStage';
import { PostProcessHeaderBar } from './PostProcessHeaderBar';
import { renderPostProcessWorkshopTab } from './PostProcessWorkshopTabs';
import {
  buildInspectorRecipeAndSlugHelper,
  exportInspectorBundleToFolder,
  paletteVariantsFromNode,
  triggerInspectorPngDownload,
  triggerInspectorZipDownload,
  type DecodedImage,
  type InspectorBackdrop,
  type ProcessedArtifactCache,
} from './postProcessHelpers';
import { useInspectorPipeline } from './useInspectorPipeline';
import { useInspectorPixelTools } from './useInspectorPixelTools';
import { useInspectorSaveHandlers } from './useInspectorSaveHandlers';
import {
  CREATOR_ESSENTIAL_INSPECTOR_TABS,
  SPECIALIST_WORKSHOP_TABS,
  inferAssetClass,
  resolveInspectorTabs,
} from './workspaceTabs';

export type { InspectorBackdrop };

export function PostProcessInspector({
  nodeId,
  initialTab,
  initialPixelTool,
}: {
  nodeId: string;
  initialTab?: InspectorTab;
  initialPixelTool?: PixelTool;
}) {
  const {
    activeProject,
    spriteNodes,
    providers,
    routingTable,
    providerAvailability,
    selectedProviderId: storeSelectedProviderId,
    setLastRoutingNotice,
    checkAndReserveBudget,
    recordCostLedgerEntry,
    refreshSpriteNodes,
    navigate,
    lightingBakerOpen,
    setLightingBakerOpen,
  } = useAppStore();

  const targetNode: SpriteNode | undefined =
    spriteNodes.find((n) => n.id === nodeId) ?? spriteNodes[spriteNodes.length - 1];

  const [config, setConfig] = useState<PostProcessConfig>(
    () =>
      targetNode?.postProcessConfig ??
      createDefaultPostProcessConfig(
        activeProject?.artBible.targetWidth ?? 64,
        activeProject?.artBible.targetHeight ?? 64,
      ),
  );
  const [rawSize, setRawSize] = useState({ width: 128, height: 128 });
  const [rawLoadRev, setRawLoadRev] = useState(0);
  const [processedSize, setProcessedSize] = useState({ width: 128, height: 128 });
  const [splitPercent, setSplitPercent] = useState(50);
  const [wipeEnabled, setWipeEnabled] = useState(true);
  const [zoomPercent, setZoomPercent] = useState(300);
  const [showPixelGrid, setShowPixelGrid] = useState(true);
  const [drawerCollapsed, setDrawerCollapsed] = useState(false);
  const [backdrop, setBackdrop] = useState<InspectorBackdrop>('checkerboard');
  const [isProcessing, setIsProcessing] = useState(false);
  const [processedReady, setProcessedReady] = useState(false);
  const [aiProgress, setAiProgress] = useState<{ phase: string; progress: number } | null>(null);
  const [workerError, setWorkerError] = useState<string | null>(null);
  const [pivotPlaceMode, setPivotPlaceMode] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>(
    () =>
      initialTab ?? (targetNode?.turnaroundMeta?.isTurnaroundSheet ? 'turnaround' : 'postprocess'),
  );
  useEffect(() => {
    if (initialTab) {
      setInspectorTab(initialTab);
    }
  }, [initialTab]);
  const uxMode = useUxModeStore((s) => s.mode);
  const setUxMode = useUxModeStore((s) => s.setMode);
  const [assetClass, setAssetClass] = useState<AssetClass>(() => inferAssetClass(targetNode));
  const [overflowOpen, setOverflowOpen] = useState(false);
  const overflowMenuRef = useRef<HTMLDivElement | null>(null);
  const [rawSheetBuffer, setRawSheetBuffer] = useState<RgbaBuffer | null>(null);
  const [normalConfig, setNormalConfig] = useState<NormalMapConfig>(() =>
    createDefaultNormalMapConfig(),
  );
  const [puppetConfig, setPuppetConfig] = useState<PuppetAnimConfig>(
    () => targetNode?.puppetAnim ?? createDefaultPuppetAnimConfig(),
  );
  const [seamlessConfig, setSeamlessConfig] = useState<SeamlessTileConfig>(
    () => targetNode?.seamlessTile ?? createDefaultSeamlessTileConfig(),
  );
  const [nineSliceConfig, setNineSliceConfig] = useState<NineSliceConfig>(
    () => targetNode?.nineSlice ?? createDefaultNineSliceConfig(),
  );
  const [autoTileConfig, setAutoTileConfig] = useState<AutoTileConfig>(
    () => targetNode?.autoTile ?? createDefaultAutoTileConfig(),
  );
  const [lutVariants, setLutVariants] = useState<PaletteVariant[]>(() =>
    paletteVariantsFromNode(targetNode),
  );
  const [collisionShapes, setCollisionShapes] = useState<CollisionLayerShape[]>(
    () => targetNode?.collisionShapes ?? [],
  );
  const [sockets, setSockets] = useState<SocketDefinition[]>(() => targetNode?.sockets ?? []);
  const [vfxFlipbookConfig, setVfxFlipbookConfig] = useState<VfxFlipbookConfig>(
    () => targetNode?.vfxFlipbook ?? createDefaultVfxFlipbookConfig(),
  );
  const [parallaxSceneConfig, setParallaxSceneConfig] = useState<ParallaxSceneConfig>(
    () => targetNode?.parallaxScene ?? createDefaultParallaxSceneConfig(),
  );
  const [bitmapFontConfig, setBitmapFontConfig] = useState<BitmapFontConfig>(
    () => targetNode?.bitmapFont ?? createDefaultBitmapFontConfig(),
  );
  const [shaderConfig, setShaderConfig] = useState<ShaderConfig>(
    () => targetNode?.shaderConfig ?? createDefaultShaderConfig(),
  );
  const [uiKitConfig, setUiKitConfig] = useState<UiKitStyleConfigSchemaType>(
    () =>
      targetNode?.uiKitConfig ?? createDefaultUiKitConfig(activeProject?.artBible.palette ?? []),
  );
  const [poseClip, setPoseClip] = useState<PoseClipDefinitionSchemaType>(
    () => targetNode?.poseClip ?? createDefaultPoseClip(),
  );
  const [activeSpriteBuffer, setActiveSpriteBuffer] = useState<RgbaBuffer | null>(null);
  const bakedNormalRef = useRef<{ buffer: RgbaBuffer; key: string } | null>(null);
  const [foundryStats, setFoundryStats] = useState<{
    detectedGrid?: DetectedGrid;
    orphanStats?: { removedIslands: number; cleanedSpecks: number };
  }>({});

  const [activePixelTool, setActivePixelTool] = useState<PixelTool | null>(
    () => initialPixelTool ?? null,
  );
  const [mirrorX, setMirrorX] = useState(false);
  const [brushSize, setBrushSize] = useState<PixelBrushSize>(1);
  const [activeColorHex, setActiveColorHex] = useState<string>(
    () => activeProject?.artBible.palette[0] ?? '#FFCD75',
  );
  const [freeColorUnlocked, setFreeColorUnlocked] = useState(false);
  const pixelUndoStackRef = useRef(new PixelUndoStack(50));
  const [undoState, setUndoState] = useState({ canUndo: false, canRedo: false });
  const inpaintMaskRef = useRef<Uint8Array>(new Uint8Array(0));
  const [maskedPixelCount, setMaskedPixelCount] = useState(0);
  const maskOverlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoverTexel, setHoverTexel] = useState<{ x: number; y: number } | null>(null);
  const [inpaintPrompt, setInpaintPrompt] = useState('');
  const [inpaintProviderId, setInpaintProviderId] = useState<string>(() =>
    storeSelectedProviderId === AUTO_ROUTE_PROVIDER_ID ? AUTO_ROUTE_PROVIDER_ID : 'offline-mock',
  );
  useEffect(() => {
    if (storeSelectedProviderId === AUTO_ROUTE_PROVIDER_ID) {
      setInpaintProviderId(AUTO_ROUTE_PROVIDER_ID);
    }
  }, [storeSelectedProviderId]);
  const [inpaintSnapPalette, setInpaintSnapPalette] = useState(true);
  const [inpaintBusy, setInpaintBusy] = useState(false);
  const [inpaintStatus, setInpaintStatus] = useState<string | null>(null);
  const [inpaintError, setInpaintError] = useState<string | null>(null);
  const [manualPixelEditCount, setManualPixelEditCount] = useState<number>(
    () => targetNode?.manualPixelEditCount ?? 0,
  );
  const manualPixelEditCountRef = useRef<number>(targetNode?.manualPixelEditCount ?? 0);
  const [inpaintHistory, setInpaintHistory] = useState<InpaintHistoryEntry[]>(
    () => targetNode?.inpaintHistory ?? [],
  );
  const inpaintHistoryRef = useRef<InpaintHistoryEntry[]>(targetNode?.inpaintHistory ?? []);
  const preservedPipelineKeyRef = useRef<string | null>(null);
  const strokeSnapshotRef = useRef<Uint8ClampedArray | null>(null);
  const strokeDirtyRef = useRef(false);
  const lastTexelRef = useRef<{ x: number; y: number } | null>(null);
  const activeStrokeToolRef = useRef<PixelTool | null>(null);

  const rawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const processedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasWellRef = useRef<HTMLDivElement | null>(null);
  const draggingPivotRef = useRef(false);
  const requestGuardRef = useRef(createMonotonicRequestGuard());

  useEffect(() => {
    const guard = requestGuardRef.current;
    return () => {
      guard.invalidate();
    };
  }, []);

  const rawImageRef = useRef<DecodedImage | null>(null);
  const processedArtifactRef = useRef<ProcessedArtifactCache | null>(null);
  const latestNodeRef = useRef<SpriteNode | undefined>(targetNode);
  latestNodeRef.current = targetNode;
  const targetNodeId = targetNode?.id;
  const targetImageBlobId = targetNode?.imageBlobId;
  const activeProjectId = activeProject?.id;
  const latestProjectRef = useRef(activeProject);
  latestProjectRef.current = activeProject;

  const pipelineKey = useMemo(() => JSON.stringify({ ...config, pivotNorm: undefined }), [config]);
  const latestConfigRef = useRef(config);
  latestConfigRef.current = config;
  const latestPuppetRef = useRef(puppetConfig);
  latestPuppetRef.current = puppetConfig;
  const latestSeamlessRef = useRef(seamlessConfig);
  latestSeamlessRef.current = seamlessConfig;
  const latestNineSliceRef = useRef(nineSliceConfig);
  latestNineSliceRef.current = nineSliceConfig;
  const latestLutVariantsRef = useRef(lutVariants);
  latestLutVariantsRef.current = lutVariants;
  const latestCollisionShapesRef = useRef(collisionShapes);
  latestCollisionShapesRef.current = collisionShapes;
  const latestSocketsRef = useRef(sockets);
  latestSocketsRef.current = sockets;
  const latestAssetClassRef = useRef(assetClass);
  latestAssetClassRef.current = assetClass;
  const latestAutoTileRef = useRef(autoTileConfig);
  latestAutoTileRef.current = autoTileConfig;
  const latestVfxFlipbookRef = useRef(vfxFlipbookConfig);
  latestVfxFlipbookRef.current = vfxFlipbookConfig;
  const latestParallaxSceneRef = useRef(parallaxSceneConfig);
  latestParallaxSceneRef.current = parallaxSceneConfig;
  const latestBitmapFontRef = useRef(bitmapFontConfig);
  latestBitmapFontRef.current = bitmapFontConfig;
  const latestShaderConfigRef = useRef(shaderConfig);
  latestShaderConfigRef.current = shaderConfig;
  const latestUiKitRef = useRef(uiKitConfig);
  latestUiKitRef.current = uiKitConfig;
  const latestPoseClipRef = useRef(poseClip);
  latestPoseClipRef.current = poseClip;

  useEffect(() => {
    if (!overflowOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (overflowMenuRef.current && !overflowMenuRef.current.contains(e.target as Node)) {
        setOverflowOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOverflowOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [overflowOpen]);

  useEffect(() => {
    if (initialTab) {
      setInspectorTab(initialTab);
    } else if (latestNodeRef.current?.turnaroundMeta?.isTurnaroundSheet) {
      setInspectorTab('turnaround');
    }
    if (initialPixelTool !== undefined) {
      setActivePixelTool(initialPixelTool);
      setPivotPlaceMode(false);
    }
  }, [initialTab, initialPixelTool, targetNodeId]);

  useEffect(() => {
    const node = latestNodeRef.current;
    if (!targetNodeId || !node) return;
    setAssetClass(inferAssetClass(node));
    setAutoTileConfig(node.autoTile ?? createDefaultAutoTileConfig());
    setSockets(node.sockets ?? []);
    setVfxFlipbookConfig(node.vfxFlipbook ?? createDefaultVfxFlipbookConfig());
    setParallaxSceneConfig(node.parallaxScene ?? createDefaultParallaxSceneConfig());
    setBitmapFontConfig(node.bitmapFont ?? createDefaultBitmapFontConfig());
    setShaderConfig(node.shaderConfig ?? createDefaultShaderConfig());
    setUiKitConfig(
      node.uiKitConfig ??
        createDefaultUiKitConfig(latestProjectRef.current?.artBible.palette ?? []),
    );
    setPoseClip(node.poseClip ?? createDefaultPoseClip());
    pixelUndoStackRef.current.clear();
    setUndoState({ canUndo: false, canRedo: false });
    inpaintMaskRef.current = new Uint8Array(0);
    setMaskedPixelCount(0);
    setInpaintStatus(null);
    setInpaintError(null);
    const edits = node.manualPixelEditCount ?? 0;
    const history = node.inpaintHistory ?? [];
    manualPixelEditCountRef.current = edits;
    inpaintHistoryRef.current = history;
    setManualPixelEditCount(edits);
    setInpaintHistory(history);
  }, [targetNodeId]);

  useEffect(() => {
    const node = latestNodeRef.current;
    if (!node || node.assetClass) return;
    if (nineSliceConfig.enabled && latestAssetClassRef.current !== 'ui-panel') {
      setAssetClass('ui-panel');
    } else if (seamlessConfig.isSeamlessTile && latestAssetClassRef.current !== 'tile') {
      setAssetClass('tile');
    }
  }, [nineSliceConfig.enabled, seamlessConfig.isSeamlessTile]);

  useEffect(() => {
    const node = latestNodeRef.current;
    const project = latestProjectRef.current;
    if (!targetNodeId || !node || !project) return;
    setConfig(
      node.postProcessConfig ??
        createDefaultPostProcessConfig(project.artBible.targetWidth, project.artBible.targetHeight),
    );
    setPuppetConfig(node.puppetAnim ?? createDefaultPuppetAnimConfig());
    setSeamlessConfig(node.seamlessTile ?? createDefaultSeamlessTileConfig());
    setNineSliceConfig(node.nineSlice ?? createDefaultNineSliceConfig());
    setLutVariants(paletteVariantsFromNode(node));
    setCollisionShapes(node.collisionShapes ?? []);
  }, [targetNodeId, activeProjectId]);

  const { drawCanvasBuffer, applyAndCommitProcessedBuffer } = useInspectorPipeline({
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
  });

  const updatePivotFromClient = (el: HTMLElement, clientX: number, clientY: number) => {
    const rect = el.getBoundingClientRect();
    const normX = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const normY = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    const pxX = Math.round(normX * processedSize.width);
    const pxY = Math.round(normY * processedSize.height);
    setConfig((prev) => ({
      ...prev,
      pivotNorm: {
        x: Number((pxX / Math.max(1, processedSize.width)).toFixed(4)),
        y: Number((pxY / Math.max(1, processedSize.height)).toFixed(4)),
      },
    }));
  };

  const handlePivotSurfacePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pivotPlaceMode) return;
    e.preventDefault();
    draggingPivotRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointer events may lack active capture id
    }
    updatePivotFromClient(e.currentTarget, e.clientX, e.clientY);
  };

  const handlePivotSurfacePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingPivotRef.current || !pivotPlaceMode) return;
    updatePivotFromClient(e.currentTarget, e.clientX, e.clientY);
  };

  const handlePivotSurfacePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingPivotRef.current) return;
    draggingPivotRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const syncUndoState = useCallback(() => {
    setUndoState({
      canUndo: pixelUndoStackRef.current.canUndo,
      canRedo: pixelUndoStackRef.current.canRedo,
    });
  }, []);

  const redrawMaskOverlay = useCallback((mask: Uint8Array, width: number, height: number) => {
    const overlayCanvas = maskOverlayCanvasRef.current;
    if (!overlayCanvas) return;
    overlayCanvas.width = width;
    overlayCanvas.height = height;
    const ctx = overlayCanvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    if (mask.length !== width * height) return;
    const overlayBuf = maskToOverlayRgba(mask, width, height);
    ctx.putImageData(new ImageData(new Uint8ClampedArray(overlayBuf.data), width, height), 0, 0);
  }, []);

  const ensureInpaintMaskSized = useCallback((width: number, height: number): Uint8Array => {
    const needed = width * height;
    if (inpaintMaskRef.current.length !== needed) {
      inpaintMaskRef.current = new Uint8Array(needed);
      setMaskedPixelCount(0);
    }
    return inpaintMaskRef.current;
  }, []);

  const getWorkingProcessedBuffer = useCallback((): RgbaBuffer | null => {
    const cached = processedArtifactRef.current;
    if (cached) {
      return { width: cached.width, height: cached.height, data: cached.rgba };
    }
    const active = activeSpriteBuffer;
    if (!active) return null;
    const copy = new Uint8ClampedArray(active.data);
    const pngBytes = encodeRgbaToPngBytes(copy, active.width, active.height);
    processedArtifactRef.current = {
      rgba: copy,
      width: active.width,
      height: active.height,
      pngBytes,
      pipelineKey,
    };
    return { width: active.width, height: active.height, data: copy };
  }, [activeSpriteBuffer, pipelineKey]);

  const {
    inpaintProviders,
    handleSelectPixelTool,
    handlePixelUndo,
    handlePixelRedo,
    handleClearInpaintMask,
    handleRunRegionInpaint,
    handleCanvasSurfacePointerDown,
    handleCanvasSurfacePointerMove,
    handleCanvasSurfacePointerUp,
  } = useInspectorPixelTools({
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
    setUndoState,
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
  });

  const buildCurrentRecipeAndSlug = () => {
    if (!activeProject || !targetNode) {
      throw new Error('No active project or node available to export.');
    }
    return buildInspectorRecipeAndSlugHelper({
      activeProject,
      targetNode,
      targetNodeId,
      config,
      pipelineKey,
      rawSize,
      rawImage: rawImageRef.current,
      cachedArtifact: processedArtifactRef.current,
      onCacheArtifact: (artifact) => {
        processedArtifactRef.current = artifact;
      },
      normalConfig,
      seamlessConfig,
      bakedNormal: bakedNormalRef.current,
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
    });
  };

  const handleDownloadPng = () => {
    try {
      setExportNotice(triggerInspectorPngDownload(buildCurrentRecipeAndSlug()));
    } catch (error) {
      setExportNotice(error instanceof Error ? error.message : 'Failed to download PNG.');
    }
  };

  const handleDownloadZip = () => {
    try {
      setExportNotice(
        triggerInspectorZipDownload(
          buildCurrentRecipeAndSlug(),
          targetNode,
          shaderConfig,
          puppetConfig.fps,
        ),
      );
    } catch (error) {
      setExportNotice(error instanceof Error ? error.message : 'Failed to build ZIP bundle.');
    }
  };

  const handleExportLocalFolder = async () => {
    try {
      setExportNotice(await exportInspectorBundleToFolder(buildCurrentRecipeAndSlug()));
    } catch (error) {
      setExportNotice(error instanceof Error ? error.message : 'Folder export failed.');
    }
  };

  const {
    handleNormalBufferBaked,
    handleSeamlessNodeCommitted,
    handleSaveAutoTile,
    handleSaveSockets,
    handleSaveVfxFlipbook,
    handleSaveParallaxScene,
    handleSaveBitmapFont,
    handleSaveShaderConfig,
    handleSaveUiKitConfig,
    handleSavePoseClip,
    handleAssetClassChange,
  } = useInspectorSaveHandlers({
    activeProject,
    targetNodeId,
    pipelineKey,
    normalConfig,
    seamlessConfig,
    bakedNormalRef,
    rawImageRef,
    processedArtifactRef,
    latestNodeRef,
    latestAssetClassRef,
    latestSocketsRef,
    latestCollisionShapesRef,
    latestVfxFlipbookRef,
    latestParallaxSceneRef,
    latestBitmapFontRef,
    latestShaderConfigRef,
    latestUiKitRef,
    latestPoseClipRef,
    setSeamlessConfig,
    setConfig,
    setRawSize,
    setProcessedSize,
    setActiveSpriteBuffer,
    setAutoTileConfig,
    setSockets,
    setVfxFlipbookConfig,
    setParallaxSceneConfig,
    setBitmapFontConfig,
    setShaderConfig,
    setUiKitConfig,
    setPoseClip,
    setAssetClass,
    refreshSpriteNodes,
    navigate,
  });

  const handleFitZoom = useCallback(() => {
    const well = canvasWellRef.current;
    if (!well) {
      setZoomPercent(300);
      return;
    }
    const availW = Math.max(64, well.clientWidth - 96);
    const availH = Math.max(64, well.clientHeight - 120);
    const scaleX = availW / Math.max(1, processedSize.width);
    const scaleY = availH / Math.max(1, processedSize.height);
    const rawPct = Math.floor((Math.min(scaleX, scaleY) * 100) / 50) * 50;
    setZoomPercent(Math.max(100, Math.min(800, rawPct)));
  }, [processedSize.height, processedSize.width]);

  if (!activeProject || !targetNode) {
    return (
      <div className="mx-auto mt-8 max-w-2xl rounded-xl border border-slate-800 bg-slate-900 p-6 text-center">
        <p className="text-sm text-slate-300">No sprite node selected for post-processing.</p>
        {activeProject && (
          <button
            type="button"
            onClick={() => void navigate({ screen: 'studio', projectId: activeProject.id })}
            className="mt-4 rounded-md bg-indigo-600 px-4 py-2 text-xs font-medium text-white"
          >
            Back to Sprite Studio
          </button>
        )}
      </div>
    );
  }

  const stageW = Math.max(1, Math.round(processedSize.width * (zoomPercent / 100)));
  const stageH = Math.max(1, Math.round(processedSize.height * (zoomPercent / 100)));
  const inspectorImageRendering =
    activeProject.artBible.artMode === 'pixel-art' ? 'pixelated' : 'auto';
  const pivotPx = computePivotPx(config.pivotNorm, processedSize.width, processedSize.height);
  const fsaSupported = supportsFileSystemAccess();

  const backdropStyle =
    backdrop === 'game-green'
      ? { backgroundColor: '#2D5A27' }
      : backdrop === 'mid'
        ? { backgroundColor: '#808080' }
        : backdrop === 'dark'
          ? { backgroundColor: '#111113' }
          : backdrop === 'light'
            ? { backgroundColor: '#E4E4E7' }
            : undefined;
  const backdropClass = backdrop === 'checkerboard' ? 'bg-checkerboard' : '';

  const exportBarNode = (
    <PostProcessExportBar
      fsaSupported={fsaSupported}
      exportNotice={exportNotice}
      onDownloadPng={handleDownloadPng}
      onDownloadZip={handleDownloadZip}
      onExportLocalFolder={handleExportLocalFolder}
    />
  );

  const deepLinkedSpecialistTab =
    uxMode === 'creator' && SPECIALIST_WORKSHOP_TABS.includes(inspectorTab)
      ? inspectorTab
      : undefined;
  const resolvedTabs = resolveInspectorTabs(
    assetClass,
    Boolean(targetNode.turnaroundMeta?.isTurnaroundSheet),
    uxMode,
    deepLinkedSpecialistTab,
  );
  const activeTabInOverflow = resolvedTabs.overflow.includes(inspectorTab);

  const selectTab = (tab: InspectorTab) => {
    setInspectorTab(tab);
    if (tab === 'normal') {
      setNormalConfig((prev) => ({ ...prev, enabled: true }));
    }
    setOverflowOpen(false);
  };

  const tabButtonStyle = (tab: InspectorTab, active: boolean) => {
    if (active) {
      if (tab === 'collider' || tab === 'sandbox') return 'bg-emerald-600 text-white';
      if (tab === 'turnaround') return 'bg-cyan-600 text-white';
      return 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]';
    }
    if (tab === 'turnaround' && targetNode.turnaroundMeta?.isTurnaroundSheet) {
      return 'border border-cyan-500/40 text-cyan-200 hover:text-white';
    }
    return 'text-slate-300 hover:bg-slate-800 hover:text-white';
  };

  const activeWorkshopView = renderPostProcessWorkshopTab({
    inspectorTab,
    activeSpriteBuffer,
    rawSheetBuffer,
    activeProject,
    targetNode,
    spriteNodes,
    providers,
    config,
    rawSize,
    exportBarNode,
    normalConfig,
    puppetConfig,
    poseClip,
    sockets,
    vfxFlipbookConfig,
    seamlessConfig,
    nineSliceConfig,
    autoTileConfig,
    parallaxSceneConfig,
    bitmapFontConfig,
    uiKitConfig,
    shaderConfig,
    lutVariants,
    collisionShapes,
    onChangeNormalConfig: setNormalConfig,
    onNormalBufferBaked: handleNormalBufferBaked,
    onChangePuppetConfig: setPuppetConfig,
    onDownloadZip: handleDownloadZip,
    onChangePoseClip: setPoseClip,
    onSavePoseClip: handleSavePoseClip,
    onChangeSockets: setSockets,
    onSaveSockets: handleSaveSockets,
    onChangeVfxFlipbook: setVfxFlipbookConfig,
    onSaveVfxFlipbook: handleSaveVfxFlipbook,
    onChangeSeamlessConfig: setSeamlessConfig,
    onChangeNineSliceConfig: setNineSliceConfig,
    onSeamlessNodeCommitted: handleSeamlessNodeCommitted,
    onChangeAutoTileConfig: setAutoTileConfig,
    onSaveAutoTile: handleSaveAutoTile,
    onChangeParallaxSceneConfig: setParallaxSceneConfig,
    onSaveParallaxScene: handleSaveParallaxScene,
    onChangeBitmapFontConfig: setBitmapFontConfig,
    onSaveBitmapFont: handleSaveBitmapFont,
    onChangeUiKitConfig: setUiKitConfig,
    onSaveUiKitConfig: handleSaveUiKitConfig,
    onChangeShaderConfig: setShaderConfig,
    onSaveShaderConfig: handleSaveShaderConfig,
    onChangeLutVariants: setLutVariants,
    onChangeCollisionShapes: setCollisionShapes,
    onRefreshSpriteNodes: refreshSpriteNodes,
    onNavigate: navigate,
  });

  return (
    <div
      data-testid="postprocess-inspector"
      data-active-inspector-tab={inspectorTab}
      data-ux-mode={uxMode}
      data-recipe-synced={String(Boolean(targetNode.recipeArtBibleHash))}
      data-pixel-edit-count={String(manualPixelEditCount)}
      data-inpaint-count={String(inpaintHistory.length)}
      className="flex flex-1 flex-col overflow-hidden"
    >
      <PostProcessHeaderBar
        activeProject={activeProject}
        targetNode={targetNode}
        assetClass={assetClass}
        resolvedTabs={resolvedTabs}
        inspectorTab={inspectorTab}
        overflowOpen={overflowOpen}
        overflowMenuRef={overflowMenuRef}
        activeTabInOverflow={activeTabInOverflow}
        processedSize={processedSize}
        uxMode={uxMode}
        deepLinkedSpecialistTab={deepLinkedSpecialistTab}
        hasSpriteBuffer={Boolean(activeSpriteBuffer)}
        drawerCollapsed={drawerCollapsed}
        isProcessing={isProcessing}
        workerError={workerError}
        tabButtonStyle={tabButtonStyle}
        onBackToStudio={() => void navigate({ screen: 'studio', projectId: activeProject.id })}
        onAssetClassChange={handleAssetClassChange}
        onSelectTab={selectTab}
        onToggleOverflow={() => setOverflowOpen((o) => !o)}
        onSetUxMode={setUxMode}
        onReturnCreatorHome={() =>
          setInspectorTab(CREATOR_ESSENTIAL_INSPECTOR_TABS[0] ?? 'postprocess')
        }
        onOpenLightingBaker={() => setLightingBakerOpen(true)}
        onToggleDrawer={() => setDrawerCollapsed((c) => !c)}
      />

      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {activeWorkshopView ?? (
          <div
            className={`grid min-w-0 flex-1 grid-cols-1 ${
              drawerCollapsed
                ? 'lg:grid-cols-[minmax(0,1fr)]'
                : 'lg:grid-cols-[minmax(0,1fr)_288px]'
            }`}
          >
            <PostProcessCleanupStage
              canvasWellRef={canvasWellRef}
              rawCanvasRef={rawCanvasRef}
              processedCanvasRef={processedCanvasRef}
              maskOverlayCanvasRef={maskOverlayCanvasRef}
              backdropClass={backdropClass}
              backdropStyle={backdropStyle}
              activePixelTool={activePixelTool}
              mirrorX={mirrorX}
              brushSize={brushSize}
              undoState={undoState}
              activeProject={activeProject}
              activeColorHex={activeColorHex}
              freeColorUnlocked={freeColorUnlocked}
              maskedPixelCount={maskedPixelCount}
              inpaintPrompt={inpaintPrompt}
              inpaintProviders={inpaintProviders}
              inpaintProviderId={inpaintProviderId}
              inpaintSnapPalette={inpaintSnapPalette}
              inpaintBusy={inpaintBusy}
              inpaintStatus={inpaintStatus}
              inpaintError={inpaintError}
              targetNode={targetNode}
              wipeEnabled={wipeEnabled}
              splitPercent={splitPercent}
              stageW={stageW}
              stageH={stageH}
              pivotPlaceMode={pivotPlaceMode}
              inspectorImageRendering={inspectorImageRendering}
              processedReady={processedReady}
              hoverTexel={hoverTexel}
              processedSize={processedSize}
              showPixelGrid={showPixelGrid}
              zoomPercent={zoomPercent}
              pivotPx={pivotPx}
              activeSpriteBuffer={activeSpriteBuffer}
              backdrop={backdrop}
              onSelectPixelTool={handleSelectPixelTool}
              onToggleMirrorX={() => setMirrorX((m) => !m)}
              onChangeBrushSize={setBrushSize}
              onPixelUndo={handlePixelUndo}
              onPixelRedo={handlePixelRedo}
              onSelectColorHex={setActiveColorHex}
              onToggleFreeColor={() => setFreeColorUnlocked((u) => !u)}
              onChangeInpaintPrompt={setInpaintPrompt}
              onChangeInpaintProviderId={setInpaintProviderId}
              onToggleSnapToPalette={() => setInpaintSnapPalette((s) => !s)}
              onClearInpaintMask={handleClearInpaintMask}
              onRunRegionInpaint={handleRunRegionInpaint}
              onClearHoverTexel={() => setHoverTexel(null)}
              onChangeSplitPercent={setSplitPercent}
              onToggleWipe={() => setWipeEnabled((w) => !w)}
              onCanvasSurfacePointerDown={handleCanvasSurfacePointerDown}
              onCanvasSurfacePointerMove={handleCanvasSurfacePointerMove}
              onCanvasSurfacePointerUp={handleCanvasSurfacePointerUp}
              onOpenSandbox={selectTab}
              onZoomChange={setZoomPercent}
              onFitZoom={handleFitZoom}
              onTogglePixelGrid={() => setShowPixelGrid((g) => !g)}
              onBackdropChange={setBackdrop}
            />

            {!drawerCollapsed && (
              <PostProcessCleanupAside
                activeProject={activeProject}
                config={config}
                setConfig={setConfig}
                aiProgress={aiProgress}
                foundryStats={foundryStats}
                processedSize={processedSize}
                pivotPx={pivotPx}
                pivotPlaceMode={pivotPlaceMode}
                setPivotPlaceMode={setPivotPlaceMode}
                setActivePixelTool={setActivePixelTool}
                exportBarNode={exportBarNode}
              />
            )}
          </div>
        )}

        {inspectorTab !== 'postprocess' && inspectorTab !== 'sandbox' && (
          <div className="pointer-events-none absolute inset-0 lg:right-[360px]">
            <PipBiomePreview
              sprite={activeSpriteBuffer}
              pixelArt={activeProject.artBible.artMode === 'pixel-art'}
              onOpenSandbox={() => selectTab('sandbox')}
            />
          </div>
        )}
      </div>

      {lightingBakerOpen && activeSpriteBuffer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <LightingBakerPanel
            sprite={activeSpriteBuffer}
            spriteNode={targetNode}
            artMode={activeProject.artBible.artMode}
            paletteHex={activeProject.artBible.palette}
            slug={toAssetSlug(
              `${activeProject.name}-${targetNode.kind}-${targetNode.generationMeta.seed}`,
            )}
            onBaked={() => {
              void refreshSpriteNodes(activeProject.id);
            }}
            onClose={() => setLightingBakerOpen(false)}
          />
        </div>
      )}
    </div>
  );
}
