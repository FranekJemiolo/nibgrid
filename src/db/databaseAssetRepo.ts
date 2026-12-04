import {
  EntityDefinitionSchema,
  GodotSyncTargetMetaSchema,
  type EntityDefinition,
  type GodotSyncTargetRecord,
} from '../domain/entitySchema';
import {
  AudioAssetSchema,
  BlobRecordSchema,
  PoseClipDefinitionSchema,
  SfxSignalBindingSchema,
  SpriteNodeSchema,
  type AssetClass,
  type AudioAsset,
  type InpaintHistoryEntry,
  type PoseClipDefinitionSchemaType,
  type PostProcessConfig,
  type SfxSignalBinding,
  type SpriteNode,
} from '../domain/schemas';
import { sha256Bytes } from '../processing/hash';
import type { EmissionBakeConfig, NormalBakeConfig } from '../processing/normalEmissionBaker';
import { StoredRoomRecordSchema, type StoredRoomRecord } from '../processing/roomLayoutCore';
import { SliceJobRecordSchema, type SliceJobRecord } from '../processing/sliceDagRunner';
import { cleanupOrphanedBlobsInTx, getBlobGcTables, upsertPngBlobInTx } from './databaseOrphans';
import type { NibgridDatabase } from './databaseSchema';

function nowIso(): string {
  return new Date().toISOString();
}

export async function commitProcessedSpritePixelsImpl(
  database: NibgridDatabase,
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
  const bytes = new Uint8Array(await pngBlob.arrayBuffer());
  const mimeType = pngBlob.type || 'image/png';
  const sha256 = await sha256Bytes(bytes);

  return database.transaction('rw', getBlobGcTables(database), async () => {
    const existingNode = await database.spriteNodes.get(nodeId);
    if (!existingNode) {
      throw new Error(`SpriteNode "${nodeId}" not found.`);
    }

    let blobRecord = await database.blobs.where('sha256').equals(sha256).first();
    if (!blobRecord) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      blobRecord = BlobRecordSchema.parse({
        id: globalThis.crypto.randomUUID(),
        mimeType,
        bytes: new Blob([copy.buffer], { type: mimeType }),
        sha256,
        createdAt: nowIso(),
      });
      await database.blobs.put(blobRecord);
    }

    const nextNode = SpriteNodeSchema.parse({
      ...existingNode,
      processedBlobId: blobRecord.id,
      ...(updates.assetClass !== undefined ? { assetClass: updates.assetClass } : {}),
      ...(updates.postProcessConfig !== undefined
        ? { postProcessConfig: updates.postProcessConfig }
        : {}),
      ...(updates.recipeArtBibleHash !== undefined
        ? { recipeArtBibleHash: updates.recipeArtBibleHash }
        : {}),
      ...(updates.manualPixelEditCount !== undefined
        ? { manualPixelEditCount: updates.manualPixelEditCount }
        : {}),
      ...(updates.inpaintHistory !== undefined
        ? { inpaintHistory: [...updates.inpaintHistory] }
        : {}),
    });

    await database.spriteNodes.put(nextNode);
    await database.projects.where('id').equals(nextNode.projectId).modify({ updatedAt: nowIso() });
    await cleanupOrphanedBlobsInTx(database);
    return nextNode;
  });
}

export async function patchSpriteNodeWithProcessedBlobImpl(
  database: NibgridDatabase,
  nodeId: string,
  pngBlob: Blob,
  updater: (existing: SpriteNode, processedBlobId: string) => SpriteNode,
): Promise<SpriteNode | null> {
  const bytes = new Uint8Array(await pngBlob.arrayBuffer());
  const sha256 = await sha256Bytes(bytes);

  let updated: SpriteNode | null = null;
  await database.transaction('rw', getBlobGcTables(database), async () => {
    const existing = await database.spriteNodes.get(nodeId);
    if (!existing) return;
    const processedBlobId = await upsertPngBlobInTx(database, bytes, sha256);
    const validated = SpriteNodeSchema.parse(updater(existing, processedBlobId));
    await database.spriteNodes.put(validated);
    await database.projects.where('id').equals(validated.projectId).modify({ updatedAt: nowIso() });
    await cleanupOrphanedBlobsInTx(database);
    updated = validated;
  });
  return updated;
}

export async function commitPoseClipFramesImpl(
  database: NibgridDatabase,
  nodeId: string,
  clipBase: PoseClipDefinitionSchemaType,
  framePngBlobs: readonly Blob[],
  stripPngBlob: Blob,
  assetClass?: AssetClass,
): Promise<{ node: SpriteNode; poseClip: PoseClipDefinitionSchemaType }> {
  const framePayloads = await Promise.all(
    framePngBlobs.map(async (blob) => {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return { bytes, sha256: await sha256Bytes(bytes) };
    }),
  );
  const stripBytes = new Uint8Array(await stripPngBlob.arrayBuffer());
  const stripSha = await sha256Bytes(stripBytes);

  let result: { node: SpriteNode; poseClip: PoseClipDefinitionSchemaType } | null = null;
  await database.transaction('rw', getBlobGcTables(database), async () => {
    const existingNode = await database.spriteNodes.get(nodeId);
    if (!existingNode) {
      throw new Error(`SpriteNode "${nodeId}" not found.`);
    }
    const frameBlobIds: string[] = [];
    for (const payload of framePayloads) {
      frameBlobIds.push(await upsertPngBlobInTx(database, payload.bytes, payload.sha256));
    }
    const stripBlobId = await upsertPngBlobInTx(database, stripBytes, stripSha);
    const nextClip = PoseClipDefinitionSchema.parse({
      ...clipBase,
      generatedFrameBlobIds: frameBlobIds,
      generatedStripBlobId: stripBlobId,
    });
    const nextNode = SpriteNodeSchema.parse({
      ...existingNode,
      ...(assetClass !== undefined ? { assetClass } : {}),
      poseClip: nextClip,
    });
    await database.spriteNodes.put(nextNode);
    await database.projects.where('id').equals(nextNode.projectId).modify({ updatedAt: nowIso() });
    await cleanupOrphanedBlobsInTx(database);
    result = { node: nextNode, poseClip: nextClip };
  });

  if (!result) {
    throw new Error(`Failed to commit pose clip frames for SpriteNode "${nodeId}".`);
  }
  return result;
}

export async function commitSpriteLightingBakeImpl(
  database: NibgridDatabase,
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
  const normalBytes = new Uint8Array(await opts.normalPngBlob.arrayBuffer());
  const normalSha = await sha256Bytes(normalBytes);
  const emissionBytes = opts.emissionPngBlob
    ? new Uint8Array(await opts.emissionPngBlob.arrayBuffer())
    : null;
  const emissionSha = emissionBytes ? await sha256Bytes(emissionBytes) : null;

  return database.transaction('rw', getBlobGcTables(database), async () => {
    const existingNode = await database.spriteNodes.get(nodeId);
    if (!existingNode) {
      throw new Error(`SpriteNode "${nodeId}" not found.`);
    }

    const normalBlobId = await upsertPngBlobInTx(database, normalBytes, normalSha);
    const emissionBlobId =
      emissionBytes && emissionSha
        ? await upsertPngBlobInTx(database, emissionBytes, emissionSha)
        : undefined;

    const nextNode = SpriteNodeSchema.parse({
      ...existingNode,
      lightingBake: {
        normalBlobId,
        ...(emissionBlobId ? { emissionBlobId } : {}),
        normalConfig: opts.normalConfig,
        emissionConfig: opts.emissionConfig,
        emissivePixelCount: opts.emissivePixelCount,
        occluderVertexCount: opts.occluderVertexCount,
        bakedAt: nowIso(),
      },
    });

    await database.spriteNodes.put(nextNode);
    await database.projects.where('id').equals(nextNode.projectId).modify({ updatedAt: nowIso() });
    await cleanupOrphanedBlobsInTx(database);
    return nextNode;
  });
}

export async function listAudioAssetsImpl(
  database: NibgridDatabase,
  projectId: string,
): Promise<AudioAsset[]> {
  const rows = await database.audioAssets.where('projectId').equals(projectId).toArray();
  return rows
    .map((row) => AudioAssetSchema.parse(row))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function saveAudioAssetImpl(
  database: NibgridDatabase,
  asset: AudioAsset,
): Promise<AudioAsset> {
  const validated = AudioAssetSchema.parse(asset);
  await database.transaction('rw', getBlobGcTables(database), async () => {
    const existing = await database.audioAssets.get(validated.id);
    await database.audioAssets.put(validated);
    await database.projects.where('id').equals(validated.projectId).modify({ updatedAt: nowIso() });
    if (existing) {
      await cleanupOrphanedBlobsInTx(database);
    }
  });
  return validated;
}

export async function updateAudioAssetSignalImpl(
  database: NibgridDatabase,
  assetId: string,
  eventSignal: SfxSignalBinding | undefined,
): Promise<AudioAsset | undefined> {
  const existing = await database.audioAssets.get(assetId);
  if (!existing) return undefined;
  const parsedExisting = AudioAssetSchema.parse(existing);
  const updated = AudioAssetSchema.parse({
    ...parsedExisting,
    eventSignal: eventSignal !== undefined ? SfxSignalBindingSchema.parse(eventSignal) : undefined,
  });
  await saveAudioAssetImpl(database, updated);
  return updated;
}

export async function deleteAudioAssetImpl(
  database: NibgridDatabase,
  assetId: string,
): Promise<void> {
  await database.transaction('rw', getBlobGcTables(database), async () => {
    const found = await database.audioAssets.get(assetId);
    if (!found) return;
    await database.audioAssets.delete(assetId);
    await cleanupOrphanedBlobsInTx(database);
  });
}

export async function listEntitiesImpl(
  database: NibgridDatabase,
  projectId: string,
): Promise<EntityDefinition[]> {
  const rows = await database.entities.where('projectId').equals(projectId).toArray();
  return rows
    .map((row) => EntityDefinitionSchema.parse(row))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveEntityImpl(
  database: NibgridDatabase,
  entity: EntityDefinition,
): Promise<EntityDefinition> {
  const validated = EntityDefinitionSchema.parse(entity);
  await database.transaction('rw', [database.entities, database.projects], async () => {
    await database.entities.put(validated);
    await database.projects.where('id').equals(validated.projectId).modify({ updatedAt: nowIso() });
  });
  return validated;
}

export async function listRoomsImpl(
  database: NibgridDatabase,
  projectId: string,
): Promise<StoredRoomRecord[]> {
  const rows = await database.rooms.where('projectId').equals(projectId).toArray();
  return rows
    .map((row) => StoredRoomRecordSchema.parse(row))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveRoomImpl(
  database: NibgridDatabase,
  room: StoredRoomRecord,
): Promise<StoredRoomRecord> {
  const validated = StoredRoomRecordSchema.parse(room);
  await database.transaction('rw', [database.rooms, database.projects], async () => {
    await database.rooms.put(validated);
    await database.projects.where('id').equals(validated.projectId).modify({ updatedAt: nowIso() });
  });
  return validated;
}

export async function listSliceJobsImpl(
  database: NibgridDatabase,
  projectId: string,
): Promise<SliceJobRecord[]> {
  const rows = await database.sliceJobs.where('projectId').equals(projectId).toArray();
  return rows
    .map((row) => SliceJobRecordSchema.parse(row))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveSliceJobImpl(
  database: NibgridDatabase,
  job: SliceJobRecord,
): Promise<SliceJobRecord> {
  const validated = SliceJobRecordSchema.parse(job);
  await database.transaction('rw', [database.sliceJobs, database.projects], async () => {
    await database.sliceJobs.put(validated);
    await database.projects.where('id').equals(validated.projectId).modify({ updatedAt: nowIso() });
  });
  return validated;
}

export async function getSyncTargetImpl(
  database: NibgridDatabase,
  projectId: string,
): Promise<GodotSyncTargetRecord | undefined> {
  const found = await database.syncTargets.get(projectId);
  if (!found) return undefined;
  const meta = GodotSyncTargetMetaSchema.parse({
    projectId: found.projectId,
    folderName: found.folderName,
    lastSyncedHashes: found.lastSyncedHashes ?? {},
    lastSyncedAt: found.lastSyncedAt ?? null,
  });
  return {
    ...meta,
    directoryHandle: found.directoryHandle ?? null,
  };
}

export async function saveSyncTargetImpl(
  database: NibgridDatabase,
  record: GodotSyncTargetRecord,
): Promise<GodotSyncTargetRecord> {
  const meta = GodotSyncTargetMetaSchema.parse({
    projectId: record.projectId,
    folderName: record.folderName,
    lastSyncedHashes: record.lastSyncedHashes ?? {},
    lastSyncedAt: record.lastSyncedAt ?? null,
  });
  const toStore: GodotSyncTargetRecord = {
    ...meta,
    directoryHandle: record.directoryHandle ?? null,
  };
  try {
    await database.syncTargets.put(toStore);
  } catch {
    // Non-cloneable mock directory handles (e.g. Playwright/Vitest stubs) still persist metadata cleanly.
    await database.syncTargets.put({ ...meta, directoryHandle: null });
  }
  return toStore;
}
