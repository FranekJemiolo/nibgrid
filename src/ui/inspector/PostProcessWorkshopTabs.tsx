import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type {
  AutoTileConfig,
  BitmapFontConfig,
  CollisionLayerShape,
  NineSliceConfig,
  NormalMapConfig,
  ParallaxSceneConfig,
  PoseClipDefinitionSchemaType,
  PostProcessConfig,
  Project,
  ProviderConfig,
  PuppetAnimConfig,
  SeamlessTileConfig,
  ShaderConfig,
  SocketDefinition,
  SpriteNode,
  UiKitStyleConfigSchemaType,
  VfxFlipbookConfig,
} from '../../domain/schemas';
import { toAssetSlug } from '../../export/zipPackager';
import type { PaletteVariant } from '../../processing/paletteLut';
import type { RgbaBuffer } from '../../processing/types';
import type { InspectorTab, ScreenRoute } from '../../store/useAppStore';
import { DataFoundryPanel } from '../data/DataFoundryPanel';
import { ShipToGodotPanel } from '../export/ShipToGodotPanel';
import { DialogueLocalizationPanel } from '../narrative/DialogueLocalizationPanel';
import { WorldMapPanel } from '../world/WorldMapPanel';
import { AutoTileWorkshop } from './AutoTileWorkshop';
import { BitmapFontWorkshop } from './BitmapFontWorkshop';
import { ColliderEditor } from './ColliderEditor';
import { GameSandbox } from './GameSandbox';
import { NormalMapPreview } from './NormalMapPreview';
import { PaletteLutWorkshop } from './PaletteLutWorkshop';
import { ParallaxWorkshop } from './ParallaxWorkshop';
import { PoseKeyframerWorkshop } from './PoseKeyframerWorkshop';
import { PuppetWarpEditor } from './PuppetWarpEditor';
import { RoomPrototyperWorkshop } from './RoomPrototyperWorkshop';
import { ShaderStudio } from './ShaderStudio';
import { SocketEditor } from './SocketEditor';
import { TileAndSliceWorkshop } from './TileAndSliceWorkshop';
import { TurnaroundSlicer } from './TurnaroundSlicer';
import { UiKitWorkshop } from './UiKitWorkshop';
import { VfxBaker } from './VfxBaker';

export interface PostProcessWorkshopTabsProps {
  readonly inspectorTab: InspectorTab;
  readonly activeSpriteBuffer: RgbaBuffer | null;
  readonly rawSheetBuffer: RgbaBuffer | null;
  readonly activeProject: Project;
  readonly targetNode: SpriteNode;
  readonly spriteNodes: readonly SpriteNode[];
  readonly providers: readonly ProviderConfig[];
  readonly config: PostProcessConfig;
  readonly rawSize: { readonly width: number; readonly height: number };
  readonly exportBarNode: ReactNode;
  readonly normalConfig: NormalMapConfig;
  readonly puppetConfig: PuppetAnimConfig;
  readonly poseClip: PoseClipDefinitionSchemaType;
  readonly sockets: readonly SocketDefinition[];
  readonly vfxFlipbookConfig: VfxFlipbookConfig;
  readonly seamlessConfig: SeamlessTileConfig;
  readonly nineSliceConfig: NineSliceConfig;
  readonly autoTileConfig: AutoTileConfig;
  readonly parallaxSceneConfig: ParallaxSceneConfig;
  readonly bitmapFontConfig: BitmapFontConfig;
  readonly uiKitConfig: UiKitStyleConfigSchemaType;
  readonly shaderConfig: ShaderConfig;
  readonly lutVariants: readonly PaletteVariant[];
  readonly collisionShapes: readonly CollisionLayerShape[];
  readonly onChangeNormalConfig: Dispatch<SetStateAction<NormalMapConfig>>;
  readonly onNormalBufferBaked: (buf: RgbaBuffer) => void;
  readonly onChangePuppetConfig: Dispatch<SetStateAction<PuppetAnimConfig>>;
  readonly onDownloadZip: () => void;
  readonly onChangePoseClip: (next: PoseClipDefinitionSchemaType) => void;
  readonly onSavePoseClip: (next: PoseClipDefinitionSchemaType) => Promise<void>;
  readonly onChangeSockets: (next: SocketDefinition[]) => void;
  readonly onSaveSockets: (next: SocketDefinition[]) => Promise<void>;
  readonly onChangeVfxFlipbook: (next: VfxFlipbookConfig) => void;
  readonly onSaveVfxFlipbook: (next: VfxFlipbookConfig) => Promise<void>;
  readonly onChangeSeamlessConfig: Dispatch<SetStateAction<SeamlessTileConfig>>;
  readonly onChangeNineSliceConfig: Dispatch<SetStateAction<NineSliceConfig>>;
  readonly onSeamlessNodeCommitted: (
    newNode: SpriteNode,
    unwrappedBuffer: RgbaBuffer,
    updatedConfig: SeamlessTileConfig,
  ) => Promise<void>;
  readonly onChangeAutoTileConfig: (next: AutoTileConfig) => void;
  readonly onSaveAutoTile: (next: AutoTileConfig) => Promise<void>;
  readonly onChangeParallaxSceneConfig: (next: ParallaxSceneConfig) => void;
  readonly onSaveParallaxScene: (next: ParallaxSceneConfig) => Promise<void>;
  readonly onChangeBitmapFontConfig: (next: BitmapFontConfig) => void;
  readonly onSaveBitmapFont: (next: BitmapFontConfig) => Promise<void>;
  readonly onChangeUiKitConfig: (next: UiKitStyleConfigSchemaType) => void;
  readonly onSaveUiKitConfig: (next: UiKitStyleConfigSchemaType) => Promise<void>;
  readonly onChangeShaderConfig: (next: ShaderConfig) => void;
  readonly onSaveShaderConfig: (next: ShaderConfig) => Promise<void>;
  readonly onChangeLutVariants: (next: PaletteVariant[]) => void;
  readonly onChangeCollisionShapes: (next: CollisionLayerShape[]) => void;
  readonly onRefreshSpriteNodes: (projectId: string) => Promise<void>;
  readonly onNavigate: (route: ScreenRoute) => Promise<void>;
}

export function renderPostProcessWorkshopTab({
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
  onChangeNormalConfig,
  onNormalBufferBaked,
  onChangePuppetConfig,
  onDownloadZip,
  onChangePoseClip,
  onSavePoseClip,
  onChangeSockets,
  onSaveSockets,
  onChangeVfxFlipbook,
  onSaveVfxFlipbook,
  onChangeSeamlessConfig,
  onChangeNineSliceConfig,
  onSeamlessNodeCommitted,
  onChangeAutoTileConfig,
  onSaveAutoTile,
  onChangeParallaxSceneConfig,
  onSaveParallaxScene,
  onChangeBitmapFontConfig,
  onSaveBitmapFont,
  onChangeUiKitConfig,
  onSaveUiKitConfig,
  onChangeShaderConfig,
  onSaveShaderConfig,
  onChangeLutVariants,
  onChangeCollisionShapes,
  onRefreshSpriteNodes,
  onNavigate,
}: PostProcessWorkshopTabsProps): ReactNode | null {
  if (inspectorTab === 'normal' && activeSpriteBuffer) {
    return (
      <NormalMapPreview
        sprite={activeSpriteBuffer}
        artMode={activeProject.artBible.artMode}
        normalConfig={normalConfig}
        isSeamlessTile={seamlessConfig.isSeamlessTile}
        onChangeConfig={onChangeNormalConfig}
        onNormalBufferBaked={onNormalBufferBaked}
        exportSlot={exportBarNode}
      />
    );
  }
  if (inspectorTab === 'puppet' && activeSpriteBuffer) {
    return (
      <PuppetWarpEditor
        sprite={activeSpriteBuffer}
        artMode={activeProject.artBible.artMode}
        puppetConfig={puppetConfig}
        onChangeConfig={onChangePuppetConfig}
        onExportStripZip={onDownloadZip}
        exportSlot={exportBarNode}
      />
    );
  }
  if (inspectorTab === 'pose' && activeSpriteBuffer) {
    return (
      <PoseKeyframerWorkshop
        sprite={activeSpriteBuffer}
        artMode={activeProject.artBible.artMode}
        project={activeProject}
        targetNode={targetNode}
        providers={providers}
        postProcessConfig={config}
        rawWidth={rawSize.width}
        rawHeight={rawSize.height}
        poseClip={poseClip}
        onChangeClip={onChangePoseClip}
        onSaveToProject={onSavePoseClip}
      />
    );
  }
  if (inspectorTab === 'sockets' && activeSpriteBuffer) {
    return (
      <SocketEditor
        sprite={activeSpriteBuffer}
        spriteSlug={toAssetSlug(
          `${activeProject.name}-${targetNode.kind}-${targetNode.generationMeta.seed}`,
        )}
        artMode={activeProject.artBible.artMode}
        pivotNorm={config.pivotNorm}
        puppetConfig={puppetConfig}
        sockets={[...sockets]}
        onChangeSockets={onChangeSockets}
        onSaveSockets={onSaveSockets}
        onDownloadZip={onDownloadZip}
        exportSlot={exportBarNode}
      />
    );
  }
  if (inspectorTab === 'vfx-baker' && activeSpriteBuffer) {
    return (
      <VfxBaker
        sprite={activeSpriteBuffer}
        artMode={activeProject.artBible.artMode}
        project={activeProject}
        targetNode={targetNode}
        postProcessConfig={config}
        rawWidth={rawSize.width}
        rawHeight={rawSize.height}
        vfxConfig={vfxFlipbookConfig}
        onChangeConfig={onChangeVfxFlipbook}
        onSaveToProject={onSaveVfxFlipbook}
      />
    );
  }
  if (inspectorTab === 'tile-slice' && activeSpriteBuffer) {
    return (
      <TileAndSliceWorkshop
        sprite={activeSpriteBuffer}
        artMode={activeProject.artBible.artMode}
        project={activeProject}
        targetNode={targetNode}
        seamlessConfig={seamlessConfig}
        nineSliceConfig={nineSliceConfig}
        onChangeSeamlessConfig={onChangeSeamlessConfig}
        onChangeNineSliceConfig={onChangeNineSliceConfig}
        onExportNineSliceZip={onDownloadZip}
        onSeamlessNodeCommitted={onSeamlessNodeCommitted}
        exportSlot={exportBarNode}
      />
    );
  }
  if (inspectorTab === 'autotile' && activeSpriteBuffer) {
    return (
      <AutoTileWorkshop
        sprite={activeSpriteBuffer}
        artMode={activeProject.artBible.artMode}
        project={activeProject}
        targetNode={targetNode}
        spriteNodes={spriteNodes}
        postProcessConfig={config}
        rawWidth={rawSize.width}
        rawHeight={rawSize.height}
        autoTileConfig={autoTileConfig}
        onChangeConfig={onChangeAutoTileConfig}
        onSaveToProject={onSaveAutoTile}
      />
    );
  }
  if (inspectorTab === 'parallax' && activeSpriteBuffer) {
    return (
      <ParallaxWorkshop
        sprite={activeSpriteBuffer}
        artMode={activeProject.artBible.artMode}
        project={activeProject}
        targetNode={targetNode}
        spriteNodes={spriteNodes}
        providers={providers}
        postProcessConfig={config}
        rawWidth={rawSize.width}
        rawHeight={rawSize.height}
        parallaxConfig={parallaxSceneConfig}
        onChangeConfig={onChangeParallaxSceneConfig}
        onSaveToProject={onSaveParallaxScene}
      />
    );
  }
  if (inspectorTab === 'room') {
    return (
      <RoomPrototyperWorkshop
        artMode={activeProject.artBible.artMode}
        project={activeProject}
        targetNode={targetNode}
        spriteNodes={spriteNodes}
        providers={providers}
        postProcessConfig={config}
        rawWidth={rawSize.width}
        rawHeight={rawSize.height}
      />
    );
  }
  if (inspectorTab === 'world-map') return <WorldMapPanel />;
  if (inspectorTab === 'data-foundry') return <DataFoundryPanel />;
  if (inspectorTab === 'dialogue-l10n') return <DialogueLocalizationPanel />;
  if (inspectorTab === 'ship-godot') return <ShipToGodotPanel />;
  if (inspectorTab === 'bmfont' && activeSpriteBuffer) {
    return (
      <BitmapFontWorkshop
        sprite={activeSpriteBuffer}
        artMode={activeProject.artBible.artMode}
        project={activeProject}
        targetNode={targetNode}
        postProcessConfig={config}
        rawWidth={rawSize.width}
        rawHeight={rawSize.height}
        bitmapConfig={bitmapFontConfig}
        onChangeConfig={onChangeBitmapFontConfig}
        onSaveToProject={onSaveBitmapFont}
      />
    );
  }
  if (inspectorTab === 'uikit') {
    return (
      <UiKitWorkshop
        artMode={activeProject.artBible.artMode}
        project={activeProject}
        targetNode={targetNode}
        spriteNodes={spriteNodes}
        providers={providers}
        postProcessConfig={config}
        rawWidth={rawSize.width}
        rawHeight={rawSize.height}
        uiKitConfig={uiKitConfig}
        onChangeConfig={onChangeUiKitConfig}
        onSaveToProject={onSaveUiKitConfig}
      />
    );
  }
  if (inspectorTab === 'shader' && activeSpriteBuffer) {
    return (
      <ShaderStudio
        sprite={activeSpriteBuffer}
        project={activeProject}
        targetNode={targetNode}
        providers={providers}
        postProcessConfig={config}
        rawWidth={rawSize.width}
        rawHeight={rawSize.height}
        shaderConfig={shaderConfig}
        onChangeConfig={onChangeShaderConfig}
        onSaveToProject={onSaveShaderConfig}
      />
    );
  }
  if (inspectorTab === 'palette-lut' && activeSpriteBuffer) {
    return (
      <PaletteLutWorkshop
        sprite={activeSpriteBuffer}
        artMode={activeProject.artBible.artMode}
        project={activeProject}
        targetNode={targetNode}
        postProcessConfig={config}
        rawWidth={rawSize.width}
        rawHeight={rawSize.height}
        variants={[...lutVariants]}
        onChangeVariants={onChangeLutVariants}
        exportSlot={exportBarNode}
      />
    );
  }
  if (inspectorTab === 'collider' && activeSpriteBuffer) {
    return (
      <ColliderEditor
        sprite={activeSpriteBuffer}
        spriteSlug={toAssetSlug(
          `${activeProject.name}-${targetNode.kind}-${targetNode.generationMeta.seed}`,
        )}
        artMode={activeProject.artBible.artMode}
        pivotNorm={config.pivotNorm}
        paletteHex={activeProject.artBible.palette}
        puppetConfig={puppetConfig}
        shapes={[...collisionShapes]}
        onChangeShapes={onChangeCollisionShapes}
        exportSlot={exportBarNode}
      />
    );
  }
  if (inspectorTab === 'sandbox' && activeSpriteBuffer) {
    return (
      <GameSandbox
        sprite={activeSpriteBuffer}
        artMode={activeProject.artBible.artMode}
        projection={activeProject.artBible.projection}
        pivotNorm={config.pivotNorm}
        paletteHex={activeProject.artBible.palette}
        puppetConfig={puppetConfig}
        lutVariants={[...lutVariants]}
      />
    );
  }
  if (inspectorTab === 'turnaround' && (rawSheetBuffer ?? activeSpriteBuffer)) {
    return (
      <TurnaroundSlicer
        sheetBuffer={(rawSheetBuffer ?? activeSpriteBuffer)!}
        artMode={activeProject.artBible.artMode}
        project={activeProject}
        targetNode={targetNode}
        onCommitted={async () => {
          await onRefreshSpriteNodes(activeProject.id);
        }}
        onOpenAtlas={() => void onNavigate({ screen: 'atlas', projectId: activeProject.id })}
        onOpenSandbox={(committedNodeId) =>
          void onNavigate({
            screen: 'inspector',
            projectId: activeProject.id,
            nodeId: committedNodeId,
            initialTab: 'sandbox',
          })
        }
        onOpenStudio={() => void onNavigate({ screen: 'studio', projectId: activeProject.id })}
      />
    );
  }
  return null;
}
