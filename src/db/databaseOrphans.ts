import Dexie from 'dexie';
import { BlobRecordSchema } from '../domain/schemas';
import { db, type NibgridDatabase } from './databaseSchema';

export function getBlobGcTables(database: NibgridDatabase) {
  return [
    database.blobs,
    database.projects,
    database.spriteNodes,
    database.audioAssets,
    database.vaultItems,
    database.agentCheckpoints,
    database.worldGraphs,
    database.heroSheets,
  ];
}

export async function upsertPngBlobInTx(
  database: NibgridDatabase,
  bytes: Uint8Array,
  sha256: string,
): Promise<string> {
  const existing = await database.blobs.where('sha256').equals(sha256).first();
  if (existing) return existing.id;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const rec = BlobRecordSchema.parse({
    id: globalThis.crypto.randomUUID(),
    mimeType: 'image/png',
    bytes: new Blob([copy.buffer], { type: 'image/png' }),
    sha256,
    createdAt: new Date().toISOString(),
  });
  await database.blobs.put(rec);
  return rec.id;
}

export async function cleanupOrphanedBlobsInTx(database: NibgridDatabase): Promise<number> {
  const orphanedIds = await findOrphanBlobIds(database);
  if (orphanedIds.length > 0) {
    await database.blobs.bulkDelete(orphanedIds);
  }
  return orphanedIds.length;
}

/**
 * Pure integrity check scanning all projects, sprite nodes, and audio assets to identify
 * unreferenced binary blobs in the `blobs` table.
 */
export async function findOrphanBlobIds(database: NibgridDatabase = db): Promise<string[]> {
  const referencedBlobIds = new Set<string>();
  const allProjects = await database.projects.toArray();
  for (const proj of allProjects) {
    for (const blobId of proj.artBible.goldenReferenceBlobIds) {
      referencedBlobIds.add(blobId);
    }
  }

  const allNodes = await database.spriteNodes.toArray();
  for (const node of allNodes) {
    referencedBlobIds.add(node.imageBlobId);
    if (node.maskBlobId) {
      referencedBlobIds.add(node.maskBlobId);
    }
    if (node.processedBlobId) {
      referencedBlobIds.add(node.processedBlobId);
    }
    if (node.lightingBake?.normalBlobId) {
      referencedBlobIds.add(node.lightingBake.normalBlobId);
    }
    if (node.lightingBake?.emissionBlobId) {
      referencedBlobIds.add(node.lightingBake.emissionBlobId);
    }
    if (node.parallaxScene?.masterKeyframeBlobId) {
      referencedBlobIds.add(node.parallaxScene.masterKeyframeBlobId);
    }
    for (const layer of node.parallaxScene?.layers ?? []) {
      if (layer.blobId) {
        referencedBlobIds.add(layer.blobId);
      }
    }
    if (node.poseClip?.generatedStripBlobId) {
      referencedBlobIds.add(node.poseClip.generatedStripBlobId);
    }
    for (const frameBlobId of node.poseClip?.generatedFrameBlobIds ?? []) {
      referencedBlobIds.add(frameBlobId);
    }
  }

  const allAudio = await database.audioAssets.toArray();
  for (const asset of allAudio) {
    referencedBlobIds.add(asset.wavBlobId);
    for (const varBlobId of asset.variationBlobIds) {
      referencedBlobIds.add(varBlobId);
    }
  }

  const allVaultItems = await database.vaultItems.toArray();
  for (const item of allVaultItems) {
    for (const blobId of item.blobIds ?? []) {
      referencedBlobIds.add(blobId);
    }
    if (item.previewBlobId) {
      referencedBlobIds.add(item.previewBlobId);
    }
  }

  const allCheckpoints = await database.agentCheckpoints.toArray();
  for (const checkpoint of allCheckpoints) {
    for (const blobId of checkpoint.referencedBlobIds ?? []) {
      referencedBlobIds.add(blobId);
    }
  }

  const allWorldGraphs = await database.worldGraphs.toArray();
  for (const worldGraph of allWorldGraphs) {
    if (worldGraph.minimapBlobId) {
      referencedBlobIds.add(worldGraph.minimapBlobId);
    }
  }

  const activeTx = Dexie.currentTransaction;
  if (!activeTx || activeTx.storeNames.includes('heroSheets')) {
    const allHeroSheets = await database.heroSheets.toArray();
    for (const sheet of allHeroSheets) {
      referencedBlobIds.add(sheet.turnaround.frontBlobId);
      if (sheet.turnaround.sideBlobId) {
        referencedBlobIds.add(sheet.turnaround.sideBlobId);
      }
      if (sheet.turnaround.backBlobId) {
        referencedBlobIds.add(sheet.turnaround.backBlobId);
      }
    }
  }

  const allBlobIds = await database.blobs.toCollection().primaryKeys();
  return allBlobIds.filter((id) => !referencedBlobIds.has(id));
}
