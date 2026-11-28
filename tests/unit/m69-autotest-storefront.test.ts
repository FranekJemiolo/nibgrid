import 'fake-indexeddb/auto';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { NibgridDatabase, NibgridRepository } from '../../src/db/database';
import { draftGameDesignSpec } from '../../src/domain/gameDesignSpec';
import { assembleGodotGameKitFiles } from '../../src/export/godotPluginExporter';
import { exportPlayableMainTscn } from '../../src/export/godotGameKitExporter';
import { validateGodotSceneGraph } from '../../src/export/godotProjectCompiler';
import { assembleGodotSystemsFiles } from '../../src/export/godotSystemsExporter';
import {
  generateStorefrontKitFiles,
  packageStorefrontKitZip,
} from '../../src/export/storefrontKitExporter';
import { decodePngBytesToRgba } from '../../src/processing/png';
import {
  runLocalPreFlightPlaytestAudit,
  triagePlaytestReport,
} from '../../src/processing/playtestTriage';
import { seedCrimsonWhiskerDemoProject } from '../../src/sync/demoProjectSeeder';
import { collectAndValidateProjectGodotSyncFiles } from '../../src/sync/fsaaSyncEngine';

describe('M68–M70: Systems, Headless Bot Playtester, Triage & Storefront Capsule Kit', () => {
  it('emits v2 multi-slot SaveManager, MusicManager, CutsceneRunner & Inventory/Quest UI while keeping main.tscn load_steps=3', () => {
    const spec = draftGameDesignSpec({
      projectId: 'p68',
      title: 'Crimson Whisker',
      prompt: 'Red cat hero with lightsaber on remote moon starbase',
    });
    const sysFiles = assembleGodotSystemsFiles(spec);
    const sysMap = new Map(sysFiles.map((f) => [f.relativePath, String(f.content)]));
    expect(sysMap.get('scripts/systems/MusicManager.gd')).toContain(
      'class_name NibgridMusicManager',
    );
    expect(sysMap.get('scripts/systems/CutsceneRunner.gd')).toContain(
      'class_name NibgridCutsceneRunner',
    );

    const mainTscn = exportPlayableMainTscn({
      projectName: 'Crimson Whisker',
      templateId: 'side-platformer',
      levelResPath: 'res://levels/airlock.tscn',
    });
    expect(mainTscn).toContain('[gd_scene load_steps=3 format=3]');
    expect(mainTscn).toContain('[node name="InventoryPanel"');
    expect(mainTscn).toContain('[node name="QuestLogPanel"');
    expect(mainTscn).toContain('[node name="RemapJumpButton"');
    expect(mainTscn).toContain('[node name="ControlsPromptLabel"');

    const bundle = assembleGodotGameKitFiles({
      projectName: 'Crimson Whisker',
      templateId: 'side-platformer',
      entities: [],
      gameDesignSpec: spec,
    });
    const paths = bundle.map((f) => f.relativePath);
    expect(paths).toContain('addons/nibgrid_autotest/run_bot.gd');
    expect(paths).toContain('scripts/core/EventBus.gd');
    expect(paths).toContain('scripts/systems/MusicManager.gd');
    expect(paths).toContain('scripts/systems/CutsceneRunner.gd');
    expect(paths).toContain('scripts/systems/InventoryQuestManager.gd');
  });

  it('triages Godot headless playtest_report.json and validates full seeded demo export cleanly', async () => {
    const directives = triagePlaytestReport({
      ok: false,
      engineVersion: '4.3-stable',
      scriptsVerified: 14,
      roomsChecked: 3,
      entitiesChecked: 5,
      saveLoadVerified: false,
      abilitiesVerified: true,
      musicVerified: true,
      cutsceneVerified: true,
      inventoryVerified: true,
      runtimeErrors: ['Parser error in BossController.gd'],
      stuckEvents: ['Bot stalled near pit at x=240'],
      warnings: [],
    });
    expect(directives.map((d) => d.category)).toEqual(
      expect.arrayContaining(['runtime-error', 'save-load', 'stuck']),
    );

    const db = new NibgridDatabase(`nibgrid-m69-${Date.now()}`);
    try {
      const { project } = await seedCrimsonWhiskerDemoProject(db);
      const repo = new NibgridRepository(db);
      const [entities, spriteNodes, audioAssets, rooms, spec] = await Promise.all([
        repo.listEntities(project.id),
        repo.listSpriteNodes(project.id),
        repo.listAudioAssets(project.id),
        repo.listRooms(project.id),
        repo.getGameDesignSpec(project.id),
      ]);

      const { files, validation } = await collectAndValidateProjectGodotSyncFiles(
        db,
        project,
        entities,
        spriteNodes,
        audioAssets,
        rooms,
        { gameKitTemplate: 'side-platformer' },
      );

      expect(validation.ok).toBe(true);
      expect(validation.brokenReferences).toEqual([]);
      expect(validateGodotSceneGraph(files).ok).toBe(true);
      expect(files.some((f) => f.relativePath === 'addons/nibgrid_autotest/run_bot.gd')).toBe(true);

      const audit = runLocalPreFlightPlaytestAudit({
        rooms,
        gameDesignSpec: spec ?? null,
        graphValidation: validation,
      });
      expect(audit.ok).toBe(true);
      expect(audit.checkedRooms).toBeGreaterThanOrEqual(1);
    } finally {
      await db.delete();
    }
  });

  it('generates palette-locked Steam & itch.io capsule PNGs (920x430, 462x174, 630x500) + zip bundle', async () => {
    const spec = draftGameDesignSpec({
      projectId: 'p70',
      title: 'Crimson Whisker',
      prompt: 'Red cat hero with lightsaber on lunar starbase',
    });
    const artBible = {
      projection: 'side-scroller' as const,
      lighting: 'top-left' as const,
      artMode: 'pixel-art' as const,
      targetWidth: 64,
      targetHeight: 64,
      palette: ['#0F1021', '#1F244B', '#3B6EA5', '#4CC9F0', '#F72585', '#FFE066'],
      stylePrompt: '16-bit sci-fi lunar starbase',
      negativePrompt: '',
      goldenReferenceBlobIds: [],
    };

    const files = generateStorefrontKitFiles({
      projectName: 'Crimson Whisker',
      artBible,
      gameDesignSpec: spec,
    });
    expect(files).toHaveLength(4);

    const header = await decodePngBytesToRgba(files[0]!.bytes);
    const small = await decodePngBytesToRgba(files[1]!.bytes);
    const itch = await decodePngBytesToRgba(files[2]!.bytes);
    expect([header.width, header.height]).toEqual([920, 430]);
    expect([small.width, small.height]).toEqual([462, 174]);
    expect([itch.width, itch.height]).toEqual([630, 500]);

    const zipBytes = packageStorefrontKitZip({
      projectName: 'Crimson Whisker',
      artBible,
      gameDesignSpec: spec,
      download: false,
    });
    const extracted = unzipSync(zipBytes);
    expect(Object.keys(extracted).sort()).toEqual([
      'STOREFRONT_METADATA.json',
      'itch_cover_630x500.png',
      'steam_header_capsule_920x430.png',
      'steam_small_capsule_462x174.png',
    ]);
  });
});
