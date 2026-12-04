import { AgentCheckpointSchema, type AgentCheckpoint } from '../agent/stagingTransactions';
import { GameDataRegistrySchema, type GameDataRegistry } from '../data/gameDataSchemas';
import { GameDesignSpecSchema, type GameDesignSpec } from '../domain/gameDesignSpec';
import { HeroSheetPackSchema, type HeroSheetPack } from '../domain/heroSheet';
import {
  AudioAssetSchema,
  SpriteNodeSchema,
  type ArtBible,
  type AudioAsset,
  type BitmapFontConfig,
  type Project,
  type ShaderConfig,
  type SpriteNode,
  type VfxFlipbookConfig,
} from '../domain/schemas';
import {
  VaultItemSchema,
  buildArtBibleVaultItem,
  buildBmfontVaultItem,
  buildSfxVaultItem,
  buildShaderVaultItem,
  buildSpriteVaultItem,
  buildVfxVaultItem,
  parseVaultPayload,
  type VaultItem,
} from '../domain/vaultSchema';
import {
  ProjectNarrativeBundleSchema,
  createDefaultProjectNarrative,
  type ProjectNarrativeBundle,
} from '../narrative/dialogueSchemas';
import {
  StoredQaReportRecordSchema,
  type StoredQaReportRecord,
} from '../processing/artDirectorQaSchema';
import { sha256Bytes } from '../processing/hash';
import { WorldGraphSchema, type WorldGraph } from '../world/worldGraphCore';
import { cleanupOrphanedBlobsInTx, getBlobGcTables, upsertPngBlobInTx } from './databaseOrphans';
import type { NibgridDatabase } from './databaseSchema';

function createId(): string {
  return globalThis.crypto.randomUUID();
}

function nowIso(): string {
  return new Date().toISOString();
}

export async function saveWorldGraphImpl(
  database: NibgridDatabase,
  graph: WorldGraph,
): Promise<WorldGraph> {
  const validated = WorldGraphSchema.parse({
    ...graph,
    updatedAt: graph.updatedAt || Date.now(),
  });
  await database.transaction('rw', [database.worldGraphs, database.projects], async () => {
    await database.worldGraphs.put(validated);
    await database.projects.where('id').equals(validated.projectId).modify({ updatedAt: nowIso() });
  });
  return validated;
}

export async function commitWorldGraphWithMinimapImpl(
  database: NibgridDatabase,
  graph: WorldGraph,
  minimapPngBlob: Blob,
  minimapAtlasJson: string,
): Promise<WorldGraph> {
  const bytes = new Uint8Array(await minimapPngBlob.arrayBuffer());
  const sha256 = await sha256Bytes(bytes);

  return database.transaction('rw', getBlobGcTables(database), async () => {
    const minimapBlobId = await upsertPngBlobInTx(database, bytes, sha256);
    const nextGraph = WorldGraphSchema.parse({
      ...graph,
      minimapBlobId,
      minimapAtlasJson,
      updatedAt: Date.now(),
    });
    await database.worldGraphs.put(nextGraph);
    await database.projects.where('id').equals(nextGraph.projectId).modify({ updatedAt: nowIso() });
    await cleanupOrphanedBlobsInTx(database);
    return nextGraph;
  });
}

export async function saveGameDataRegistryImpl(
  database: NibgridDatabase,
  registry: GameDataRegistry,
): Promise<GameDataRegistry> {
  const validated = GameDataRegistrySchema.parse({
    ...registry,
    updatedAt: registry.updatedAt || Date.now(),
  });
  await database.transaction('rw', [database.gameDataRegistries, database.projects], async () => {
    await database.gameDataRegistries.put(validated);
    await database.projects.where('id').equals(validated.projectId).modify({ updatedAt: nowIso() });
  });
  return validated;
}

export async function saveGameDesignSpecImpl(
  database: NibgridDatabase,
  spec: GameDesignSpec,
): Promise<GameDesignSpec> {
  const validated = GameDesignSpecSchema.parse({
    ...spec,
    updatedAt: spec.updatedAt || Date.now(),
  });
  await database.transaction('rw', [database.gameDesignSpecs, database.projects], async () => {
    await database.gameDesignSpecs.put(validated);
    await database.projects.where('id').equals(validated.projectId).modify({ updatedAt: nowIso() });
  });
  return validated;
}

export async function saveNarrativeBundleImpl(
  database: NibgridDatabase,
  bundle: ProjectNarrativeBundle,
): Promise<ProjectNarrativeBundle> {
  const validated = ProjectNarrativeBundleSchema.parse({
    ...bundle,
    updatedAt: nowIso(),
  });
  await database.transaction('rw', [database.narrativeBundles, database.projects], async () => {
    await database.narrativeBundles.put(validated);
    await database.projects
      .where('id')
      .equals(validated.projectId)
      .modify({ updatedAt: validated.updatedAt });
  });
  return validated;
}

export async function appendNarrativeFontGlyphsImpl(
  database: NibgridDatabase,
  projectId: string,
  missingChars: readonly string[],
): Promise<ProjectNarrativeBundle> {
  return database.transaction(
    'rw',
    [database.narrativeBundles, database.spriteNodes, database.projects],
    async () => {
      const existing = await database.narrativeBundles.get(projectId);
      const base = existing
        ? ProjectNarrativeBundleSchema.parse(existing)
        : createDefaultProjectNarrative(projectId);
      const existingSet = new Set(Array.from(base.fontCharset));
      for (const ch of missingChars) {
        for (const glyph of ch) {
          existingSet.add(glyph);
        }
      }
      const mergedCharset = Array.from(existingSet).join('');
      const updatedBundle = ProjectNarrativeBundleSchema.parse({
        ...base,
        fontCharset: mergedCharset,
        updatedAt: nowIso(),
      });
      await database.narrativeBundles.put(updatedBundle);

      const nodes = await database.spriteNodes.where('projectId').equals(projectId).toArray();
      for (const rawNode of nodes) {
        if (!rawNode.bitmapFont) continue;
        const nodeCharsetSet = new Set(Array.from(rawNode.bitmapFont.customCharset));
        for (const glyph of Array.from(mergedCharset)) {
          nodeCharsetSet.add(glyph);
        }
        const updatedNode = SpriteNodeSchema.parse({
          ...rawNode,
          bitmapFont: {
            ...rawNode.bitmapFont,
            charsetPreset: 'custom',
            customCharset: Array.from(nodeCharsetSet).join('').slice(0, 1024),
          },
        });
        await database.spriteNodes.put(updatedNode);
      }

      await database.projects
        .where('id')
        .equals(projectId)
        .modify({ updatedAt: updatedBundle.updatedAt });
      return updatedBundle;
    },
  );
}

export interface VaultImportRepoBridge {
  getVaultItem(id: string): Promise<VaultItem | undefined>;
  getProject(id: string): Promise<Project | undefined>;
  saveSpriteNode(node: SpriteNode): Promise<SpriteNode>;
  saveAudioAsset(asset: AudioAsset): Promise<AudioAsset>;
  updateProjectArtBible(projectId: string, artBible: ArtBible): Promise<Project>;
  listSpriteNodes(projectId: string): Promise<SpriteNode[]>;
}

export async function saveVaultItemImpl(
  database: NibgridDatabase,
  item: VaultItem,
): Promise<VaultItem> {
  const validated = VaultItemSchema.parse(item);
  await database.vaultItems.put(validated);
  return validated;
}

export async function deleteVaultItemImpl(database: NibgridDatabase, id: string): Promise<void> {
  await database.transaction('rw', getBlobGcTables(database), async () => {
    const found = await database.vaultItems.get(id);
    if (!found) return;
    await database.vaultItems.delete(id);
    await cleanupOrphanedBlobsInTx(database);
  });
}

export function buildPromotedSpriteVaultItem(
  node: SpriteNode,
  options?: {
    readonly name?: string;
    readonly tags?: readonly string[];
    readonly sourceProjectName?: string;
  },
): VaultItem {
  const label =
    options?.name?.trim() ||
    node.generationMeta.promptDelta.trim() ||
    `${node.kind} #${node.generationMeta.seed}`;
  return buildSpriteVaultItem({
    id: createId(),
    name: label.slice(0, 120),
    node,
    tags: options?.tags,
    sourceProjectName: options?.sourceProjectName,
  });
}

export function buildPromotedShaderVaultItem(
  name: string,
  shaderConfig: ShaderConfig,
  options?: { readonly tags?: readonly string[]; readonly sourceProjectName?: string },
): VaultItem {
  return buildShaderVaultItem({
    id: createId(),
    name: name.trim().slice(0, 120) || `Shader (${shaderConfig.presetId})`,
    shaderConfig,
    tags: options?.tags,
    sourceProjectName: options?.sourceProjectName,
  });
}

export function buildPromotedBmfontVaultItem(
  name: string,
  bitmapFont: BitmapFontConfig,
  options?: { readonly tags?: readonly string[]; readonly sourceProjectName?: string },
): VaultItem {
  return buildBmfontVaultItem({
    id: createId(),
    name: name.trim().slice(0, 120) || bitmapFont.fontName,
    bitmapFont,
    tags: options?.tags,
    sourceProjectName: options?.sourceProjectName,
  });
}

export function buildPromotedVfxVaultItem(
  name: string,
  vfxFlipbook: VfxFlipbookConfig,
  options?: { readonly tags?: readonly string[]; readonly sourceProjectName?: string },
): VaultItem {
  return buildVfxVaultItem({
    id: createId(),
    name: name.trim().slice(0, 120) || `VFX (${vfxFlipbook.archetype})`,
    vfxFlipbook,
    tags: options?.tags,
    sourceProjectName: options?.sourceProjectName,
  });
}

export function buildPromotedSfxVaultItem(
  asset: AudioAsset,
  options?: {
    readonly name?: string;
    readonly tags?: readonly string[];
    readonly sourceProjectName?: string;
  },
): VaultItem {
  return buildSfxVaultItem({
    id: createId(),
    name: (options?.name?.trim() || asset.name).slice(0, 120),
    audioAsset: asset,
    tags: options?.tags,
    sourceProjectName: options?.sourceProjectName,
  });
}

export function buildPromotedArtBibleVaultItem(
  name: string,
  artBible: ArtBible,
  options?: { readonly tags?: readonly string[]; readonly sourceProjectName?: string },
): VaultItem {
  return buildArtBibleVaultItem({
    id: createId(),
    name: name.trim().slice(0, 120) || 'Art Bible Style Lock',
    artBible,
    tags: options?.tags,
    sourceProjectName: options?.sourceProjectName,
  });
}

export async function importVaultItemToProjectImpl(
  repo: VaultImportRepoBridge,
  vaultItemId: string,
  targetProjectId: string,
  options?: { readonly targetSpriteNodeId?: string },
): Promise<{
  readonly kind: VaultItem['kind'];
  readonly spriteNode?: SpriteNode;
  readonly audioAsset?: AudioAsset;
}> {
  const vaultItem = await repo.getVaultItem(vaultItemId);
  if (!vaultItem) {
    throw new Error(`Vault item "${vaultItemId}" not found.`);
  }
  const targetProject = await repo.getProject(targetProjectId);
  if (!targetProject) {
    throw new Error(`Target project "${targetProjectId}" not found.`);
  }

  const payload = parseVaultPayload(vaultItem);
  if (payload.kind === 'sprite') {
    const clonedNode = SpriteNodeSchema.parse({
      ...payload.node,
      id: createId(),
      projectId: targetProjectId,
      parentId: null,
      generationMeta: {
        ...payload.node.generationMeta,
        promptDelta: payload.node.generationMeta.promptDelta || vaultItem.name,
        createdAt: nowIso(),
      },
    });
    const saved = await repo.saveSpriteNode(clonedNode);
    return { kind: 'sprite', spriteNode: saved };
  }

  if (payload.kind === 'sfx') {
    const clonedAudio = AudioAssetSchema.parse({
      ...payload.audioAsset,
      id: createId(),
      projectId: targetProjectId,
      createdAt: nowIso(),
    });
    const saved = await repo.saveAudioAsset(clonedAudio);
    return { kind: 'sfx', audioAsset: saved };
  }

  if (payload.kind === 'art-bible') {
    await repo.updateProjectArtBible(targetProjectId, payload.artBible);
    return { kind: 'art-bible' };
  }

  const projectNodes = await repo.listSpriteNodes(targetProjectId);
  const chosenNode =
    (options?.targetSpriteNodeId
      ? projectNodes.find((n) => n.id === options.targetSpriteNodeId)
      : undefined) ?? projectNodes[projectNodes.length - 1];

  if (!chosenNode) {
    throw new Error(
      `Create or import a sprite in "${targetProject.name}" before applying "${vaultItem.name}".`,
    );
  }

  const updatedNode = SpriteNodeSchema.parse({
    ...chosenNode,
    ...(payload.kind === 'shader' ? { shaderConfig: payload.shaderConfig } : {}),
    ...(payload.kind === 'bmfont' ? { bitmapFont: payload.bitmapFont } : {}),
    ...(payload.kind === 'vfx' ? { vfxFlipbook: payload.vfxFlipbook } : {}),
  });
  const saved = await repo.saveSpriteNode(updatedNode);
  return { kind: payload.kind, spriteNode: saved };
}

export async function deleteProjectCascadeImpl(
  database: NibgridDatabase,
  projectId: string,
): Promise<void> {
  await database.transaction(
    'rw',
    [
      ...getBlobGcTables(database),
      database.entities,
      database.rooms,
      database.sliceJobs,
      database.syncTargets,
      database.qaReports,
      database.gameDataRegistries,
      database.narrativeBundles,
      database.gameDesignSpecs,
    ],
    async () => {
      await database.spriteNodes.where('projectId').equals(projectId).delete();
      await database.audioAssets.where('projectId').equals(projectId).delete();
      await database.entities.where('projectId').equals(projectId).delete();
      await database.rooms.where('projectId').equals(projectId).delete();
      await database.sliceJobs.where('projectId').equals(projectId).delete();
      await database.agentCheckpoints.where('projectId').equals(projectId).delete();
      await database.worldGraphs.delete(projectId);
      await database.gameDataRegistries.delete(projectId);
      await database.narrativeBundles.delete(projectId);
      await database.gameDesignSpecs.delete(projectId);
      await database.heroSheets.where('projectId').equals(projectId).delete();
      await database.syncTargets.delete(projectId);
      await database.qaReports.delete(projectId);
      await database.projects.delete(projectId);
      await cleanupOrphanedBlobsInTx(database);
    },
  );
}

export async function listAgentCheckpointsImpl(
  database: NibgridDatabase,
  projectId: string,
): Promise<AgentCheckpoint[]> {
  const rows = await database.agentCheckpoints.where('projectId').equals(projectId).toArray();
  return rows
    .map((row) => AgentCheckpointSchema.parse(row))
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function getAgentCheckpointImpl(
  database: NibgridDatabase,
  id: string,
): Promise<AgentCheckpoint | undefined> {
  const found = await database.agentCheckpoints.get(id);
  return found ? AgentCheckpointSchema.parse(found) : undefined;
}

export async function saveAgentCheckpointImpl(
  database: NibgridDatabase,
  record: AgentCheckpoint,
): Promise<AgentCheckpoint> {
  const validated = AgentCheckpointSchema.parse(record);
  await database.agentCheckpoints.put(validated);
  return validated;
}

export async function getQaReportImpl(
  database: NibgridDatabase,
  projectId: string,
): Promise<StoredQaReportRecord | undefined> {
  const found = await database.qaReports.get(projectId);
  return found ? StoredQaReportRecordSchema.parse(found) : undefined;
}

export async function saveQaReportImpl(
  database: NibgridDatabase,
  record: StoredQaReportRecord,
): Promise<StoredQaReportRecord> {
  const validated = StoredQaReportRecordSchema.parse(record);
  await database.qaReports.put(validated);
  return validated;
}

export async function listHeroSheetsImpl(
  database: NibgridDatabase,
  projectId: string,
): Promise<HeroSheetPack[]> {
  const rows = await database.heroSheets.where('projectId').equals(projectId).toArray();
  return rows
    .map((row) => HeroSheetPackSchema.parse(row))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getHeroSheetImpl(
  database: NibgridDatabase,
  id: string,
): Promise<HeroSheetPack | undefined> {
  const found = await database.heroSheets.get(id);
  return found ? HeroSheetPackSchema.parse(found) : undefined;
}

export async function saveHeroSheetImpl(
  database: NibgridDatabase,
  sheet: HeroSheetPack,
): Promise<HeroSheetPack> {
  const validated = HeroSheetPackSchema.parse(sheet);
  await database.transaction('rw', getBlobGcTables(database), async () => {
    await database.heroSheets.put(validated);
    await database.projects.where('id').equals(validated.projectId).modify({ updatedAt: nowIso() });
  });
  return validated;
}

export async function deleteHeroSheetImpl(database: NibgridDatabase, id: string): Promise<void> {
  await database.transaction('rw', getBlobGcTables(database), async () => {
    const existing = await database.heroSheets.get(id);
    if (!existing) return;
    await database.heroSheets.delete(id);
    await cleanupOrphanedBlobsInTx(database);
  });
}
