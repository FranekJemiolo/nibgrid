import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { runRepoParityCheck } from '../../scripts/verify-parity';
import { NibgridDatabase, NibgridRepository } from '../../src/db/database';
import { CANONICAL_GENRES, isTopDownGenre } from '../../src/domain/genre';
import { draftGameDesignSpec } from '../../src/domain/gameDesignSpec';
import { exportGodotBotPlaytesterGd } from '../../src/export/godotBotPlaytesterExporter';
import {
  COMPONENT_LIBRARY_NAMES,
  COMPONENT_SELF_TEST_SCENES,
  exportComposableComponentLibraryFiles,
} from '../../src/export/godotComponentLibrary';
import { GAMEKIT_TEMPLATES } from '../../src/export/godotGameKitExporter';
import { assembleGodotGameKitFiles } from '../../src/export/godotPluginExporter';
import { exportComposableEntityTscn } from '../../src/export/godotPrefabBuilder';
import { validateGodotSceneGraph } from '../../src/export/godotProjectCompiler';
import { exportGameKitRuntimeScripts } from '../../src/export/godotRuntimeScripts';
import { PlaytestReportSchema } from '../../src/processing/playtestTriage';
import {
  computeRogueliteLayoutHash,
  generateSeededRogueliteRooms,
} from '../../src/processing/rogueliteRoomGenerator';
import {
  auditRoomReachability,
  computePlayerJumpEnvelope,
} from '../../src/processing/sceneReachability';
import { seedCrimsonWhiskerDemoProject } from '../../src/sync/demoProjectSeeder';
import { collectAndValidateProjectGodotSyncFiles } from '../../src/sync/fsaaSyncEngine';

describe('M83: 12 Composable Components, 7 GameKit Templates & Seeded Roguelite Generator', () => {
  it('emits all 12 composable component GDScripts + 12 valid self-test .tscn scenes with 0 broken res:// refs', () => {
    expect(COMPONENT_LIBRARY_NAMES).toHaveLength(12);
    expect(COMPONENT_SELF_TEST_SCENES).toHaveLength(12);

    const libraryFiles = exportComposableComponentLibraryFiles();
    expect(libraryFiles).toHaveLength(24);

    for (const meta of COMPONENT_SELF_TEST_SCENES) {
      const scriptFile = libraryFiles.find((f) => f.relativePath === meta.scriptRelativePath);
      const sceneFile = libraryFiles.find((f) => f.relativePath === meta.sceneRelativePath);
      expect(scriptFile).toBeDefined();
      expect(sceneFile).toBeDefined();
      expect(scriptFile!.content).toContain('func run_self_test() -> Dictionary:');
      expect(sceneFile!.content).toContain('[gd_scene load_steps=2 format=3]');
      expect(sceneFile!.content).toContain(`path="${meta.scriptResPath}"`);
    }

    const playerTscn = exportComposableEntityTscn({
      slug: 'red_cat_hero',
      displayName: 'Red Cat Hero',
      role: 'player',
      attackDamage: 24,
    });
    expect(playerTscn).toContain('HitboxHurtboxComponent.gd');
    expect(playerTscn).toContain('ProjectileComponent.gd');
    expect(playerTscn).toContain('ScreenShakeComponent.gd');

    const enemyTscn = exportComposableEntityTscn({
      slug: 'security_drone',
      displayName: 'Security Drone',
      role: 'enemy',
    });
    expect(enemyTscn).toContain('PatrolAiComponent.gd');
    expect(enemyTscn).toContain('ChaseAiComponent.gd');

    const npcTscn = exportComposableEntityTscn({
      slug: 'comms_officer',
      displayName: 'Comms Officer',
      role: 'npc',
    });
    expect(npcTscn).toContain('InteractableComponent.gd');
  });

  it('expands GameKit templates to all 7 unified genres and validates 0 broken res:// refs across every template', async () => {
    expect(CANONICAL_GENRES).toEqual([
      'side-platformer',
      'top-down-action',
      'cozy-rpg',
      'metroidvania',
      'twin-stick',
      'roguelite',
      'shmup',
    ]);
    expect(GAMEKIT_TEMPLATES.map((t) => t.id)).toEqual([...CANONICAL_GENRES]);
    expect(isTopDownGenre('side-platformer')).toBe(false);
    expect(isTopDownGenre('metroidvania')).toBe(false);
    expect(isTopDownGenre('roguelite')).toBe(true);
    expect(isTopDownGenre('shmup')).toBe(true);

    const parity = await runRepoParityCheck(process.cwd());
    expect(parity.ok).toBe(true);

    const db = new NibgridDatabase(`nibgrid-m83-tpl-${Date.now()}`);
    try {
      const { project } = await seedCrimsonWhiskerDemoProject(db);
      const repo = new NibgridRepository(db);
      const [entities, spriteNodes, audioAssets, rooms] = await Promise.all([
        repo.listEntities(project.id),
        repo.listSpriteNodes(project.id),
        repo.listAudioAssets(project.id),
        repo.listRooms(project.id),
      ]);

      for (const genre of CANONICAL_GENRES) {
        const spec = draftGameDesignSpec({
          projectId: project.id,
          title: `Test ${genre}`,
          prompt: `A ${genre} adventure`,
          genre,
        });
        expect(spec.genre).toBe(genre);

        const rt = exportGameKitRuntimeScripts(genre);
        const playerGd = rt.find((s) => s.relativePath === 'scripts/runtime/PlayerController.gd');
        expect(playerGd?.content).toContain(`genre_template: String = "${genre}"`);

        const { files, validation } = await collectAndValidateProjectGodotSyncFiles(
          db,
          project,
          entities,
          spriteNodes,
          audioAssets,
          rooms,
          { gameKitTemplate: genre },
        );
        expect(validation.ok).toBe(true);
        expect(validation.brokenReferences).toEqual([]);
        expect(validateGodotSceneGraph(files).ok).toBe(true);

        const assembled = assembleGodotGameKitFiles({
          projectName: project.name,
          templateId: genre,
          entities,
          rooms,
          gameDesignSpec: spec,
        });
        for (const meta of COMPONENT_SELF_TEST_SCENES) {
          expect(assembled.some((f) => f.relativePath === meta.sceneRelativePath)).toBe(true);
        }
      }
    } finally {
      await db.delete();
    }
  });

  it('generates 3 distinct seeded Roguelite room sets that all pass the reachability audit', () => {
    const envelope = computePlayerJumpEnvelope({
      moveSpeedPx: 140,
      jumpVelocityPx: -310,
      gravityPx: 980,
      tileSizePx: 32,
      hasDoubleJump: true,
      hasDash: true,
    });

    const seeds = [101, 202, 303] as const;
    const hashes = new Set<string>();

    for (const seed of seeds) {
      const generated = generateSeededRogueliteRooms({
        projectId: 'proj_m83_rogue',
        seed,
        roomCount: 3,
        tileSizePx: 32,
        envelope,
      });
      expect(generated).toHaveLength(3);
      for (const room of generated) {
        const audit = auditRoomReachability(room.blueprint, envelope);
        expect(audit.ok).toBe(true);
      }
      hashes.add(computeRogueliteLayoutHash(generated));
    }

    expect(hashes.size).toBe(3);

    // Identical seed is deterministic
    const repeat101 = generateSeededRogueliteRooms({
      projectId: 'proj_m83_rogue',
      seed: 101,
      roomCount: 3,
      tileSizePx: 32,
      envelope,
    });
    expect(hashes.has(computeRogueliteLayoutHash(repeat101))).toBe(true);
  });

  it('embeds all 12 component self-tests and top-down 8-way navigation inside run_bot.gd & PlaytestReportSchema', () => {
    const botGd = exportGodotBotPlaytesterGd();
    for (const meta of COMPONENT_SELF_TEST_SCENES) {
      expect(botGd).toContain(meta.sceneResPath);
    }
    expect(botGd).toContain('_simulate_room_bot_topdown');
    expect(botGd).toContain('"componentSelfTests"');

    const report = PlaytestReportSchema.parse({
      ok: true,
      engineVersion: '4.3',
      scriptsVerified: 26,
      roomsChecked: 3,
      rooms_total: 3,
      rooms_completed: 3,
      entitiesChecked: 6,
      componentSelfTests: {
        passed: 12,
        total: 12,
        results: COMPONENT_SELF_TEST_SCENES.map((m) => ({
          scene: m.sceneResPath,
          component: m.componentName,
          ok: true,
          detail: 'verified',
        })),
      },
    });
    expect(report.componentSelfTests?.passed).toBe(12);
  });
});
