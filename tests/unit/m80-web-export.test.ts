import { describe, expect, it } from 'vitest';
import {
  exportGameShellGd,
  exportGodotExportPresetsCfg,
  exportPlayableMainTscn,
  exportProjectGodot,
} from '../../src/export/godotGameKitExporter';
import {
  buildGodotWebExportCommand,
  computeRgbaFrameDiff,
  computeRgbaFrameVariance,
  validateWebExportPresetCfg,
} from '../../src/export/godotWebExport';

describe('M80: Single-Threaded Godot Web Export Preset & Frame Verification Helpers', () => {
  it('emits a single-threaded no-COEP Web export preset and gl_compatibility WebGL2 project config', () => {
    const presets = exportGodotExportPresetsCfg({ projectName: 'Crimson Whisker' });
    const validation = validateWebExportPresetCfg(presets);
    expect(validation.ok).toBe(true);
    expect(validation.webPresetPresent).toBe(true);
    expect(validation.threadsDisabled).toBe(true);
    expect(validation.coepDisabled).toBe(true);
    expect(validation.errors).toEqual([]);

    const threadedPresets = presets.replace(
      'variant/thread_support=false',
      'variant/thread_support=true',
    );
    const badValidation = validateWebExportPresetCfg(threadedPresets);
    expect(badValidation.ok).toBe(false);
    expect(badValidation.threadsDisabled).toBe(false);

    const projectGodot = exportProjectGodot({
      projectName: 'Crimson Whisker',
      templateId: 'side-platformer',
    });
    expect(projectGodot).toContain('renderer/rendering_method="gl_compatibility"');
    expect(projectGodot).toContain('renderer/rendering_method.web="gl_compatibility"');
  });

  it('builds deterministic Web export CLI args and non-blank, input-reactive GameShell/Main scenes', () => {
    const cmd = buildGodotWebExportCommand({
      godotBin: '/tmp/godot4',
      projectDir: '/tmp/proj',
      outputHtmlPath: '/tmp/out/index.html',
    });
    expect(cmd).toEqual([
      '/tmp/godot4',
      '--headless',
      '--path',
      '/tmp/proj',
      '--export-release',
      'Web',
      '/tmp/out/index.html',
    ]);

    const mainTscn = exportPlayableMainTscn({
      projectName: 'Crimson Whisker',
      templateId: 'side-platformer',
    });
    expect(mainTscn).toContain('[node name="TitleBackdrop" type="ColorRect"');
    expect(mainTscn).toContain('[node name="TitleAccent" type="ColorRect"');

    const shellGd = exportGameShellGd('side-platformer', 'Crimson Whisker');
    expect(shellGd).toContain('event.is_action_pressed("move_right")');
    expect(shellGd).toContain('_on_start_pressed()');
  });

  it('distinguishes blank vs rendered RGBA frames and detects visual movement diffs', () => {
    const width = 16;
    const height = 16;
    const blank = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      blank[i * 4] = 12;
      blank[i * 4 + 1] = 18;
      blank[i * 4 + 2] = 30;
      blank[i * 4 + 3] = 255;
    }
    expect(computeRgbaFrameVariance(blank)).toBe(0);

    const before = new Uint8ClampedArray(blank);
    for (let y = 4; y < 10; y++) {
      for (let x = 2; x < 6; x++) {
        const off = (y * width + x) * 4;
        before[off] = 240;
        before[off + 1] = 80;
        before[off + 2] = 60;
      }
    }
    expect(computeRgbaFrameVariance(before)).toBeGreaterThan(100);
    expect(computeRgbaFrameDiff(before, before).changedPixels).toBe(0);

    const after = new Uint8ClampedArray(blank);
    for (let y = 4; y < 10; y++) {
      for (let x = 8; x < 12; x++) {
        const off = (y * width + x) * 4;
        after[off] = 240;
        after[off + 1] = 80;
        after[off + 2] = 60;
      }
    }
    const diff = computeRgbaFrameDiff(before, after);
    expect(diff.changedPixels).toBe(48);
    expect(diff.changedRatio).toBeGreaterThan(0.1);
    expect(diff.meanAbsDiff).toBeGreaterThan(10);
  });
});
