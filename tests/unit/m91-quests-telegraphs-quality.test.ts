import 'fake-indexeddb/auto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../src/db/database';
import {
  buildQuestAndBossTelegraphPack,
  QuestBossPackSchema,
} from '../../src/domain/questBossExpansion';
import { createDefaultArtBible } from '../../src/domain/schemas';
import { exportQuestBossFiles } from '../../src/export/godotQuestBossExporter';
import { parseAndClampDirectorBlueprint } from '../../src/processing/entityDirectorBlueprint';
import { encodeRgbaToPngBytes, uint8ToBase64 } from '../../src/processing/png';
import { setBridgeSessionToken } from '../../src/providers/antigravityBridgeProvider';
import { executeEntityDirectorPlan } from '../../src/providers/entityDirector';
import { createVaultProviderConfig } from '../../src/providers/taskRouter';
import { buildMockVerticalSliceBlueprint } from '../../src/providers/verticalSliceDirector';

describe('M91 Quest Chains, Boss Telegraphs & Generated Output Assessment', () => {
  it('builds structured multi-step quest chains and multi-phase boss telegraph patterns', () => {
    const pack = buildQuestAndBossTelegraphPack('proj-m91');
    const parsed = QuestBossPackSchema.parse(pack);
    expect(parsed.quests.length).toBeGreaterThanOrEqual(2);
    expect(parsed.quests[0]!.steps.length).toBeGreaterThanOrEqual(2);
    expect(parsed.bossTelegraphs[0]!.telegraphs.length).toBeGreaterThanOrEqual(2);

    const files = exportQuestBossFiles(parsed);
    const byPath = new Map(files.map((f) => [f.relativePath, f]));
    expect(byPath.has('data/quest_chains.json')).toBe(true);
    expect(byPath.has('data/boss_telegraphs.json')).toBe(true);
    expect(byPath.has('scripts/systems/QuestChainOverlay.gd')).toBe(true);

    const gdCode = String(byPath.get('scripts/systems/QuestChainOverlay.gd')!.content);
    expect(gdCode).toContain('@export var');
    expect(gdCode).toContain('func run_self_test() -> Dictionary:');
    expect(gdCode).not.toContain('yield(');
  });

  it('maintains generated quality assessment doc and sample screenshots', () => {
    const qualityPath = resolve(process.cwd(), 'docs/QUALITY_ASSESSMENT.md');
    expect(existsSync(qualityPath)).toBe(true);
    const doc = readFileSync(qualityPath, 'utf8');
    expect(doc).toContain('Style Health');
    expect(doc).toContain('7-Clip Animation Coherence');
  });

  it('plans cyber cat lightsaber moon-base cast and drives entity sprite gen via Antigravity Bridge', async () => {
    const bp = buildMockVerticalSliceBlueprint(
      '16-bit cyberpunk sci-fi platformer: red cat with glowing cyan lightsaber fighting bad robots on a space moon base',
      'side-platformer',
    );
    expect(bp.projectSlug).toBe('cyber_cat_moonbase');
    expect(bp.cast.map((c) => c.slug)).toEqual([
      'crimson_cyber_cat',
      'rogue_lunar_droid',
      'overseer_moon_mech',
    ]);

    const rgba = new Uint8ClampedArray(16 * 16 * 4);
    for (let i = 0; i < 16 * 16; i += 1) {
      rgba[i * 4] = 214;
      rgba[i * 4 + 1] = 69;
      rgba[i * 4 + 2] = 80;
      rgba[i * 4 + 3] = 255;
    }
    const pngB64 = uint8ToBase64(encodeRgbaToPngBytes(rgba, 16, 16));
    const authHeaders: string[] = [];

    const origFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/v1/generate')) {
        const hdrs = (init?.headers ?? {}) as Record<string, string>;
        authHeaders.push(hdrs.Authorization ?? hdrs.authorization ?? '');
        return new Response(
          JSON.stringify({
            requestId: 'req-cat-bridge-1',
            usedStatefulChain: false,
            latencyMs: 25,
            variants: [
              {
                pngBase64: pngB64,
                width: 16,
                height: 16,
                interactionId: 'int_cat_1',
                interactionExpiresAt: '2099-01-01T00:00:00.000Z',
                modelId: 'google-antigravity-image-v2',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return origFetch(input, init);
    });

    await db.projects.clear();
    const project = await db.projects.put({
      id: 'proj-antigravity-cat',
      name: 'Cyber Cat Moon Base',
      artBible: {
        ...createDefaultArtBible(),
        projection: 'side-scroller',
        lighting: 'top-left',
        artMode: 'pixel-art',
        targetWidth: 64,
        targetHeight: 64,
        palette: ['#141020', '#242040', '#4CC9F0', '#D64550', '#FFE066'],
        stylePrompt: '16-bit cyberpunk space moon base pixel art',
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    expect(project).toBe('proj-antigravity-cat');

    const bridgeProvider = createVaultProviderConfig({
      id: 'bridge-demo',
      kind: 'antigravity-bridge',
      displayName: 'Google Antigravity Loopback Bridge',
      modelId: 'google-antigravity-image-v2',
      endpointUrl: 'http://127.0.0.1:4188',
      apiKey: 'nbg_unit_token_1',
      supportsInpaint: true,
      supportsMultiRef: true,
      supportsSeed: true,
      isLocal: true,
    });
    setBridgeSessionToken(bridgeProvider.id, 'nbg_unit_token_1');

    const entityBp = parseAndClampDirectorBlueprint(
      {
        slug: 'crimson_cyber_cat',
        displayName: 'Crimson Cyber Cat',
        bodyType: 'CharacterBody2D',
        spritePrompt: 'Red tabby cat with glowing cyan lightsaber',
      },
      'Red tabby cat with glowing cyan lightsaber',
      'side-platformer',
    );
    const result = await executeEntityDirectorPlan(db, 'proj-antigravity-cat', entityBp, {
      providerConfig: bridgeProvider,
      generateGdScript: false,
    });
    expect(result.entity.slug).toBe('crimson_cyber_cat');
    expect(authHeaders).toEqual(['Bearer nbg_unit_token_1']);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});
