import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { NibgridDatabase, NibgridRepository, findOrphanBlobIds } from '../../src/db/database';
import {
  ASSET_MANIFEST_CATEGORIES,
  buildPlaceholderSubstitutionFiles,
  deriveAssetManifest,
} from '../../src/domain/assetManifest';
import { draftGameDesignSpec } from '../../src/domain/gameDesignSpec';
import { createDefaultArtBible, type ProviderConfig } from '../../src/domain/schemas';
import { validateGodotSceneGraph } from '../../src/export/godotProjectCompiler';
import {
  estimateManifestBatchCost,
  runAssetManifestBatchFill,
} from '../../src/providers/assetManifestBatchFill';
import { ProjectCostLedger } from '../../src/providers/costLedger';
import { collectAndValidateProjectGodotSyncFiles } from '../../src/sync/fsaaSyncEngine';
import { createDefaultWorldGraph } from '../../src/world/worldGraphCore';

const databasesToClean: NibgridDatabase[] = [];

async function makeTempDb(): Promise<{
  readonly db: NibgridDatabase;
  readonly repo: NibgridRepository;
}> {
  const name = `nibgrid-m76-test-${globalThis.crypto.randomUUID()}`;
  const database = new NibgridDatabase(name);
  databasesToClean.push(database);
  return { db: database, repo: new NibgridRepository(database) };
}

afterEach(async () => {
  while (databasesToClean.length > 0) {
    const database = databasesToClean.pop();
    if (database) {
      await database.delete();
    }
  }
});

function makePricedCloudOpenAiProvider(): ProviderConfig {
  return {
    id: 'openai-priced-stub',
    kind: 'openai-compatible',
    displayName: 'OpenAI Priced Stub',
    modelId: 'gpt-image-1',
    endpointUrl: 'https://api.openai.com/v1',
    apiKey: 'sk-m76-unit-stub-token',
    enabled: true,
    capabilities: {
      supportsInpaint: true,
      supportsMultiRef: true,
      supportsSeed: true,
      isLocal: false,
    },
    updatedAt: '2026-12-03T00:00:00.000Z',
  };
}

describe('M76: Asset Needs Manifest & Batch Fill', () => {
  it('locks Crimson Whisker demo manifest item count, categories, and targets stably', () => {
    const prompt =
      '16-bit sci-fi 2D platformer: red cat hero with glowing cyan plasma lightsaber defeating bad robots in a star base on a remote moon';
    const spec = draftGameDesignSpec({
      projectId: 'crimson-whisker-demo',
      title: 'Crimson Whisker: Lunar Starbase',
      prompt,
      genre: 'side-platformer',
    });
    const worldGraph = createDefaultWorldGraph('crimson-whisker-demo', [
      { id: 'room_1', slug: 'sector_1_airlock', displayName: 'Sector 1 Airlock' },
      { id: 'room_2', slug: 'robot_hangar', displayName: 'Robot Hangar' },
      { id: 'room_3', slug: 'overseer_core', displayName: 'Overseer Core' },
    ]);

    const manifest = deriveAssetManifest(spec, worldGraph);
    expect(manifest.summary).toMatchInlineSnapshot(`
      {
        "byCategory": {
          "character-clip": {
            "missing": 16,
            "placeholder": 0,
            "ready": 0,
            "total": 16,
          },
          "font": {
            "missing": 2,
            "placeholder": 0,
            "ready": 0,
            "total": 2,
          },
          "music-stem": {
            "missing": 3,
            "placeholder": 0,
            "ready": 0,
            "total": 3,
          },
          "parallax": {
            "missing": 3,
            "placeholder": 0,
            "ready": 0,
            "total": 3,
          },
          "sfx": {
            "missing": 8,
            "placeholder": 0,
            "ready": 0,
            "total": 8,
          },
          "tile": {
            "missing": 3,
            "placeholder": 0,
            "ready": 0,
            "total": 3,
          },
          "ui": {
            "missing": 3,
            "placeholder": 0,
            "ready": 0,
            "total": 3,
          },
        },
        "coveragePercent": 0,
        "coverageRatio": 0,
        "missing": 38,
        "placeholder": 0,
        "ready": 0,
        "total": 38,
      }
    `);
    expect(
      manifest.items.map((item) => ({
        id: item.id,
        category: item.category,
        targetResPath: item.targetResPath,
        screen: item.workshopLink.screen,
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "category": "character-clip",
          "id": "character-clip:hero:idle",
          "screen": "studio",
          "targetResPath": "res://entities/hero/idle.png",
        },
        {
          "category": "character-clip",
          "id": "character-clip:hero:run",
          "screen": "studio",
          "targetResPath": "res://entities/hero/run.png",
        },
        {
          "category": "character-clip",
          "id": "character-clip:hero:attack",
          "screen": "studio",
          "targetResPath": "res://entities/hero/attack.png",
        },
        {
          "category": "character-clip",
          "id": "character-clip:hero:hurt",
          "screen": "studio",
          "targetResPath": "res://entities/hero/hurt.png",
        },
        {
          "category": "character-clip",
          "id": "character-clip:security_drone:idle",
          "screen": "studio",
          "targetResPath": "res://entities/security_drone/idle.png",
        },
        {
          "category": "character-clip",
          "id": "character-clip:security_drone:run",
          "screen": "studio",
          "targetResPath": "res://entities/security_drone/run.png",
        },
        {
          "category": "character-clip",
          "id": "character-clip:security_drone:attack",
          "screen": "studio",
          "targetResPath": "res://entities/security_drone/attack.png",
        },
        {
          "category": "character-clip",
          "id": "character-clip:security_drone:hurt",
          "screen": "studio",
          "targetResPath": "res://entities/security_drone/hurt.png",
        },
        {
          "category": "character-clip",
          "id": "character-clip:riot_bot:idle",
          "screen": "studio",
          "targetResPath": "res://entities/riot_bot/idle.png",
        },
        {
          "category": "character-clip",
          "id": "character-clip:riot_bot:run",
          "screen": "studio",
          "targetResPath": "res://entities/riot_bot/run.png",
        },
        {
          "category": "character-clip",
          "id": "character-clip:riot_bot:attack",
          "screen": "studio",
          "targetResPath": "res://entities/riot_bot/attack.png",
        },
        {
          "category": "character-clip",
          "id": "character-clip:riot_bot:hurt",
          "screen": "studio",
          "targetResPath": "res://entities/riot_bot/hurt.png",
        },
        {
          "category": "character-clip",
          "id": "character-clip:overseer_mech_9:idle",
          "screen": "studio",
          "targetResPath": "res://entities/overseer_mech_9/idle.png",
        },
        {
          "category": "character-clip",
          "id": "character-clip:overseer_mech_9:run",
          "screen": "studio",
          "targetResPath": "res://entities/overseer_mech_9/run.png",
        },
        {
          "category": "character-clip",
          "id": "character-clip:overseer_mech_9:attack",
          "screen": "studio",
          "targetResPath": "res://entities/overseer_mech_9/attack.png",
        },
        {
          "category": "character-clip",
          "id": "character-clip:overseer_mech_9:hurt",
          "screen": "studio",
          "targetResPath": "res://entities/overseer_mech_9/hurt.png",
        },
        {
          "category": "tile",
          "id": "tile:sector_1_airlock",
          "screen": "studio",
          "targetResPath": "res://tiles/sector_1_airlock_tileset.tres",
        },
        {
          "category": "tile",
          "id": "tile:robot_hangar",
          "screen": "studio",
          "targetResPath": "res://tiles/robot_hangar_tileset.tres",
        },
        {
          "category": "tile",
          "id": "tile:overseer_core",
          "screen": "studio",
          "targetResPath": "res://tiles/overseer_core_tileset.tres",
        },
        {
          "category": "parallax",
          "id": "parallax:sky",
          "screen": "studio",
          "targetResPath": "res://parallax/sky.png",
        },
        {
          "category": "parallax",
          "id": "parallax:midground",
          "screen": "studio",
          "targetResPath": "res://parallax/midground.png",
        },
        {
          "category": "parallax",
          "id": "parallax:foreground",
          "screen": "studio",
          "targetResPath": "res://parallax/foreground.png",
        },
        {
          "category": "ui",
          "id": "ui:hud_frame",
          "screen": "studio",
          "targetResPath": "res://ui/hud_frame.tres",
        },
        {
          "category": "ui",
          "id": "ui:button_set",
          "screen": "studio",
          "targetResPath": "res://ui/button_set.tres",
        },
        {
          "category": "ui",
          "id": "ui:dialogue_box",
          "screen": "studio",
          "targetResPath": "res://ui/dialogue_box.tres",
        },
        {
          "category": "sfx",
          "id": "sfx:jump",
          "screen": "audio",
          "targetResPath": "res://audio/sfx_jump.wav",
        },
        {
          "category": "sfx",
          "id": "sfx:hit",
          "screen": "audio",
          "targetResPath": "res://audio/sfx_hit.wav",
        },
        {
          "category": "sfx",
          "id": "sfx:pickup",
          "screen": "audio",
          "targetResPath": "res://audio/sfx_pickup.wav",
        },
        {
          "category": "sfx",
          "id": "sfx:ui_confirm",
          "screen": "audio",
          "targetResPath": "res://audio/sfx_ui_confirm.wav",
        },
        {
          "category": "sfx",
          "id": "sfx:ability_dash",
          "screen": "audio",
          "targetResPath": "res://audio/sfx_ability_dash.wav",
        },
        {
          "category": "sfx",
          "id": "sfx:ability_double_jump",
          "screen": "audio",
          "targetResPath": "res://audio/sfx_ability_double_jump.wav",
        },
        {
          "category": "sfx",
          "id": "sfx:ability_wall_jump",
          "screen": "audio",
          "targetResPath": "res://audio/sfx_ability_wall_jump.wav",
        },
        {
          "category": "sfx",
          "id": "sfx:ability_deflect",
          "screen": "audio",
          "targetResPath": "res://audio/sfx_ability_deflect.wav",
        },
        {
          "category": "music-stem",
          "id": "music-stem:explore",
          "screen": "audio",
          "targetResPath": "res://audio/music_explore.wav",
        },
        {
          "category": "music-stem",
          "id": "music-stem:combat",
          "screen": "audio",
          "targetResPath": "res://audio/music_combat.wav",
        },
        {
          "category": "music-stem",
          "id": "music-stem:boss",
          "screen": "audio",
          "targetResPath": "res://audio/music_boss.wav",
        },
        {
          "category": "font",
          "id": "font:hud_bitmap_font",
          "screen": "studio",
          "targetResPath": "res://fonts/hud_bitmap_font.fnt",
        },
        {
          "category": "font",
          "id": "font:dialogue_bitmap_font",
          "screen": "studio",
          "targetResPath": "res://fonts/dialogue_bitmap_font.fnt",
        },
      ]
    `);
    for (const cat of ASSET_MANIFEST_CATEGORIES) {
      expect(manifest.summary.byCategory[cat].total).toBeGreaterThan(0);
    }
  });

  it('flags placeholder_* paths in GameKit export validator and eliminates them via Batch Fill with zero orphans', async () => {
    const { db, repo } = await makeTempDb();
    const proj = await repo.createProject('M76 Incomplete Project');
    const updatedProj = await repo.updateProjectArtBible(proj.id, {
      ...createDefaultArtBible(),
      targetWidth: 32,
      targetHeight: 32,
    });

    const spec = draftGameDesignSpec({
      projectId: updatedProj.id,
      title: updatedProj.name,
      prompt: 'Retro platformer hero knight defeating slime enemies',
      genre: 'side-platformer',
    });
    await repo.saveGameDesignSpec(spec);

    const worldGraph = createDefaultWorldGraph(updatedProj.id, [
      { id: 'r1', slug: 'entry_hall', displayName: 'Entry Hall' },
    ]);
    await repo.saveWorldGraph(worldGraph);

    // 1. Before fill -> placeholder_* files exist and validator flags them
    const beforeManifest = deriveAssetManifest(spec, worldGraph);
    expect(beforeManifest.summary.coveragePercent).toBeLessThan(100);
    expect(beforeManifest.summary.missing).toBe(beforeManifest.summary.total);

    const placeholders = buildPlaceholderSubstitutionFiles(
      beforeManifest,
      updatedProj.artBible.palette,
    );
    expect(placeholders.length).toBeGreaterThan(0);
    const placeholderReport = validateGodotSceneGraph(placeholders);
    expect(placeholderReport.ok).toBe(false);
    expect(placeholderReport.placeholderReferences.length).toBeGreaterThan(0);

    // 2. Execute Batch Fill with offline mock provider
    const result = await runAssetManifestBatchFill({
      database: db,
      project: updatedProj,
      gameDesignSpec: spec,
      worldGraph,
      providers: [],
      selectedProviderId: 'offline-mock',
      forceMock: true,
    });

    expect(result.errors).toEqual([]);
    expect(result.manifest.items.filter((i) => i.status !== 'ready').map((i) => i.id)).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.manifest.summary.coveragePercent).toBe(100);
    expect(result.manifest.summary.missing).toBe(0);
    expect(result.manifest.summary.placeholder).toBe(0);
    expect(buildPlaceholderSubstitutionFiles(result.manifest).length).toBe(0);

    // 3. Export & validate full GameKit with substituteMissingPlaceholders: true -> 0 placeholder refs, 0 broken refs
    const [entities, spriteNodes, audioAssets, rooms] = await Promise.all([
      repo.listEntities(updatedProj.id),
      repo.listSpriteNodes(updatedProj.id),
      repo.listAudioAssets(updatedProj.id),
      repo.listRooms(updatedProj.id),
    ]);
    const validated = await collectAndValidateProjectGodotSyncFiles(
      db,
      updatedProj,
      entities,
      spriteNodes,
      audioAssets,
      rooms,
      { gameKitTemplate: 'side-platformer', substituteMissingPlaceholders: true },
    );

    expect(validated.validation.ok).toBe(true);
    expect(validated.validation.brokenReferences).toEqual([]);
    expect(validated.validation.placeholderReferences).toEqual([]);
    expect(await findOrphanBlobIds(db)).toEqual([]);
  });

  it('matches upfront batch cost estimate within +-10% of final ledger total using a priced stub provider and enforces budget caps cleanly', async () => {
    const { db, repo } = await makeTempDb();
    const proj = await repo.createProject('M76 Priced Stub');
    const pricedProvider = makePricedCloudOpenAiProvider();

    const spec = draftGameDesignSpec({
      projectId: proj.id,
      title: proj.name,
      prompt: 'Top-down dungeon crawler hero vs shadow slime',
      genre: 'top-down-action',
    });
    const manifest = deriveAssetManifest(spec, null);

    // Mock globalThis.fetch with 1x1 valid PNG payload for OpenAI images endpoint
    const tinyPngBytes = Uint8Array.from(
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      ),
    );
    const tinyPngB64 = Buffer.from(tinyPngBytes).toString('base64');
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ data: [{ b64_json: tinyPngB64 }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    try {
      const routingTable = {
        'planning-composer': { primaryId: pricedProvider.id, fallbacks: ['offline-mock'] },
        'sprite-inpaint': { primaryId: pricedProvider.id, fallbacks: ['offline-mock'] },
        'vision-qa': { primaryId: pricedProvider.id, fallbacks: ['offline-mock'] },
        audio: { primaryId: pricedProvider.id, fallbacks: ['offline-mock'] },
        'game-design-architect': { primaryId: pricedProvider.id, fallbacks: ['offline-mock'] },
        'mechanics-coder': { primaryId: pricedProvider.id, fallbacks: ['offline-mock'] },
        'level-architect': { primaryId: pricedProvider.id, fallbacks: ['offline-mock'] },
        'narrative-writer': { primaryId: pricedProvider.id, fallbacks: ['offline-mock'] },
        'music-composer': { primaryId: pricedProvider.id, fallbacks: ['offline-mock'] },
        'playtest-agent': { primaryId: pricedProvider.id, fallbacks: ['offline-mock'] },
      };

      const routingOpts = {
        providers: [pricedProvider],
        selectedProviderId: 'auto-route',
        routingTable,
        providerAvailability: { [pricedProvider.id]: true, 'offline-mock': true },
      };

      const upfront = estimateManifestBatchCost(manifest, routingOpts);
      expect(upfront.totalEstimatedUsd).toBeGreaterThan(0);

      const ledger = new ProjectCostLedger(null);
      const result = await runAssetManifestBatchFill({
        database: db,
        project: proj,
        gameDesignSpec: spec,
        worldGraph: null,
        ...routingOpts,
        ledger,
        // Simulate +/-5% provider billing variance vs upfront estimate
        getActualCostUsd: (_item, est) => Number((est * 1.04).toFixed(4)),
      });

      expect(result.errors).toEqual([]);
      expect(result.manifest.items.filter((i) => i.status !== 'ready').map((i) => i.id)).toEqual(
        [],
      );
      expect(result.ok).toBe(true);
      expect(result.totalSpentUsd).toBeGreaterThan(0);
      const driftRatio =
        Math.abs(ledger.totalSpentUsd - upfront.totalEstimatedUsd) / upfront.totalEstimatedUsd;
      expect(driftRatio).toBeLessThanOrEqual(0.1);

      // Budget cap check on fresh project -> halts cleanly with zero orphan blobs
      const cappedProj = await repo.createProject('M76 Capped');
      const cappedLedger = new ProjectCostLedger(0.08);
      const cappedResult = await runAssetManifestBatchFill({
        database: db,
        project: cappedProj,
        gameDesignSpec: spec,
        worldGraph: null,
        ...routingOpts,
        ledger: cappedLedger,
      });

      expect(cappedResult.haltedByBudget).toBe(true);
      expect(cappedResult.budgetBanner).toContain('Budget cap');
      expect(cappedLedger.totalSpentUsd).toBeLessThanOrEqual(0.08);
      expect(await findOrphanBlobIds(db)).toEqual([]);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
