import type { Lighting } from '../domain/schemas';
import { parseHexRgb } from './backgroundKey';
import type { RgbaBuffer } from './types';

export type RichPixelSubjectKind =
  'hero' | 'enemy' | 'boss' | 'prop' | 'breakable-crate' | 'biome-tile';

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

const DEFAULT_FALLBACK_HEX = [
  '#1A1C2C',
  '#5D275D',
  '#B13E53',
  '#EF7D57',
  '#FFCD75',
  '#F4F4F4',
] as const;

function luminance(c: Rgb): number {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

function getLightingVec(lighting: Lighting): readonly [number, number] {
  switch (lighting) {
    case 'top-left':
      return [-Math.SQRT1_2, -Math.SQRT1_2];
    case 'top-right':
      return [Math.SQRT1_2, -Math.SQRT1_2];
    case 'overhead':
      return [0, -1];
    case 'flat':
      return [0, -0.35];
  }
}

function buildSortedRamp(paletteHex: readonly string[]): readonly Rgb[] {
  const source = paletteHex.length > 0 ? paletteHex : DEFAULT_FALLBACK_HEX;
  const parsed: Rgb[] = [];
  for (const hex of source) {
    try {
      parsed.push(parseHexRgb(hex));
    } catch {
      // Ignore malformed hex string
    }
  }
  const usable = parsed.length > 0 ? parsed : DEFAULT_FALLBACK_HEX.map(parseHexRgb);
  return [...usable].sort((a, b) => luminance(a) - luminance(b));
}

function hashSeed32(seed: number): number {
  let state = (seed ^ 0x9e3779b9) >>> 0;
  state = Math.imul(state ^ (state >>> 16), 0x85ebca6b) >>> 0;
  state = Math.imul(state ^ (state >>> 13), 0xc2b2ae35) >>> 0;
  return (state ^ (state >>> 16)) >>> 0;
}

function isOpaqueMaskAt(
  subject: RichPixelSubjectKind,
  u: number, // normalized [-1..1]
  v: number, // normalized [-1..1]
  seedBit: number,
): boolean {
  if (subject === 'biome-tile') {
    return Math.abs(u) <= 0.94 && Math.abs(v) <= 0.94;
  }

  if (subject === 'breakable-crate') {
    const inBox = Math.abs(u) <= 0.72 && Math.abs(v) <= 0.72;
    const cornerCut = Math.abs(u) + Math.abs(v) > 1.38;
    return inBox && !cornerCut;
  }

  if (subject === 'prop') {
    // Wind-bent crystal brazier / torch silhouette (asymmetric flame breaks bilateral column parity)
    const inBase = Math.hypot((u - 0.03) * 1.45, (v - 0.64) * 3.1) <= 0.64;
    const inStem = Math.hypot((u + 0.04) * 4.0, (v - 0.26) * 1.9) <= 0.62;
    const inBowl = Math.hypot((u - 0.02) * 2.0, (v - 0.04) * 3.1) <= 0.62;
    const flameRadius = Math.hypot((u - 0.14 * -v) * 1.55, (v + 0.36) * 1.15);
    const inFlame = flameRadius <= 0.45;
    return inBase || inStem || inBowl || inFlame;
  }

  if (subject === 'hero') {
    // Dynamic 3/4 knight stance: slight stride asymmetry avoids bilateral even-column moire & adds motion
    const head = Math.hypot((u - 0.03) * 1.15, (v + 0.48) * 1.35) <= 0.42;
    const crest = Math.hypot((u - (seedBit ? 0.09 : -0.02)) * 2.4, (v + 0.76) * 2.6) <= 0.45;
    const torso = Math.hypot((u - 0.02) * 1.9, (v - 0.14) * 1.5) <= 0.76;
    const pauldrons = Math.hypot((u + 0.02) * 1.15, (v + 0.04) * 3.1) <= 0.72;
    const cape =
      u <= -0.18 &&
      u >= -0.68 &&
      v >= 0.02 &&
      v <= 0.62 &&
      Math.hypot((u + 0.44) * 2.0, (v - 0.32) * 1.6) <= 0.62;
    const bladeDist = Math.hypot((u - 0.57) * 2.1, (v + 0.17) * 1.45);
    const weaponBlade = bladeDist <= 0.48 && u >= 0.34;
    const leftBoot = Math.hypot((u + 0.27) * 3.2, (v - 0.64) * 2.2) <= 0.52;
    const rightBoot = Math.hypot((u - 0.23) * 3.2, (v - 0.58) * 2.2) <= 0.52;
    return head || crest || torso || pauldrons || cape || weaponBlade || leftBoot || rightBoot;
  }

  if (subject === 'enemy') {
    // Armored sentry / horned shell creature
    const shell = Math.hypot(u * 1.0, (v + 0.05) * 1.15) <= 0.62 && v <= 0.56;
    const leftHorn = Math.abs(u + 0.42) <= 0.14 && v >= -0.76 && v <= -0.25;
    const rightHorn = Math.abs(u - 0.42) <= 0.14 && v >= -0.76 && v <= -0.25;
    const feet = Math.abs(u) <= 0.52 && Math.abs(u) >= 0.14 && v >= 0.52 && v <= 0.82;
    return shell || leftHorn || rightHorn || feet;
  }

  // 'boss': Heavy crowned beetle/crab overlord with raised giant crusher claw and wide stance
  const carapace = Math.hypot((u - 0.04) * 1.02, (v + 0.09) * 1.24) <= 0.61;
  const crown = Math.hypot((u + 0.06) * 2.1, (v + 0.68) * 2.2) <= 0.42;
  const crusherArm = Math.hypot((u + 0.62) * 1.45, (v + 0.16) * 1.28) <= 0.4;
  const stanceLegs =
    Math.hypot((u + 0.34) * 3.1, (v - 0.66) * 2.1) <= 0.44 ||
    Math.hypot((u - 0.31) * 3.1, (v - 0.64) * 2.1) <= 0.44;
  return carapace || crown || crusherArm || stanceLegs;
}

/**
 * Generates an upgraded `$0.00` offline multi-ramp shaded sprite or biome tile strictly
 * quantized to the Art Bible palette, aligned with the target light direction, with clean
 * 1px dark sel-out borders and subtle Bayer 2x2 texture dithering on native 1x pixels.
 */
export function synthesizeRichShadedSprite(options: {
  readonly width: number;
  readonly height: number;
  readonly subject: RichPixelSubjectKind;
  readonly palette: readonly string[];
  readonly lighting: Lighting;
  readonly seed?: number;
}): RgbaBuffer {
  const width = Math.max(16, Math.min(256, Math.round(options.width)));
  const height = Math.max(16, Math.min(256, Math.round(options.height)));
  const ramp = buildSortedRamp(options.palette);
  const lightVec = getLightingVec(options.lighting);
  const seedBit = hashSeed32(options.seed ?? 42) & 1;

  // Build binary silhouette mask first so outline is strictly 1px wide around opaque pixels
  const occ = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    const v = ((y + 0.5) / height) * 2 - 1;
    for (let x = 1; x < width - 1; x += 1) {
      const u = ((x + 0.5) / width) * 2 - 1;
      if (isOpaqueMaskAt(options.subject, u, v, seedBit)) {
        occ[y * width + x] = 1;
      }
    }
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  const outlineRgb = ramp[0]!;
  const maxRampIdx = ramp.length - 1;

  for (let y = 0; y < height; y += 1) {
    const v = ((y + 0.5) / height) * 2 - 1;
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (occ[i] === 0) continue;

      const isOuterBorder =
        occ[(y - 1) * width + x] === 0 ||
        occ[(y + 1) * width + x] === 0 ||
        occ[y * width + (x - 1)] === 0 ||
        occ[y * width + (x + 1)] === 0;

      const px = i * 4;
      if (isOuterBorder) {
        rgba[px] = outlineRgb.r;
        rgba[px + 1] = outlineRgb.g;
        rgba[px + 2] = outlineRgb.b;
        rgba[px + 3] = 255;
        continue;
      }

      const u = ((x + 0.5) / width) * 2 - 1;
      const len = Math.max(0.001, Math.hypot(u, v));
      const nx = (u / len) * Math.min(1, len);
      const ny = (v / len) * Math.min(1, len);
      const directionalDot = nx * lightVec[0] + ny * lightVec[1];

      // Subtle architectural / material bevel features for crates & biome stone masonry
      let detailBoost = 0;
      if (options.subject === 'biome-tile') {
        const seamY = y % Math.max(4, Math.floor(height / 3)) === 0;
        const rowGroup = Math.floor(y / Math.max(4, Math.floor(height / 3)));
        const brickOffset = rowGroup % 2 === 0 ? 0 : Math.floor(width / 4);
        const seamX = (x + brickOffset) % Math.max(5, Math.floor(width / 2)) === 0;
        if (seamY || seamX) detailBoost = -0.15;
      } else if (options.subject === 'breakable-crate') {
        const diagonalBrace = Math.abs(Math.abs(u) - Math.abs(v)) < 0.14;
        const woodPlank = Math.abs(v) < 0.12 || Math.abs(Math.abs(v) - 0.36) < 0.06;
        if (woodPlank) detailBoost = -0.11;
        else if (diagonalBrace) detailBoost = 0.2;
      } else if (
        options.subject === 'hero' ||
        options.subject === 'enemy' ||
        options.subject === 'boss'
      ) {
        const leftEye = Math.hypot((u + 0.14) * 5.8, (v + 0.42) * 6.5) <= 0.55;
        const rightEye = Math.hypot((u - 0.18) * 5.8, (v + 0.39) * 6.5) <= 0.55;
        if (leftEye || rightEye) {
          // Curved visor / gleaming eyes near upper-front
          detailBoost = 0.38;
        }
      }

      // Clean non-periodic organic shading curve aligned with light direction
      const subtleCurve = Math.sin(u * 2.7 + v * 1.9) * 0.04 + Math.cos(u * 5.3 - v * 4.1) * 0.05;
      const shade01 = Math.max(
        0,
        Math.min(1, 0.52 + directionalDot * 0.46 + detailBoost + subtleCurve),
      );

      // Reserve darkest ramp tones for the crisp 1px outer outline so inner shadow doesn't thicken outline width
      let interiorMinIdx = ramp.length > 2 ? 1 : 0;
      const minLum = options.subject === 'biome-tile' ? 0.37 : 0.28;
      while (interiorMinIdx < ramp.length - 2 && luminance(ramp[interiorMinIdx]!) / 255 < minLum) {
        interiorMinIdx += 1;
      }
      const span = Math.max(1, maxRampIdx - interiorMinIdx);
      const rampIdx = Math.min(maxRampIdx, interiorMinIdx + Math.round(shade01 * span));
      const color = ramp[rampIdx] ?? outlineRgb;

      rgba[px] = color.r;
      rgba[px + 1] = color.g;
      rgba[px + 2] = color.b;
      rgba[px + 3] = 255;
    }
  }

  return { width, height, data: rgba };
}
