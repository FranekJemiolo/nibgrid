import { describe, expect, it, vi } from 'vitest';
import { EntityDefinitionSchema } from '../../src/domain/entitySchema';
import { createDefaultArtBible, type ProviderConfig } from '../../src/domain/schemas';
import { exportGodotBotPlaytesterGd } from '../../src/export/godotBotPlaytesterExporter';
import { assembleGodotEntityFiles } from '../../src/export/godotPrefabAssembler';
import { exportComposableEntityTscn } from '../../src/export/godotPrefabBuilder';
import { STANDARD_7_ANIMATION_CLIPS } from '../../src/processing/animationSetCore';
import { encodeRgbaToPngBytes } from '../../src/processing/png';
import { packFramesToHorizontalStrip } from '../../src/processing/poseRigCore';
import { generateFullAnimationSetFromSprite } from '../../src/providers/animationSetGenerator';

function makeHeroSprite(size = 32): { width: number; height: number; data: Uint8ClampedArray } {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 6; y < size - 4; y++) {
    for (let x = 10; x < size - 10; x++) {
      const idx = (y * size + x) * 4;
      data[idx] = y < 14 ? 255 : 177;
      data[idx + 1] = y < 14 ? 205 : 62;
      data[idx + 2] = y < 14 ? 117 : 83;
      data[idx + 3] = 255;
    }
  }
  return { width: size, height: size, data };
}

const MOCK_PROVIDER: ProviderConfig = {
  id: 'offline-mock',
  kind: 'mock',
  displayName: 'Offline Mock',
  modelId: 'procedural-v1',
  endpointUrl: '',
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

describe('M81: Full 7-Clip Animation Sets From One Sprite', () => {
  it('generates all 7 clips via client-side MLS fallback with expected frame counts and bounded loop seams', async () => {
    const artBible = {
      ...createDefaultArtBible(),
      palette: ['#1A1C2C', '#B13E53', '#FFCD75', '#F4F4F4'],
      targetWidth: 32,
      targetHeight: 32,
    };
    const sourceSprite = makeHeroSprite(32);

    const res = await generateFullAnimationSetFromSprite({
      sourceSprite,
      artBible,
      providerConfig: MOCK_PROVIDER,
    });

    expect(res.usedMlsFallback).toBe(true);
    expect(res.allCoherent).toBe(true);
    expect(res.clips.map((c) => c.name)).toEqual([
      'idle',
      'run',
      'jump',
      'fall',
      'attack',
      'hurt',
      'death',
    ]);
    expect(res.clips.map((c) => c.frameCount)).toEqual(
      STANDARD_7_ANIMATION_CLIPS.map((c) => c.frameCount),
    );
    expect(res.totalFrames).toBe(29);

    const idleClip = res.clips.find((c) => c.name === 'idle')!;
    const runClip = res.clips.find((c) => c.name === 'run')!;
    expect(idleClip.coherence.loop).toBe(true);
    expect(idleClip.coherence.loopSeamDelta).toBeLessThanOrEqual(0.25);
    expect(runClip.coherence.loop).toBe(true);
    expect(runClip.coherence.loopSeamDelta).toBeLessThanOrEqual(0.25);
  });

  it('attaches a distinct OpenPose conditioning image per frame when routed to ComfyUI', async () => {
    const originalFetch = globalThis.fetch;
    const uploadedPoseNames: string[] = [];
    const promptMetadata: Array<{ clip?: string; frameIndex?: number; poseImage?: string }> = [];

    const dummyFramePng = encodeRgbaToPngBytes(makeHeroSprite(32).data, 32, 32);
    const ab = new Uint8Array(dummyFramePng.byteLength);
    ab.set(dummyFramePng);

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/upload/image')) {
        const fd = init?.body as FormData;
        const entry = fd.get('image') as File | null;
        const name = entry?.name ?? 'uploaded.png';
        if (name.includes('nibgrid_pose_')) {
          uploadedPoseNames.push(name);
        }
        return new Response(JSON.stringify({ name }), { status: 200 });
      }
      if (url.endsWith('/prompt')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          metadata?: { clip?: string; frameIndex?: number; poseImage?: string };
          prompt?: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
        };
        if (body.metadata) {
          promptMetadata.push(body.metadata);
        }
        expect(body.prompt?.['3']?.class_type).toBe('ControlNetLoader');
        expect(body.prompt?.['4']?.class_type).toBe('ControlNetApply');
        return new Response(JSON.stringify({ prompt_id: `p_${promptMetadata.length}` }), {
          status: 200,
        });
      }
      if (url.includes('/history/')) {
        const pid = url.split('/history/').pop()!;
        return new Response(
          JSON.stringify({
            [pid]: {
              outputs: {
                '7': { images: [{ filename: `${pid}.png`, subfolder: '', type: 'output' }] },
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/view')) {
        return new Response(ab.buffer, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    try {
      const comfyProvider: ProviderConfig = {
        ...MOCK_PROVIDER,
        id: 'comfy-m81',
        kind: 'comfyui',
        displayName: 'Local ComfyUI M81',
        endpointUrl: 'http://127.0.0.1:8188',
      };
      const res = await generateFullAnimationSetFromSprite({
        sourceSprite: makeHeroSprite(32),
        artBible: { ...createDefaultArtBible(), targetWidth: 32, targetHeight: 32 },
        providerConfig: comfyProvider,
      });

      expect(res.usedMlsFallback).toBe(false);
      expect(uploadedPoseNames).toHaveLength(29);
      expect(new Set(uploadedPoseNames).size).toBe(29);
      expect(promptMetadata).toHaveLength(29);
      expect(res.clips.every((c) => c.poseConditioningCount === c.frameCount)).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('exports multi-frame SpriteFrames .tres + AnimatedSprite2D prefab verified by run_bot.gd', async () => {
    const res = await generateFullAnimationSetFromSprite({
      sourceSprite: makeHeroSprite(32),
      artBible: { ...createDefaultArtBible(), targetWidth: 32, targetHeight: 32 },
      providerConfig: MOCK_PROVIDER,
    });

    const entity = EntityDefinitionSchema.parse({
      id: 'hero-m81',
      projectId: 'proj-m81',
      slug: 'red_cat_hero',
      displayName: 'Red Cat Hero',
      bodyType: 'CharacterBody2D',
      resSubpath: 'entities',
      primarySpriteNodeId: 'hero-primary',
      clips: res.clips.map((c) => ({
        name: c.name,
        spriteNodeId: `clip_${c.name}`,
        fps: c.fps,
        loop: c.loop,
        frameCount: c.frameCount,
      })),
      audioAssetIds: [],
      includeNormalMap: false,
      updatedAt: Date.now(),
    });

    const files = assembleGodotEntityFiles({
      entity,
      isPixelArt: true,
      spriteFiles: res.clips.map((c) => ({
        spriteNodeId: `clip_${c.name}`,
        filename: `red_cat_hero_${c.name}.png`,
        bytes: c.stripPngBytes,
      })),
      audioFiles: [],
      colliderPolygons: [],
      sockets: [],
    });

    const framesTres = files.find((f) => f.relativePath.endsWith('red_cat_hero_frames.tres'))
      ?.content as string;
    expect(framesTres).toContain('[gd_resource type="SpriteFrames"');
    expect(framesTres).toContain('AtlasTexture');
    for (const name of ['idle', 'run', 'jump', 'fall', 'attack', 'hurt', 'death']) {
      expect(framesTres).toContain(`&"${name}"`);
    }

    // Verify packFramesToHorizontalStrip still matches clip dimensions cleanly
    const runStrip = packFramesToHorizontalStrip(res.clips[1]!.frames);
    expect(runStrip.width).toBe(32 * 6);

    const prefab = exportComposableEntityTscn({
      slug: 'red_cat_hero',
      displayName: 'Red Cat Hero',
      role: 'player',
      spriteFramesResPath: 'res://entities/red_cat_hero/red_cat_hero_frames.tres',
    });
    expect(prefab).toContain('[node name="AnimatedSprite2D" type="AnimatedSprite2D" parent="."]');
    expect(prefab).toContain('res://entities/red_cat_hero/red_cat_hero_frames.tres');

    const botGd = exportGodotBotPlaytesterGd();
    expect(botGd).toContain('&"death"');
    expect(botGd).toContain('"playerAnimationsVerified": player_anims_verified');
  });
});
