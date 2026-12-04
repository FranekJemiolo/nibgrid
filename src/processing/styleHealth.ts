import type { ArtMode, Lighting } from '../domain/schemas';
import { parseHexRgb } from './backgroundKey';
import { detectPixelGrid } from './demixel';
import { bakeNormalMapFromRgba } from './normalEmissionBaker';
import type { AuditSeverity } from './projectAudit';
import type { RgbaBuffer } from './types';

export interface PaletteComplianceMetric {
  readonly severity: AuditSeverity;
  readonly complianceRatio: number; // 0..1
  readonly offPaletteCount: number;
  readonly opaqueCount: number;
  readonly detail: string;
}

export interface OutlineWidthMetric {
  readonly severity: AuditSeverity;
  readonly meanWidthPx: number;
  readonly minWidthPx: number;
  readonly maxWidthPx: number;
  readonly variance: number;
  readonly boundaryCount: number;
  readonly inconsistentRatio: number; // 0..1
  readonly detail: string;
}

export interface NormalLightDirectionMetric {
  readonly severity: AuditSeverity;
  readonly expectedLighting: Lighting;
  readonly alignmentDot: number; // -1..1
  readonly detectedVector: readonly [number, number];
  readonly detectedAngleDeg: number;
  readonly expectedAngleDeg: number | null;
  readonly sampledPixels: number;
  readonly detail: string;
}

export interface PixelGridAlignmentMetric {
  readonly severity: AuditSeverity;
  readonly aligned: boolean;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly confidence: number;
  readonly detail: string;
}

export interface SpriteStyleHealthReport {
  readonly spriteId: string;
  readonly name: string;
  readonly score: number; // 0..100
  readonly worstSeverity: AuditSeverity;
  readonly palette: PaletteComplianceMetric;
  readonly outline: OutlineWidthMetric;
  readonly lighting: NormalLightDirectionMetric;
  readonly pixelGrid: PixelGridAlignmentMetric;
  readonly recommendedFixes: readonly ('palette-snap' | 'demixel' | 'relight')[];
}

export interface ProjectStyleHealthSummary {
  readonly overallScore: number; // 0..100
  readonly spriteCount: number;
  readonly palettePassCount: number;
  readonly outlinePassCount: number;
  readonly lightingPassCount: number;
  readonly pixelGridPassCount: number;
  readonly paletteSnapNeeded: number;
  readonly demixelNeeded: number;
  readonly relightNeeded: number;
  readonly sprites: readonly SpriteStyleHealthReport[];
}

function normalizePackedHexPalette(paletteHex: readonly string[]): Set<number> {
  const packed = new Set<number>();
  for (const hex of paletteHex) {
    try {
      const { r, g, b } = parseHexRgb(hex);
      packed.add(((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff));
    } catch {
      // Skip invalid hex entry gracefully
    }
  }
  return packed;
}

function rgbLuminance01(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/**
 * Measures percentage of opaque pixels matching the Art Bible palette exactly.
 */
export function measurePaletteCompliance(
  buf: RgbaBuffer,
  paletteHex: readonly string[],
): PaletteComplianceMetric {
  if (paletteHex.length === 0) {
    return {
      severity: 'pass',
      complianceRatio: 1,
      offPaletteCount: 0,
      opaqueCount: 0,
      detail: 'No palette lock defined; skipping palette check.',
    };
  }

  const allowed = normalizePackedHexPalette(paletteHex);
  const { data } = buf;
  let opaqueCount = 0;
  let offPaletteCount = 0;

  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] ?? 0) < 128) continue;
    opaqueCount += 1;
    const packed = ((data[i] ?? 0) << 16) | ((data[i + 1] ?? 0) << 8) | (data[i + 2] ?? 0);
    if (!allowed.has(packed)) {
      offPaletteCount += 1;
    }
  }

  if (opaqueCount === 0) {
    return {
      severity: 'warn',
      complianceRatio: 1,
      offPaletteCount: 0,
      opaqueCount: 0,
      detail: 'Sprite has no opaque pixels.',
    };
  }

  const complianceRatio = (opaqueCount - offPaletteCount) / opaqueCount;
  const offRatio = offPaletteCount / opaqueCount;
  const severity: AuditSeverity =
    offPaletteCount === 0 ? 'pass' : offRatio <= 0.02 ? 'warn' : 'fail';

  return {
    severity,
    complianceRatio,
    offPaletteCount,
    opaqueCount,
    detail:
      offPaletteCount === 0
        ? `100% compliant across ${opaqueCount} pixels.`
        : `${offPaletteCount}/${opaqueCount} opaque pixels (${(offRatio * 100).toFixed(1)}%) drift outside Art Bible palette.`,
  };
}

/**
 * Estimates perimeter dark-outline thickness variance around the opaque silhouette
 * using inward ray marches from alpha boundary pixels.
 */
export function measureOutlineWidth(buf: RgbaBuffer): OutlineWidthMetric {
  const { width, height, data } = buf;
  const isOpaque = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    return (data[(y * width + x) * 4 + 3] ?? 0) >= 128;
  };
  const lumAt = (x: number, y: number): number => {
    const idx = (y * width + x) * 4;
    return rgbLuminance01(data[idx] ?? 0, data[idx + 1] ?? 0, data[idx + 2] ?? 0);
  };

  let lumSum = 0;
  let opaqueCount = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!isOpaque(x, y)) continue;
      opaqueCount += 1;
      lumSum += lumAt(x, y);
    }
  }

  if (opaqueCount === 0) {
    return {
      severity: 'warn',
      meanWidthPx: 0,
      minWidthPx: 0,
      maxWidthPx: 0,
      variance: 0,
      boundaryCount: 0,
      inconsistentRatio: 0,
      detail: 'No silhouette pixels available to measure outline width.',
    };
  }

  const meanLum = lumSum / opaqueCount;
  // Pixels significantly darker than interior luminance count as outline stroke
  const darkCutoff = Math.max(0.18, Math.min(0.45, meanLum * 0.72));

  const widths: number[] = [];
  const dirs: readonly [number, number][] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!isOpaque(x, y)) continue;
      let inwardX = 0;
      let inwardY = 0;
      let isBoundary = false;

      for (const [dx, dy] of dirs) {
        if (!isOpaque(x + dx, y + dy)) {
          isBoundary = true;
          inwardX -= dx;
          inwardY -= dy;
        }
      }
      if (!isBoundary) continue;

      if (lumAt(x, y) > darkCutoff) {
        widths.push(0);
        continue;
      }

      const norm = Math.hypot(inwardX, inwardY) || 1;
      const stepX = inwardX / norm;
      const stepY = inwardY / norm;
      let run = 1;
      const maxSteps = Math.min(12, Math.max(width, height));
      for (let s = 1; s < maxSteps; s++) {
        const sx = Math.round(x + stepX * s);
        const sy = Math.round(y + stepY * s);
        if (!isOpaque(sx, sy)) break;
        if (lumAt(sx, sy) <= darkCutoff) {
          run += 1;
        } else {
          break;
        }
      }
      widths.push(run);
    }
  }

  if (widths.length === 0) {
    return {
      severity: 'pass',
      meanWidthPx: 0,
      minWidthPx: 0,
      maxWidthPx: 0,
      variance: 0,
      boundaryCount: 0,
      inconsistentRatio: 0,
      detail: 'Flat silhouette without boundary samples.',
    };
  }

  const mean = widths.reduce((acc, w) => acc + w, 0) / widths.length;
  let varSum = 0;
  let minW = Infinity;
  let maxW = 0;
  let outlierCount = 0;
  for (const w of widths) {
    if (w < minW) minW = w;
    if (w > maxW) maxW = w;
    const diff = w - mean;
    varSum += diff * diff;
    if (Math.abs(diff) >= 1.25) {
      outlierCount += 1;
    }
  }
  const variance = varSum / widths.length;
  const inconsistentRatio = outlierCount / widths.length;

  let severity: AuditSeverity = 'pass';
  if (variance > 1.2 || inconsistentRatio > 0.25 || (maxW - minW >= 3 && variance > 0.7)) {
    severity = 'fail';
  } else if (variance > 0.55 || inconsistentRatio > 0.12) {
    severity = 'warn';
  }

  return {
    severity,
    meanWidthPx: Number(mean.toFixed(2)),
    minWidthPx: Number.isFinite(minW) ? minW : 0,
    maxWidthPx: maxW,
    variance: Number(variance.toFixed(2)),
    boundaryCount: widths.length,
    inconsistentRatio: Number(inconsistentRatio.toFixed(3)),
    detail:
      severity === 'pass'
        ? `Consistent outline (${mean.toFixed(1)}px mean, var ${variance.toFixed(2)}).`
        : `Uneven outline width (range ${minW}–${maxW}px, var ${variance.toFixed(2)}).`,
  };
}

function getExpectedLightVector(lighting: Lighting): readonly [number, number] | null {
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
 * Estimates dominant surface-normal light direction by correlating diffuse luminance
 * gradients against tangent-space normal `(nx, ny)` vectors (baked if no `_n.png` supplied).
 */
export function measureNormalLightDirection(
  diffuse: RgbaBuffer,
  expectedLighting: Lighting,
  normalMap?: RgbaBuffer,
): NormalLightDirectionMetric {
  const { width, height, data } = diffuse;
  const normalBytes =
    normalMap && normalMap.width === width && normalMap.height === height
      ? normalMap.data
      : bakeNormalMapFromRgba(data, width, height, {
          strength: 2.2,
          bevelRadiusPx: 3,
          invertY: false,
          heightSource: 'alpha-bevel',
          sharpenPixelArt: false,
        });

  let lumSum = 0;
  let opaqueCount = 0;
  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] ?? 0) < 128) continue;
    opaqueCount += 1;
    lumSum += rgbLuminance01(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0);
  }

  const expectedVec = getExpectedLightVector(expectedLighting);
  const expectedAngleDeg = expectedVec
    ? Math.round((Math.atan2(expectedVec[1], expectedVec[0]) * 180) / Math.PI)
    : null;

  if (opaqueCount === 0) {
    return {
      severity: 'warn',
      expectedLighting,
      alignmentDot: 0,
      detectedVector: [0, 0],
      detectedAngleDeg: 0,
      expectedAngleDeg,
      sampledPixels: 0,
      detail: 'No opaque pixels to sample normal shading alignment.',
    };
  }

  const meanLum = lumSum / opaqueCount;
  let corrX = 0;
  let corrY = 0;
  let weightSum = 0;
  let sampledPixels = 0;

  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] ?? 0) < 128) continue;
    const nx = ((normalBytes[i] ?? 128) - 128) / 127;
    const ny = ((normalBytes[i + 1] ?? 128) - 128) / 127;
    const nMag = Math.hypot(nx, ny);
    if (nMag < 0.08) continue;

    const lumDelta = rgbLuminance01(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0) - meanLum;
    corrX += nx * lumDelta;
    corrY += ny * lumDelta;
    weightSum += nMag;
    sampledPixels += 1;
  }

  const corrMag = Math.hypot(corrX, corrY);
  if (sampledPixels === 0 || corrMag < 1e-4) {
    return {
      severity: 'pass',
      expectedLighting,
      alignmentDot: expectedVec ? 1 : 1,
      detectedVector: [0, 0],
      detectedAngleDeg: 0,
      expectedAngleDeg,
      sampledPixels,
      detail:
        expectedLighting === 'flat'
          ? 'Flat lighting verified (neutral directional bias).'
          : 'Uniform shading (no conflicting directional light detected).',
    };
  }

  const lx = corrX / corrMag;
  const ly = corrY / corrMag;
  const detectedAngleDeg = Math.round((Math.atan2(ly, lx) * 180) / Math.PI);

  if (!expectedVec) {
    // Expected 'flat': only warn/fail if strong directional gradient dominates normal correlation
    const avgStrength = corrMag / Math.max(1, weightSum);
    const severity: AuditSeverity =
      avgStrength > 0.14 ? 'fail' : avgStrength > 0.07 ? 'warn' : 'pass';
    return {
      severity,
      expectedLighting,
      alignmentDot: Number((1 - Math.min(1, avgStrength * 4)).toFixed(3)),
      detectedVector: [Number(lx.toFixed(3)), Number(ly.toFixed(3))],
      detectedAngleDeg,
      expectedAngleDeg: null,
      sampledPixels,
      detail:
        severity === 'pass'
          ? 'Diffuse shading aligns with flat lighting spec.'
          : `Directional highlight (${detectedAngleDeg}°) detected on a "flat" lighting Art Bible.`,
    };
  }

  const alignmentDot = Math.max(-1, Math.min(1, lx * expectedVec[0] + ly * expectedVec[1]));
  const severity: AuditSeverity =
    alignmentDot >= 0.45 ? 'pass' : alignmentDot >= 0.1 ? 'warn' : 'fail';

  return {
    severity,
    expectedLighting,
    alignmentDot: Number(alignmentDot.toFixed(3)),
    detectedVector: [Number(lx.toFixed(3)), Number(ly.toFixed(3))],
    detectedAngleDeg,
    expectedAngleDeg,
    sampledPixels,
    detail:
      severity === 'pass'
        ? `Key light matches ${expectedLighting} (dot ${alignmentDot.toFixed(2)}).`
        : `Flipped/drifted key light (${detectedAngleDeg}° vs expected ${expectedAngleDeg}°, dot ${alignmentDot.toFixed(2)}).`,
  };
}

/**
 * Checks pixel-grid alignment & mixel density against artMode.
 */
export function measurePixelGridAlignment(
  buf: RgbaBuffer,
  artMode: ArtMode,
): PixelGridAlignmentMetric {
  if (artMode === 'hd-2d') {
    return {
      severity: 'pass',
      aligned: true,
      cellWidth: 1,
      cellHeight: 1,
      offsetX: 0,
      offsetY: 0,
      confidence: 1,
      detail: 'HD-2D art mode allows native sub-pixel antialiasing.',
    };
  }

  const grid = detectPixelGrid(buf);
  const hasCoarseGrid = (grid.cellWidth >= 2 || grid.cellHeight >= 2) && grid.confidence >= 0.45;
  const hasPhaseShift = grid.offsetX > 0 || grid.offsetY > 0;

  const severity: AuditSeverity = hasCoarseGrid
    ? 'fail'
    : (grid.cellWidth >= 2 || grid.cellHeight >= 2) && grid.confidence >= 0.3
      ? 'warn'
      : 'pass';
  const aligned = severity === 'pass';

  return {
    severity,
    aligned,
    cellWidth: grid.cellWidth,
    cellHeight: grid.cellHeight,
    offsetX: grid.offsetX,
    offsetY: grid.offsetY,
    confidence: Number(grid.confidence.toFixed(3)),
    detail: aligned
      ? '1× pixel grid aligned with zero mixels.'
      : `Detected ${grid.cellWidth}×${grid.cellHeight} grid${hasPhaseShift ? ` (phase offset ${grid.offsetX},${grid.offsetY})` : ''} at ${Math.round(grid.confidence * 100)}% confidence.`,
  };
}

/**
 * Evaluates all four deterministic Style Health metrics for a single sprite buffer.
 */
export function evaluateSpriteStyleHealth(input: {
  readonly spriteId: string;
  readonly name: string;
  readonly buffer: RgbaBuffer;
  readonly normalMap?: RgbaBuffer;
  readonly paletteHex: readonly string[];
  readonly artMode: ArtMode;
  readonly expectedLighting: Lighting;
}): SpriteStyleHealthReport {
  const palette = measurePaletteCompliance(input.buffer, input.paletteHex);
  const outline = measureOutlineWidth(input.buffer);
  const lighting = measureNormalLightDirection(
    input.buffer,
    input.expectedLighting,
    input.normalMap,
  );
  const pixelGrid = measurePixelGridAlignment(input.buffer, input.artMode);

  const metrics: readonly AuditSeverity[] = [
    palette.severity,
    outline.severity,
    lighting.severity,
    pixelGrid.severity,
  ];
  let weighted = 0;
  for (const m of metrics) {
    if (m === 'pass') weighted += 1;
    else if (m === 'warn') weighted += 0.5;
  }
  const score = Math.round((weighted / metrics.length) * 100);
  const worstSeverity: AuditSeverity = metrics.includes('fail')
    ? 'fail'
    : metrics.includes('warn')
      ? 'warn'
      : 'pass';

  const recommendedFixes: ('palette-snap' | 'demixel' | 'relight')[] = [];
  if (palette.severity !== 'pass') recommendedFixes.push('palette-snap');
  if (pixelGrid.severity !== 'pass') recommendedFixes.push('demixel');
  if (lighting.severity !== 'pass') recommendedFixes.push('relight');

  return {
    spriteId: input.spriteId,
    name: input.name,
    score,
    worstSeverity,
    palette,
    outline,
    lighting,
    pixelGrid,
    recommendedFixes,
  };
}

/**
 * Aggregates sprite-level Style Health reports into a project summary for the dashboard.
 */
export function summarizeProjectStyleHealth(
  reports: readonly SpriteStyleHealthReport[],
): ProjectStyleHealthSummary {
  if (reports.length === 0) {
    return {
      overallScore: 100,
      spriteCount: 0,
      palettePassCount: 0,
      outlinePassCount: 0,
      lightingPassCount: 0,
      pixelGridPassCount: 0,
      paletteSnapNeeded: 0,
      demixelNeeded: 0,
      relightNeeded: 0,
      sprites: [],
    };
  }

  let scoreSum = 0;
  let palettePassCount = 0;
  let outlinePassCount = 0;
  let lightingPassCount = 0;
  let pixelGridPassCount = 0;
  let paletteSnapNeeded = 0;
  let demixelNeeded = 0;
  let relightNeeded = 0;

  for (const r of reports) {
    scoreSum += r.score;
    if (r.palette.severity === 'pass') palettePassCount += 1;
    else paletteSnapNeeded += 1;
    if (r.outline.severity === 'pass') outlinePassCount += 1;
    if (r.lighting.severity === 'pass') lightingPassCount += 1;
    else relightNeeded += 1;
    if (r.pixelGrid.severity === 'pass') pixelGridPassCount += 1;
    else demixelNeeded += 1;
  }

  return {
    overallScore: Math.round(scoreSum / reports.length),
    spriteCount: reports.length,
    palettePassCount,
    outlinePassCount,
    lightingPassCount,
    pixelGridPassCount,
    paletteSnapNeeded,
    demixelNeeded,
    relightNeeded,
    sprites: reports,
  };
}
