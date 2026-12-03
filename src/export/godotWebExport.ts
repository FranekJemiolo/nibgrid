import { z } from 'zod';

export const WebExportPresetValidationSchema = z.object({
  ok: z.boolean(),
  threadsDisabled: z.boolean(),
  coepDisabled: z.boolean(),
  webPresetPresent: z.boolean(),
  errors: z.array(z.string()),
});

export type WebExportPresetValidation = z.infer<typeof WebExportPresetValidationSchema>;

export interface FrameDiffMetrics {
  readonly totalPixels: number;
  readonly changedPixels: number;
  readonly changedRatio: number;
  readonly meanAbsDiff: number;
}

/**
 * Builds the canonical single-threaded Godot 4.3+ Web release export CLI command.
 */
export function buildGodotWebExportCommand(opts: {
  readonly projectDir: string;
  readonly outputHtmlPath: string;
  readonly godotBin?: string;
  readonly presetName?: string;
}): readonly string[] {
  const bin = opts.godotBin?.trim() || 'godot4';
  const preset = opts.presetName?.trim() || 'Web';
  return [
    bin,
    '--headless',
    '--path',
    opts.projectDir,
    '--export-release',
    preset,
    opts.outputHtmlPath,
  ];
}

/**
 * Validates that an `export_presets.cfg` defines a single-threaded Godot 4.3 Web preset
 * that requires neither `SharedArrayBuffer` nor COEP/COOP isolation headers.
 */
export function validateWebExportPresetCfg(cfgText: string): WebExportPresetValidation {
  const errors: string[] = [];
  const webPresetPresent = /platform\s*=\s*"Web"/.test(cfgText) && /name\s*=\s*"Web"/.test(cfgText);
  if (!webPresetPresent) {
    errors.push('Missing [preset.0] Web platform export preset.');
  }

  const threadsDisabled = /variant\/thread_support\s*=\s*false/.test(cfgText);
  if (!threadsDisabled) {
    errors.push(
      'Web preset must explicitly set variant/thread_support=false for no-COEP browsers.',
    );
  }

  const coepDisabled =
    /progressive_web_app\/ensure_cross_origin_isolation_headers\s*=\s*false/.test(cfgText);
  if (!coepDisabled) {
    errors.push(
      'Web preset must explicitly set progressive_web_app/ensure_cross_origin_isolation_headers=false.',
    );
  }

  return {
    ok: errors.length === 0,
    threadsDisabled,
    coepDisabled,
    webPresetPresent,
    errors,
  };
}

/**
 * Computes RGB luminance variance across an RGBA pixel buffer.
 * Blank / solid-color canvases score 0; rendered game scenes score > 15.
 */
export function computeRgbaFrameVariance(rgba: Uint8Array | Uint8ClampedArray): number {
  const pixelCount = Math.floor(rgba.length / 4);
  if (pixelCount <= 0) return 0;

  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < pixelCount; i++) {
    const off = i * 4;
    const r = rgba[off] ?? 0;
    const g = rgba[off + 1] ?? 0;
    const b = rgba[off + 2] ?? 0;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sum += lum;
    sumSq += lum * lum;
  }
  const mean = sum / pixelCount;
  const variance = Math.max(0, sumSq / pixelCount - mean * mean);
  return Number(variance.toFixed(3));
}

/**
 * Computes pixel change ratio and mean absolute RGB delta between two equal-sized RGBA frames.
 */
export function computeRgbaFrameDiff(
  beforeRgba: Uint8Array | Uint8ClampedArray,
  afterRgba: Uint8Array | Uint8ClampedArray,
  channelDeltaThreshold = 6,
): FrameDiffMetrics {
  const totalPixels = Math.min(Math.floor(beforeRgba.length / 4), Math.floor(afterRgba.length / 4));
  if (totalPixels <= 0) {
    return { totalPixels: 0, changedPixels: 0, changedRatio: 0, meanAbsDiff: 0 };
  }

  let changedPixels = 0;
  let absSum = 0;
  for (let i = 0; i < totalPixels; i++) {
    const off = i * 4;
    const dr = Math.abs((beforeRgba[off] ?? 0) - (afterRgba[off] ?? 0));
    const dg = Math.abs((beforeRgba[off + 1] ?? 0) - (afterRgba[off + 1] ?? 0));
    const db = Math.abs((beforeRgba[off + 2] ?? 0) - (afterRgba[off + 2] ?? 0));
    const avgDelta = (dr + dg + db) / 3;
    absSum += avgDelta;
    if (dr > channelDeltaThreshold || dg > channelDeltaThreshold || db > channelDeltaThreshold) {
      changedPixels++;
    }
  }

  return {
    totalPixels,
    changedPixels,
    changedRatio: Number((changedPixels / totalPixels).toFixed(6)),
    meanAbsDiff: Number((absSum / totalPixels).toFixed(4)),
  };
}
