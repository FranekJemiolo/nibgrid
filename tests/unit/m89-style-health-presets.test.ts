import 'fake-indexeddb/auto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findOrphanBlobIds, NibgridDatabase } from '../../src/db/database';
import {
  BlobRecordSchema,
  createDefaultArtBible,
  ProjectSchema,
  SpriteNodeSchema,
} from '../../src/domain/schemas';
import { sha256Bytes } from '../../src/processing/hash';
import { encodeRgbaToPngBytes } from '../../src/processing/png';
import {
  evaluateSpriteStyleHealth,
  measureNormalLightDirection,
  measureOutlineWidth,
  measurePaletteCompliance,
  measurePixelGridAlignment,
  summarizeProjectStyleHealth,
} from '../../src/processing/styleHealth';
import {
  applyDemixelToBuffer,
  applyPaletteSnapToBuffer,
  applyRelightToBuffer,
  runStyleHealthBatchFix,
} from '../../src/processing/styleHealthFixes';
import type { RgbaBuffer } from '../../src/processing/types';
import { PackCatalogSchema, parseAndVerifyPackZip } from '../../src/share/packFeedClient';
import {
  buildPresetPackShareHash,
  buildPresetPackZipBytes,
  STYLE_PRESET_PACKS,
} from '../../src/share/presetPackLibrary';
import { decodeRecipeFromHash } from '../../src/share/recipeUrlCodec';

function makeSolidBuffer(
  width: number,
  height: number,
  fill: [number, number, number, number],
): RgbaBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = fill[0];
    data[i + 1] = fill[1];
    data[i + 2] = fill[2];
    data[i + 3] = fill[3];
  }
  return { width, height, data };
}

function makeShadedSphere(size: number, lightDir: readonly [number, number]): RgbaBuffer {
  const data = new Uint8ClampedArray(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.36;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const d = Math.hypot(dx, dy);
      if (d > radius) continue;
      const nx = dx / radius;
      const ny = dy / radius;
      const dot = nx * lightDir[0] + ny * lightDir[1];
      const base = Math.round(135 + dot * 85);
      const val = Math.max(25, Math.min(245, base));
      const idx = (y * size + x) * 4;
      data[idx] = val;
      data[idx + 1] = val;
      data[idx + 2] = val;
      data[idx + 3] = 255;
    }
  }
  return { width: size, height: size, data };
}

function makeUnevenOutlineBox(size: number): RgbaBuffer {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 4; y < size - 4; y += 1) {
    for (let x = 4; x < size - 4; x += 1) {
      const idx = (y * size + x) * 4;
      // Thick 5px dark outline on top & left, 1px outline on bottom & right
      const isDarkOutline = x < 9 || y < 9 || x === size - 5 || y === size - 5;
      if (isDarkOutline) {
        data[idx] = 16;
        data[idx + 1] = 16;
        data[idx + 2] = 24;
      } else {
        data[idx] = 210;
        data[idx + 1] = 200;
        data[idx + 2] = 180;
      }
      data[idx + 3] = 255;
    }
  }
  return { width: size, height: size, data };
}

function makeUpscaledMixelSprite(nativeSize: number, scale: number): RgbaBuffer {
  const width = nativeSize * scale;
  const height = nativeSize * scale;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let ny = 2; ny < nativeSize - 2; ny += 1) {
    for (let nx = 2; nx < nativeSize - 2; nx += 1) {
      const checker = (nx + ny) % 2 === 0;
      const r = checker ? 239 : 93;
      const g = checker ? 125 : 39;
      const b = checker ? 87 : 93;
      for (let sy = 0; sy < scale; sy += 1) {
        for (let sx = 0; sx < scale; sx += 1) {
          const x = nx * scale + sx;
          const y = ny * scale + sy;
          const idx = (y * width + x) * 4;
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
          data[idx + 3] = 255;
        }
      }
    }
  }
  return { width, height, data };
}

describe('M89 Style Health Dashboard, Batch Auto-Fixes, Preset Packs & Code Health', () => {
  it('measures palette compliance, uneven outlines, flipped lighting, and coarse pixel grid deterministically', () => {
    const palette = ['#1A1C2C', '#5D275D', '#B13E53', '#EF7D57', '#FFCD75', '#F4F4F4'];

    const offPalette = makeSolidBuffer(16, 16, [0, 255, 64, 255]);
    const paletteFail = measurePaletteCompliance(offPalette, palette);
    expect(paletteFail.severity).toBe('fail');
    expect(paletteFail.offPaletteCount).toBe(256);

    const snapped = applyPaletteSnapToBuffer(offPalette, palette);
    const palettePass = measurePaletteCompliance(snapped, palette);
    expect(palettePass.severity).toBe('pass');
    expect(palettePass.offPaletteCount).toBe(0);

    const uneven = makeUnevenOutlineBox(32);
    const outlineMetric = measureOutlineWidth(uneven);
    expect(outlineMetric.boundaryCount).toBeGreaterThan(0);
    expect(outlineMetric.maxWidthPx).toBeGreaterThan(outlineMetric.minWidthPx);
    expect(outlineMetric.severity).not.toBe('pass');

    // Bottom-right lit sphere inspected against expected top-left lighting
    const backwardsSphere = makeShadedSphere(32, [Math.SQRT1_2, Math.SQRT1_2]);
    const lightingFail = measureNormalLightDirection(backwardsSphere, 'top-left');
    expect(lightingFail.severity).toBe('fail');
    expect(lightingFail.alignmentDot).toBeLessThan(0);

    const relit = applyRelightToBuffer(backwardsSphere, 'top-left');
    const lightingAfter = measureNormalLightDirection(relit, 'top-left');
    expect(lightingAfter.alignmentDot).toBeGreaterThan(lightingFail.alignmentDot);
    expect(lightingAfter.alignmentDot).toBeGreaterThan(0.25);

    // 2x upscaled checkerboard produces detectable coarse mixel grid
    const mixelBuf = makeUpscaledMixelSprite(16, 2);
    const gridBefore = measurePixelGridAlignment(mixelBuf, 'pixel-art');
    expect(gridBefore.aligned).toBe(false);
    expect(gridBefore.cellWidth).toBeGreaterThanOrEqual(2);

    const demixed = applyDemixelToBuffer(mixelBuf);
    expect(demixed.width).toBeLessThan(mixelBuf.width);
    const gridAfter = measurePixelGridAlignment(demixed, 'pixel-art');
    expect(gridAfter.severity).toBe('pass');
    expect(gridAfter.aligned).toBe(true);
  });

  it('aggregates project Style Health summary and runs batch Dexie auto-fixes with 0 orphan blobs', async () => {
    const db = new NibgridDatabase(`nibgrid-m89-test-${globalThis.crypto.randomUUID()}`);
    const projectId = globalThis.crypto.randomUUID();
    const artBible = {
      ...createDefaultArtBible(),
      targetWidth: 32,
      targetHeight: 32,
      lighting: 'top-left' as const,
      artMode: 'pixel-art' as const,
      palette: ['#1A1C2C', '#5D275D', '#B13E53', '#EF7D57', '#FFCD75', '#F4F4F4'],
    };

    const brokenSphere = makeShadedSphere(32, [Math.SQRT1_2, Math.SQRT1_2]);
    const reportBefore = evaluateSpriteStyleHealth({
      spriteId: 's1',
      name: 'Backlit Orb',
      buffer: brokenSphere,
      paletteHex: artBible.palette,
      artMode: artBible.artMode,
      expectedLighting: artBible.lighting,
    });
    expect(reportBefore.score).toBeLessThan(100);
    expect(reportBefore.recommendedFixes).toContain('palette-snap');
    expect(reportBefore.recommendedFixes).toContain('relight');

    const summaryBefore = summarizeProjectStyleHealth([reportBefore]);
    expect(summaryBefore.overallScore).toBe(reportBefore.score);
    expect(summaryBefore.paletteSnapNeeded).toBe(1);
    expect(summaryBefore.relightNeeded).toBe(1);

    const now = new Date().toISOString();
    await db.projects.put(
      ProjectSchema.parse({
        id: projectId,
        name: 'M89 Style Health Project',
        artBible,
        createdAt: now,
        updatedAt: now,
      }),
    );

    const pngBytes = encodeRgbaToPngBytes(
      brokenSphere.data,
      brokenSphere.width,
      brokenSphere.height,
    );
    const pngCopy = new Uint8Array(pngBytes.byteLength);
    pngCopy.set(pngBytes);
    const blobId = globalThis.crypto.randomUUID();
    const sha256 = await sha256Bytes(pngCopy);
    await db.blobs.put(
      BlobRecordSchema.parse({
        id: blobId,
        mimeType: 'image/png',
        bytes: new Blob([pngCopy.buffer], { type: 'image/png' }),
        sha256,
        createdAt: now,
      }),
    );
    await db.spriteNodes.put(
      SpriteNodeSchema.parse({
        id: globalThis.crypto.randomUUID(),
        projectId,
        parentId: null,
        kind: 'generation',
        assetClass: 'prop',
        imageBlobId: blobId,
        processedBlobId: blobId,
        sketchSha256: sha256,
        generationMeta: {
          providerId: 'offline-mock',
          modelId: 'm89-fixture',
          seed: 1,
          adherence: 'strict',
          promptDelta: 'Backlit Orb',
          compiledPrompt: 'Backlit Orb',
          createdAt: now,
        },
      }),
    );

    const relightResult = await runStyleHealthBatchFix(db, projectId, 'relight');
    expect(relightResult.updatedSpriteCount).toBe(1);
    expect(await findOrphanBlobIds(db)).toEqual([]);

    const afterRelightNodes = await db.spriteNodes.where('projectId').equals(projectId).toArray();
    const relightBlobId = afterRelightNodes[0]!.processedBlobId!;
    expect(relightBlobId).not.toBe(blobId);
    // Original raw imageBlobId is preserved while processedBlobId is updated
    expect(await db.blobs.get(blobId)).toBeDefined();

    // A second batch fix supersedes the intermediate relightBlobId cleanly without leaving orphans
    const snapResult = await runStyleHealthBatchFix(db, projectId, 'palette-snap');
    expect(snapResult.updatedSpriteCount).toBe(1);
    expect(snapResult.orphanBlobsCleaned).toBeGreaterThanOrEqual(1);
    expect(await findOrphanBlobIds(db)).toEqual([]);

    const finalNodes = await db.spriteNodes.where('projectId').equals(projectId).toArray();
    const finalBlob = await db.blobs.get(finalNodes[0]!.processedBlobId!);
    expect(finalBlob).toBeDefined();
    expect(finalBlob!.id).not.toBe(relightBlobId);
    expect(await db.blobs.get(relightBlobId)).toBeUndefined();

    await db.delete();
  });

  it('ships 5 versioned preset packs in starter-catalog.json with matching SHA-256 zips and valid #share= links', async () => {
    expect(STYLE_PRESET_PACKS).toHaveLength(5);

    const catalogPath = resolve(process.cwd(), 'public/packs/starter-catalog.json');
    const catalogRaw = JSON.parse(readFileSync(catalogPath, 'utf8'));
    const catalog = PackCatalogSchema.parse(catalogRaw);

    for (const preset of STYLE_PRESET_PACKS) {
      expect(preset.version).toBe('1.0.0');
      const catalogEntry = catalog.packs.find((p) => p.id === preset.id);
      expect(catalogEntry).toBeDefined();
      expect(catalogEntry!.version).toBe('1.0.0');

      const fileName = catalogEntry!.zipUrl.replace(/^\.\//, '');
      const zipPath = resolve(process.cwd(), 'public/packs', fileName);
      expect(existsSync(zipPath)).toBe(true);
      const zipBytes = new Uint8Array(readFileSync(zipPath));
      const zipSha = await sha256Bytes(zipBytes);
      expect(zipSha).toBe(catalogEntry!.sha256);

      const verified = await parseAndVerifyPackZip(zipBytes, catalogEntry!.sha256);
      expect(verified.kind).toBe('vault-pack');
      if (verified.kind === 'vault-pack') {
        expect(verified.manifest.packId).toBe(preset.id);
        expect(verified.manifest.version).toBe('1.0.0');
        expect(verified.manifest.items.length).toBeGreaterThanOrEqual(2);
      }

      const rebuiltBytes = await buildPresetPackZipBytes(preset);
      const rebuiltVerified = await parseAndVerifyPackZip(rebuiltBytes);
      expect(rebuiltVerified.kind).toBe('vault-pack');
      if (rebuiltVerified.kind === 'vault-pack' && verified.kind === 'vault-pack') {
        expect(rebuiltVerified.manifest.packId).toBe(preset.id);
        expect(rebuiltVerified.manifest.items.length).toBe(verified.manifest.items.length);
      }

      const shareHash = buildPresetPackShareHash(preset);
      const decoded = decodeRecipeFromHash(shareHash);
      expect(decoded.ok).toBe(true);
      if (decoded.ok) {
        expect(decoded.recipe.kind).toBe('art-bible');
      }
    }
  });

  it('enforces max-lines <= 1000 in ESLint config and secures nightly live contract workflow', () => {
    const eslintSource = readFileSync(resolve(process.cwd(), 'eslint.config.js'), 'utf8');
    expect(eslintSource).toContain("'max-lines'");
    expect(eslintSource).toContain('max: 1000');

    const workflowPath = resolve(process.cwd(), '.github/workflows/nightly-live-contracts.yml');
    expect(existsSync(workflowPath)).toBe(true);
    const workflow = readFileSync(workflowPath, 'utf8');
    expect(workflow).toContain('schedule:');
    expect(workflow).toContain("cron: '0 4 * * *'");
    expect(workflow).toContain('scripts/run-live-provider-contracts.ts');
    expect(workflow).toContain('GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}');
  });
});
