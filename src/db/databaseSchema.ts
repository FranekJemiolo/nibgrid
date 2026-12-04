import Dexie, { type Table } from 'dexie';
import type { AgentCheckpoint } from '../agent/stagingTransactions';
import type { GameDataRegistry } from '../data/gameDataSchemas';
import type { EntityDefinition, GodotSyncTargetRecord } from '../domain/entitySchema';
import type { GameDesignSpec } from '../domain/gameDesignSpec';
import type { HeroSheetPack } from '../domain/heroSheet';
import type {
  AudioAsset,
  BlobRecord,
  Project,
  ProviderConfig,
  SpriteNode,
} from '../domain/schemas';
import type { VaultItem } from '../domain/vaultSchema';
import type { VaultMetaRecord } from '../providers/vaultCrypto';
import type { ProjectNarrativeBundle } from '../narrative/dialogueSchemas';
import type { StoredQaReportRecord } from '../processing/artDirectorQaSchema';
import type { StoredRoomRecord } from '../processing/roomLayoutCore';
import type { SliceJobRecord } from '../processing/sliceDagRunner';
import type { WorldGraph } from '../world/worldGraphCore';

export interface ProjectSummary {
  project: Project;
  spriteCount: number;
}

export class NibgridDatabase extends Dexie {
  projects!: Table<Project, string>;
  blobs!: Table<BlobRecord, string>;
  spriteNodes!: Table<SpriteNode, string>;
  providerConfigs!: Table<ProviderConfig, string>;
  audioAssets!: Table<AudioAsset, string>;
  entities!: Table<EntityDefinition, string>;
  syncTargets!: Table<GodotSyncTargetRecord, string>;
  vaultItems!: Table<VaultItem, string>;
  qaReports!: Table<StoredQaReportRecord, string>;
  rooms!: Table<StoredRoomRecord, string>;
  sliceJobs!: Table<SliceJobRecord, string>;
  agentCheckpoints!: Table<AgentCheckpoint, string>;
  worldGraphs!: Table<WorldGraph, string>;
  gameDataRegistries!: Table<GameDataRegistry, string>;
  narrativeBundles!: Table<ProjectNarrativeBundle, string>;
  gameDesignSpecs!: Table<GameDesignSpec, string>;
  vaultMeta!: Table<VaultMetaRecord, string>;
  heroSheets!: Table<HeroSheetPack, string>;

  constructor(dbName = 'nibgrid-db') {
    super(dbName);
    this.version(1).stores({
      projects: 'id, updatedAt, name',
      blobs: 'id, sha256, createdAt',
      spriteNodes: 'id, projectId, parentId, [projectId+createdAt]',
      providerConfigs: 'id, kind, updatedAt',
    });
    this.version(2).stores({
      projects: 'id, updatedAt, name',
      blobs: 'id, sha256, createdAt',
      spriteNodes: 'id, projectId, parentId, [projectId+createdAt]',
      providerConfigs: 'id, kind, updatedAt',
      audioAssets: 'id, projectId, presetId, createdAt',
    });
    this.version(3).stores({
      projects: 'id, updatedAt, name',
      blobs: 'id, sha256, createdAt',
      spriteNodes: 'id, projectId, parentId, [projectId+createdAt]',
      providerConfigs: 'id, kind, updatedAt',
      audioAssets: 'id, projectId, presetId, createdAt',
      entities: '&id, projectId, slug',
      syncTargets: '&projectId',
    });
    this.version(4).stores({
      projects: 'id, updatedAt, name',
      blobs: 'id, sha256, createdAt',
      spriteNodes: 'id, projectId, parentId, [projectId+createdAt]',
      providerConfigs: 'id, kind, updatedAt',
      audioAssets: 'id, projectId, presetId, createdAt',
      entities: '&id, projectId, slug',
      syncTargets: '&projectId',
      vaultItems: '&id, kind, name, createdAt',
    });
    this.version(5).stores({
      projects: 'id, updatedAt, name',
      blobs: 'id, sha256, createdAt',
      spriteNodes: 'id, projectId, parentId, [projectId+createdAt]',
      providerConfigs: 'id, kind, updatedAt',
      audioAssets: 'id, projectId, presetId, createdAt',
      entities: '&id, projectId, slug',
      syncTargets: '&projectId',
      vaultItems: '&id, kind, name, createdAt',
      qaReports: '&projectId, sheetHash',
    });
    this.version(6).stores({
      projects: 'id, updatedAt, name',
      blobs: 'id, sha256, createdAt',
      spriteNodes: 'id, projectId, parentId, [projectId+createdAt]',
      providerConfigs: 'id, kind, updatedAt',
      audioAssets: 'id, projectId, presetId, createdAt',
      entities: '&id, projectId, slug',
      syncTargets: '&projectId',
      vaultItems: '&id, kind, name, createdAt',
      qaReports: '&projectId, sheetHash',
      rooms: '&id, projectId, slug',
    });
    this.version(7).stores({
      projects: 'id, updatedAt, name',
      blobs: 'id, sha256, createdAt',
      spriteNodes: 'id, projectId, parentId, [projectId+createdAt]',
      providerConfigs: 'id, kind, updatedAt',
      audioAssets: 'id, projectId, presetId, createdAt',
      entities: '&id, projectId, slug',
      syncTargets: '&projectId',
      vaultItems: '&id, kind, name, createdAt',
      qaReports: '&projectId, sheetHash',
      rooms: '&id, projectId, slug',
      sliceJobs: '&id, projectId, status, updatedAt',
    });
    this.version(8).stores({
      projects: 'id, updatedAt, name',
      blobs: 'id, sha256, createdAt',
      spriteNodes: 'id, projectId, parentId, [projectId+createdAt]',
      providerConfigs: 'id, kind, updatedAt',
      audioAssets: 'id, projectId, presetId, createdAt',
      entities: '&id, projectId, slug',
      syncTargets: '&projectId',
      vaultItems: '&id, kind, name, createdAt',
      qaReports: '&projectId, sheetHash',
      rooms: '&id, projectId, slug',
      sliceJobs: '&id, projectId, status, updatedAt',
      agentCheckpoints: '&id, projectId, createdAt',
    });
    this.version(9).stores({
      projects: 'id, updatedAt, name',
      blobs: 'id, sha256, createdAt',
      spriteNodes: 'id, projectId, parentId, [projectId+createdAt]',
      providerConfigs: 'id, kind, updatedAt',
      audioAssets: 'id, projectId, presetId, createdAt',
      entities: '&id, projectId, slug',
      syncTargets: '&projectId',
      vaultItems: '&id, kind, name, createdAt',
      qaReports: '&projectId, sheetHash',
      rooms: '&id, projectId, slug',
      sliceJobs: '&id, projectId, status, updatedAt',
      agentCheckpoints: '&id, projectId, createdAt',
      worldGraphs: '&projectId, id, updatedAt',
    });
    this.version(10).stores({
      projects: 'id, updatedAt, name',
      blobs: 'id, sha256, createdAt',
      spriteNodes: 'id, projectId, parentId, [projectId+createdAt]',
      providerConfigs: 'id, kind, updatedAt',
      audioAssets: 'id, projectId, presetId, createdAt',
      entities: '&id, projectId, slug',
      syncTargets: '&projectId',
      vaultItems: '&id, kind, name, createdAt',
      qaReports: '&projectId, sheetHash',
      rooms: '&id, projectId, slug',
      sliceJobs: '&id, projectId, status, updatedAt',
      agentCheckpoints: '&id, projectId, createdAt',
      worldGraphs: '&projectId, id, updatedAt',
      gameDataRegistries: '&projectId, updatedAt',
    });
    this.version(11).stores({
      projects: 'id, updatedAt, name',
      blobs: 'id, sha256, createdAt',
      spriteNodes: 'id, projectId, parentId, [projectId+createdAt]',
      providerConfigs: 'id, kind, updatedAt',
      audioAssets: 'id, projectId, presetId, createdAt',
      entities: '&id, projectId, slug',
      syncTargets: '&projectId',
      vaultItems: '&id, kind, name, createdAt',
      qaReports: '&projectId, sheetHash',
      rooms: '&id, projectId, slug',
      sliceJobs: '&id, projectId, status, updatedAt',
      agentCheckpoints: '&id, projectId, createdAt',
      worldGraphs: '&projectId, id, updatedAt',
      gameDataRegistries: '&projectId, updatedAt',
      narrativeBundles: '&projectId, updatedAt',
    });
    this.version(12).stores({
      projects: 'id, updatedAt, name',
      blobs: 'id, sha256, createdAt',
      spriteNodes: 'id, projectId, parentId, [projectId+createdAt]',
      providerConfigs: 'id, kind, updatedAt',
      audioAssets: 'id, projectId, presetId, createdAt',
      entities: '&id, projectId, slug',
      syncTargets: '&projectId',
      vaultItems: '&id, kind, name, createdAt',
      qaReports: '&projectId, sheetHash',
      rooms: '&id, projectId, slug',
      sliceJobs: '&id, projectId, status, updatedAt',
      agentCheckpoints: '&id, projectId, createdAt',
      worldGraphs: '&projectId, id, updatedAt',
      gameDataRegistries: '&projectId, updatedAt',
      narrativeBundles: '&projectId, updatedAt',
      gameDesignSpecs: '&projectId, updatedAt',
    });
    this.version(13).stores({
      projects: 'id, updatedAt, name',
      blobs: 'id, sha256, createdAt',
      spriteNodes: 'id, projectId, parentId, [projectId+createdAt]',
      providerConfigs: 'id, kind, updatedAt',
      audioAssets: 'id, projectId, presetId, createdAt',
      entities: '&id, projectId, slug',
      syncTargets: '&projectId',
      vaultItems: '&id, kind, name, createdAt',
      qaReports: '&projectId, sheetHash',
      rooms: '&id, projectId, slug',
      sliceJobs: '&id, projectId, status, updatedAt',
      agentCheckpoints: '&id, projectId, createdAt',
      worldGraphs: '&projectId, id, updatedAt',
      gameDataRegistries: '&projectId, updatedAt',
      narrativeBundles: '&projectId, updatedAt',
      gameDesignSpecs: '&projectId, updatedAt',
      vaultMeta: '&id',
    });
    this.version(14).stores({
      projects: 'id, updatedAt, name',
      blobs: 'id, sha256, createdAt',
      spriteNodes: 'id, projectId, parentId, [projectId+createdAt]',
      providerConfigs: 'id, kind, updatedAt',
      audioAssets: 'id, projectId, presetId, createdAt',
      entities: '&id, projectId, slug',
      syncTargets: '&projectId',
      vaultItems: '&id, kind, name, createdAt',
      qaReports: '&projectId, sheetHash',
      rooms: '&id, projectId, slug',
      sliceJobs: '&id, projectId, status, updatedAt',
      agentCheckpoints: '&id, projectId, createdAt',
      worldGraphs: '&projectId, id, updatedAt',
      gameDataRegistries: '&projectId, updatedAt',
      narrativeBundles: '&projectId, updatedAt',
      gameDesignSpecs: '&projectId, updatedAt',
      vaultMeta: '&id',
      heroSheets: '&id, projectId, [projectId+characterSlug], updatedAt',
    });
  }
}

export const db = new NibgridDatabase();
