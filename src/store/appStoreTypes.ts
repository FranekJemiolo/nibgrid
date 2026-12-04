import type { ModelTaskKind, TaskRoutingTable } from '../../packages/model-router/src/routerCore';
import type { AgentCheckpoint } from '../agent/stagingTransactions';
import type { GameDataRegistry } from '../data/gameDataSchemas';
import type { ProjectSummary } from '../db/database';
import type { EntityDefinition, GodotSyncTargetRecord } from '../domain/entitySchema';
import type { GameReadinessSnapshot } from '../domain/gameReadiness';
import type {
  AdherenceLevel,
  ArtBible,
  AudioAsset,
  AudioBindings,
  Project,
  ProviderConfig,
  SfxSignalBinding,
  ShaderConfig,
  SpriteNode,
} from '../domain/schemas';
import type { VaultItem } from '../domain/vaultSchema';
import type { ProjectNarrativeBundle } from '../narrative/dialogueSchemas';
import type { PlaytestReport } from '../processing/playtestTriage';
import type { StoredRoomRecord } from '../processing/roomLayoutCore';
import type { SliceJobRecord } from '../processing/sliceDagRunner';
import type { CostLedgerEntry } from '../providers/costLedger';
import type { ShareableRecipe } from '../share/recipeUrlCodec';
import type { StorageHealthStatus } from '../sync/storageHealth';
import type { WorldGraph } from '../world/worldGraphCore';
import type { InlineAgentTarget, ScreenRoute } from './appStoreRoutes';

export interface AppState {
  route: ScreenRoute;
  projects: ProjectSummary[];
  activeProject: Project | null;
  spriteNodes: SpriteNode[];
  audioAssets: AudioAsset[];
  entities: EntityDefinition[];
  rooms: StoredRoomRecord[];
  worldGraph: WorldGraph | null;
  gameDataRegistry: GameDataRegistry | null;
  narrativeBundle: ProjectNarrativeBundle | null;
  focusedRoomId: string | null;
  importedPlaytestReport: PlaytestReport | null;
  sliceJobs: SliceJobRecord[];
  agentCheckpoints: AgentCheckpoint[];
  syncTarget: GodotSyncTargetRecord | null;
  vaultItems: VaultItem[];
  outgoingShareRecipe: ShareableRecipe | null;
  p2pOpen: boolean;
  autopilotOpen: boolean;
  wizardOpen: boolean;
  composerOpen: boolean;
  modelSettingsOpen: boolean;
  installDesktopOpen: boolean;
  lightingBakerOpen: boolean;
  inlineCommandTarget: InlineAgentTarget | null;
  workspaceRulesText: string;
  providers: ProviderConfig[];
  selectedProviderId: string;
  routingTable: TaskRoutingTable;
  providerAvailability: Record<string, boolean>;
  lastRoutingNotice: string | null;
  budgetCapUsd: number | null;
  costLedgerEntries: CostLedgerEntry[];
  budgetBanner: string | null;
  storageHealth: StorageHealthStatus | null;
  storageWarningDismissed: boolean;
  vaultEncryptionEnabled: boolean;
  vaultUnlocked: boolean;
  studioAdherence: AdherenceLevel;
  studioVariantCount: 1 | 2;
  vaultOpen: boolean;
  isLoading: boolean;
  errorMessage: string | null;

  initialize: () => Promise<void>;
  navigate: (route: ScreenRoute) => Promise<void>;
  setVaultOpen: (open: boolean) => void;
  setP2pOpen: (open: boolean) => void;
  setAutopilotOpen: (open: boolean) => void;
  setWizardOpen: (open: boolean) => void;
  setComposerOpen: (open: boolean) => void;
  setModelSettingsOpen: (open: boolean) => void;
  setInstallDesktopOpen: (open: boolean) => void;
  setLightingBakerOpen: (open: boolean) => void;
  setInlineCommandTarget: (target: InlineAgentTarget | null) => void;
  setWorkspaceRulesText: (text: string) => void;
  openShareModal: (recipe: ShareableRecipe) => void;
  closeShareModal: () => void;
  clearError: () => void;

  refreshProjects: () => Promise<void>;
  createProject: (name: string) => Promise<Project>;
  deleteProject: (projectId: string) => Promise<void>;
  patchActiveArtBible: (patch: Partial<ArtBible>) => Promise<void>;
  updateActiveArtBible: (artBible: ArtBible) => Promise<void>;
  updateActiveProjectName: (name: string) => Promise<void>;
  saveProjectReadinessSnapshot: (
    projectId: string,
    snapshot: GameReadinessSnapshot,
  ) => Promise<void>;
  addGoldenReference: (file: File) => Promise<void>;
  removeGoldenReference: (blobId: string) => Promise<void>;

  refreshProviders: () => Promise<void>;
  saveProvider: (config: ProviderConfig) => Promise<void>;
  deleteProvider: (id: string) => Promise<void>;
  enableVaultEncryption: (passphrase: string) => Promise<void>;
  unlockVault: (passphrase: string) => Promise<void>;
  lockVault: () => Promise<void>;
  disableVaultEncryption: (passphrase: string) => Promise<void>;
  setSelectedProviderId: (id: string) => void;
  setRoutingTable: (table: TaskRoutingTable, activateAutoRoute?: boolean) => void;
  setProviderAvailability: (availability: Record<string, boolean>) => void;
  setLastRoutingNotice: (notice: string | null) => void;
  setBudgetCapUsd: (capUsd: number | null) => void;
  setBudgetBanner: (banner: string | null) => void;
  refreshStorageHealth: (requestPersist?: boolean) => Promise<void>;
  dismissStorageWarning: () => void;
  recordCostLedgerEntry: (
    entry: Omit<CostLedgerEntry, 'id' | 'createdAt' | 'projectId'> & {
      readonly projectId?: string;
    },
  ) => void;
  clearCostLedger: () => void;
  checkAndReserveBudget: (estimatedUsd: number, task?: ModelTaskKind) => boolean;
  setStudioAdherence: (adherence: AdherenceLevel) => void;
  setStudioVariantCount: (count: 1 | 2) => void;

  refreshSpriteNodes: (projectId: string) => Promise<void>;
  refreshAudioAssets: (projectId: string) => Promise<void>;
  saveAudioAssetRecord: (asset: AudioAsset) => Promise<AudioAsset>;
  updateAudioAssetSignal: (
    assetId: string,
    projectId: string,
    eventSignal: SfxSignalBinding | undefined,
  ) => Promise<void>;
  deleteAudioAssetRecord: (assetId: string, projectId: string) => Promise<void>;
  patchProjectAudioBindings: (patch: Partial<AudioBindings>) => Promise<void>;
  setManifestSfxDisposition: (
    projectId: string,
    manifestItemId: string,
    disposition: SfxSignalBinding | null,
  ) => Promise<void>;

  refreshEntities: (projectId: string) => Promise<void>;
  saveEntityRecord: (entity: EntityDefinition) => Promise<EntityDefinition>;
  deleteEntityRecord: (entityId: string, projectId: string) => Promise<void>;
  refreshRooms: (projectId: string) => Promise<void>;
  saveRoomRecord: (room: StoredRoomRecord) => Promise<StoredRoomRecord>;
  deleteRoomRecord: (roomId: string, projectId: string) => Promise<void>;
  setFocusedRoomId: (roomId: string | null) => void;
  setImportedPlaytestReport: (report: PlaytestReport | null) => void;
  refreshWorldGraph: (projectId: string) => Promise<void>;
  saveWorldGraphRecord: (graph: WorldGraph) => Promise<WorldGraph>;
  commitWorldGraphMinimap: (
    graph: WorldGraph,
    pngBlob: Blob,
    atlasJson: string,
  ) => Promise<WorldGraph>;
  refreshGameDataRegistry: (projectId: string) => Promise<void>;
  saveGameDataRegistryRecord: (registry: GameDataRegistry) => Promise<GameDataRegistry>;
  refreshNarrativeBundle: (projectId: string) => Promise<void>;
  saveNarrativeBundleRecord: (bundle: ProjectNarrativeBundle) => Promise<ProjectNarrativeBundle>;
  appendNarrativeFontGlyphs: (
    projectId: string,
    missingChars: readonly string[],
  ) => Promise<ProjectNarrativeBundle>;
  refreshSliceJobs: (projectId: string) => Promise<void>;
  saveSliceJobRecord: (job: SliceJobRecord) => Promise<SliceJobRecord>;
  deleteSliceJobRecord: (jobId: string, projectId: string) => Promise<void>;
  refreshAgentCheckpoints: (projectId: string) => Promise<void>;
  refreshSyncTarget: (projectId: string) => Promise<void>;

  refreshVaultItems: () => Promise<void>;
  deleteVaultItemRecord: (vaultItemId: string) => Promise<void>;
  promoteSpriteToVault: (
    node: SpriteNode,
    options?: { name?: string; tags?: readonly string[]; sourceProjectName?: string },
  ) => Promise<VaultItem>;
  promoteShaderToVault: (
    name: string,
    shaderConfig: ShaderConfig,
    options?: { tags?: readonly string[]; sourceProjectName?: string },
  ) => Promise<VaultItem>;
  importVaultItemToActiveProject: (
    vaultItemId: string,
    options?: { targetSpriteNodeId?: string },
  ) => Promise<{ kind: VaultItem['kind']; spriteNode?: SpriteNode; audioAsset?: AudioAsset }>;
}
