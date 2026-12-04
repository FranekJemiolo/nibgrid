import type { AgentCheckpoint } from '../agent/stagingTransactions';
import type { GameDataRegistry } from '../data/gameDataSchemas';
import type { EntityDefinition, GodotSyncTargetRecord } from '../domain/entitySchema';
import type { GameDesignSpec } from '../domain/gameDesignSpec';
import type { GameReadinessSnapshot } from '../domain/gameReadiness';
import type { HeroSheetPack } from '../domain/heroSheet';
import {
  ArtBibleSchema,
  AudioBindingsSchema,
  BlobRecordSchema,
  ProjectSchema,
  ProviderConfigSchema,
  SfxSignalBindingSchema,
  SpriteNodeSchema,
  createDefaultArtBible,
  type ArtBible,
  type AssetClass,
  type AudioAsset,
  type AudioBindings,
  type BitmapFontConfig,
  type BlobRecord,
  type InpaintHistoryEntry,
  type PoseClipDefinitionSchemaType,
  type PostProcessConfig,
  type Project,
  type ProviderConfig,
  type SfxSignalBinding,
  type ShaderConfig,
  type SpriteNode,
  type VfxFlipbookConfig,
} from '../domain/schemas';
import { VaultItemSchema, type VaultItem } from '../domain/vaultSchema';
import type { ProjectNarrativeBundle } from '../narrative/dialogueSchemas';
import type { StoredQaReportRecord } from '../processing/artDirectorQaSchema';
import { sha256Bytes } from '../processing/hash';
import { type EmissionBakeConfig, type NormalBakeConfig } from '../processing/normalEmissionBaker';
import type { StoredRoomRecord } from '../processing/roomLayoutCore';
import type { SliceJobRecord } from '../processing/sliceDagRunner';
import {
  VaultCryptoError,
  createVaultMetaRecord,
  decryptSecretWithKey,
  encryptSecretWithKey,
  unlockVaultKey,
} from '../providers/vaultCrypto';
import { GameDataRegistrySchema } from '../data/gameDataSchemas';
import { GameDesignSpecSchema } from '../domain/gameDesignSpec';
import { ProjectNarrativeBundleSchema } from '../narrative/dialogueSchemas';
import { WorldGraphSchema, type WorldGraph } from '../world/worldGraphCore';
import {
  commitPoseClipFramesImpl,
  commitProcessedSpritePixelsImpl,
  commitSpriteLightingBakeImpl,
  deleteAudioAssetImpl,
  getSyncTargetImpl,
  listAudioAssetsImpl,
  listEntitiesImpl,
  listRoomsImpl,
  listSliceJobsImpl,
  patchSpriteNodeWithProcessedBlobImpl,
  saveAudioAssetImpl,
  saveEntityImpl,
  saveRoomImpl,
  saveSliceJobImpl,
  saveSyncTargetImpl,
  updateAudioAssetSignalImpl,
} from './databaseAssetRepo';
import { cleanupOrphanedBlobsInTx, findOrphanBlobIds, getBlobGcTables } from './databaseOrphans';
import { NibgridDatabase, db, type ProjectSummary } from './databaseSchema';
import {
  appendNarrativeFontGlyphsImpl,
  buildPromotedArtBibleVaultItem,
  buildPromotedBmfontVaultItem,
  buildPromotedSfxVaultItem,
  buildPromotedShaderVaultItem,
  buildPromotedSpriteVaultItem,
  buildPromotedVfxVaultItem,
  commitWorldGraphWithMinimapImpl,
  deleteHeroSheetImpl,
  deleteProjectCascadeImpl,
  deleteVaultItemImpl,
  getAgentCheckpointImpl,
  getHeroSheetImpl,
  getQaReportImpl,
  importVaultItemToProjectImpl,
  listAgentCheckpointsImpl,
  listHeroSheetsImpl,
  saveAgentCheckpointImpl,
  saveGameDataRegistryImpl,
  saveGameDesignSpecImpl,
  saveHeroSheetImpl,
  saveNarrativeBundleImpl,
  saveQaReportImpl,
  saveVaultItemImpl,
  saveWorldGraphImpl,
} from './databaseWorldVaultRepo';

export const OFFLINE_MOCK_PROVIDER_ID = 'offline-mock';
export const ANTIGRAVITY_AGENT_PROVIDER_ID = 'antigravity-agent';

export { NibgridDatabase, db, findOrphanBlobIds, type ProjectSummary };

function createId(): string {
  return globalThis.crypto.randomUUID();
}

function nowIso(): string {
  return new Date().toISOString();
}

export function createDefaultMockProviderConfig(): ProviderConfig {
  return ProviderConfigSchema.parse({
    id: OFFLINE_MOCK_PROVIDER_ID,
    kind: 'mock',
    displayName: 'Offline Mock Provider',
    modelId: 'nibgrid-procedural-v1',
    endpointUrl: 'local://offline-mock',
    apiKey: '',
    enabled: true,
    capabilities: {
      supportsInpaint: true,
      supportsMultiRef: true,
      supportsSeed: true,
      isLocal: true,
    },
    updatedAt: nowIso(),
  });
}

export function createDefaultAntigravityProviderConfig(): ProviderConfig {
  return ProviderConfigSchema.parse({
    id: ANTIGRAVITY_AGENT_PROVIDER_ID,
    kind: 'antigravity-agent',
    displayName: 'Google Antigravity IDE / Agent Handoff',
    modelId: 'antigravity-ide-bridge-v1',
    endpointUrl: 'ide://antigravity-agent-bridge',
    apiKey: '',
    enabled: true,
    capabilities: {
      supportsInpaint: true,
      supportsMultiRef: true,
      supportsSeed: true,
      isLocal: true,
    },
    updatedAt: nowIso(),
  });
}

export class NibgridRepository {
  private readonly database: NibgridDatabase;
  private vaultSession: { key: CryptoKey; saltB64: string; iterations: number } | null = null;

  constructor(database: NibgridDatabase = db) {
    this.database = database;
  }

  private async hydrateProviderConfig(item: ProviderConfig): Promise<ProviderConfig> {
    const parsed = ProviderConfigSchema.parse(item);
    if (parsed.encryptedApiKey && this.vaultSession) {
      const plaintext = await decryptSecretWithKey(parsed.encryptedApiKey, this.vaultSession.key);
      return {
        ...parsed,
        apiKey: plaintext,
      };
    }
    return parsed;
  }

  async getVaultStatus(): Promise<{ encrypted: boolean; unlocked: boolean }> {
    const meta = await this.database.vaultMeta.get('primary');
    return {
      encrypted: Boolean(meta),
      unlocked: Boolean(meta && this.vaultSession),
    };
  }

  async enableVaultEncryption(passphrase: string, iterations?: number): Promise<ProviderConfig[]> {
    const existingMeta = await this.database.vaultMeta.get('primary');
    if (existingMeta && !this.vaultSession) {
      throw new VaultCryptoError(
        'VAULT_LOCKED',
        'Unlock the Provider Vault before changing its passphrase.',
      );
    }

    const currentConfigs = await this.listProviderConfigs();
    const { meta, key } = await createVaultMetaRecord(passphrase, iterations);
    const nextSession = {
      key,
      saltB64: meta.saltB64,
      iterations: meta.iterations,
    };

    const encryptedRows: ProviderConfig[] = [];
    for (const cfg of currentConfigs) {
      const secret = cfg.apiKey.trim();
      if (secret.length > 0) {
        const encryptedApiKey = await encryptSecretWithKey(
          cfg.apiKey,
          nextSession.key,
          nextSession.saltB64,
          nextSession.iterations,
        );
        encryptedRows.push(
          ProviderConfigSchema.parse({
            ...cfg,
            apiKey: '',
            encryptedApiKey,
            updatedAt: nowIso(),
          }),
        );
      } else {
        encryptedRows.push(
          ProviderConfigSchema.parse({
            ...cfg,
            apiKey: '',
            encryptedApiKey: undefined,
          }),
        );
      }
    }

    await this.database.transaction(
      'rw',
      this.database.vaultMeta,
      this.database.providerConfigs,
      async () => {
        await this.database.vaultMeta.put(meta);
        if (encryptedRows.length > 0) {
          await this.database.providerConfigs.bulkPut(encryptedRows);
        }
      },
    );

    this.vaultSession = nextSession;
    return this.listProviderConfigs();
  }

  async unlockVault(passphrase: string): Promise<ProviderConfig[]> {
    const meta = await this.database.vaultMeta.get('primary');
    if (!meta) {
      this.vaultSession = null;
      return this.listProviderConfigs();
    }
    const key = await unlockVaultKey(passphrase, meta);
    this.vaultSession = {
      key,
      saltB64: meta.saltB64,
      iterations: meta.iterations,
    };
    return this.listProviderConfigs();
  }

  lockVault(): void {
    this.vaultSession = null;
  }

  async disableVaultEncryption(passphrase: string): Promise<ProviderConfig[]> {
    const meta = await this.database.vaultMeta.get('primary');
    if (!meta) {
      this.vaultSession = null;
      return this.listProviderConfigs();
    }

    const decryptedConfigs = await this.unlockVault(passphrase);
    const plainRows = decryptedConfigs.map((cfg) =>
      ProviderConfigSchema.parse({
        ...cfg,
        encryptedApiKey: undefined,
        updatedAt: nowIso(),
      }),
    );

    await this.database.transaction(
      'rw',
      this.database.vaultMeta,
      this.database.providerConfigs,
      async () => {
        if (plainRows.length > 0) {
          await this.database.providerConfigs.bulkPut(plainRows);
        }
        await this.database.vaultMeta.delete('primary');
      },
    );

    this.vaultSession = null;
    return this.listProviderConfigs();
  }

  async ensureDefaultProviderConfigs(): Promise<ProviderConfig[]> {
    const existing = await this.database.providerConfigs.toArray();
    if (!existing.some((cfg) => cfg.id === OFFLINE_MOCK_PROVIDER_ID)) {
      await this.database.providerConfigs.put(createDefaultMockProviderConfig());
    }
    if (!existing.some((cfg) => cfg.id === ANTIGRAVITY_AGENT_PROVIDER_ID)) {
      await this.database.providerConfigs.put(createDefaultAntigravityProviderConfig());
    }
    const all = await this.database.providerConfigs.toArray();
    const priority = (id: string): number => {
      if (id === OFFLINE_MOCK_PROVIDER_ID) return 0;
      if (id === ANTIGRAVITY_AGENT_PROVIDER_ID) return 1;
      return 2;
    };
    const sorted = all
      .map((item) => ProviderConfigSchema.parse(item))
      .sort((a, b) => priority(a.id) - priority(b.id));
    return Promise.all(sorted.map((item) => this.hydrateProviderConfig(item)));
  }

  async listProviderConfigs(): Promise<ProviderConfig[]> {
    return this.ensureDefaultProviderConfigs();
  }

  async saveProviderConfig(config: ProviderConfig): Promise<ProviderConfig> {
    const validated = ProviderConfigSchema.parse({
      ...config,
      updatedAt: nowIso(),
    });
    const meta = await this.database.vaultMeta.get('primary');
    if (meta) {
      if (validated.apiKey.trim().length > 0) {
        if (!this.vaultSession) {
          throw new VaultCryptoError(
            'VAULT_LOCKED',
            'Unlock Provider Vault before saving a new API key.',
          );
        }
        const encryptedApiKey = await encryptSecretWithKey(
          validated.apiKey,
          this.vaultSession.key,
          this.vaultSession.saltB64,
          this.vaultSession.iterations,
        );
        const stored = ProviderConfigSchema.parse({
          ...validated,
          apiKey: '',
          encryptedApiKey,
        });
        await this.database.providerConfigs.put(stored);
        return {
          ...stored,
          apiKey: validated.apiKey,
        };
      }

      const existing = await this.database.providerConfigs.get(validated.id);
      const stored = ProviderConfigSchema.parse({
        ...validated,
        apiKey: '',
        encryptedApiKey: validated.encryptedApiKey ?? existing?.encryptedApiKey,
      });
      await this.database.providerConfigs.put(stored);
      return this.hydrateProviderConfig(stored);
    }

    await this.database.providerConfigs.put(validated);
    return validated;
  }

  async deleteProviderConfig(id: string): Promise<void> {
    if (id === OFFLINE_MOCK_PROVIDER_ID || id === ANTIGRAVITY_AGENT_PROVIDER_ID) {
      throw new Error('Built-in local providers cannot be deleted.');
    }
    await this.database.providerConfigs.delete(id);
  }

  async createProject(name: string, artBible?: ArtBible): Promise<Project> {
    const timestamp = nowIso();
    const project = ProjectSchema.parse({
      id: createId(),
      name,
      artBible: artBible ? ArtBibleSchema.parse(artBible) : createDefaultArtBible(),
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    await this.database.projects.put(project);
    return project;
  }

  async getProject(projectId: string): Promise<Project | undefined> {
    const found = await this.database.projects.get(projectId);
    if (!found) return undefined;
    return ProjectSchema.parse(found);
  }

  async listProjectsWithCounts(): Promise<ProjectSummary[]> {
    const projects = await this.database.projects.orderBy('updatedAt').reverse().toArray();
    const nodes = await this.database.spriteNodes.toArray();

    const countByProject = new Map<string, number>();
    for (const node of nodes) {
      const validNode = SpriteNodeSchema.parse(node);
      countByProject.set(validNode.projectId, (countByProject.get(validNode.projectId) ?? 0) + 1);
    }

    return projects.map((rawProject) => {
      const project = ProjectSchema.parse(rawProject);
      return {
        project,
        spriteCount: countByProject.get(project.id) ?? 0,
      };
    });
  }

  async updateProjectMeta(
    projectId: string,
    updates: {
      name?: string;
      artBible?: ArtBible;
      audioBindings?: AudioBindings;
      manifestSfxDispositions?: Record<string, SfxSignalBinding>;
      readinessSnapshot?: GameReadinessSnapshot;
    },
  ): Promise<Project> {
    const existing = await this.getProject(projectId);
    if (!existing) {
      throw new Error(`Project "${projectId}" not found.`);
    }

    const updated = ProjectSchema.parse({
      ...existing,
      name: updates.name ?? existing.name,
      artBible: updates.artBible ? ArtBibleSchema.parse(updates.artBible) : existing.artBible,
      audioBindings:
        updates.audioBindings !== undefined
          ? AudioBindingsSchema.parse(updates.audioBindings)
          : existing.audioBindings,
      manifestSfxDispositions:
        updates.manifestSfxDispositions !== undefined
          ? updates.manifestSfxDispositions
          : existing.manifestSfxDispositions,
      readinessSnapshot:
        updates.readinessSnapshot !== undefined
          ? updates.readinessSnapshot
          : existing.readinessSnapshot,
      updatedAt: nowIso(),
    });

    await this.database.projects.put(updated);
    await this.cleanupOrphanedBlobs();
    return updated;
  }

  async updateProjectManifestSfxDispositions(
    projectId: string,
    dispositions: Record<string, SfxSignalBinding>,
  ): Promise<Project> {
    const validated: Record<string, SfxSignalBinding> = {};
    for (const [k, v] of Object.entries(dispositions)) {
      validated[k] = SfxSignalBindingSchema.parse(v);
    }
    return this.updateProjectMeta(projectId, { manifestSfxDispositions: validated });
  }

  async updateProjectArtBible(projectId: string, artBible: ArtBible): Promise<Project> {
    return this.updateProjectMeta(projectId, { artBible });
  }

  async storeBlob(blob: Blob, explicitMimeType?: string): Promise<BlobRecord> {
    const arrayBuffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    const sha256 = await sha256Bytes(bytes);
    const mimeType = explicitMimeType ?? (blob.type || 'application/octet-stream');

    const record = BlobRecordSchema.parse({
      id: createId(),
      mimeType,
      bytes: new Blob([bytes], { type: mimeType }),
      sha256,
      createdAt: nowIso(),
    });

    await this.database.blobs.put(record);
    return record;
  }

  async storeBlobDeduplicated(
    input: Blob | Uint8Array,
    explicitMimeType = 'application/octet-stream',
  ): Promise<BlobRecord> {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(await input.arrayBuffer());
    const mimeType =
      input instanceof Uint8Array
        ? explicitMimeType
        : explicitMimeType || input.type || 'application/octet-stream';
    const sha256 = await sha256Bytes(bytes);

    const existing = await this.database.blobs.where('sha256').equals(sha256).first();
    if (existing) {
      return BlobRecordSchema.parse(existing);
    }

    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const record = BlobRecordSchema.parse({
      id: createId(),
      mimeType,
      bytes: new Blob([copy.buffer], { type: mimeType }),
      sha256,
      createdAt: nowIso(),
    });
    await this.database.blobs.put(record);
    return record;
  }

  async getBlob(blobId: string): Promise<BlobRecord | undefined> {
    const found = await this.database.blobs.get(blobId);
    if (!found) return undefined;
    return BlobRecordSchema.parse(found);
  }

  async addGoldenReference(projectId: string, file: Blob): Promise<Project> {
    const project = await this.getProject(projectId);
    if (!project) {
      throw new Error(`Project "${projectId}" not found.`);
    }
    if (project.artBible.goldenReferenceBlobIds.length >= 3) {
      throw new Error('At most 3 Golden Reference images are allowed per project.');
    }

    const blobRecord = await this.storeBlob(file);
    const nextArtBible = ArtBibleSchema.parse({
      ...project.artBible,
      goldenReferenceBlobIds: [...project.artBible.goldenReferenceBlobIds, blobRecord.id],
    });
    return this.updateProjectArtBible(projectId, nextArtBible);
  }

  async removeGoldenReference(projectId: string, blobId: string): Promise<Project> {
    const project = await this.getProject(projectId);
    if (!project) {
      throw new Error(`Project "${projectId}" not found.`);
    }

    const nextIds = project.artBible.goldenReferenceBlobIds.filter((id) => id !== blobId);
    const nextArtBible = ArtBibleSchema.parse({
      ...project.artBible,
      goldenReferenceBlobIds: nextIds,
    });
    return this.updateProjectArtBible(projectId, nextArtBible);
  }

  async listSpriteNodes(projectId: string): Promise<SpriteNode[]> {
    const rows = await this.database.spriteNodes.where('projectId').equals(projectId).toArray();
    const validated = rows.map((row) => SpriteNodeSchema.parse(row));
    return validated.sort((a, b) => {
      const timeCmp = a.generationMeta.createdAt.localeCompare(b.generationMeta.createdAt);
      if (timeCmp !== 0) return timeCmp;
      const kindCmp = (a.kind === 'sketch' ? 0 : 1) - (b.kind === 'sketch' ? 0 : 1);
      if (kindCmp !== 0) return kindCmp;
      return a.id.localeCompare(b.id);
    });
  }

  async saveSpriteNode(node: SpriteNode): Promise<SpriteNode> {
    const validated = SpriteNodeSchema.parse(node);
    await this.database.transaction('rw', getBlobGcTables(this.database), async () => {
      const existing = await this.database.spriteNodes.get(validated.id);
      await this.database.spriteNodes.put(validated);
      await this.database.projects
        .where('id')
        .equals(validated.projectId)
        .modify({ updatedAt: nowIso() });
      if (existing) {
        await cleanupOrphanedBlobsInTx(this.database);
      }
    });
    return validated;
  }

  /**
   * Atomically reads, transforms, validates, and commits a `SpriteNode` update inside one
   * serialized Dexie `'rw'` transaction so overlapping tab/worker saves never clobber sibling fields.
   */
  async patchSpriteNode(
    nodeId: string,
    updater: (existing: SpriteNode) => SpriteNode,
  ): Promise<SpriteNode | null> {
    let updated: SpriteNode | null = null;
    await this.database.transaction('rw', getBlobGcTables(this.database), async () => {
      const existing = await this.database.spriteNodes.get(nodeId);
      if (!existing) return;
      const validated = SpriteNodeSchema.parse(updater(existing));
      await this.database.spriteNodes.put(validated);
      await this.database.projects
        .where('id')
        .equals(validated.projectId)
        .modify({ updatedAt: nowIso() });
      await cleanupOrphanedBlobsInTx(this.database);
      updated = validated;
    });
    return updated;
  }

  async deleteSpriteNode(nodeId: string): Promise<void> {
    await this.database.transaction(
      'rw',
      [...getBlobGcTables(this.database), this.database.qaReports],
      async () => {
        const node = await this.database.spriteNodes.get(nodeId);
        if (!node) return;
        await this.database.spriteNodes.delete(nodeId);
        await this.database.qaReports.delete(node.projectId);
        await cleanupOrphanedBlobsInTx(this.database);
      },
    );
  }

  async commitProcessedSpritePixels(
    nodeId: string,
    pngBlob: Blob,
    updates: {
      manualPixelEditCount?: number;
      inpaintHistory?: readonly InpaintHistoryEntry[];
      postProcessConfig?: PostProcessConfig;
      recipeArtBibleHash?: string;
      assetClass?: AssetClass;
    } = {},
  ): Promise<SpriteNode> {
    return commitProcessedSpritePixelsImpl(this.database, nodeId, pngBlob, updates);
  }

  async patchSpriteNodeWithProcessedBlob(
    nodeId: string,
    pngBlob: Blob,
    updater: (existing: SpriteNode, processedBlobId: string) => SpriteNode,
  ): Promise<SpriteNode | null> {
    return patchSpriteNodeWithProcessedBlobImpl(this.database, nodeId, pngBlob, updater);
  }

  async commitPoseClipFrames(
    nodeId: string,
    clipBase: PoseClipDefinitionSchemaType,
    framePngBlobs: readonly Blob[],
    stripPngBlob: Blob,
    assetClass?: AssetClass,
  ): Promise<{ node: SpriteNode; poseClip: PoseClipDefinitionSchemaType }> {
    return commitPoseClipFramesImpl(
      this.database,
      nodeId,
      clipBase,
      framePngBlobs,
      stripPngBlob,
      assetClass,
    );
  }

  async commitSpriteLightingBake(
    nodeId: string,
    opts: {
      readonly normalPngBlob: Blob;
      readonly emissionPngBlob?: Blob | null;
      readonly normalConfig: NormalBakeConfig;
      readonly emissionConfig: EmissionBakeConfig;
      readonly emissivePixelCount: number;
      readonly occluderVertexCount: number;
    },
  ): Promise<SpriteNode> {
    return commitSpriteLightingBakeImpl(this.database, nodeId, opts);
  }

  async listAudioAssets(projectId: string): Promise<AudioAsset[]> {
    return listAudioAssetsImpl(this.database, projectId);
  }

  async saveAudioAsset(asset: AudioAsset): Promise<AudioAsset> {
    return saveAudioAssetImpl(this.database, asset);
  }

  async updateAudioAssetSignal(
    assetId: string,
    eventSignal: SfxSignalBinding | undefined,
  ): Promise<AudioAsset | undefined> {
    return updateAudioAssetSignalImpl(this.database, assetId, eventSignal);
  }

  async deleteAudioAsset(assetId: string): Promise<void> {
    return deleteAudioAssetImpl(this.database, assetId);
  }

  async listEntities(projectId: string): Promise<EntityDefinition[]> {
    return listEntitiesImpl(this.database, projectId);
  }

  async saveEntity(entity: EntityDefinition): Promise<EntityDefinition> {
    return saveEntityImpl(this.database, entity);
  }

  async deleteEntity(entityId: string): Promise<void> {
    await this.database.entities.delete(entityId);
  }

  async listRooms(projectId: string): Promise<StoredRoomRecord[]> {
    return listRoomsImpl(this.database, projectId);
  }

  async saveRoom(room: StoredRoomRecord): Promise<StoredRoomRecord> {
    return saveRoomImpl(this.database, room);
  }

  async deleteRoom(roomId: string): Promise<void> {
    await this.database.rooms.delete(roomId);
  }

  async listSliceJobs(projectId: string): Promise<SliceJobRecord[]> {
    return listSliceJobsImpl(this.database, projectId);
  }

  async getSliceJob(jobId: string): Promise<SliceJobRecord | undefined> {
    const found = await this.database.sliceJobs.get(jobId);
    return found
      ? (await import('../processing/sliceDagRunner')).SliceJobRecordSchema.parse(found)
      : undefined;
  }

  async saveSliceJob(job: SliceJobRecord): Promise<SliceJobRecord> {
    return saveSliceJobImpl(this.database, job);
  }

  async deleteSliceJob(jobId: string): Promise<void> {
    await this.database.sliceJobs.delete(jobId);
  }

  async getSyncTarget(projectId: string): Promise<GodotSyncTargetRecord | undefined> {
    return getSyncTargetImpl(this.database, projectId);
  }

  async saveSyncTarget(record: GodotSyncTargetRecord): Promise<GodotSyncTargetRecord> {
    return saveSyncTargetImpl(this.database, record);
  }

  async clearSyncTarget(projectId: string): Promise<void> {
    await this.database.syncTargets.delete(projectId);
  }

  async listVaultItems(): Promise<VaultItem[]> {
    const rows = await this.database.vaultItems.orderBy('createdAt').reverse().toArray();
    return rows.map((row) => VaultItemSchema.parse(row));
  }

  async getVaultItem(id: string): Promise<VaultItem | undefined> {
    const found = await this.database.vaultItems.get(id);
    return found ? VaultItemSchema.parse(found) : undefined;
  }

  async saveVaultItem(item: VaultItem): Promise<VaultItem> {
    return saveVaultItemImpl(this.database, item);
  }

  async getWorldGraph(projectId: string): Promise<WorldGraph | undefined> {
    const found = await this.database.worldGraphs.get(projectId);
    return found ? WorldGraphSchema.parse(found) : undefined;
  }

  async saveWorldGraph(graph: WorldGraph): Promise<WorldGraph> {
    return saveWorldGraphImpl(this.database, graph);
  }

  async commitWorldGraphWithMinimap(
    graph: WorldGraph,
    minimapPngBlob: Blob,
    minimapAtlasJson: string,
  ): Promise<WorldGraph> {
    return commitWorldGraphWithMinimapImpl(this.database, graph, minimapPngBlob, minimapAtlasJson);
  }

  async getGameDataRegistry(projectId: string): Promise<GameDataRegistry | undefined> {
    const found = await this.database.gameDataRegistries.get(projectId);
    return found ? GameDataRegistrySchema.parse(found) : undefined;
  }

  async saveGameDataRegistry(registry: GameDataRegistry): Promise<GameDataRegistry> {
    return saveGameDataRegistryImpl(this.database, registry);
  }

  async getNarrativeBundle(projectId: string): Promise<ProjectNarrativeBundle | undefined> {
    const found = await this.database.narrativeBundles.get(projectId);
    return found ? ProjectNarrativeBundleSchema.parse(found) : undefined;
  }

  async getGameDesignSpec(projectId: string): Promise<GameDesignSpec | undefined> {
    const found = await this.database.gameDesignSpecs.get(projectId);
    return found ? GameDesignSpecSchema.parse(found) : undefined;
  }

  async saveGameDesignSpec(spec: GameDesignSpec): Promise<GameDesignSpec> {
    return saveGameDesignSpecImpl(this.database, spec);
  }

  async saveNarrativeBundle(bundle: ProjectNarrativeBundle): Promise<ProjectNarrativeBundle> {
    return saveNarrativeBundleImpl(this.database, bundle);
  }

  async appendNarrativeFontGlyphs(
    projectId: string,
    missingChars: readonly string[],
  ): Promise<ProjectNarrativeBundle> {
    return appendNarrativeFontGlyphsImpl(this.database, projectId, missingChars);
  }

  async deleteVaultItem(id: string): Promise<void> {
    return deleteVaultItemImpl(this.database, id);
  }

  async promoteSpriteNodeToVault(
    node: SpriteNode,
    options?: {
      readonly name?: string;
      readonly tags?: readonly string[];
      readonly sourceProjectName?: string;
    },
  ): Promise<VaultItem> {
    return this.saveVaultItem(buildPromotedSpriteVaultItem(node, options));
  }

  async promoteShaderToVault(
    name: string,
    shaderConfig: ShaderConfig,
    options?: { readonly tags?: readonly string[]; readonly sourceProjectName?: string },
  ): Promise<VaultItem> {
    return this.saveVaultItem(buildPromotedShaderVaultItem(name, shaderConfig, options));
  }

  async promoteBmfontToVault(
    name: string,
    bitmapFont: BitmapFontConfig,
    options?: { readonly tags?: readonly string[]; readonly sourceProjectName?: string },
  ): Promise<VaultItem> {
    return this.saveVaultItem(buildPromotedBmfontVaultItem(name, bitmapFont, options));
  }

  async promoteVfxToVault(
    name: string,
    vfxFlipbook: VfxFlipbookConfig,
    options?: { readonly tags?: readonly string[]; readonly sourceProjectName?: string },
  ): Promise<VaultItem> {
    return this.saveVaultItem(buildPromotedVfxVaultItem(name, vfxFlipbook, options));
  }

  async promoteSfxToVault(
    asset: AudioAsset,
    options?: {
      readonly name?: string;
      readonly tags?: readonly string[];
      readonly sourceProjectName?: string;
    },
  ): Promise<VaultItem> {
    return this.saveVaultItem(buildPromotedSfxVaultItem(asset, options));
  }

  async promoteArtBibleToVault(
    name: string,
    artBible: ArtBible,
    options?: { readonly tags?: readonly string[]; readonly sourceProjectName?: string },
  ): Promise<VaultItem> {
    return this.saveVaultItem(buildPromotedArtBibleVaultItem(name, artBible, options));
  }

  async importVaultItemToProject(
    vaultItemId: string,
    targetProjectId: string,
    options?: { readonly targetSpriteNodeId?: string },
  ): Promise<{
    readonly kind: VaultItem['kind'];
    readonly spriteNode?: SpriteNode;
    readonly audioAsset?: AudioAsset;
  }> {
    return importVaultItemToProjectImpl(this, vaultItemId, targetProjectId, options);
  }

  async deleteProjectCascade(projectId: string): Promise<void> {
    return deleteProjectCascadeImpl(this.database, projectId);
  }

  async listAgentCheckpoints(projectId: string): Promise<AgentCheckpoint[]> {
    return listAgentCheckpointsImpl(this.database, projectId);
  }

  async getAgentCheckpoint(id: string): Promise<AgentCheckpoint | undefined> {
    return getAgentCheckpointImpl(this.database, id);
  }

  async saveAgentCheckpoint(record: AgentCheckpoint): Promise<AgentCheckpoint> {
    return saveAgentCheckpointImpl(this.database, record);
  }

  async deleteAgentCheckpoint(id: string): Promise<void> {
    await this.database.agentCheckpoints.delete(id);
  }

  async getQaReport(projectId: string): Promise<StoredQaReportRecord | undefined> {
    return getQaReportImpl(this.database, projectId);
  }

  async saveQaReport(record: StoredQaReportRecord): Promise<StoredQaReportRecord> {
    return saveQaReportImpl(this.database, record);
  }

  async deleteQaReport(projectId: string): Promise<void> {
    await this.database.qaReports.delete(projectId);
  }

  async listHeroSheets(projectId: string): Promise<HeroSheetPack[]> {
    return listHeroSheetsImpl(this.database, projectId);
  }

  async getHeroSheet(id: string): Promise<HeroSheetPack | undefined> {
    return getHeroSheetImpl(this.database, id);
  }

  async saveHeroSheet(sheet: HeroSheetPack): Promise<HeroSheetPack> {
    return saveHeroSheetImpl(this.database, sheet);
  }

  async deleteHeroSheet(id: string): Promise<void> {
    return deleteHeroSheetImpl(this.database, id);
  }

  async cleanupOrphanedBlobs(): Promise<number> {
    return this.database.transaction('rw', getBlobGcTables(this.database), async () =>
      cleanupOrphanedBlobsInTx(this.database),
    );
  }
}

export const repository = new NibgridRepository(db);
