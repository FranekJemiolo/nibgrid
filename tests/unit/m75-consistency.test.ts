import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NibgridDatabase, NibgridRepository } from '../../src/db/database';
import { DEFAULT_CONSISTENCY_THRESHOLD } from '../../src/domain/heroSheet';
import { createDefaultArtBible, type ProviderConfig } from '../../src/domain/schemas';
import {
  buildHeroSheetRecordFromRgba,
  consistencyScore,
  synthesizeTurnaroundViews,
} from '../../src/processing/heroConsistency';
import { encodeRgbaToPngBytes } from '../../src/processing/png';
import type { RgbaBuffer } from '../../src/processing/types';
import { ComfyUiProvider } from '../../src/providers/comfyuiProvider';
import { GeminiProvider } from '../../src/providers/geminiProvider';

function makeKnightSprite(width = 32, height = 32): RgbaBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 6; y < 28; y++) {
    for (let x = 11; x < 21; x++) {
      const idx = (y * width + x) * 4;
      const isHelmet = y < 13;
      data[idx] = isHelmet ? 190 : 185;
      data[idx + 1] = isHelmet ? 195 : 40;
      data[idx + 2] = isHelmet ? 210 : 48;
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

function makePaletteSwappedSprite(src: RgbaBuffer): RgbaBuffer {
  const data = new Uint8ClampedArray(src.data.length);
  for (let i = 0; i < src.data.length; i += 4) {
    const a = src.data[i + 3] ?? 0;
    if (a === 0) continue;
    // Rotate hues strongly into bright cyan/lime far away from crimson/steel
    data[i] = 20;
    data[i + 1] = 245;
    data[i + 2] = 170;
    data[i + 3] = a;
  }
  return { width: src.width, height: src.height, data };
}

function makeDistinctSlimeSprite(width = 32, height = 32): RgbaBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 20; y < 31; y++) {
    for (let x = 2; x < 30; x++) {
      const idx = (y * width + x) * 4;
      data[idx] = 35;
      data[idx + 1] = 215;
      data[idx + 2] = 95;
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

function makeGeminiConfig(): ProviderConfig {
  return {
    id: 'gem-m75',
    kind: 'gemini',
    displayName: 'Gemini M75',
    modelId: 'gemini-2.5-flash-image',
    endpointUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: 'AIzaSyM75HeroLockSecret',
    enabled: true,
    capabilities: {
      supportsInpaint: true,
      supportsMultiRef: true,
      supportsSeed: false,
      isLocal: false,
    },
    updatedAt: new Date().toISOString(),
  };
}

function makeComfyConfig(): ProviderConfig {
  return {
    id: 'comfy-m75',
    kind: 'comfyui',
    displayName: 'ComfyUI M75',
    modelId: 'sd_xl_base_1.0.safetensors',
    endpointUrl: 'http://127.0.0.1:8188',
    apiKey: '',
    enabled: true,
    capabilities: {
      supportsInpaint: true,
      supportsMultiRef: true,
      supportsSeed: true,
      isLocal: true,
    },
    updatedAt: new Date().toISOString(),
  };
}

describe('M75: Hero Sheet Identity Lock & Consistency Score', () => {
  const dbs: NibgridDatabase[] = [];

  afterEach(async () => {
    vi.unstubAllGlobals();
    while (dbs.length > 0) {
      const db = dbs.pop()!;
      db.close();
      await db.delete();
    }
  });

  it('scores identical >= 0.99, palette-swapped < threshold, and distinct character < 0.5', () => {
    const hero = makeKnightSprite(32, 32);
    const sheet = buildHeroSheetRecordFromRgba({
      id: 'hero-1',
      projectId: 'proj-1',
      characterSlug: 'red_knight',
      displayName: 'Red Knight',
      sprite: hero,
      turnaround: { frontBlobId: 'b-front', sideBlobId: 'b-side', backBlobId: 'b-back' },
    });

    const identical = consistencyScore(hero, sheet);
    expect(identical.score).toBeGreaterThanOrEqual(0.99);
    expect(identical.paletteScore).toBe(1);
    expect(identical.silhouetteIoU).toBe(1);
    expect(identical.passed).toBe(true);

    const swapped = makePaletteSwappedSprite(hero);
    const swappedRes = consistencyScore(swapped, sheet);
    expect(swappedRes.score).toBeLessThan(DEFAULT_CONSISTENCY_THRESHOLD);
    expect(swappedRes.passed).toBe(false);

    const distinct = makeDistinctSlimeSprite(32, 32);
    const distinctRes = consistencyScore(distinct, sheet);
    expect(distinctRes.score).toBeLessThan(0.5);
    expect(distinctRes.passed).toBe(false);
  });

  it('persists Hero Sheet turnaround blobs in Dexie v14, protects from orphan GC, and deletes on cascade', async () => {
    const db = new NibgridDatabase(`nibgrid-m75-${Date.now()}`);
    dbs.push(db);
    const repo = new NibgridRepository(db);
    const proj = await repo.createProject('M75 DB Project', createDefaultArtBible());

    const hero = makeKnightSprite(32, 32);
    const views = synthesizeTurnaroundViews(hero);
    const fRec = await repo.storeBlobDeduplicated(
      encodeRgbaToPngBytes(views.front.data, views.front.width, views.front.height),
      'image/png',
    );
    const sRec = await repo.storeBlobDeduplicated(
      encodeRgbaToPngBytes(views.side.data, views.side.width, views.side.height),
      'image/png',
    );
    const bRec = await repo.storeBlobDeduplicated(
      encodeRgbaToPngBytes(views.back.data, views.back.width, views.back.height),
      'image/png',
    );

    const sheet = buildHeroSheetRecordFromRgba({
      projectId: proj.id,
      characterSlug: 'red_knight',
      displayName: 'Red Knight',
      sprite: views.front,
      turnaround: { frontBlobId: fRec.id, sideBlobId: sRec.id, backBlobId: bRec.id },
    });
    await repo.saveHeroSheet(sheet);

    const purgedBefore = await repo.cleanupOrphanedBlobs();
    expect(purgedBefore).toBe(0);
    expect(await repo.listHeroSheets(proj.id)).toHaveLength(1);
    const uniqueBlobCount = new Set([fRec.id, sRec.id, bRec.id]).size;
    expect(await db.blobs.count()).toBe(uniqueBlobCount);
    expect(await db.blobs.get(fRec.id)).toBeDefined();
    expect(await db.blobs.get(sRec.id)).toBeDefined();
    expect(await db.blobs.get(bRec.id)).toBeDefined();

    await repo.deleteProjectCascade(proj.id);
    expect(await repo.listHeroSheets(proj.id)).toHaveLength(0);
    expect(await db.blobs.count()).toBe(0);
  });

  it('injects Hero Sheet multi-image turnaround refs into Gemini payloads without ?key=', async () => {
    const hero = makeKnightSprite(16, 16);
    const pngB64 = Buffer.from(encodeRgbaToPngBytes(hero.data, hero.width, hero.height)).toString(
      'base64',
    );
    const refPng = encodeRgbaToPngBytes(hero.data, hero.width, hero.height);

    let capturedUrl = '';
    let capturedKeyHeader: string | null = null;
    let capturedBody: {
      contents?: Array<{ parts?: Array<{ text?: string; inlineData?: { data?: string } }> }>;
    } = {};

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = typeof input === 'string' ? input : input.toString();
      capturedKeyHeader = new Headers(init?.headers).get('x-goog-api-key');
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as typeof capturedBody;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ inlineData: { mimeType: 'image/png', data: pngB64 } }],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', mockFetch);

    const cfg = makeGeminiConfig();
    const provider = new GeminiProvider(cfg);
    await provider.generate({
      config: cfg,
      artBible: createDefaultArtBible(),
      sketchRgba: hero.data,
      sketchWidth: 16,
      sketchHeight: 16,
      sketchSha256: '0'.repeat(64),
      seed: 42,
      adherence: 'strict',
      promptDelta: 'running pose',
      compiledPrompt: 'red knight running pose',
      variantCount: 1,
      heroSheet: {
        heroSheetId: 'hero-1',
        characterSlug: 'red_knight',
        lockedPaletteHex: ['#B92830', '#BEC3D2'],
        references: [
          { view: 'front', mimeType: 'image/png', bytes: refPng },
          { view: 'side', mimeType: 'image/png', bytes: refPng },
          { view: 'back', mimeType: 'image/png', bytes: refPng },
        ],
      },
    });

    expect(capturedUrl).not.toContain('?key=');
    expect(capturedKeyHeader).toBe('AIzaSyM75HeroLockSecret');
    const parts = capturedBody.contents?.[0]?.parts ?? [];
    expect(parts[0]?.text).toContain('HERO IDENTITY LOCK');
    const inlineParts = parts.filter((p) => Boolean(p.inlineData?.data));
    // 1 sketch image + 3 Hero Sheet turnaround images
    expect(inlineParts).toHaveLength(4);
  });

  it('uploads Hero Sheet refs and injects IPAdapter bindings into ComfyUI workflows', async () => {
    const hero = makeKnightSprite(16, 16);
    const pngBytes = encodeRgbaToPngBytes(hero.data, hero.width, hero.height);
    const uploadedFiles: string[] = [];
    let queuedPrompt: Record<string, { class_type: string; inputs: Record<string, unknown> }> = {};

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/upload/image')) {
        const idx = uploadedFiles.length;
        const name = `uploaded_${idx}.png`;
        uploadedFiles.push(name);
        return new Response(JSON.stringify({ name }), { status: 200 });
      }
      if (url.endsWith('/prompt')) {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as {
          prompt: typeof queuedPrompt;
        };
        queuedPrompt = parsed.prompt;
        return new Response(JSON.stringify({ prompt_id: 'prompt-m75-1' }), { status: 200 });
      }
      if (url.includes('/history/prompt-m75-1')) {
        return new Response(
          JSON.stringify({
            'prompt-m75-1': {
              outputs: {
                '8': { images: [{ filename: 'out.png', subfolder: '', type: 'output' }] },
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/view')) {
        const copy = new Uint8Array(pngBytes.byteLength);
        copy.set(pngBytes);
        return new Response(copy.buffer, { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });
    vi.stubGlobal('fetch', mockFetch);

    const cfg = makeComfyConfig();
    const provider = new ComfyUiProvider(cfg);
    await provider.generate({
      config: cfg,
      artBible: createDefaultArtBible(),
      sketchRgba: hero.data,
      sketchWidth: 16,
      sketchHeight: 16,
      sketchSha256: '0'.repeat(64),
      seed: 101,
      adherence: 'strict',
      promptDelta: 'attack slash',
      compiledPrompt: 'red knight attack slash | Negative: blurry',
      variantCount: 1,
      heroSheet: {
        heroSheetId: 'hero-comfy',
        characterSlug: 'red_knight',
        lockedPaletteHex: ['#B92830'],
        references: [
          { view: 'front', mimeType: 'image/png', bytes: pngBytes },
          { view: 'side', mimeType: 'image/png', bytes: pngBytes },
          { view: 'back', mimeType: 'image/png', bytes: pngBytes },
        ],
      },
    });

    // 1 sketch + 3 Hero Sheet refs uploaded
    expect(uploadedFiles).toHaveLength(4);
    expect(queuedPrompt.hero_ipadapter_apply?.class_type).toBe('IPAdapterApply');
    expect(queuedPrompt.hero_ref_loader_0?.inputs.image).toBe('uploaded_1.png');
    expect(queuedPrompt.hero_ref_loader_1?.inputs.image).toBe('uploaded_2.png');
    expect(queuedPrompt.hero_ref_loader_2?.inputs.image).toBe('uploaded_3.png');
    expect(queuedPrompt['6']?.inputs.model).toEqual(['hero_ipadapter_apply', 0]);
  });
});
