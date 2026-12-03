import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { NibgridDatabase, NibgridRepository, findOrphanBlobIds } from '../../src/db/database';
import {
  exportGodotExportPresetsCfg,
  exportPlayableMainTscn,
} from '../../src/export/godotGameKitExporter';
import { exportComposableEntityTscn } from '../../src/export/godotPrefabBuilder';
import { exportGodotRoomTscn } from '../../src/export/godotRoomExporter';
import { exportGameKitRuntimeScripts } from '../../src/export/godotRuntimeScripts';
import { generateMockRoomBlueprint } from '../../src/providers/roomPrototyperAdapter';
import { seedCrimsonWhiskerDemoProject } from '../../src/sync/demoProjectSeeder';
import { collectAndValidateProjectGodotSyncFiles } from '../../src/sync/fsaaSyncEngine';
import { classifySyncFileOwnership } from '../../src/sync/syncOwnership';

const dbs: NibgridDatabase[] = [];

function createTestDb(): NibgridDatabase {
  const db = new NibgridDatabase(`nibgrid-m60-${globalThis.crypto.randomUUID()}`);
  dbs.push(db);
  return db;
}

afterEach(async () => {
  await Promise.all(dbs.splice(0).map((d) => d.delete()));
});

describe('M60–M64: Room NPC/Stat Binding, OptionsMenu/ExportPresets, 1-Click Demo & Multi-Clip Prefabs', () => {
  it('binds dialogueNpc and DataFoundry stat_resource into exported room .tscn with exact load_steps', () => {
    const bp = generateMockRoomBlueprint({
      prompt: 'Lunar airlock bay',
      cols: 20,
      rows: 12,
      tileSizePx: 16,
      availableEntitySlugs: ['red_cat_hero', 'security_drone'],
    });
    const tscn = exportGodotRoomTscn({
      blueprint: bp,
      tileSetMode: 'blob47',
      entityResPaths: {
        red_cat_hero: 'res://entities/red_cat_hero/red_cat_hero_prefab.tscn',
        security_drone: 'res://entities/security_drone/security_drone_prefab.tscn',
      },
      entityStatResPaths: {
        red_cat_hero: 'res://data/items/plasma_lightsaber.tres',
        security_drone: 'res://data/enemies/security_drone.tres',
      },
      dialogueNpc: {
        scriptResPath: 'res://scripts/runtime/NpcController.gd',
        entryNodeId: 'moon_base_briefing',
        displayTitle: 'Comms Officer',
      },
    });

    expect(tscn).toContain('res://data/items/plasma_lightsaber.tres');
    expect(tscn).toContain('res://data/enemies/security_drone.tres');
    expect(tscn).toContain('stat_resource = ExtResource(');
    expect(tscn).toContain('[node name="DialogueNpc" type="CharacterBody2D" parent="Entities"]');
    expect(tscn).toContain('dialogue_entry_id = "moon_base_briefing"');
    expect(tscn).toContain('display_title = "Comms Officer"');
    expect(tscn).toContain('res://scripts/runtime/NpcController.gd');
    expect(tscn).not.toContain('NaN');
  });

  it('emits OptionsMenu in main.tscn, export_presets.cfg scaffold-once preset, and stat_resource runtime loading', () => {
    const mainTscn = exportPlayableMainTscn({
      projectName: 'Crimson Whisker',
      templateId: 'side-platformer',
      levelResPath: 'res://levels/airlock.tscn',
    });
    expect(mainTscn).toContain('[gd_scene load_steps=3 format=3]');
    expect(mainTscn).toContain('[node name="OptionsButton"');
    expect(mainTscn).toContain('[node name="OptionsMenu"');
    expect(mainTscn).toContain('[node name="MasterSlider"');
    expect(mainTscn).toContain('[node name="FullscreenCheck"');

    const presets = exportGodotExportPresetsCfg({ projectName: 'Crimson Whisker' });
    expect(presets).toContain('name="Web"');
    expect(presets).toContain('name="Windows Desktop"');
    expect(presets).toContain('name="macOS"');
    expect(presets).toContain('name="Linux/X11"');
    expect(classifySyncFileOwnership('export_presets.cfg')).toBe('scaffold-once');

    const runtime = exportGameKitRuntimeScripts('side-platformer');
    const playerGd = runtime.find((f) => f.relativePath.endsWith('PlayerController.gd'))!.content;
    const enemyGd = runtime.find((f) => f.relativePath.endsWith('EnemyAiController.gd'))!.content;
    expect(playerGd).toContain('@export var stat_resource: Resource = null');
    expect(playerGd).toContain('has_animation("run")');
    expect(enemyGd).toContain('@export var stat_resource: Resource = null');
    expect(enemyGd).toContain('stat_resource.get("max_hp")');
  });

  it('builds multi-clip AnimationLibrary (idle, run, attack, hurt) when animationClips are supplied', () => {
    const tscn = exportComposableEntityTscn({
      slug: 'red_cat_hero',
      displayName: 'Red Cat Hero',
      role: 'player',
      controllerScriptResPath: 'res://scripts/runtime/PlayerController.gd',
      audioResPath: 'res://entities/red_cat_hero/lightsaber_slash.wav',
      animationClips: [
        { name: 'idle', frameCount: 4, fps: 6, loop: true },
        { name: 'run', frameCount: 6, fps: 10, loop: true },
        { name: 'attack', frameCount: 5, fps: 12, loop: false },
        { name: 'hurt', frameCount: 3, fps: 10, loop: false },
      ],
    });

    // 1 header + 7 ext (Health, fsm, HitboxHurtbox, Projectile, ScreenShake, sfx, ctrl) + 7 sub (BodyShape, Occluder, 4 anims, AnimLib) = 15
    expect(tscn).toContain('[gd_scene load_steps=15 format=3]');
    expect(tscn).toContain('&"idle": SubResource("Anim_idle")');
    expect(tscn).toContain('&"run": SubResource("Anim_run")');
    expect(tscn).toContain('&"attack": SubResource("Anim_attack")');
    expect(tscn).toContain('&"hurt": SubResource("Anim_hurt")');
    expect(tscn).toContain('HitboxComponent/HitShape:disabled');
  });

  it('seeds complete Crimson Whisker: Lunar Starbase demo project with 0 broken res:// refs and 0 orphan blobs', async () => {
    const db = createTestDb();
    const { project } = await seedCrimsonWhiskerDemoProject(db);
    const repo = new NibgridRepository(db);

    const [entities, spriteNodes, audioAssets, rooms, gameData, narrative, orphans] =
      await Promise.all([
        repo.listEntities(project.id),
        repo.listSpriteNodes(project.id),
        repo.listAudioAssets(project.id),
        repo.listRooms(project.id),
        repo.getGameDataRegistry(project.id),
        repo.getNarrativeBundle(project.id),
        findOrphanBlobIds(db),
      ]);

    expect(orphans).toEqual([]);
    expect(entities.length).toBeGreaterThanOrEqual(3);
    expect(rooms).toHaveLength(3);
    expect(gameData?.items.some((i: { readonly id: string }) => i.id === 'plasma_lightsaber')).toBe(
      true,
    );
    expect(narrative?.graph.entryNodeId).toBe('moon_base_briefing');

    const { files, validation } = await collectAndValidateProjectGodotSyncFiles(
      db,
      project,
      entities,
      spriteNodes,
      audioAssets,
      rooms,
      { gameKitTemplate: 'side-platformer' },
    );

    expect(validation.brokenReferences).toEqual([]);
    expect(validation.ok).toBe(true);

    const relPaths = new Set(files.map((f) => f.relativePath));
    expect(relPaths.has('export_presets.cfg')).toBe(true);
    expect(relPaths.has('data/items/plasma_lightsaber.tres')).toBe(true);
    expect(relPaths.has('scripts/runtime/PlayerController.gd')).toBe(true);

    const firstRoomFile = files.find(
      (f) => f.relativePath.startsWith('levels/') && f.relativePath.endsWith('.tscn'),
    );
    const firstRoomText = typeof firstRoomFile?.content === 'string' ? firstRoomFile.content : '';
    expect(firstRoomText).toContain('DialogueNpc');
    expect(firstRoomText).toContain('moon_base_briefing');
    expect(firstRoomText).toContain('stat_resource = ExtResource(');

    const heroPrefab = files.find((f) => f.relativePath.endsWith('red_cat_hero_prefab.tscn'));
    const heroPrefabText = typeof heroPrefab?.content === 'string' ? heroPrefab.content : '';
    expect(heroPrefabText).toContain('&"run": SubResource("Anim_run")');
    expect(heroPrefabText).toContain('&"hurt": SubResource("Anim_hurt")');
  });
});
