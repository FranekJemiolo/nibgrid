import { z } from 'zod';
import { parseHexRgb } from './backgroundKey';
import { solveMlsMesh, type Vec2 } from './mlsWarp';
import { getPoseCyclePreset, type PoseCyclePresetId } from './posePresets';
import { ALL_POSE_JOINT_IDS, type PoseFrameJoints, type PoseKeyframe } from './poseRigCore';
import type { RgbaBuffer } from './types';

export const StandardAnimClipNameSchema = z.enum([
  'idle',
  'run',
  'jump',
  'fall',
  'attack',
  'hurt',
  'death',
]);

export type StandardAnimClipName = z.infer<typeof StandardAnimClipNameSchema>;

export interface StandardAnimClipPreset {
  readonly name: StandardAnimClipName;
  readonly presetId: PoseCyclePresetId;
  readonly frameCount: number;
  readonly fps: number;
  readonly loop: boolean;
  readonly activeFrames?: readonly number[];
}

export const STANDARD_7_ANIMATION_CLIPS: readonly StandardAnimClipPreset[] = [
  { name: 'idle', presetId: 'idle_4f', frameCount: 4, fps: 6, loop: true },
  { name: 'run', presetId: 'run_6f', frameCount: 6, fps: 12, loop: true },
  { name: 'jump', presetId: 'jump_4f', frameCount: 4, fps: 10, loop: false },
  { name: 'fall', presetId: 'fall_3f', frameCount: 3, fps: 10, loop: true },
  {
    name: 'attack',
    presetId: 'melee_slash_5f',
    frameCount: 5,
    fps: 14,
    loop: false,
    activeFrames: [1, 2],
  },
  { name: 'hurt', presetId: 'hurt_3f', frameCount: 3, fps: 12, loop: false },
  { name: 'death', presetId: 'death_4f', frameCount: 4, fps: 8, loop: false },
];

export interface ClipCoherenceReport {
  readonly clipName: string;
  readonly frameCount: number;
  readonly loop: boolean;
  readonly maxAdjacentDelta: number;
  readonly meanAdjacentDelta: number;
  readonly loopSeamDelta: number;
  readonly coherent: boolean;
}

export interface WarpPoseMlsOptions {
  readonly scaleDamping?: number;
  readonly paletteHex?: readonly string[];
  readonly hurtFlash?: number;
  readonly deathFade?: number;
}

/**
 * Warps a single approved character `source` sprite onto a target OpenPose keyframe
 * via inverse Moving Least Squares (`deformedPins -> restPins` over a 9x9 mesh grid)
 * so every offline fallback frame retains the exact character identity and pixel crispness.
 */
export function warpSpriteFrameWithPoseMls(
  source: RgbaBuffer,
  restJoints: PoseFrameJoints,
  targetKeyframe: PoseKeyframe,
  opts: WarpPoseMlsOptions = {},
): RgbaBuffer {
  const width = Math.max(8, Math.round(source.width));
  const height = Math.max(8, Math.round(source.height));
  const damping = Math.max(0.05, Math.min(1.0, opts.scaleDamping ?? 0.35));

  const restPins: Vec2[] = [];
  const deformedPins: Vec2[] = [];

  for (const jId of ALL_POSE_JOINT_IDS) {
    const r = restJoints[jId];
    const t = targetKeyframe.joints[jId];
    const rx = r.x * (width - 1);
    const ry = r.y * (height - 1);
    const tx = rx + (t.x - r.x) * (width - 1) * damping;
    const ty = ry + (t.y - r.y) * (height - 1) * damping;
    restPins.push({ x: rx, y: ry });
    deformedPins.push({ x: tx, y: ty });
  }

  // Solve inverse MLS over a coarse 9x9 grid (81 vertices) so full 29-frame synthesis runs in <5ms
  const gridN = 9;
  const gridVerts = new Float32Array(gridN * gridN * 2);
  let ptr = 0;
  for (let gy = 0; gy < gridN; gy++) {
    const py = (gy / (gridN - 1)) * (height - 1);
    for (let gx = 0; gx < gridN; gx++) {
      const px = (gx / (gridN - 1)) * (width - 1);
      gridVerts[ptr++] = px;
      gridVerts[ptr++] = py;
    }
  }

  // Map target destination coordinates back into source sprite pixel space
  const solved = solveMlsMesh(gridVerts, deformedPins, restPins, 'rigid', 1.0);

  const out = new Uint8ClampedArray(width * height * 4);
  const hurtFlash = Math.max(0, Math.min(1, opts.hurtFlash ?? 0));
  const alphaMult = Math.max(0.15, Math.min(1, opts.deathFade ?? 1));
  const paletteRgbs = (opts.paletteHex ?? []).map((hex) => parseHexRgb(hex));

  for (let y = 0; y < height; y++) {
    const fy = (y / Math.max(1, height - 1)) * (gridN - 1);
    const gy0 = Math.min(gridN - 2, Math.floor(fy));
    const gy1 = gy0 + 1;
    const ty = fy - gy0;

    for (let x = 0; x < width; x++) {
      const fx = (x / Math.max(1, width - 1)) * (gridN - 1);
      const gx0 = Math.min(gridN - 2, Math.floor(fx));
      const gx1 = gx0 + 1;
      const tx = fx - gx0;

      const i00 = (gy0 * gridN + gx0) * 2;
      const i10 = (gy0 * gridN + gx1) * 2;
      const i01 = (gy1 * gridN + gx0) * 2;
      const i11 = (gy1 * gridN + gx1) * 2;

      const sx0 = (solved.positions[i00] ?? x) * (1 - tx) + (solved.positions[i10] ?? x) * tx;
      const sx1 = (solved.positions[i01] ?? x) * (1 - tx) + (solved.positions[i11] ?? x) * tx;
      const sy0 =
        (solved.positions[i00 + 1] ?? y) * (1 - tx) + (solved.positions[i10 + 1] ?? y) * tx;
      const sy1 =
        (solved.positions[i01 + 1] ?? y) * (1 - tx) + (solved.positions[i11 + 1] ?? y) * tx;

      const srcX = Math.round(sx0 * (1 - ty) + sx1 * ty);
      const srcY = Math.round(sy0 * (1 - ty) + sy1 * ty);

      if (srcX < 0 || srcX >= width || srcY < 0 || srcY >= height) {
        continue;
      }

      const srcIdx = (srcY * width + srcX) * 4;
      const a = source.data[srcIdx + 3] ?? 0;
      if (a <= 0) continue;

      let r = source.data[srcIdx] ?? 0;
      let g = source.data[srcIdx + 1] ?? 0;
      let b = source.data[srcIdx + 2] ?? 0;

      if (hurtFlash > 0) {
        r = Math.round(r + (255 - r) * hurtFlash);
        g = Math.round(g + (96 - g) * hurtFlash * 0.5);
        b = Math.round(b + (96 - b) * hurtFlash * 0.5);
      } else if (paletteRgbs.length > 0) {
        // Palette snap keeps sprite sharp when ArtBible locks colors
        let bestDist = Infinity;
        let bestRgb = paletteRgbs[0]!;
        for (const p of paletteRgbs) {
          const dr = r - p.r;
          const dg = g - p.g;
          const db = b - p.b;
          const d = dr * dr + dg * dg + db * db;
          if (d < bestDist) {
            bestDist = d;
            bestRgb = p;
          }
        }
        r = bestRgb.r;
        g = bestRgb.g;
        b = bestRgb.b;
      }

      const dstIdx = (y * width + x) * 4;
      out[dstIdx] = r;
      out[dstIdx + 1] = g;
      out[dstIdx + 2] = b;
      out[dstIdx + 3] = Math.round(a * alphaMult);
    }
  }

  return { width, height, data: out };
}

/**
 * Computes normalized `[0..1]` visual distance between two equal-sized sprite frames.
 */
export function computeFrameDeltaMetric(a: RgbaBuffer, b: RgbaBuffer): number {
  const count = Math.min(Math.floor(a.data.length / 4), Math.floor(b.data.length / 4));
  if (count <= 0) return 0;

  let activePixels = 0;
  let diffSum = 0;

  for (let i = 0; i < count; i++) {
    const off = i * 4;
    const aa = a.data[off + 3] ?? 0;
    const ba = b.data[off + 3] ?? 0;
    if (aa <= 4 && ba <= 4) continue;

    activePixels++;
    const dr = Math.abs((a.data[off] ?? 0) - (b.data[off] ?? 0)) / 255;
    const dg = Math.abs((a.data[off + 1] ?? 0) - (b.data[off + 1] ?? 0)) / 255;
    const db = Math.abs((a.data[off + 2] ?? 0) - (b.data[off + 2] ?? 0)) / 255;
    const da = Math.abs(aa - ba) / 255;
    diffSum += (dr + dg + db + da) / 4;
  }

  if (activePixels === 0) return 0;
  return Number((diffSum / activePixels).toFixed(4));
}

/**
 * Evaluates frame-to-frame continuity and cyclic loop seam (first-to-last frame delta).
 */
export function evaluateClipCoherence(
  clipName: string,
  frames: readonly RgbaBuffer[],
  loop: boolean,
  thresholds: { readonly maxAdjacent?: number; readonly maxLoopSeam?: number } = {},
): ClipCoherenceReport {
  const maxAdjacentThresh = thresholds.maxAdjacent ?? 0.48;
  const maxLoopSeamThresh = thresholds.maxLoopSeam ?? 0.25;

  if (frames.length <= 1) {
    return {
      clipName,
      frameCount: frames.length,
      loop,
      maxAdjacentDelta: 0,
      meanAdjacentDelta: 0,
      loopSeamDelta: 0,
      coherent: frames.length === 1,
    };
  }

  let maxAdj = 0;
  let sumAdj = 0;
  for (let i = 0; i < frames.length - 1; i++) {
    const d = computeFrameDeltaMetric(frames[i]!, frames[i + 1]!);
    if (d > maxAdj) maxAdj = d;
    sumAdj += d;
  }
  const meanAdj = Number((sumAdj / (frames.length - 1)).toFixed(4));
  const loopSeamDelta = computeFrameDeltaMetric(frames[frames.length - 1]!, frames[0]!);

  const coherent = maxAdj <= maxAdjacentThresh && (!loop || loopSeamDelta <= maxLoopSeamThresh);

  return {
    clipName,
    frameCount: frames.length,
    loop,
    maxAdjacentDelta: Number(maxAdj.toFixed(4)),
    meanAdjacentDelta: meanAdj,
    loopSeamDelta,
    coherent,
  };
}

export function getStandardRestJoints(): PoseFrameJoints {
  return getPoseCyclePreset('idle_4f').frames[0]!.joints;
}
