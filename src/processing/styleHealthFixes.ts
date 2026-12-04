import { findOrphanBlobIds, type NibgridDatabase } from '../db/database';
import {
  BlobRecordSchema,
  createDefaultPostProcessConfig,
  SpriteNodeSchema,
  type Lighting,
  type SpriteNode,
} from '../domain/schemas';
import { demixelBuffer } from './demixel';
import { sha256Bytes } from './hash';
import { bakeNormalMapFromRgba } from './normalEmissionBaker';
import { quantizeToPaletteOklab } from './paletteQuantize';
import { decodePngBytesToRgba, encodeRgbaToPngBytes } from './png';
import { computeArtBibleHash } from './projectAudit';
import type { RgbaBuffer } from './types';

export type StyleHealthFixKind = 'palette-snap' | 'demixel' | 'relight';

export interface StyleHealthBatchFixResult {
  readonly fixKind: StyleHealthFixKind;
  readonly updatedSpriteCount: number;
  readonly orphanBlobsCleaned: number;
}

/**
 * Deterministically snaps all opaque pixels to the Art Bible palette via OKLab quantization.
 */
export function applyPaletteSnapToBuffer(
  buf: RgbaBuffer,
  paletteHex: readonly string[],
): RgbaBuffer {
  const quantized = quantizeToPaletteOklab(buf.data, buf.width, buf.height, paletteHex, {
    dither: false,
  });
  return {
    width: buf.width,
    height: buf.height,
    data: quantized,
  };
}

/**
 * Re-rasterizes detected sub-pixel mixel blocks back onto a clean 1x native pixel grid.
 */
export function applyDemixelToBuffer(buf: RgbaBuffer): RgbaBuffer {
  const result = demixelBuffer(buf, { forceSquareCells: true });
  return result.buffer;
}

function getRelightVector(lighting: Lighting): readonly [number, number] | null {
  switch (lighting) {
    case 'top-left':
      return [-Math.SQRT1_2, -Math.SQRT1_2];
    case 'top-right':
      return [Math.SQRT1_2, -Math.SQRT1_2];
    case 'overhead':
      return [0, -1];
    case 'flat':
      return null;
  }
}

/**
 * Re-bakes geometric surface normals from the sprite silhouette and re-lights diffuse pixels
 * so shading direction conforms to the Art Bible lighting spec.
 */
export function applyRelightToBuffer(
  buf: RgbaBuffer,
  expectedLighting: Lighting,
  paletteHex?: readonly string[],
): RgbaBuffer {
  const { width, height, data } = buf;
  const normals = bakeNormalMapFromRgba(data, width, height, {
    strength: 2.4,
    bevelRadiusPx: 3,
    invertY: false,
    heightSource: 'alpha-bevel',
    sharpenPixelArt: false,
  });

  // Compute mean RGB per pixel to strip contradictory shading gradients while keeping hue/chroma
  let lumSum = 0;
  let opaqueCount = 0;
  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] ?? 0) < 128) continue;
    opaqueCount += 1;
    lumSum +=
      (0.2126 * (data[i] ?? 0) + 0.7152 * (data[i + 1] ?? 0) + 0.0722 * (data[i + 2] ?? 0)) / 255;
  }
  const meanLum = opaqueCount > 0 ? lumSum / opaqueCount : 0.5;
  const lightVec = getRelightVector(expectedLighting);

  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] ?? 0;
    if (a < 128) {
      out[i] = data[i] ?? 0;
      out[i + 1] = data[i + 1] ?? 0;
      out[i + 2] = data[i + 2] ?? 0;
      out[i + 3] = a;
      continue;
    }

    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;
    const pixelLum = Math.max(0.05, (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255);
    // Re-center brightness around meanLum so opposing highlights don't override new light
    const neutralizedScale = (0.65 * meanLum + 0.35 * pixelLum) / pixelLum;

    let shadeFactor = 1.0;
    if (lightVec) {
      const nx = ((normals[i] ?? 128) - 128) / 127;
      const ny = ((normals[i + 1] ?? 128) - 128) / 127;
      const dot = nx * lightVec[0] + ny * lightVec[1];
      shadeFactor = 1.0 + dot * 0.42;
    }

    const gain = neutralizedScale * shadeFactor;
    out[i] = Math.max(0, Math.min(255, Math.round(r * gain)));
    out[i + 1] = Math.max(0, Math.min(255, Math.round(g * gain)));
    out[i + 2] = Math.max(0, Math.min(255, Math.round(b * gain)));
    out[i + 3] = a;
  }

  const relit: RgbaBuffer = { width, height, data: out };
  if (paletteHex && paletteHex.length > 0) {
    return applyPaletteSnapToBuffer(relit, paletteHex);
  }
  return relit;
}

async function decodeBlobBytes(blob: Blob): Promise<RgbaBuffer> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const decoded = await decodePngBytesToRgba(bytes);
  return {
    width: decoded.width,
    height: decoded.height,
    data: decoded.rgba,
  };
}

/**
 * Executes a one-click Style Health batch fix across project sprites inside Dexie
 * and cleans up any superseded blobs so zero orphan blobs remain.
 */
export async function runStyleHealthBatchFix(
  database: NibgridDatabase,
  projectId: string,
  fixKind: StyleHealthFixKind,
  targetSpriteIds?: readonly string[],
): Promise<StyleHealthBatchFixResult> {
  const project = await database.projects.get(projectId);
  if (!project) {
    throw new Error(`Project "${projectId}" not found.`);
  }

  const allNodes = await database.spriteNodes.where('projectId').equals(projectId).toArray();
  const idFilter = targetSpriteIds ? new Set(targetSpriteIds) : null;
  const targets = allNodes.filter((n) => !idFilter || idFilter.has(n.id));
  const currentHash = computeArtBibleHash(project.artBible);

  let updatedSpriteCount = 0;

  for (const node of targets) {
    const srcBlobId = node.processedBlobId ?? node.imageBlobId;
    const blobRec = await database.blobs.get(srcBlobId);
    if (!blobRec) continue;

    let decoded: RgbaBuffer;
    try {
      decoded = await decodeBlobBytes(blobRec.bytes);
    } catch {
      continue;
    }

    let nextBuf: RgbaBuffer;
    if (fixKind === 'palette-snap') {
      nextBuf = applyPaletteSnapToBuffer(decoded, project.artBible.palette);
    } else if (fixKind === 'demixel') {
      nextBuf = applyDemixelToBuffer(decoded);
    } else {
      nextBuf = applyRelightToBuffer(decoded, project.artBible.lighting, project.artBible.palette);
    }

    const pngBytes = encodeRgbaToPngBytes(nextBuf.data, nextBuf.width, nextBuf.height);
    const pngCopy = new Uint8Array(pngBytes.byteLength);
    pngCopy.set(pngBytes);
    const sha256 = await sha256Bytes(pngCopy);
    const newBlobRec = BlobRecordSchema.parse({
      id: globalThis.crypto.randomUUID(),
      mimeType: 'image/png',
      bytes: new Blob([pngCopy.buffer], { type: 'image/png' }),
      sha256,
      createdAt: new Date().toISOString(),
    });

    const prevConfig =
      node.postProcessConfig ??
      createDefaultPostProcessConfig(project.artBible.targetWidth, project.artBible.targetHeight);
    const nextConfig = {
      ...prevConfig,
      ...(fixKind === 'palette-snap' ? { paletteSnap: true } : {}),
      ...(fixKind === 'demixel' ? { demixelEnabled: true } : {}),
    };

    const nextNode: SpriteNode = SpriteNodeSchema.parse({
      ...node,
      processedBlobId: newBlobRec.id,
      postProcessConfig: nextConfig,
      recipeArtBibleHash: currentHash,
    });

    const now = new Date().toISOString();
    await database.transaction(
      'rw',
      [database.blobs, database.spriteNodes, database.projects],
      async () => {
        await database.blobs.put(newBlobRec);
        await database.spriteNodes.put(nextNode);
        await database.projects.where('id').equals(projectId).modify({ updatedAt: now });
      },
    );
    updatedSpriteCount += 1;
  }

  let orphanBlobsCleaned = 0;
  await database.transaction(
    'rw',
    [
      database.projects,
      database.spriteNodes,
      database.audioAssets,
      database.blobs,
      database.vaultItems,
      database.agentCheckpoints,
      database.worldGraphs,
      database.heroSheets,
    ],
    async () => {
      const orphans = await findOrphanBlobIds(database);
      orphanBlobsCleaned = orphans.length;
      if (orphans.length > 0) {
        await database.blobs.bulkDelete(orphans);
      }
    },
  );

  return {
    fixKind,
    updatedSpriteCount,
    orphanBlobsCleaned,
  };
}
