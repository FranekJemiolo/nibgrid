import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { NibgridDatabase, NibgridRepository } from '../../src/db/database';
import { exportGodotBotPlaytesterGd } from '../../src/export/godotBotPlaytesterExporter';
import { assembleGodotGameKitFiles } from '../../src/export/godotPluginExporter';
import {
  BotPlansBundleSchema,
  breakBridgeInRoomBlueprint,
  buildProjectBotPlansJson,
  buildRoomBotInputPlan,
  repairRoomFromBotFailure,
} from '../../src/processing/playtestBotPlan';
import { PlaytestReportSchema, triagePlaytestReport } from '../../src/processing/playtestTriage';
import {
  auditRoomReachability,
  computePlayerJumpEnvelope,
} from '../../src/processing/sceneReachability';
import { seedCrimsonWhiskerDemoProject } from '../../src/sync/demoProjectSeeder';

describe('M82: Input-Driven Playtest Bot Plan, Negative Chasm Fixture, Repair & Heatmap Triage', () => {
  const defaultEnvelope = computePlayerJumpEnvelope({
    moveSpeedPx: 140,
    jumpVelocityPx: -310,
    gravityPx: 980,
    tileSizePx: 32,
    hasDoubleJump: true,
    hasDash: true,
  });

  it('builds deterministic Input.action_press bot plans across all seeded Crimson Whisker Demo rooms', async () => {
    const db = new NibgridDatabase(`nibgrid-m82-plan-${Date.now()}`);
    try {
      const { project } = await seedCrimsonWhiskerDemoProject(db);
      const repo = new NibgridRepository(db);
      const rooms = await repo.listRooms(project.id);

      expect(rooms.length).toBeGreaterThanOrEqual(3);
      for (const room of rooms) {
        const plan = buildRoomBotInputPlan(room, defaultEnvelope, 140);
        expect(plan.reachableBySolver).toBe(true);
        expect(plan.steps.length).toBeGreaterThan(0);
        expect(plan.steps.some((s) => s.action === 'move_right' || s.action === 'move_left')).toBe(
          true,
        );
        expect(plan.oneWayPlatforms.length).toBeGreaterThan(0);
      }

      const jsonText = buildProjectBotPlansJson(rooms, defaultEnvelope, 140);
      const jsonTextRepeat = buildProjectBotPlansJson(rooms, defaultEnvelope, 140);
      expect(jsonText).toBe(jsonTextRepeat);

      const parsedBundle = BotPlansBundleSchema.parse(JSON.parse(jsonText) as unknown);
      expect(parsedBundle.rooms.length).toBe(rooms.length);
    } finally {
      await db.delete();
    }
  });

  it('carves an uncrossable chasm with breakBridgeInRoomBlueprint and repairs it with repairRoomFromBotFailure', async () => {
    const db = new NibgridDatabase(`nibgrid-m82-chasm-${Date.now()}`);
    try {
      const { project } = await seedCrimsonWhiskerDemoProject(db);
      const repo = new NibgridRepository(db);
      const rooms = await repo.listRooms(project.id);
      const targetRoom = rooms[0]!;

      const broken = breakBridgeInRoomBlueprint(targetRoom.blueprint, defaultEnvelope);
      expect(broken.gapEndX - broken.gapStartX).toBeGreaterThanOrEqual(8);

      const brokenPlan = buildRoomBotInputPlan(
        {
          ...targetRoom,
          blueprint: broken.blueprint,
        },
        defaultEnvelope,
        140,
      );
      expect(brokenPlan.reachableBySolver).toBe(false);

      const stuckCell = {
        cellX: Math.max(1, broken.gapStartX - 1),
        cellY: Math.max(1, broken.gapY - 1),
      };
      const repaired = repairRoomFromBotFailure(broken.blueprint, [stuckCell], defaultEnvelope);
      expect(repaired.insertedPlatforms.length).toBeGreaterThan(0);
      expect(repaired.insertedPlatforms.some((p) => p.id.startsWith('auto_bridge_'))).toBe(true);

      const repairedAudit = auditRoomReachability(repaired.blueprint, defaultEnvelope);
      expect(repairedAudit.ok).toBe(true);

      const repairedPlan = buildRoomBotInputPlan(
        {
          ...targetRoom,
          blueprint: repaired.blueprint,
        },
        defaultEnvelope,
        140,
      );
      expect(repairedPlan.reachableBySolver).toBe(true);
    } finally {
      await db.delete();
    }
  });

  it('emits run_bot.gd with Input.action_press, bot_plans.json loader, heatmap & roomRuns, plus bundled bot_plans.json', async () => {
    const db = new NibgridDatabase(`nibgrid-m82-gd-${Date.now()}`);
    try {
      const { project } = await seedCrimsonWhiskerDemoProject(db);
      const repo = new NibgridRepository(db);
      const [rooms, entities, spec] = await Promise.all([
        repo.listRooms(project.id),
        repo.listEntities(project.id),
        repo.getGameDesignSpec(project.id),
      ]);

      const botGd = exportGodotBotPlaytesterGd();
      expect(botGd).toContain('Input.action_press');
      expect(botGd).toContain('Input.action_release');
      expect(botGd).toContain('res://addons/nibgrid_autotest/bot_plans.json');
      expect(botGd).toContain('"rooms_completed"');
      expect(botGd).toContain('"rooms_total"');
      expect(botGd).toContain('"roomRuns"');
      expect(botGd).toContain('"stuckCoords"');
      expect(botGd).toContain('"heatmap"');
      expect(botGd).toContain('"audio_events"');
      expect(botGd).toContain('res://autotest_fail_%s.png');

      const bundle = assembleGodotGameKitFiles({
        projectName: project.name,
        templateId: 'side-platformer',
        entities,
        rooms,
        gameDesignSpec: spec,
      });
      const plansFile = bundle.find(
        (f) => f.relativePath === 'addons/nibgrid_autotest/bot_plans.json',
      );
      expect(plansFile).toBeDefined();
      const parsedPlans = BotPlansBundleSchema.parse(
        JSON.parse(String(plansFile!.content)) as unknown,
      );
      expect(parsedPlans.rooms.length).toBe(rooms.length);
    } finally {
      await db.delete();
    }
  });

  it('flags unbeatable roomRuns and stuckCoords as autoFixable directives in triagePlaytestReport', () => {
    const parsedReport = PlaytestReportSchema.parse({
      ok: false,
      engineVersion: '4.3',
      scriptsVerified: 14,
      roomsChecked: 3,
      entitiesChecked: 3,
      rooms_total: 3,
      rooms_completed: 2,
      saveLoadVerified: true,
      abilitiesVerified: true,
      musicVerified: true,
      cutsceneVerified: true,
      inventoryVerified: true,
      audio_events: ['footstep_sfx', 'jump_sfx'],
      roomRuns: [
        {
          roomSlug: 'airlock_docking_bay',
          completed: false,
          unbeatable: true,
          usedAiFallback: true,
          timeSec: 4.5,
          deaths: 2,
          stuckCoords: [{ cellX: 7, cellY: 12, reason: 'Unreachable chasm lip' }],
          heatmap: [{ cellX: 7, cellY: 12, visits: 40, deaths: 2, stuckCount: 3 }],
          failureScreenshotResPath: 'res://autotest_fail_airlock_docking_bay.png',
        },
      ],
      runtimeErrors: [],
      stuckEvents: ['Room airlock_docking_bay unbeatable at (7, 12)'],
      warnings: [],
    });

    const directives = triagePlaytestReport(parsedReport);
    const botDirective = directives.find((d) => d.id === 'bot_unbeatable_airlock_docking_bay');
    expect(botDirective).toBeDefined();
    expect(botDirective!.category).toBe('stuck');
    expect(botDirective!.autoFixable).toBe(true);
    expect(botDirective!.severity).toBe('error');
  });
});
