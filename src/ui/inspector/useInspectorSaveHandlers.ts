import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { repository } from '../../db/database';
import {
  createDefaultPostProcessConfig,
  type AssetClass,
  type AutoTileConfig,
  type BitmapFontConfig,
  type CollisionLayerShape,
  type NormalMapConfig,
  type ParallaxSceneConfig,
  type PoseClipDefinitionSchemaType,
  type PostProcessConfig,
  type Project,
  type SeamlessTileConfig,
  type ShaderConfig,
  type SocketDefinition,
  type SpriteNode,
  type UiKitStyleConfigSchemaType,
  type VfxFlipbookConfig,
} from '../../domain/schemas';
import { encodeRgbaToPngBytes } from '../../processing/png';
import type { RgbaBuffer } from '../../processing/types';
import type { ScreenRoute } from '../../store/useAppStore';
import type { DecodedImage, ProcessedArtifactCache } from './postProcessHelpers';

export interface UseInspectorSaveHandlersParams {
  readonly activeProject: Project | null | undefined;
  readonly targetNodeId: string | undefined;
  readonly pipelineKey: string;
  readonly normalConfig: NormalMapConfig;
  readonly seamlessConfig: SeamlessTileConfig;
  readonly bakedNormalRef: MutableRefObject<{ buffer: RgbaBuffer; key: string } | null>;
  readonly rawImageRef: MutableRefObject<DecodedImage | null>;
  readonly processedArtifactRef: MutableRefObject<ProcessedArtifactCache | null>;
  readonly latestNodeRef: MutableRefObject<SpriteNode | undefined>;
  readonly latestAssetClassRef: MutableRefObject<AssetClass>;
  readonly latestSocketsRef: MutableRefObject<SocketDefinition[]>;
  readonly latestCollisionShapesRef: MutableRefObject<CollisionLayerShape[]>;
  readonly latestVfxFlipbookRef: MutableRefObject<VfxFlipbookConfig>;
  readonly latestParallaxSceneRef: MutableRefObject<ParallaxSceneConfig>;
  readonly latestBitmapFontRef: MutableRefObject<BitmapFontConfig>;
  readonly latestShaderConfigRef: MutableRefObject<ShaderConfig>;
  readonly latestUiKitRef: MutableRefObject<UiKitStyleConfigSchemaType>;
  readonly latestPoseClipRef: MutableRefObject<PoseClipDefinitionSchemaType>;
  readonly setSeamlessConfig: Dispatch<SetStateAction<SeamlessTileConfig>>;
  readonly setConfig: Dispatch<SetStateAction<PostProcessConfig>>;
  readonly setRawSize: Dispatch<SetStateAction<{ width: number; height: number }>>;
  readonly setProcessedSize: Dispatch<SetStateAction<{ width: number; height: number }>>;
  readonly setActiveSpriteBuffer: Dispatch<SetStateAction<RgbaBuffer | null>>;
  readonly setAutoTileConfig: Dispatch<SetStateAction<AutoTileConfig>>;
  readonly setSockets: Dispatch<SetStateAction<SocketDefinition[]>>;
  readonly setVfxFlipbookConfig: Dispatch<SetStateAction<VfxFlipbookConfig>>;
  readonly setParallaxSceneConfig: Dispatch<SetStateAction<ParallaxSceneConfig>>;
  readonly setBitmapFontConfig: Dispatch<SetStateAction<BitmapFontConfig>>;
  readonly setShaderConfig: Dispatch<SetStateAction<ShaderConfig>>;
  readonly setUiKitConfig: Dispatch<SetStateAction<UiKitStyleConfigSchemaType>>;
  readonly setPoseClip: Dispatch<SetStateAction<PoseClipDefinitionSchemaType>>;
  readonly setAssetClass: Dispatch<SetStateAction<AssetClass>>;
  readonly refreshSpriteNodes: (projectId: string) => Promise<void>;
  readonly navigate: (route: ScreenRoute) => Promise<void>;
}

export function useInspectorSaveHandlers(params: UseInspectorSaveHandlersParams) {
  const {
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
  } = params;

  const patchAndRefresh = useCallback(
    async (updater: (existing: SpriteNode) => SpriteNode) => {
      const current = latestNodeRef.current;
      if (!activeProject || !current) return;
      await repository.patchSpriteNode(current.id, updater);
      await refreshSpriteNodes(activeProject.id);
    },
    [activeProject, latestNodeRef, refreshSpriteNodes],
  );

  const handleNormalBufferBaked = useCallback(
    (normalBuf: RgbaBuffer) => {
      const key = `${targetNodeId ?? ''}:${pipelineKey}:${normalConfig.bevelRadiusPx}:${normalConfig.bevelProfile}:${normalConfig.bevelStrength}:${normalConfig.detailStrength}:${normalConfig.convention}:${seamlessConfig.isSeamlessTile ? 'repeat' : 'clamp'}`;
      bakedNormalRef.current = { buffer: normalBuf, key };
    },
    [
      bakedNormalRef,
      targetNodeId,
      pipelineKey,
      normalConfig.bevelRadiusPx,
      normalConfig.bevelProfile,
      normalConfig.bevelStrength,
      normalConfig.detailStrength,
      normalConfig.convention,
      seamlessConfig.isSeamlessTile,
    ],
  );

  const handleSeamlessNodeCommitted = useCallback(
    async (newNode: SpriteNode, unwrappedBuffer: RgbaBuffer, updatedConfig: SeamlessTileConfig) => {
      if (!activeProject) return;
      setSeamlessConfig(updatedConfig);
      rawImageRef.current = {
        rgba: unwrappedBuffer.data,
        width: unwrappedBuffer.width,
        height: unwrappedBuffer.height,
      };
      const cleanPost = createDefaultPostProcessConfig(
        unwrappedBuffer.width,
        unwrappedBuffer.height,
      );
      setConfig(cleanPost);
      const cleanKey = JSON.stringify({ ...cleanPost, pivotNorm: undefined });
      processedArtifactRef.current = {
        rgba: unwrappedBuffer.data,
        width: unwrappedBuffer.width,
        height: unwrappedBuffer.height,
        pngBytes: encodeRgbaToPngBytes(
          unwrappedBuffer.data,
          unwrappedBuffer.width,
          unwrappedBuffer.height,
        ),
        pipelineKey: cleanKey,
      };
      setRawSize({ width: unwrappedBuffer.width, height: unwrappedBuffer.height });
      setProcessedSize({ width: unwrappedBuffer.width, height: unwrappedBuffer.height });
      setActiveSpriteBuffer(unwrappedBuffer);
      await repository.saveSpriteNode({
        ...newNode,
        postProcessConfig: cleanPost,
        seamlessTile: updatedConfig,
      });
      await refreshSpriteNodes(activeProject.id);
      await navigate({ screen: 'inspector', projectId: activeProject.id, nodeId: newNode.id });
    },
    [
      activeProject,
      navigate,
      processedArtifactRef,
      rawImageRef,
      refreshSpriteNodes,
      setActiveSpriteBuffer,
      setConfig,
      setProcessedSize,
      setRawSize,
      setSeamlessConfig,
    ],
  );

  const handleSaveAutoTile = useCallback(
    async (savedConfig: AutoTileConfig) => {
      setAutoTileConfig(savedConfig);
      await patchAndRefresh((existing) => ({
        ...existing,
        assetClass: latestAssetClassRef.current,
        autoTile: savedConfig,
        ...(latestSocketsRef.current.length > 0 ? { sockets: latestSocketsRef.current } : {}),
      }));
    },
    [latestAssetClassRef, latestSocketsRef, patchAndRefresh, setAutoTileConfig],
  );

  const handleSaveSockets = useCallback(
    async (nextSockets: SocketDefinition[]) => {
      setSockets(nextSockets);
      latestSocketsRef.current = nextSockets;
      await patchAndRefresh((existing) => ({
        ...existing,
        assetClass: latestAssetClassRef.current,
        ...(latestCollisionShapesRef.current.length > 0
          ? { collisionShapes: latestCollisionShapesRef.current }
          : {}),
        sockets: nextSockets,
      }));
    },
    [latestAssetClassRef, latestCollisionShapesRef, latestSocketsRef, patchAndRefresh, setSockets],
  );

  const handleSaveVfxFlipbook = useCallback(
    async (savedConfig: VfxFlipbookConfig) => {
      setVfxFlipbookConfig(savedConfig);
      latestVfxFlipbookRef.current = savedConfig;
      await patchAndRefresh((existing) => ({
        ...existing,
        assetClass: latestAssetClassRef.current,
        ...(latestCollisionShapesRef.current.length > 0
          ? { collisionShapes: latestCollisionShapesRef.current }
          : {}),
        ...(latestSocketsRef.current.length > 0 ? { sockets: latestSocketsRef.current } : {}),
        vfxFlipbook: savedConfig,
      }));
    },
    [
      latestAssetClassRef,
      latestCollisionShapesRef,
      latestSocketsRef,
      latestVfxFlipbookRef,
      patchAndRefresh,
      setVfxFlipbookConfig,
    ],
  );

  const handleSaveParallaxScene = useCallback(
    async (savedConfig: ParallaxSceneConfig) => {
      setParallaxSceneConfig(savedConfig);
      latestParallaxSceneRef.current = savedConfig;
      await patchAndRefresh((existing) => ({
        ...existing,
        assetClass: latestAssetClassRef.current,
        parallaxScene: savedConfig,
      }));
    },
    [latestAssetClassRef, latestParallaxSceneRef, patchAndRefresh, setParallaxSceneConfig],
  );

  const handleSaveBitmapFont = useCallback(
    async (savedConfig: BitmapFontConfig) => {
      setBitmapFontConfig(savedConfig);
      latestBitmapFontRef.current = savedConfig;
      await patchAndRefresh((existing) => ({
        ...existing,
        assetClass: latestAssetClassRef.current,
        bitmapFont: savedConfig,
      }));
    },
    [latestAssetClassRef, latestBitmapFontRef, patchAndRefresh, setBitmapFontConfig],
  );

  const handleSaveShaderConfig = useCallback(
    async (savedConfig: ShaderConfig) => {
      setShaderConfig(savedConfig);
      latestShaderConfigRef.current = savedConfig;
      await patchAndRefresh((existing) => ({
        ...existing,
        assetClass: latestAssetClassRef.current,
        shaderConfig: savedConfig,
      }));
    },
    [latestAssetClassRef, latestShaderConfigRef, patchAndRefresh, setShaderConfig],
  );

  const handleSaveUiKitConfig = useCallback(
    async (savedConfig: UiKitStyleConfigSchemaType) => {
      setUiKitConfig(savedConfig);
      latestUiKitRef.current = savedConfig;
      await patchAndRefresh((existing) => ({
        ...existing,
        assetClass: latestAssetClassRef.current,
        uiKitConfig: savedConfig,
      }));
    },
    [latestAssetClassRef, latestUiKitRef, patchAndRefresh, setUiKitConfig],
  );

  const handleSavePoseClip = useCallback(
    async (savedClip: PoseClipDefinitionSchemaType) => {
      setPoseClip(savedClip);
      latestPoseClipRef.current = savedClip;
      await patchAndRefresh((existing) => ({
        ...existing,
        assetClass: latestAssetClassRef.current,
        poseClip: savedClip,
      }));
    },
    [latestAssetClassRef, latestPoseClipRef, patchAndRefresh, setPoseClip],
  );

  const handleAssetClassChange = useCallback(
    async (nextClass: AssetClass) => {
      setAssetClass(nextClass);
      await patchAndRefresh((existing) => ({
        ...existing,
        assetClass: nextClass,
      }));
    },
    [patchAndRefresh, setAssetClass],
  );

  return {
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
  };
}
