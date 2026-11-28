import { describe, expect, it } from 'vitest';
import { draftGameDesignSpec } from '../../src/domain/gameDesignSpec';
import { assembleGodotMechanicsFiles } from '../../src/export/godotMechanicsExporter';
import { exportGodotRoomTscn } from '../../src/export/godotRoomExporter';
import type { RoomCellKind } from '../../src/processing/roomLayoutCore';
import {
  auditRoomReachability,
  autoRepairRoomReachability,
  computePlayerJumpEnvelope,
  draftSceneExtrasForRoom,
} from '../../src/processing/sceneReachability';
import { synthesizeAndRepairMechanicModule } from '../../src/providers/mechanicsCoderAdapter';
import { classifySyncFileOwnership } from '../../src/sync/syncOwnership';

function toGrid(rows: readonly string[]): RoomCellKind[][] {
  return rows.map((r) => Array.from(r).map((c) => (c === '#' ? 1 : 0)));
}

describe('M66–M67: Modular Mechanics, Compile-Repair Loop, Multi-Layer Scenes & Jump Solver', () => {
  it('emits EventBus, abilities, BossController, SceneMechanism & InventoryQuestManager without autoload name shadowing', () => {
    const spec = draftGameDesignSpec({
      projectId: 'p1',
      title: 'Crimson Whisker',
      prompt: 'Red cat with lightsaber fighting bad robots on a remote moon',
      genre: 'side-platformer',
    });
    const files = assembleGodotMechanicsFiles(spec);
    const byPath = new Map(files.map((f) => [f.relativePath, String(f.content)]));

    expect(byPath.get('scripts/core/EventBus.gd')).toContain('class_name NibgridEventBus');
    expect(byPath.get('scripts/core/EventBus.gd')).toContain('signal boss_phase_changed');
    expect(byPath.get('scripts/abilities/DashAbility.gd')).toContain(
      'extends NibgridAbilityModule',
    );
    expect(byPath.get('scripts/bosses/BossController.gd')).toContain(
      'boss_id: String = "overseer_mech_9"',
    );
    expect(byPath.get('scripts/interactables/SceneMechanism.gd')).toContain('mechanism_kind');
    expect(byPath.get('scripts/systems/InventoryQuestManager.gd')).toContain(
      'class_name NibgridInventoryQuestManager',
    );

    expect(classifySyncFileOwnership('scripts/core/EventBus.gd')).toBe('nibgrid-managed');
    expect(classifySyncFileOwnership('scripts/abilities/DashAbility.gd')).toBe('scaffold-once');
    expect(classifySyncFileOwnership('scripts/bosses/BossController.gd')).toBe('scaffold-once');
  });

  it('repairs Godot 3 syntax and retries headless compiler errors in synthesizeAndRepairMechanicModule', async () => {
    let seenAttempt = 0;
    const result = await synthesizeAndRepairMechanicModule({
      maxAttempts: 3,
      generateCandidate: async (attempt) => {
        seenAttempt = attempt;
        if (attempt === 1) {
          // Contains Godot 3 mistakes + headless failure trigger
          return '```gdscript\nextends KinematicBody2D\nclass_name EventBus\nexport var power := 5\nfunc _physics_process(d):\n\tmove_and_slide(velocity)\n```';
        }
        return 'extends CharacterBody2D\nclass_name CustomMechanic\nfunc _physics_process(_d: float) -> void:\n\tmove_and_slide()\n';
      },
      verifyHeadless: async (code) => {
        if (code.includes('power')) {
          return { ok: false, stderr: 'Simulated parse error on attempt 1' };
        }
        return { ok: true, stderr: '' };
      },
    });

    expect(seenAttempt).toBe(2);
    expect(result.ok).toBe(true);
    expect(result.usedFallback).toBe(false);
    expect(result.script).toContain('extends CharacterBody2D');
    expect(result.script).not.toContain('KinematicBody2D');
    expect(result.repairLog.length).toBe(1);
  });

  it('computes jump envelope, detects unreachable high platforms, auto-repairs them, and emits SceneBlueprintV2 layers', () => {
    const blueprint = {
      slug: 'reactor_gap',
      displayName: 'Reactor Gap',
      prompt: 'test',
      cols: 20,
      rows: 12,
      tileSizePx: 16,
      cells: toGrid([
        '####################',
        '#..................#',
        '#..................#',
        '#..................#',
        '#..................#',
        '#..................#',
        '#..................#',
        '#..................#',
        '#..................#',
        '#..................#',
        '####################',
        '####################',
      ]),
      playerSpawn: { cellX: 2, cellY: 9 },
      entities: [],
      extras: {
        oneWayPlatforms: [{ id: 'high_catwalk', cellX: 14, cellY: 2, widthCells: 3 }],
        hazards: [
          {
            id: 'plasma_pit',
            cellX: 8,
            cellY: 9,
            widthCells: 1,
            kind: 'laser' as const,
            damage: 15,
          },
        ],
        movingPlatforms: [],
        mechanisms: [
          {
            id: 'secret_cell',
            kind: 'pickup' as const,
            cellX: 15,
            cellY: 1,
            label: 'Secret Cell',
            itemId: 'energy_cell',
          },
        ],
        lightingZones: [
          { id: 'cyan_glow', cellX: 15, cellY: 1, radiusPx: 64, colorHex: '#4CC9F0', energy: 0.9 },
        ],
      },
    };

    const envelope = computePlayerJumpEnvelope({
      moveSpeedPx: 140,
      jumpVelocityPx: -310,
      gravityPx: 980,
      tileSizePx: 16,
      hasDoubleJump: false,
      hasDash: false,
    });

    const initialAudit = auditRoomReachability(blueprint, envelope);
    expect(initialAudit.ok).toBe(false);
    expect(initialAudit.issues.length).toBeGreaterThan(0);

    const repaired = autoRepairRoomReachability(blueprint, envelope);
    expect(repaired.insertedPlatforms.length).toBeGreaterThan(0);
    expect(repaired.report.ok).toBe(true);

    const tscn = exportGodotRoomTscn({
      blueprint: repaired.blueprint,
      tileSetMode: 'blob47',
      tileSetResPath: 'res://tiles/reactor_tileset.tres',
    });
    expect(tscn).toContain('[node name="OneWayPlatforms"');
    expect(tscn).toContain('one_way_collision = true');
    expect(tscn).toContain('[node name="Mechanisms"');
    expect(tscn).toContain('[node name="LightingZones"');

    // Legacy room without extras must stay clean of SceneBlueprintV2 groups
    const legacyTscn = exportGodotRoomTscn({
      blueprint: {
        ...blueprint,
        extras: draftSceneExtrasForRoom(blueprint) ? undefined : undefined,
      },
      tileSetMode: 'blob47',
    });
    expect(legacyTscn).not.toContain('OneWayPlatforms');
  });
});
