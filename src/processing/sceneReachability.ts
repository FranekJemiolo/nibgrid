import { z } from 'zod';
import type { RoomLayoutBlueprint } from './roomLayoutCore';
import {
  computeAnalyticJumpAirTimeSec,
  computeAnalyticJumpApexPx,
  type FeelProfile,
} from '../domain/feelProfile';

export const OneWayPlatformSchema = z.object({
  id: z.string().min(1),
  cellX: z.number().int().nonnegative(),
  cellY: z.number().int().nonnegative(),
  widthCells: z.number().int().min(1).max(32),
});
export type OneWayPlatform = z.infer<typeof OneWayPlatformSchema>;

export const RoomHazardSchema = z.object({
  id: z.string().min(1),
  cellX: z.number().int().nonnegative(),
  cellY: z.number().int().nonnegative(),
  widthCells: z.number().int().min(1).max(16).default(1),
  kind: z.enum(['spikes', 'laser', 'acid']).default('laser'),
  damage: z.number().positive().default(15),
});
export type RoomHazard = z.infer<typeof RoomHazardSchema>;

export const MovingPlatformSchema = z.object({
  id: z.string().min(1),
  startCellX: z.number().int().nonnegative(),
  startCellY: z.number().int().nonnegative(),
  endCellX: z.number().int().nonnegative(),
  endCellY: z.number().int().nonnegative(),
  widthCells: z.number().int().min(1).max(16).default(3),
  speedPx: z.number().positive().default(48),
});
export type MovingPlatform = z.infer<typeof MovingPlatformSchema>;

export const RoomMechanismSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['switch', 'pickup', 'checkpoint', 'cutscene_trigger']),
  cellX: z.number().int().nonnegative(),
  cellY: z.number().int().nonnegative(),
  label: z.string().min(1),
  targetFlag: z.string().optional(),
  itemId: z.string().optional(),
  questId: z.string().optional(),
  cutsceneId: z.string().optional(),
});
export type RoomMechanism = z.infer<typeof RoomMechanismSchema>;

export const RoomLightingZoneSchema = z.object({
  id: z.string().min(1),
  cellX: z.number().int().nonnegative(),
  cellY: z.number().int().nonnegative(),
  radiusPx: z.number().positive().default(64),
  colorHex: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .default('#4CC9F0'),
  energy: z.number().min(0.1).max(3).default(0.85),
});
export type RoomLightingZone = z.infer<typeof RoomLightingZoneSchema>;

export const SceneBlueprintExtrasSchema = z.object({
  oneWayPlatforms: z.array(OneWayPlatformSchema).default([]),
  hazards: z.array(RoomHazardSchema).default([]),
  movingPlatforms: z.array(MovingPlatformSchema).default([]),
  mechanisms: z.array(RoomMechanismSchema).default([]),
  lightingZones: z.array(RoomLightingZoneSchema).default([]),
});
export type SceneBlueprintExtras = z.infer<typeof SceneBlueprintExtrasSchema>;

export interface JumpEnvelope {
  readonly maxJumpHeightPx: number;
  readonly maxJumpDistancePx: number;
  readonly maxJumpHeightTiles: number;
  readonly maxJumpDistanceTiles: number;
  readonly airTimeSec: number;
}

export interface ReachabilityIssue {
  readonly kind: 'unreachable-platform' | 'unreachable-mechanism' | 'isolated-ledge';
  readonly targetId: string;
  readonly cellX: number;
  readonly cellY: number;
  readonly reason: string;
}

export interface RoomReachabilityReport {
  readonly ok: boolean;
  readonly reachableSpotCount: number;
  readonly totalTargetCount: number;
  readonly issues: readonly ReachabilityIssue[];
  readonly envelope: JumpEnvelope;
}

/**
 * Pure kinematic jump envelope calculator for Godot 4 `CharacterBody2D` physics
 * (`v0` negative Y velocity, downward `gravityPx`, horizontal `moveSpeedPx`, plus optional
 * M66 `hasDoubleJump` and `hasDash` modifiers).
 */
export function computePlayerJumpEnvelope(params: {
  readonly moveSpeedPx: number;
  readonly jumpVelocityPx: number;
  readonly gravityPx: number;
  readonly tileSizePx: number;
  readonly hasDoubleJump?: boolean;
  readonly hasDash?: boolean;
  readonly feelProfile?: FeelProfile;
}): JumpEnvelope {
  const g = Math.max(100, params.feelProfile?.gravity_up ?? params.gravityPx);
  const vJump = Math.max(80, Math.abs(params.feelProfile?.jump_velocity ?? params.jumpVelocityPx));
  const speed = Math.max(40, params.feelProfile?.move_speed ?? params.moveSpeedPx);
  const tile = Math.max(8, params.tileSizePx);

  const singleHeight = params.feelProfile
    ? computeAnalyticJumpApexPx(params.feelProfile)
    : (vJump * vJump) / (2 * g);
  const singleAirTime = params.feelProfile
    ? computeAnalyticJumpAirTimeSec(params.feelProfile)
    : (2 * vJump) / g;

  const heightMult = params.hasDoubleJump ? 1.75 : 1.0;
  const maxJumpHeightPx = Number((singleHeight * heightMult).toFixed(2));
  const airTimeSec = Number((singleAirTime * (params.hasDoubleJump ? 1.7 : 1.0)).toFixed(3));
  const dashBonusPx = params.hasDash ? 48 : 0;
  const maxJumpDistancePx = Number((speed * airTimeSec + dashBonusPx).toFixed(2));

  return {
    maxJumpHeightPx,
    maxJumpDistancePx,
    maxJumpHeightTiles: Math.max(1, Math.floor(maxJumpHeightPx / tile) + 0.5),
    maxJumpDistanceTiles: Math.max(2, Math.floor(maxJumpDistancePx / tile)),
    airTimeSec,
  };
}

interface StandableNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly isTarget: boolean;
  readonly kind: 'spawn' | 'solid' | 'oneway' | 'moving' | 'mechanism';
}

function collectStandableNodes(
  blueprint: RoomLayoutBlueprint,
  extras?: SceneBlueprintExtras,
): StandableNode[] {
  const nodes: StandableNode[] = [
    {
      id: 'player_spawn',
      x: blueprint.playerSpawn.cellX,
      y: blueprint.playerSpawn.cellY,
      isTarget: false,
      kind: 'spawn',
    },
  ];

  for (let y = 1; y < blueprint.rows; y++) {
    const row = blueprint.cells[y]!;
    const above = blueprint.cells[y - 1]!;
    for (let x = 0; x < blueprint.cols; x++) {
      // Top surface of solid terrain where tile above is empty
      if (row[x] !== 0 && above[x] === 0) {
        nodes.push({
          id: `ledge_${x}_${y - 1}`,
          x,
          y: y - 1,
          isTarget: false,
          kind: 'solid',
        });
      }
    }
  }

  for (const plat of extras?.oneWayPlatforms ?? []) {
    for (let dx = 0; dx < plat.widthCells; dx++) {
      nodes.push({
        id: `${plat.id}_${dx}`,
        x: Math.min(blueprint.cols - 1, plat.cellX + dx),
        y: Math.max(0, plat.cellY - 1),
        isTarget: dx === 0,
        kind: 'oneway',
      });
    }
  }

  for (const mov of extras?.movingPlatforms ?? []) {
    nodes.push({
      id: `${mov.id}_start`,
      x: mov.startCellX,
      y: Math.max(0, mov.startCellY - 1),
      isTarget: false,
      kind: 'moving',
    });
    nodes.push({
      id: `${mov.id}_end`,
      x: mov.endCellX,
      y: Math.max(0, mov.endCellY - 1),
      isTarget: true,
      kind: 'moving',
    });
  }

  for (const mech of extras?.mechanisms ?? []) {
    nodes.push({
      id: mech.id,
      x: mech.cellX,
      y: mech.cellY,
      isTarget: true,
      kind: 'mechanism',
    });
  }

  return nodes;
}

function canTraverse(a: StandableNode, b: StandableNode, env: JumpEnvelope): boolean {
  const dx = Math.abs(b.x - a.x);
  // In screen/grid coords smaller Y is higher up. Climbing up = (a.y - b.y).
  const climbTiles = a.y - b.y;
  const dropTiles = b.y - a.y;

  // Adjacent walk or small 1-tile step
  if (dx <= 1 && climbTiles <= 1 && dropTiles <= 12) {
    return true;
  }

  // Moving platform endpoints automatically ferry player between start & end
  if (
    a.kind === 'moving' &&
    b.kind === 'moving' &&
    a.id.replace(/_(start|end)$/, '') === b.id.replace(/_(start|end)$/, '')
  ) {
    return true;
  }

  if (climbTiles > env.maxJumpHeightTiles) {
    return false;
  }

  // Dropping down gives slightly more horizontal glide distance
  const effectiveHorizontalLimit =
    dropTiles > 0
      ? env.maxJumpDistanceTiles + Math.min(4, dropTiles * 0.5)
      : env.maxJumpDistanceTiles;

  return dx <= effectiveHorizontalLimit;
}

function computeReachabilityBfs(
  blueprint: RoomLayoutBlueprint & { readonly extras?: SceneBlueprintExtras },
  envelope: JumpEnvelope,
): {
  readonly nodes: readonly StandableNode[];
  readonly visited: ReadonlySet<number>;
  readonly report: RoomReachabilityReport;
} {
  const extras = blueprint.extras;
  const nodes = collectStandableNodes(blueprint, extras);
  const visited = new Set<number>();
  const queue: number[] = [0];
  visited.add(0);

  while (queue.length > 0) {
    const idx = queue.shift()!;
    const current = nodes[idx]!;
    for (let nextIdx = 0; nextIdx < nodes.length; nextIdx++) {
      if (visited.has(nextIdx)) continue;
      if (canTraverse(current, nodes[nextIdx]!, envelope)) {
        visited.add(nextIdx);
        queue.push(nextIdx);
      }
    }
  }

  const issues: ReachabilityIssue[] = [];
  const seenTargets = new Set<string>();
  let totalTargetCount = 0;

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    if (!n.isTarget) continue;
    totalTargetCount++;
    if (!visited.has(i) && !seenTargets.has(n.id)) {
      seenTargets.add(n.id);
      issues.push({
        kind: n.kind === 'mechanism' ? 'unreachable-mechanism' : 'unreachable-platform',
        targetId: n.id,
        cellX: n.x,
        cellY: n.y,
        reason: `Target "${n.id}" at (${n.x}, ${n.y}) exceeds hero jump reach (maxH=${envFmt(envelope.maxJumpHeightTiles)}t, maxD=${envFmt(envelope.maxJumpDistanceTiles)}t).`,
      });
    }
  }

  return {
    nodes,
    visited,
    report: {
      ok: issues.length === 0,
      reachableSpotCount: visited.size,
      totalTargetCount,
      issues,
      envelope,
    },
  };
}

/**
 * Runs a BFS reachability proof from `playerSpawn` across all walkable terrain ledges,
 * one-way platforms, moving platforms, and interactive mechanisms under `envelope`.
 */
export function auditRoomReachability(
  blueprint: RoomLayoutBlueprint & { readonly extras?: SceneBlueprintExtras },
  envelope: JumpEnvelope,
): RoomReachabilityReport {
  return computeReachabilityBfs(blueprint, envelope).report;
}

function envFmt(v: number): string {
  return Number(v.toFixed(1)).toString();
}

/**
 * Deterministically inserts stepping `OneWayPlatform` nodes along the path toward any
 * unreachable platform or mechanism so every authored objective can be reached physically.
 */
export function autoRepairRoomReachability(
  blueprint: RoomLayoutBlueprint & { readonly extras?: SceneBlueprintExtras },
  envelope: JumpEnvelope,
): {
  readonly blueprint: RoomLayoutBlueprint & { readonly extras: SceneBlueprintExtras };
  readonly insertedPlatforms: readonly OneWayPlatform[];
  readonly report: RoomReachabilityReport;
} {
  const baseExtras: SceneBlueprintExtras = blueprint.extras
    ? {
        oneWayPlatforms: [...blueprint.extras.oneWayPlatforms],
        hazards: [...blueprint.extras.hazards],
        movingPlatforms: [...blueprint.extras.movingPlatforms],
        mechanisms: [...blueprint.extras.mechanisms],
        lightingZones: [...blueprint.extras.lightingZones],
      }
    : {
        oneWayPlatforms: [],
        hazards: [],
        movingPlatforms: [],
        mechanisms: [],
        lightingZones: [],
      };

  const insertedPlatforms: OneWayPlatform[] = [];
  let working = { ...blueprint, extras: baseExtras };
  let bfs = computeReachabilityBfs(working, envelope);
  let guard = 0;

  while (!bfs.report.ok && guard < 16) {
    guard++;
    const issue = bfs.report.issues[0];
    if (!issue) break;

    const maxClimb = Math.max(1, Math.floor(envelope.maxJumpHeightTiles));
    const maxHoriz = Math.max(1, Math.floor(envelope.maxJumpDistanceTiles));

    let anchor = bfs.nodes[0]!;
    let bestDist = Infinity;
    for (const idx of bfs.visited) {
      const candidate = bfs.nodes[idx]!;
      const d = Math.hypot(candidate.x - issue.cellX, candidate.y - issue.cellY);
      if (d < bestDist) {
        bestDist = d;
        anchor = candidate;
      }
    }

    const rawDx = issue.cellX - anchor.x;
    const stepDx =
      rawDx === 0 ? 0 : Math.sign(rawDx) * Math.min(Math.abs(rawDx), Math.max(1, maxHoriz - 1));
    const stepX = Math.max(1, Math.min(working.cols - 3, Math.round(anchor.x + stepDx)));

    const climbNeeded = anchor.y - issue.cellY;
    const standY =
      climbNeeded > 0
        ? Math.max(1, anchor.y - Math.min(maxClimb, climbNeeded))
        : Math.min(working.rows - 2, anchor.y + Math.min(3, Math.abs(climbNeeded)));
    const platY = Math.max(2, Math.min(working.rows - 1, standY + 1));

    const helperPlat: OneWayPlatform = {
      id: `auto_step_${guard}`,
      cellX: stepX,
      cellY: platY,
      widthCells: 3,
    };
    insertedPlatforms.push(helperPlat);
    working = {
      ...working,
      extras: {
        ...working.extras,
        oneWayPlatforms: [...working.extras.oneWayPlatforms, helperPlat],
      },
    };
    bfs = computeReachabilityBfs(working, envelope);
  }

  return {
    blueprint: working,
    insertedPlatforms,
    report: bfs.report,
  };
}

/**
 * Deterministically enriches any M35 room blueprint with safe multi-layer platforms,
 * collectibles, switches, lighting zones, and optional checkpoints.
 */
export function draftSceneExtrasForRoom(
  blueprint: RoomLayoutBlueprint,
  opts?: { readonly isStartRoom?: boolean; readonly isBossRoom?: boolean },
): SceneBlueprintExtras {
  const spawnX = blueprint.playerSpawn.cellX;
  let groundStandY = blueprint.playerSpawn.cellY;
  for (let y = blueprint.playerSpawn.cellY + 1; y < blueprint.rows; y++) {
    const cell = blueprint.cells[y]?.[spawnX] ?? 0;
    if (cell === 1 || cell === 2) {
      groundStandY = Math.max(3, Math.min(blueprint.rows - 2, y - 1));
      break;
    }
  }
  const spawnY = groundStandY;
  const midX = Math.max(3, Math.min(blueprint.cols - 5, Math.floor(blueprint.cols * 0.45)));
  const platY = Math.max(3, spawnY - 2);
  const pickupX = Math.min(blueprint.cols - 2, midX + 1);
  const pickupY = Math.max(1, platY - 1);

  return SceneBlueprintExtrasSchema.parse({
    oneWayPlatforms: [
      {
        id: `${blueprint.slug}_catwalk_1`,
        cellX: midX,
        cellY: platY,
        widthCells: 3,
      },
    ],
    hazards: opts?.isStartRoom
      ? []
      : [
          {
            id: `${blueprint.slug}_laser_1`,
            cellX: Math.max(2, Math.min(blueprint.cols - 3, midX + 1)),
            cellY: Math.min(blueprint.rows - 2, spawnY),
            widthCells: 1,
            kind: 'laser',
            damage: 12,
          },
        ],
    movingPlatforms: [],
    mechanisms: [
      {
        id: `${blueprint.slug}_energy_cell`,
        kind: 'pickup',
        cellX: pickupX,
        cellY: pickupY,
        label: 'Energy Cell',
        itemId: 'energy_cell',
      },
      ...(opts?.isStartRoom
        ? [
            {
              id: `${blueprint.slug}_airlock_checkpoint`,
              kind: 'checkpoint' as const,
              cellX: Math.min(blueprint.cols - 2, spawnX + 1),
              cellY: spawnY,
              label: 'Starbase Checkpoint',
              targetFlag: `${blueprint.slug}_checkpoint`,
            },
          ]
        : [
            {
              id: `${blueprint.slug}_gate_switch`,
              kind: 'switch' as const,
              cellX: Math.max(1, Math.min(blueprint.cols - 2, midX + 2)),
              cellY: Math.max(1, platY - 1),
              label: 'Airlock Override Console',
              targetFlag: 'airlock_override_unlocked',
              questId: 'main_mission',
            },
          ]),
    ],
    lightingZones: [
      {
        id: `${blueprint.slug}_beacon`,
        cellX: pickupX,
        cellY: pickupY,
        radiusPx: 72,
        colorHex: opts?.isBossRoom ? '#F72585' : '#4CC9F0',
        energy: 0.9,
      },
    ],
  });
}
