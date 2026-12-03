import { describe, expect, it } from 'vitest';
import { EntityDefinitionSchema } from '../../src/domain/entitySchema';
import {
  BUILTIN_FEEL_PRESET_IDS,
  FEEL_PRESETS,
  computeAnalyticJumpAirTimeSec,
  computeAnalyticJumpApexPx,
  getFeelPreset,
} from '../../src/domain/feelProfile';
import { draftGameDesignSpec } from '../../src/domain/gameDesignSpec';
import { exportGodotBotPlaytesterGd } from '../../src/export/godotBotPlaytesterExporter';
import { assembleGodotGameKitFiles } from '../../src/export/godotPluginExporter';
import { exportGameKitRuntimeScripts } from '../../src/export/godotRuntimeScripts';
import {
  createDefaultPlaytestJuiceConfig,
  measureSandboxJumpApexPx,
} from '../../src/processing/playtestEngineCore';
import { runLocalPreFlightPlaytestAudit } from '../../src/processing/playtestTriage';
import {
  RoomLayoutBlueprintSchema,
  StoredRoomRecordSchema,
} from '../../src/processing/roomLayoutCore';
import { computePlayerJumpEnvelope } from '../../src/processing/sceneReachability';
import { LIVE_LINK_PROTOCOL_VERSION } from '../../src/sync/liveLinkProtocol';
import { applyLivePropertyChangeToEntities } from '../../src/sync/liveLinkTweaks';

describe('M79: Game-Feel Tuning Panel & Godot Jump-Apex Parity', () => {
  it('matches analytic H = v0^2 / (2 * gravity_up) within 1.0 px in the sandbox for all 4 presets', () => {
    for (const presetId of BUILTIN_FEEL_PRESET_IDS) {
      const profile = getFeelPreset(presetId);
      const analyticApex = computeAnalyticJumpApexPx(profile);
      const sandboxApex = measureSandboxJumpApexPx(profile, 1000 / 60);
      expect(Math.abs(sandboxApex - analyticApex)).toBeLessThanOrEqual(1.0);
    }
  });

  it('uses FeelProfile gravity_up, jump_velocity, and move_speed inside computePlayerJumpEnvelope', () => {
    const floaty = FEEL_PRESETS.floaty;
    const envelope = computePlayerJumpEnvelope({
      moveSpeedPx: 100,
      jumpVelocityPx: -100,
      gravityPx: 980,
      tileSizePx: 16,
      feelProfile: floaty,
    });
    expect(envelope.maxJumpHeightPx).toBeCloseTo(computeAnalyticJumpApexPx(floaty), 2);
    expect(envelope.airTimeSec).toBeCloseTo(computeAnalyticJumpAirTimeSec(floaty), 3);
    expect(envelope.maxJumpDistancePx).toBeCloseTo(floaty.move_speed * envelope.airTimeSec, 1);
  });

  it('embeds all FeelProfile exports, Camera2D smoothing, and measure_jump_apex_px in PlayerController.gd and run_bot.gd', () => {
    const mario = FEEL_PRESETS.mario;
    const files = exportGameKitRuntimeScripts('side-platformer', mario);
    const playerGd = files.find(
      (f) => f.relativePath === 'scripts/runtime/PlayerController.gd',
    )?.content;
    expect(playerGd).toBeDefined();
    expect(playerGd).toContain('@export var feel_preset: String = "mario"');
    expect(playerGd).toContain('@export var move_speed: float = 165.0');
    expect(playerGd).toContain('@export var jump_velocity: float = -360.0');
    expect(playerGd).toContain('@export var gravity_up: float = 720.0');
    expect(playerGd).toContain('@export var gravity_down: float = 1180.0');
    expect(playerGd).toContain('@export var coyote_time: float = 0.120');
    expect(playerGd).toContain('@export var jump_buffer: float = 0.140');
    expect(playerGd).toContain('@export var variable_jump_height: float = 0.450');
    expect(playerGd).toContain('@export var acceleration: float = 1200.0');
    expect(playerGd).toContain('@export var friction: float = 1100.0');
    expect(playerGd).toContain('@export var hitstop: float = 0.055');
    expect(playerGd).toContain('@export var camera_smoothing: float = 8.0');
    expect(playerGd).toContain('cam.position_smoothing_speed = maxf(0.1, camera_smoothing)');
    expect(playerGd).toContain('func measure_jump_apex_px(fixed_dt: float = 1.0 / 60.0) -> float:');

    const botGd = exportGodotBotPlaytesterGd();
    expect(botGd).toContain('measure_jump_apex_px');
    expect(botGd).toContain('"jumpApexDeltaPx": jump_apex_delta_px');
    expect(botGd).toContain('if jump_apex_delta_px > 2.0:');

    const hero = EntityDefinitionSchema.parse({
      id: 'hero-feel-1',
      projectId: 'proj-feel-1',
      slug: 'player_hero',
      displayName: 'Hero',
      bodyType: 'CharacterBody2D',
      resSubpath: 'entities',
      primarySpriteNodeId: 'spr-feel-1',
      clips: [],
      audioAssetIds: [],
      includeNormalMap: false,
      playtestConfig: createDefaultPlaytestJuiceConfig({
        feelProfile: mario,
        moveSpeedPx: mario.move_speed,
        jumpVelocityPx: mario.jump_velocity,
        gravityPx: mario.gravity_up,
      }),
      updatedAt: Date.now(),
    });
    const kitFiles = assembleGodotGameKitFiles({
      projectName: 'FeelKit',
      templateId: 'side-platformer',
      entities: [hero],
    });
    const bundledPlayerGd = kitFiles.find(
      (f) => f.relativePath === 'scripts/runtime/PlayerController.gd',
    )?.content;
    expect(bundledPlayerGd).toContain('@export var feel_preset: String = "mario"');
  });

  it('switches a 4-tile elevated target between reachable (floaty) and unreachable (heavy)', () => {
    const projectId = 'proj-m79-reach-1';
    const cols = 20;
    const rows = 14;
    const cells = Array.from({ length: rows }, (_, y) =>
      Array.from({ length: cols }, (__, x) =>
        y === 12 && x >= 1 && x <= 18 ? (1 as const) : (0 as const),
      ),
    );
    const bp = RoomLayoutBlueprintSchema.parse({
      slug: 'elevated_alcove',
      displayName: 'Elevated Alcove',
      prompt: 'Platform 4 tiles above spawn floor',
      cols,
      rows,
      tileSizePx: 16,
      cells,
      playerSpawn: { cellX: 4, cellY: 11 },
      entities: [],
      extras: {
        oneWayPlatforms: [{ id: 'high_ledge', cellX: 10, cellY: 7, widthCells: 5 }],
        hazards: [],
        movingPlatforms: [],
        mechanisms: [{ id: 'goal_switch', kind: 'switch', cellX: 12, cellY: 6, label: 'Relay' }],
        lightingZones: [],
      },
    });
    const room = StoredRoomRecordSchema.parse({
      id: 'room-alcove-1',
      projectId,
      slug: 'elevated_alcove',
      blueprint: bp,
      updatedAt: Date.now(),
    });

    const spec = draftGameDesignSpec({
      projectId,
      title: 'M79 Reachability Feel Switch',
      prompt: 'Side platformer test',
      genre: 'side-platformer',
    });
    spec.abilities = spec.abilities.map((a) => ({ ...a, enabled: false }));
    spec.abilities[0]!.enabled = true; // dash only, no double jump

    const cleanGraph = {
      ok: true,
      totalFiles: 10,
      checkedReferences: 4,
      brokenReferences: [],
      placeholderReferences: [],
    };

    const floatyAudit = runLocalPreFlightPlaytestAudit({
      rooms: [room],
      gameDesignSpec: spec,
      graphValidation: cleanGraph,
      playerPhysics: {
        moveSpeedPx: FEEL_PRESETS.floaty.move_speed,
        jumpVelocityPx: FEEL_PRESETS.floaty.jump_velocity,
        gravityPx: FEEL_PRESETS.floaty.gravity_up,
        feelProfile: FEEL_PRESETS.floaty,
      },
    });
    expect(floatyAudit.ok).toBe(true);
    expect(floatyAudit.unreachableTargetCount).toBe(0);

    const heavyAudit = runLocalPreFlightPlaytestAudit({
      rooms: [room],
      gameDesignSpec: spec,
      graphValidation: cleanGraph,
      playerPhysics: {
        moveSpeedPx: FEEL_PRESETS.heavy.move_speed,
        jumpVelocityPx: FEEL_PRESETS.heavy.jump_velocity,
        gravityPx: FEEL_PRESETS.heavy.gravity_up,
        feelProfile: FEEL_PRESETS.heavy,
      },
    });
    expect(heavyAudit.ok).toBe(false);
    expect(heavyAudit.unreachableTargetCount).toBeGreaterThan(0);
  });

  it('reconciles FeelProfile property tweaks via Live Link into entity playtestConfig', () => {
    const entity = EntityDefinitionSchema.parse({
      id: 'hero-tweak-1',
      projectId: 'proj-tweak-1',
      slug: 'hero',
      displayName: 'Hero',
      bodyType: 'CharacterBody2D',
      resSubpath: 'entities',
      primarySpriteNodeId: 'spr-1',
      clips: [],
      audioAssetIds: [],
      includeNormalMap: false,
      playtestConfig: createDefaultPlaytestJuiceConfig({
        feelProfile: FEEL_PRESETS.tight,
      }),
      updatedAt: Date.now(),
    });

    const res = applyLivePropertyChangeToEntities([entity], {
      version: LIVE_LINK_PROTOCOL_VERSION,
      type: 'property_changed',
      resourcePath: 'res://scripts/runtime/PlayerController.gd',
      entitySlug: 'player',
      propertyName: 'gravity_up',
      value: 520,
    });
    expect(res.isPhysicsTweak).toBe(true);
    expect(res.updatedEntity?.playtestConfig?.feelProfile?.gravity_up).toBe(520);
    expect(res.updatedEntity?.playtestConfig?.feelProfile?.preset).toBe('custom');

    const coyoteRes = applyLivePropertyChangeToEntities(res.entities, {
      version: LIVE_LINK_PROTOCOL_VERSION,
      type: 'property_changed',
      resourcePath: 'res://scripts/runtime/PlayerController.gd',
      entitySlug: 'player',
      propertyName: 'coyote_time',
      value: 0.18,
    });
    expect(coyoteRes.updatedEntity?.playtestConfig?.feelProfile?.coyote_time).toBe(0.18);
  });
});
