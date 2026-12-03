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

  it('completes all 3 Crimson Whisker Demo rooms and fails within 1 tile on broken bridge in 60Hz physics mirror', async () => {
    const db = new NibgridDatabase(`nibgrid-m82-sim60-${Date.now()}`);
    try {
      const { project } = await seedCrimsonWhiskerDemoProject(db);
      const repo = new NibgridRepository(db);
      const rooms = await repo.listRooms(project.id);

      const simulate60Hz = (plan: ReturnType<typeof buildRoomBotInputPlan>) => {
        const tile = Math.max(8, plan.tileSizePx);
        const cols = plan.cols;
        const rows = plan.rows;
        const grid = plan.solidCells;
        const owSpans = plan.oneWayPlatforms.map((ow) => ({
          minX: ow.cellX * tile,
          maxX: (ow.cellX + ow.widthCells) * tile,
          topY: ow.cellY * tile,
          cellY: ow.cellY,
        }));
        const cellIsWall = (cx: number, cy: number): boolean => {
          if (cx < 0 || cx >= cols || cy < 0) return true;
          if (cy >= rows) return false;
          return (grid[cy]?.[cx] ?? 0) === 1;
        };
        const cellIsOnewayTile = (cx: number, cy: number): boolean => {
          if (cx < 0 || cx >= cols || cy < 0 || cy >= rows) return false;
          return (grid[cy]?.[cx] ?? 0) === 2;
        };
        const hasFloorAt = (xPx: number, footCy: number): boolean => {
          const cx = Math.max(0, Math.min(cols - 1, Math.floor(xPx / tile)));
          if (cellIsWall(cx, footCy) || cellIsOnewayTile(cx, footCy)) return true;
          return owSpans.some((sp) => xPx >= sp.minX && xPx <= sp.maxX && sp.cellY === footCy);
        };

        const spawnPx = (plan.spawnCell.x + 0.5) * tile;
        const spawnFootY = (plan.spawnCell.y + 1) * tile;
        const goalPx = (plan.goalCell.x + 0.5) * tile;
        const goalFootY = (plan.goalCell.y + 1) * tile;
        let px = spawnPx;
        let py = spawnFootY;
        let vy = 0;
        let grounded = true;
        let doubleJumpsLeft = 1;
        let wallJumpsLeft = 1;
        let deaths = 0;
        let completed = false;
        const stuckCoords: Array<{ cellX: number; cellY: number }> = [];
        let lastSafeCx = plan.spawnCell.x;
        let lastSafeCy = plan.spawnCell.y;
        let preAirCx = lastSafeCx;
        let preAirCy = lastSafeCy;
        let stepIdx = 0;
        let stepElapsed = 0;
        const dt = 1 / 60;
        let stallFrames = 0;
        let prevDistGoal = Math.abs(goalPx - px);

        for (let frame = 0; frame < 720; frame++) {
          let moveRight = false;
          let moveLeft = false;
          let jumpPressed = false;

          if (stepIdx < plan.steps.length) {
            const st = plan.steps[stepIdx]!;
            if (st.action === 'move_right') moveRight = true;
            if (st.action === 'move_left') moveLeft = true;
            if (st.action === 'jump') jumpPressed = true;
            stepElapsed += dt;
            if (stepElapsed >= st.durationSec) {
              stepIdx += 1;
              stepElapsed = 0;
            }
          } else {
            const dirX = goalPx >= px ? 1 : -1;
            if (dirX > 0) moveRight = true;
            else moveLeft = true;
            const aheadCx = Math.max(
              0,
              Math.min(cols - 1, Math.floor((px + dirX * tile * 0.8) / tile)),
            );
            const curCy = Math.max(0, Math.min(rows - 1, Math.floor((py - 2) / tile)));
            const floorAhead = hasFloorAt(px + dirX * tile * 0.8, curCy + 1);
            const wallAhead = cellIsWall(aheadCx, curCy);
            const needClimb = goalFootY < py - tile * 0.6;
            if ((!floorAhead || wallAhead || needClimb) && grounded) {
              jumpPressed = true;
            } else if (!grounded && wallAhead && wallJumpsLeft > 0 && vy > -80) {
              jumpPressed = true;
            } else if ((needClimb || wallAhead) && !grounded && doubleJumpsLeft > 0 && vy > -40) {
              jumpPressed = true;
            }
          }

          const moveDir = (moveRight ? 1 : 0) - (moveLeft ? 1 : 0);
          const bodyCyJ = Math.max(0, Math.min(rows - 1, Math.floor((py - 4) / tile)));
          const touchWallR = cellIsWall(
            Math.max(0, Math.min(cols - 1, Math.floor((px + tile * 0.7) / tile))),
            bodyCyJ,
          );
          const touchWallL = cellIsWall(
            Math.max(0, Math.min(cols - 1, Math.floor((px - tile * 0.7) / tile))),
            bodyCyJ,
          );
          if (jumpPressed) {
            if (grounded) {
              preAirCx = Math.max(0, Math.min(cols - 1, Math.floor(px / tile)));
              preAirCy = Math.max(0, Math.min(rows - 1, Math.floor((py - 2) / tile)));
              vy = -310;
              grounded = false;
            } else if (wallJumpsLeft > 0 && vy >= -80 && (touchWallR || touchWallL)) {
              wallJumpsLeft -= 1;
              vy = -310;
            } else if (doubleJumpsLeft > 0 && vy >= -60) {
              doubleJumpsLeft -= 1;
              vy = -310;
            }
          }

          const activeG = vy < 0 ? 980 : 980 * 1.15;
          let nextPx = Math.max(tile * 0.5, Math.min((cols - 0.5) * tile, px + moveDir * 140 * dt));
          const bodyCy = Math.max(0, Math.min(rows - 1, Math.floor((py - 4) / tile)));
          const nextCxWall = Math.max(0, Math.min(cols - 1, Math.floor(nextPx / tile)));
          if (cellIsWall(nextCxWall, bodyCy)) nextPx = px;
          const prevPy = py;
          const nextPy = py + (vy + 0.5 * activeG * dt) * dt;
          vy += activeG * dt;
          px = nextPx;
          py = nextPy;
          grounded = false;

          const footCx = Math.max(0, Math.min(cols - 1, Math.floor(px / tile)));
          const footCy = Math.floor((py - 0.5) / tile);
          if (vy >= 0) {
            if (footCy >= 0 && footCy < rows && cellIsWall(footCx, footCy)) {
              py = footCy * tile;
              vy = 0;
              grounded = true;
              doubleJumpsLeft = 1;
              wallJumpsLeft = 1;
              lastSafeCx = footCx;
              lastSafeCy = Math.max(0, footCy - 1);
            } else if (
              footCy >= 0 &&
              footCy < rows &&
              cellIsOnewayTile(footCx, footCy) &&
              prevPy <= footCy * tile + 4
            ) {
              py = footCy * tile;
              vy = 0;
              grounded = true;
              doubleJumpsLeft = 1;
              wallJumpsLeft = 1;
              lastSafeCx = footCx;
              lastSafeCy = Math.max(0, footCy - 1);
            } else {
              for (const sp of owSpans) {
                if (px >= sp.minX && px <= sp.maxX && prevPy <= sp.topY + 4 && py >= sp.topY) {
                  py = sp.topY;
                  vy = 0;
                  grounded = true;
                  doubleJumpsLeft = 1;
                  wallJumpsLeft = 1;
                  lastSafeCx = footCx;
                  lastSafeCy = Math.max(0, sp.cellY - 1);
                  break;
                }
              }
            }
          }

          if (py >= rows * tile - 2) {
            deaths += 1;
            stuckCoords.push({ cellX: preAirCx, cellY: preAirCy });
            if (deaths >= 2) break;
            px = spawnPx;
            py = spawnFootY;
            vy = 0;
            grounded = true;
            doubleJumpsLeft = 1;
            wallJumpsLeft = 1;
            continue;
          }

          const curDist = Math.abs(goalPx - px);
          if (curDist < prevDistGoal - 0.1 || vy < -50) {
            stallFrames = 0;
            prevDistGoal = curDist;
          } else {
            stallFrames += 1;
          }

          if (Math.abs(px - goalPx) <= tile * 1.5 && Math.abs(py - goalFootY) <= tile * 2.5) {
            completed = true;
            break;
          }
          if (stallFrames > 180 && stepIdx >= plan.steps.length) {
            stuckCoords.push({ cellX: lastSafeCx, cellY: lastSafeCy });
            break;
          }
        }
        return { completed, deaths, stuckCoords };
      };

      for (const room of rooms) {
        const plan = buildRoomBotInputPlan(room, defaultEnvelope, 140);
        const sim = simulate60Hz(plan);
        expect(sim.completed).toBe(true);
      }

      const broken = breakBridgeInRoomBlueprint(rooms[0]!.blueprint, defaultEnvelope);
      const brokenPlan = buildRoomBotInputPlan(
        { ...rooms[0]!, blueprint: broken.blueprint },
        defaultEnvelope,
        140,
      );
      const brokenSim = simulate60Hz(brokenPlan);
      expect(brokenSim.completed).toBe(false);
      expect(brokenSim.deaths).toBeGreaterThanOrEqual(2);
      expect(brokenSim.stuckCoords.length).toBeGreaterThan(0);
      expect(Math.abs(brokenSim.stuckCoords[0]!.cellX - broken.gapStartX)).toBeLessThanOrEqual(1);
    } finally {
      await db.delete();
    }
  });
});
