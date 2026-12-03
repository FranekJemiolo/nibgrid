import { z } from 'zod';
import type { FeelProfile } from '../domain/feelProfile';
import { validateGameDesignSpecCoherence, type GameDesignSpec } from '../domain/gameDesignSpec';
import type { GodotGraphValidationReport } from '../export/godotProjectCompiler';
import type { StoredRoomRecord } from './roomLayoutCore';
import {
  auditRoomReachability,
  autoRepairRoomReachability,
  computePlayerJumpEnvelope,
  type JumpEnvelope,
  type RoomReachabilityReport,
} from './sceneReachability';

export const BotStuckCoordSchema = z.object({
  cellX: z.number().int().nonnegative(),
  cellY: z.number().int().nonnegative(),
  reason: z.string().min(1).default('Nav stall'),
});
export type BotStuckCoord = z.infer<typeof BotStuckCoordSchema>;

export const BotHeatmapCellSchema = z.object({
  cellX: z.number().int().nonnegative(),
  cellY: z.number().int().nonnegative(),
  visits: z.number().int().nonnegative().default(0),
  deaths: z.number().int().nonnegative().default(0),
  stuckCount: z.number().int().nonnegative().default(0),
});
export type BotHeatmapCell = z.infer<typeof BotHeatmapCellSchema>;

export const BotRoomRunSchema = z.object({
  roomSlug: z.string().min(1),
  completed: z.boolean(),
  unbeatable: z.boolean().default(false),
  usedAiFallback: z.boolean().default(false),
  timeSec: z.number().nonnegative().default(0),
  deaths: z.number().int().nonnegative().default(0),
  stuckCoords: z.array(BotStuckCoordSchema).default([]),
  heatmap: z.array(BotHeatmapCellSchema).default([]),
  failureScreenshotResPath: z.string().optional(),
});
export type BotRoomRun = z.infer<typeof BotRoomRunSchema>;

export const PlaytestReportSchema = z.object({
  ok: z.boolean(),
  engineVersion: z.string().default('4.3'),
  scriptsVerified: z.number().int().nonnegative().default(0),
  roomsChecked: z.number().int().nonnegative().default(0),
  entitiesChecked: z.number().int().nonnegative().default(0),
  rooms_total: z.number().int().nonnegative().optional(),
  rooms_completed: z.number().int().nonnegative().optional(),
  saveLoadVerified: z.boolean().default(false),
  abilitiesVerified: z.boolean().default(false),
  musicVerified: z.boolean().default(false),
  cutsceneVerified: z.boolean().default(false),
  inventoryVerified: z.boolean().default(false),
  playerAnimationsVerified: z.boolean().optional(),
  playerAnimationCount: z.number().int().nonnegative().optional(),
  feelPreset: z.string().optional(),
  measuredJumpApexPx: z.number().nonnegative().optional(),
  expectedJumpApexPx: z.number().nonnegative().optional(),
  jumpApexDeltaPx: z.number().nonnegative().optional(),
  audio_events: z.array(z.string()).default([]),
  music_transitions: z.array(z.string()).default([]),
  sfxVerified: z.boolean().optional(),
  roomRuns: z.array(BotRoomRunSchema).default([]),
  componentSelfTests: z
    .object({
      passed: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      results: z
        .array(
          z.object({
            scene: z.string(),
            component: z.string().optional(),
            ok: z.boolean(),
            detail: z.string().optional(),
          }),
        )
        .default([]),
    })
    .optional(),
  customAbilitySelfTests: z
    .object({
      passed: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      results: z
        .array(
          z.object({
            scene: z.string(),
            ability: z.string().optional(),
            ok: z.boolean(),
            detail: z.string().optional(),
          }),
        )
        .default([]),
    })
    .optional(),
  runtimeErrors: z.array(z.string()).default([]),
  stuckEvents: z.array(z.string()).default([]),
  warnings: z.array(z.string()).default([]),
});
export type PlaytestReport = z.infer<typeof PlaytestReportSchema>;
export type PlaytestReportInput = z.input<typeof PlaytestReportSchema>;

export const PlaytestTriageDirectiveSchema = z.object({
  id: z.string().min(1),
  severity: z.enum(['error', 'warn', 'info']),
  category: z.enum([
    'reachability',
    'runtime-error',
    'save-load',
    'stuck',
    'balance',
    'scene-graph',
  ]),
  title: z.string().min(1),
  details: z.string().min(1),
  autoFixable: z.boolean().default(false),
  recommendedAction: z.string().min(1),
});
export type PlaytestTriageDirective = z.infer<typeof PlaytestTriageDirectiveSchema>;

export interface LocalPlaytestAuditSummary {
  readonly ok: boolean;
  readonly checkedRooms: number;
  readonly unreachableTargetCount: number;
  readonly envelope: JumpEnvelope;
  readonly roomReports: readonly {
    readonly roomId: string;
    readonly roomSlug: string;
    readonly report: RoomReachabilityReport;
  }[];
  readonly directives: readonly PlaytestTriageDirective[];
}

/**
 * Converts a raw Godot headless `playtest_report.json` into prioritized self-healing directives.
 */
export function triagePlaytestReport(
  rawReport: PlaytestReportInput,
): readonly PlaytestTriageDirective[] {
  const report = PlaytestReportSchema.parse(rawReport);
  const directives: PlaytestTriageDirective[] = [];

  report.runtimeErrors.forEach((err, idx) => {
    directives.push({
      id: `rt_${idx + 1}`,
      severity: 'error',
      category: 'runtime-error',
      title: 'Godot Runtime / Script Compilation Error',
      details: err,
      autoFixable: true,
      recommendedAction:
        'Re-run M66 MechanicsCoder compile-repair or re-sync Nibgrid-managed scripts.',
    });
  });

  if (!report.saveLoadVerified) {
    directives.push({
      id: 'save_load_check',
      severity: 'error',
      category: 'save-load',
      title: 'SaveManager Multi-Slot Verification Failed',
      details: 'Headless playtest could not verify v2 multi-slot JSON round-trip.',
      autoFixable: true,
      recommendedAction: 'Re-export scripts/runtime/SaveManager.gd with Turnkey GameKit.',
    });
  }

  report.stuckEvents.forEach((ev, idx) => {
    directives.push({
      id: `stuck_${idx + 1}`,
      severity: 'warn',
      category: 'stuck',
      title: 'Bot Navigation Stall Detected',
      details: ev,
      autoFixable: true,
      recommendedAction: 'Run M67 Auto-Repair Unreachable Gaps to insert stepping platforms.',
    });
  });

  report.roomRuns.forEach((run) => {
    if (run.unbeatable || run.stuckCoords.length > 0) {
      const coordText = run.stuckCoords
        .map((c) => `(${c.cellX}, ${c.cellY}): ${c.reason}`)
        .join('; ');
      directives.push({
        id: `bot_unbeatable_${run.roomSlug}`,
        severity: 'error',
        category: 'stuck',
        title: `Room "${run.roomSlug}" Unbeatable by Playtest Bot`,
        details: coordText || 'Bot stalled before reaching room objective.',
        autoFixable: true,
        recommendedAction: 'Open Room Builder to inspect the heatmap overlay and click "Fix".',
      });
    }
  });

  report.warnings.forEach((w, idx) => {
    directives.push({
      id: `warn_${idx + 1}`,
      severity: 'warn',
      category: 'balance',
      title: 'Playtest Telemetry Warning',
      details: w,
      autoFixable: false,
      recommendedAction: 'Adjust enemy HP/damage or coyote-time in Director Studio / DataFoundry.',
    });
  });

  if (report.ok && directives.length === 0) {
    directives.push({
      id: 'all_green',
      severity: 'info',
      category: 'scene-graph',
      title: `Godot ${report.engineVersion} Headless Bot Verified`,
      details: `${report.scriptsVerified} scripts, ${report.roomsChecked} room(s), and ${report.entitiesChecked} entity instances passed.`,
      autoFixable: false,
      recommendedAction: 'Ready to package storefront kit and export release builds.',
    });
  }

  return directives;
}

/**
 * Runs instant in-browser pre-flight playtest verification across Layer-1 kinematic jump-arc
 * reachability, GDD-as-Code coherence, and Scene Graph referential integrity.
 */
export function runLocalPreFlightPlaytestAudit(params: {
  readonly rooms: readonly StoredRoomRecord[];
  readonly gameDesignSpec: GameDesignSpec | null;
  readonly graphValidation: GodotGraphValidationReport;
  readonly playerPhysics?: {
    readonly moveSpeedPx?: number;
    readonly jumpVelocityPx?: number;
    readonly gravityPx?: number;
    readonly feelProfile?: FeelProfile;
  };
}): LocalPlaytestAuditSummary {
  const hasDoubleJump = Boolean(
    params.gameDesignSpec?.abilities.some((a) => a.enabled && a.kind === 'double-jump'),
  );
  const hasDash = Boolean(
    params.gameDesignSpec?.abilities.some((a) => a.enabled && a.kind === 'dash'),
  );

  const envelope = computePlayerJumpEnvelope({
    moveSpeedPx:
      params.playerPhysics?.feelProfile?.move_speed ?? params.playerPhysics?.moveSpeedPx ?? 140,
    jumpVelocityPx:
      params.playerPhysics?.feelProfile?.jump_velocity ??
      params.playerPhysics?.jumpVelocityPx ??
      -310,
    gravityPx:
      params.playerPhysics?.feelProfile?.gravity_up ?? params.playerPhysics?.gravityPx ?? 980,
    tileSizePx: params.rooms[0]?.blueprint.tileSizePx ?? 16,
    hasDoubleJump,
    hasDash,
    feelProfile: params.playerPhysics?.feelProfile,
  });

  const directives: PlaytestTriageDirective[] = [];
  const roomReports: {
    readonly roomId: string;
    readonly roomSlug: string;
    readonly report: RoomReachabilityReport;
  }[] = [];

  let unreachableTargetCount = 0;

  if (!params.graphValidation.ok) {
    directives.push({
      id: 'scene_graph_refs',
      severity: 'error',
      category: 'scene-graph',
      title: `${params.graphValidation.brokenReferences.length} Broken res:// Reference(s)`,
      details: params.graphValidation.brokenReferences
        .slice(0, 3)
        .map((b) => `${b.filePath} -> ${b.missingResPath}`)
        .join('; '),
      autoFixable: true,
      recommendedAction: 'Run Pre-Flight Auto-Heal or re-sync Turnkey GameKit.',
    });
  }

  for (const room of params.rooms) {
    const report = auditRoomReachability(room.blueprint, envelope);
    roomReports.push({ roomId: room.id, roomSlug: room.slug, report });
    if (!report.ok) {
      unreachableTargetCount += report.issues.length;
      directives.push({
        id: `reach_${room.slug}`,
        severity: 'error',
        category: 'reachability',
        title: `Unreachable Geometry in "${room.slug}"`,
        details: report.issues.map((i) => i.reason).join(' '),
        autoFixable: true,
        recommendedAction: 'Click "Auto-Repair Unreachable Gaps" to insert stepping platforms.',
      });
    }
  }

  if (params.gameDesignSpec) {
    const gddCheck = validateGameDesignSpecCoherence(params.gameDesignSpec);
    for (let i = 0; i < gddCheck.warnings.length; i++) {
      directives.push({
        id: `gdd_warn_${i + 1}`,
        severity: 'warn',
        category: 'balance',
        title: 'GameDesignSpec Coherence Warning',
        details: gddCheck.warnings[i]!,
        autoFixable: false,
        recommendedAction: 'Refresh Game Design Spec in Director Studio.',
      });
    }
  }

  const ok =
    params.graphValidation.ok &&
    unreachableTargetCount === 0 &&
    !directives.some((d) => d.severity === 'error');

  if (ok && directives.length === 0) {
    directives.push({
      id: 'local_audit_pass',
      severity: 'info',
      category: 'reachability',
      title: 'Jump-Arc Reachability & Scene Graph Verified',
      details: `${params.rooms.length} room(s) reachable (max jump ${envelope.maxJumpHeightTiles}t high × ${envelope.maxJumpDistanceTiles}t wide), ${params.graphValidation.checkedReferences} res:// refs valid.`,
      autoFixable: false,
      recommendedAction: 'Run Godot 4 headless bot verification or download Storefront Kit.',
    });
  }

  return {
    ok,
    checkedRooms: params.rooms.length,
    unreachableTargetCount,
    envelope,
    roomReports,
    directives,
  };
}

/**
 * Repairs every stored room with unreachable targets using the M67 kinematic jump solver.
 */
export function repairUnreachableRooms(
  rooms: readonly StoredRoomRecord[],
  envelope: JumpEnvelope,
): {
  readonly updatedRooms: readonly StoredRoomRecord[];
  readonly totalInsertedPlatforms: number;
} {
  let totalInsertedPlatforms = 0;
  const updatedRooms: StoredRoomRecord[] = [];

  for (const room of rooms) {
    const repaired = autoRepairRoomReachability(room.blueprint, envelope);
    if (repaired.insertedPlatforms.length > 0) {
      totalInsertedPlatforms += repaired.insertedPlatforms.length;
      updatedRooms.push({
        ...room,
        blueprint: repaired.blueprint,
        updatedAt: Date.now(),
      });
    }
  }

  return { updatedRooms, totalInsertedPlatforms };
}
