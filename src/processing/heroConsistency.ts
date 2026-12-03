import {
  DEFAULT_CONSISTENCY_THRESHOLD,
  DEFAULT_MAX_AUTO_REROLLS,
  HeroSheetPackSchema,
  type HeroSheetPack,
  type HeroSheetTurnaround,
} from '../domain/heroSheet';
import { base64ToUint8, uint8ToBase64 } from './png';
import type { RgbaBuffer } from './types';

export interface ConsistencyScoreResult {
  readonly score: number;
  readonly paletteScore: number;
  readonly silhouetteIoU: number;
  readonly embeddingSimilarity: number;
  readonly passed: boolean;
  readonly threshold: number;
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  if (Number.isNaN(n)) return [0, 0, 0];
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/**
 * Extracts up to `maxColors` dominant opaque palette colors (`alpha >= 128`) ordered by frequency.
 */
export function extractDominantPaletteHex(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  maxColors = 16,
): string[] {
  const counts = new Map<string, number>();
  const totalPx = Math.min(width * height, Math.floor(rgba.length / 4));
  for (let i = 0; i < totalPx; i++) {
    const px = i * 4;
    const a = rgba[px + 3] ?? 0;
    if (a < 128) continue;
    const hex = rgbToHex(rgba[px] ?? 0, rgba[px + 1] ?? 0, rgba[px + 2] ?? 0);
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }
  const sorted = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, Math.max(1, maxColors))
    .map(([hex]) => hex);

  return sorted.length > 0 ? sorted : ['#14101C'];
}

/**
 * Computes a binary `maskWidth × maskHeight` foreground silhouette mask (`0` or `1`)
 * using nearest-center sampling so sprite dimensions normalize cleanly.
 */
export function extractSilhouetteMask(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  maskWidth = 32,
  maskHeight = 32,
): Uint8Array {
  const mask = new Uint8Array(maskWidth * maskHeight);
  if (width <= 0 || height <= 0) return mask;

  for (let my = 0; my < maskHeight; my++) {
    const sy = Math.min(height - 1, Math.floor(((my + 0.5) / maskHeight) * height));
    for (let mx = 0; mx < maskWidth; mx++) {
      const sx = Math.min(width - 1, Math.floor(((mx + 0.5) / maskWidth) * width));
      const alpha = rgba[(sy * width + sx) * 4 + 3] ?? 0;
      mask[my * maskWidth + mx] = alpha >= 128 ? 1 : 0;
    }
  }
  return mask;
}

export function encodeSilhouetteMaskBase64(mask: Uint8Array): string {
  const byteLen = Math.ceil(mask.length / 8);
  const packed = new Uint8Array(byteLen);
  for (let i = 0; i < mask.length; i++) {
    if ((mask[i] ?? 0) === 1) {
      packed[i >> 3] = (packed[i >> 3] ?? 0) | (1 << (i & 7));
    }
  }
  return uint8ToBase64(packed);
}

export function decodeSilhouetteMaskBase64(b64: string, bitLength: number): Uint8Array {
  const packed = base64ToUint8(b64);
  const mask = new Uint8Array(bitLength);
  for (let i = 0; i < bitLength; i++) {
    const byteVal = packed[i >> 3] ?? 0;
    mask[i] = (byteVal & (1 << (i & 7))) !== 0 ? 1 : 0;
  }
  return mask;
}

/**
 * Computes Intersection over Union (IoU) in `[0, 1]` between two silhouette masks.
 */
export function computeSilhouetteIoU(maskA: Uint8Array, maskB: Uint8Array): number {
  const len = Math.min(maskA.length, maskB.length);
  let inter = 0;
  let union = 0;
  for (let i = 0; i < len; i++) {
    const a = (maskA[i] ?? 0) === 1;
    const b = (maskB[i] ?? 0) === 1;
    if (a && b) inter++;
    if (a || b) union++;
  }
  if (union === 0) return 1.0;
  return inter / union;
}

/**
 * Computes a deterministic L2-normalized multi-scale visual embedding combining an `8×8`
 * alpha-weighted spatial RGB descriptor (256 dims) and a `3×3×3` opaque RGB histogram (27 dims).
 */
export function computeSpriteEmbedding(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): number[] {
  const grid = 8;
  const spatialDims = grid * grid * 4;
  const histBins = 27;
  const vec = new Array<number>(spatialDims + histBins).fill(0);

  if (width > 0 && height > 0) {
    for (let gy = 0; gy < grid; gy++) {
      const y0 = Math.floor((gy / grid) * height);
      const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) / grid) * height));
      for (let gx = 0; gx < grid; gx++) {
        const x0 = Math.floor((gx / grid) * width);
        const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) / grid) * width));
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let sumA = 0;
        let count = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const px = (y * width + x) * 4;
            const a = (rgba[px + 3] ?? 0) / 255;
            if (a > 0) {
              sumR += ((rgba[px] ?? 0) / 255 - 0.5) * a;
              sumG += ((rgba[px + 1] ?? 0) / 255 - 0.5) * a;
              sumB += ((rgba[px + 2] ?? 0) / 255 - 0.5) * a;
              sumA += a;
            }
            count++;
          }
        }
        const denom = Math.max(1, count);
        const offset = (gy * grid + gx) * 4;
        vec[offset] = sumR / denom;
        vec[offset + 1] = sumG / denom;
        vec[offset + 2] = sumB / denom;
        vec[offset + 3] = (sumA / denom) * 0.5;
      }
    }

    let opaqueCount = 0;
    const totalPx = Math.min(width * height, Math.floor(rgba.length / 4));
    for (let i = 0; i < totalPx; i++) {
      const px = i * 4;
      if ((rgba[px + 3] ?? 0) < 128) continue;
      const rBin = Math.min(2, Math.floor(((rgba[px] ?? 0) * 3) / 256));
      const gBin = Math.min(2, Math.floor(((rgba[px + 1] ?? 0) * 3) / 256));
      const bBin = Math.min(2, Math.floor(((rgba[px + 2] ?? 0) * 3) / 256));
      const idx = spatialDims + rBin * 9 + gBin * 3 + bBin;
      vec[idx] = (vec[idx] ?? 0) + 1;
      opaqueCount++;
    }
    if (opaqueCount > 0) {
      for (let i = spatialDims; i < vec.length; i++) {
        vec[i] = ((vec[i] ?? 0) / opaqueCount) * 1.5;
      }
    }
  }

  let normSq = 0;
  for (const v of vec) {
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq);
  if (norm <= 1e-9) {
    vec[0] = 1;
    return vec;
  }
  return vec.map((v) => v / norm);
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom <= 1e-9) return 0;
  return Math.max(0, Math.min(1, dot / denom));
}

/**
 * Evaluates fraction of opaque foreground pixels matching `lockedPaletteHex` within an
 * RGB tolerance curve (1.0 when nearest RGB distance <= 20, 0.0 when >= 100).
 */
export function computePaletteCompliance(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  lockedPaletteHex: readonly string[],
): number {
  const paletteRgb = lockedPaletteHex.map(parseHexColor);
  if (paletteRgb.length === 0) return 1.0;

  let opaqueCount = 0;
  let scoreSum = 0;
  const totalPx = Math.min(width * height, Math.floor(rgba.length / 4));
  for (let i = 0; i < totalPx; i++) {
    const px = i * 4;
    if ((rgba[px + 3] ?? 0) < 128) continue;
    opaqueCount++;
    const r = rgba[px] ?? 0;
    const g = rgba[px + 1] ?? 0;
    const b = rgba[px + 2] ?? 0;

    let minDist = Number.POSITIVE_INFINITY;
    for (const [pr, pg, pb] of paletteRgb) {
      const dist = Math.hypot(r - pr, g - pg, b - pb);
      if (dist < minDist) minDist = dist;
    }

    if (minDist <= 20) {
      scoreSum += 1.0;
    } else if (minDist < 100) {
      scoreSum += (100 - minDist) / 80;
    }
  }

  if (opaqueCount === 0) return 0;
  return Math.max(0, Math.min(1, scoreSum / opaqueCount));
}

/**
 * Evaluates how well a generated candidate sprite preserves a locked Hero Sheet's identity:
 * combines palette compliance (45%), silhouette IoU (25%), and visual embedding similarity (30%).
 */
export function consistencyScore(
  candidate: RgbaBuffer,
  heroSheet: HeroSheetPack,
  thresholdOverride?: number,
): ConsistencyScoreResult {
  const paletteScore = computePaletteCompliance(
    candidate.data,
    candidate.width,
    candidate.height,
    heroSheet.lockedPaletteHex,
  );
  const candMask = extractSilhouetteMask(
    candidate.data,
    candidate.width,
    candidate.height,
    heroSheet.silhouetteWidth,
    heroSheet.silhouetteHeight,
  );
  const refMask = decodeSilhouetteMaskBase64(
    heroSheet.silhouetteMaskBase64,
    heroSheet.silhouetteWidth * heroSheet.silhouetteHeight,
  );
  const silhouetteIoU = computeSilhouetteIoU(candMask, refMask);
  const candEmbed = computeSpriteEmbedding(candidate.data, candidate.width, candidate.height);
  const embeddingSimilarity = cosineSimilarity(candEmbed, heroSheet.embedding);

  const score = Math.max(
    0,
    Math.min(1, 0.45 * paletteScore + 0.25 * silhouetteIoU + 0.3 * embeddingSimilarity),
  );
  const threshold =
    thresholdOverride ?? heroSheet.consistencyThreshold ?? DEFAULT_CONSISTENCY_THRESHOLD;

  return {
    score: Number(score.toFixed(4)),
    paletteScore: Number(paletteScore.toFixed(4)),
    silhouetteIoU: Number(silhouetteIoU.toFixed(4)),
    embeddingSimilarity: Number(embeddingSimilarity.toFixed(4)),
    passed: score >= threshold,
    threshold,
  };
}

/**
 * Synthesizes deterministic `front`, `side`, and `back` turnaround reference buffers
 * from an approved hero sprite while keeping every pixel strictly within the hero's palette.
 */
export function synthesizeTurnaroundViews(front: RgbaBuffer): {
  readonly front: RgbaBuffer;
  readonly side: RgbaBuffer;
  readonly back: RgbaBuffer;
} {
  const { width, height, data } = front;
  const frontCopy: RgbaBuffer = {
    width,
    height,
    data: new Uint8ClampedArray(data),
  };

  // Side view: horizontally compress foreground toward center (0.72x width) for silhouette profile
  const sideData = new Uint8ClampedArray(width * height * 4);
  const halfW = width / 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const srcX = Math.round(halfW + (x - halfW) / 0.72);
      if (srcX < 0 || srcX >= width) continue;
      const srcPx = (y * width + srcX) * 4;
      const dstPx = (y * width + x) * 4;
      sideData[dstPx] = data[srcPx] ?? 0;
      sideData[dstPx + 1] = data[srcPx + 1] ?? 0;
      sideData[dstPx + 2] = data[srcPx + 2] ?? 0;
      sideData[dstPx + 3] = data[srcPx + 3] ?? 0;
    }
  }

  // Back view: horizontally mirror pixels (turnaround symmetry) with interior shadow shift
  const backData = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const srcX = width - 1 - x;
      const srcPx = (y * width + srcX) * 4;
      const dstPx = (y * width + x) * 4;
      backData[dstPx] = data[srcPx] ?? 0;
      backData[dstPx + 1] = data[srcPx + 1] ?? 0;
      backData[dstPx + 2] = data[srcPx + 2] ?? 0;
      backData[dstPx + 3] = data[srcPx + 3] ?? 0;
    }
  }

  return {
    front: frontCopy,
    side: { width, height, data: sideData },
    back: { width, height, data: backData },
  };
}

export function buildHeroSheetRecordFromRgba(params: {
  readonly id?: string;
  readonly projectId: string;
  readonly characterSlug: string;
  readonly displayName: string;
  readonly sprite: RgbaBuffer;
  readonly turnaround: HeroSheetTurnaround;
  readonly artBiblePaletteHex?: readonly string[];
  readonly consistencyThreshold?: number;
  readonly maxAutoRerolls?: number;
}): HeroSheetPack {
  const palette = extractDominantPaletteHex(
    params.sprite.data,
    params.sprite.width,
    params.sprite.height,
    16,
  );
  const mergedPalette = Array.from(
    new Set([...palette, ...(params.artBiblePaletteHex ?? []).map((h) => h.toUpperCase())]),
  );
  const maskW = 32;
  const maskH = 32;
  const mask = extractSilhouetteMask(
    params.sprite.data,
    params.sprite.width,
    params.sprite.height,
    maskW,
    maskH,
  );
  const maskB64 = encodeSilhouetteMaskBase64(mask);
  const embedding = computeSpriteEmbedding(
    params.sprite.data,
    params.sprite.width,
    params.sprite.height,
  );
  const now = new Date().toISOString();

  return HeroSheetPackSchema.parse({
    id: params.id ?? globalThis.crypto.randomUUID(),
    projectId: params.projectId,
    characterSlug: params.characterSlug,
    displayName: params.displayName,
    turnaround: params.turnaround,
    lockedPaletteHex: mergedPalette,
    silhouetteWidth: maskW,
    silhouetteHeight: maskH,
    silhouetteMaskBase64: maskB64,
    embedding,
    consistencyThreshold: params.consistencyThreshold ?? DEFAULT_CONSISTENCY_THRESHOLD,
    maxAutoRerolls: params.maxAutoRerolls ?? DEFAULT_MAX_AUTO_REROLLS,
    locked: true,
    createdAt: now,
    updatedAt: now,
  });
}
