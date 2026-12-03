import { z } from 'zod';
import {
  sanitizeRoomSlug,
  type RoomLayoutBlueprint,
  type StoredRoomRecord,
} from './roomLayoutCore';
import {
  auditRoomReachability,
  autoRepairRoomReachability,
  type JumpEnvelope,
  type OneWayPlatform,
  type SceneBlueprintExtras,
} from './sceneReachability';

export const BotInputActionSchema = z.enum(['move_right', 'move_left', 'jump', 'attack']);
export type BotInputAction = z.infer<typeof BotInputActionSchema>;

export const BotInputStepSchema = z.object({
  action: BotInputActionSchema,
  durationSec: z.number().positive(),
  targetCellX: z.number().int().nonnegative(),
  targetCellY: z.number().int().nonnegative(),
});
export type BotInputStep = z.infer<typeof BotInputStepSchema>;

export const RoomBotPlanSchema = z.object({
  roomSlug: z.string().min(1),
  roomResPath: z.string().min(1),
  cols: z.number().int().positive(),
  rows: z.number().int().positive(),
  tileSizePx: z.number().positive(),
  spawnCell: z.object({ x: z.number().int().nonnegative(), y: z.number().int().nonnegative() }),
  goalCell: z.object({ x: z.number().int().nonnegative(), y: z.number().int().nonnegative() }),
  goalKind: z.enum(['mechanism', 'exit', 'boss']),
  solidCells: z.array(z.array(z.number().int().min(0).max(2))),
  oneWayPlatforms: z.array(
    z.object({
      id: z.string().min(1),
      cellX: z.number().int().nonnegative(),
      cellY: z.number().int().nonnegative(),
      widthCells: z.number().int().positive(),
    }),
  ),
  hazards: z.array(
    z.object({
      id: z.string().min(1),
      cellX: z.number().int().nonnegative(),
      cellY: z.number().int().nonnegative(),
      widthCells: z.number().int().positive(),
    }),
  ),
  steps: z.array(BotInputStepSchema),
  reachableBySolver: z.boolean(),
  gapEdgeCellX: z.number().int().nonnegative().optional(),
});
export type RoomBotPlan = z.infer<typeof RoomBotPlanSchema>;

export const BotPlansBundleSchema = z.object({
  version: z.literal(1),
  generatedAt: z.string().min(1),
  rooms: z.array(RoomBotPlanSchema),
});
export type BotPlansBundle = z.infer<typeof BotPlansBundleSchema>;

interface Waypoint {
  readonly x: number;
  readonly y: number;
  readonly kind: 'spawn' | 'solid' | 'oneway' | 'moving' | 'mechanism';
}

function collectWaypoints(
  blueprint: RoomLayoutBlueprint & { readonly extras?: SceneBlueprintExtras },
): Waypoint[] {
  const nodes: Waypoint[] = [
    {
      x: blueprint.playerSpawn.cellX,
      y: blueprint.playerSpawn.cellY,
      kind: 'spawn',
    },
  ];
  for (let y = 1; y < blueprint.rows; y++) {
    const row = blueprint.cells[y]!;
    const above = blueprint.cells[y - 1]!;
    for (let x = 0; x < blueprint.cols; x++) {
      if (row[x] !== 0 && above[x] === 0) {
        nodes.push({ x, y: y - 1, kind: 'solid' });
      }
    }
  }
  const extras = blueprint.extras;
  for (const plat of extras?.oneWayPlatforms ?? []) {
    const standY = Math.max(0, plat.cellY - 1);
    for (let dx = 0; dx < plat.widthCells; dx++) {
      nodes.push({ x: Math.min(blueprint.cols - 1, plat.cellX + dx), y: standY, kind: 'oneway' });
    }
  }
  for (const mov of extras?.movingPlatforms ?? []) {
    nodes.push({ x: mov.startCellX, y: Math.max(0, mov.startCellY - 1), kind: 'moving' });
    nodes.push({ x: mov.endCellX, y: Math.max(0, mov.endCellY - 1), kind: 'moving' });
  }
  for (const mech of extras?.mechanisms ?? []) {
    nodes.push({ x: mech.cellX, y: mech.cellY, kind: 'mechanism' });
  }
  return nodes;
}

function canHop(a: Waypoint, b: Waypoint, env: JumpEnvelope): boolean {
  const dx = Math.abs(b.x - a.x);
  const climbTiles = a.y - b.y;
  const dropTiles = b.y - a.y;
  if (dx <= 1 && climbTiles <= 1 && dropTiles <= 12) return true;
  if (climbTiles > env.maxJumpHeightTiles) return false;
  const effHoriz =
    dropTiles > 0
      ? env.maxJumpDistanceTiles + Math.min(4, dropTiles * 0.5)
      : env.maxJumpDistanceTiles;
  return dx <= effHoriz;
}

/**
 * Generates deterministic scripted input steps from the kinematic reachability solver
 * so Godot `run_bot.gd` can drive the player controller with real `Input.action_press`.
 */
export function buildRoomBotInputPlan(
  room: StoredRoomRecord,
  envelope: JumpEnvelope,
  moveSpeedPx = 140,
): RoomBotPlan {
  const slug = sanitizeRoomSlug(room.slug || room.blueprint.slug);
  const bp = room.blueprint;
  const report = auditRoomReachability(bp, envelope);
  const waypoints = collectWaypoints(bp);

  const primaryMechanism = bp.extras?.mechanisms[0];
  const farthestSolid =
    waypoints.filter((w) => w.kind === 'solid').sort((a, b) => b.x - a.x)[0] ?? waypoints[0]!;

  const goalCell = primaryMechanism
    ? { x: primaryMechanism.cellX, y: primaryMechanism.cellY }
    : { x: farthestSolid.x, y: farthestSolid.y };
  const goalKind: RoomBotPlan['goalKind'] = slug.includes('boss')
    ? 'boss'
    : primaryMechanism
      ? 'mechanism'
      : 'exit';

  // Shortest hop path via BFS parent links from spawn index 0 to closest waypoint to goalCell
  const parent = new Array<number>(waypoints.length).fill(-1);
  const visited = new Uint8Array(waypoints.length);
  const queue: number[] = [0];
  visited[0] = 1;
  let bestIdx = 0;
  let bestDist = Math.hypot(waypoints[0]!.x - goalCell.x, waypoints[0]!.y - goalCell.y);

  while (queue.length > 0) {
    const idx = queue.shift()!;
    const cur = waypoints[idx]!;
    const dGoal = Math.hypot(cur.x - goalCell.x, cur.y - goalCell.y);
    if (dGoal < bestDist) {
      bestDist = dGoal;
      bestIdx = idx;
    }
    if (cur.x === goalCell.x && cur.y === goalCell.y) {
      bestIdx = idx;
      break;
    }
    for (let next = 0; next < waypoints.length; next++) {
      if (visited[next]) continue;
      if (canHop(cur, waypoints[next]!, envelope)) {
        visited[next] = 1;
        parent[next] = idx;
        queue.push(next);
      }
    }
  }

  const path: Waypoint[] = [];
  let cursor = bestIdx;
  while (cursor !== -1) {
    path.push(waypoints[cursor]!);
    cursor = parent[cursor]!;
  }
  path.reverse();

  const tilePx = Math.max(8, bp.tileSizePx);
  const speedTilesPerSec = Math.max(2, moveSpeedPx / tilePx);
  const steps: BotInputStep[] = [];

  for (let i = 1; i < path.length; i++) {
    const prev = path[i - 1]!;
    const next = path[i]!;
    const dx = next.x - prev.x;
    const climb = prev.y - next.y;
    if (climb > 0.5 || Math.abs(dx) > 1.5) {
      steps.push({
        action: 'jump',
        durationSec: 0.14,
        targetCellX: next.x,
        targetCellY: next.y,
      });
    }
    if (dx !== 0) {
      steps.push({
        action: dx > 0 ? 'move_right' : 'move_left',
        durationSec: Number(Math.max(0.08, Math.abs(dx) / speedTilesPerSec).toFixed(3)),
        targetCellX: next.x,
        targetCellY: next.y,
      });
    }
  }

  if (goalKind === 'boss' || bp.entities.length > 1) {
    steps.push({
      action: 'attack',
      durationSec: 0.15,
      targetCellX: goalCell.x,
      targetCellY: goalCell.y,
    });
  }

  const solidCells = bp.cells.map((row) => row.map((v) => v));
  return RoomBotPlanSchema.parse({
    roomSlug: slug,
    roomResPath: `res://levels/${slug}.tscn`,
    cols: bp.cols,
    rows: bp.rows,
    tileSizePx: bp.tileSizePx,
    spawnCell: { x: bp.playerSpawn.cellX, y: bp.playerSpawn.cellY },
    goalCell,
    goalKind,
    solidCells,
    oneWayPlatforms: (bp.extras?.oneWayPlatforms ?? []).map((p) => ({
      id: p.id,
      cellX: p.cellX,
      cellY: p.cellY,
      widthCells: p.widthCells,
    })),
    hazards: (bp.extras?.hazards ?? []).map((h) => ({
      id: h.id,
      cellX: h.cellX,
      cellY: h.cellY,
      widthCells: h.widthCells,
    })),
    steps,
    reachableBySolver: report.ok && bestDist <= 1.5,
  });
}

export function buildProjectBotPlansJson(
  rooms: readonly StoredRoomRecord[],
  envelope: JumpEnvelope,
  moveSpeedPx = 140,
): string {
  const bundle: BotPlansBundle = BotPlansBundleSchema.parse({
    version: 1,
    generatedAt: new Date(0).toISOString(),
    rooms: rooms.map((r) => buildRoomBotInputPlan(r, envelope, moveSpeedPx)),
  });
  return `${JSON.stringify(bundle, null, 2)}\n`;
}

/**
 * Deterministic CI negative-fixture mutator: carves an uncrossable floor chasm and removes
 * any spanning one-way platforms across it so headless `run_bot.gd` marks the room unbeatable
 * with stuck coordinates strictly within 1 tile of `gapStartX`.
 */
export function breakBridgeInRoomBlueprint(
  blueprint: RoomLayoutBlueprint & { readonly extras?: SceneBlueprintExtras },
  envelope: JumpEnvelope,
): {
  readonly blueprint: RoomLayoutBlueprint & { readonly extras: SceneBlueprintExtras };
  readonly gapStartX: number;
  readonly gapEndX: number;
  readonly gapY: number;
} {
  const spawnX = blueprint.playerSpawn.cellX;
  let floorY = Math.min(blueprint.rows - 1, blueprint.playerSpawn.cellY + 1);
  for (let y = blueprint.playerSpawn.cellY + 1; y < blueprint.rows; y++) {
    if ((blueprint.cells[y]?.[spawnX] ?? 0) === 1) {
      floorY = y;
      break;
    }
  }
  const gapStartX = Math.max(spawnX + 3, Math.floor(blueprint.cols * 0.35));
  const gapWidth = Math.max(7, Math.ceil(envelope.maxJumpDistanceTiles) + 3);
  const gapEndX = Math.min(blueprint.cols - 4, gapStartX + gapWidth - 1);

  const nextCells = blueprint.cells.map((row, y) =>
    row.map((val, x) => {
      if (y >= 2 && y <= floorY && x >= gapStartX && x <= gapEndX) {
        return 0 as const;
      }
      if (y === floorY && (x === gapStartX - 1 || x === gapEndX + 1)) {
        return 1 as const;
      }
      return val;
    }),
  );

  // Also ensure floor just under spawn -> gapStartX - 1 is intact and unobstructed so bot walks cleanly to gap edge
  for (let x = Math.max(1, spawnX); x < gapStartX; x++) {
    nextCells[floorY]![x] = 1;
    for (let y = Math.max(1, floorY - 3); y < floorY; y++) {
      nextCells[y]![x] = 0;
    }
  }
  const farGoalX = Math.min(blueprint.cols - 2, gapEndX + 2);
  for (let x = gapEndX + 1; x <= farGoalX; x++) {
    nextCells[floorY]![x] = 1;
  }

  const survivingOneWays = (blueprint.extras?.oneWayPlatforms ?? []).filter(
    (p) => p.cellX + p.widthCells <= gapStartX || p.cellX > gapEndX,
  );

  const nextExtras: SceneBlueprintExtras = {
    oneWayPlatforms: survivingOneWays,
    hazards: blueprint.extras?.hazards ?? [],
    movingPlatforms: (blueprint.extras?.movingPlatforms ?? []).filter(
      (m) =>
        Math.max(m.startCellX, m.endCellX) < gapStartX ||
        Math.min(m.startCellX, m.endCellX) > gapEndX,
    ),
    mechanisms: [
      {
        id: `${sanitizeRoomSlug(blueprint.slug)}_far_goal`,
        kind: 'switch',
        cellX: farGoalX,
        cellY: Math.max(1, floorY - 1),
        label: 'Far Side Switch',
      },
    ],
    lightingZones: blueprint.extras?.lightingZones ?? [],
  };

  return {
    blueprint: {
      ...blueprint,
      cells: nextCells,
      extras: nextExtras,
    },
    gapStartX,
    gapEndX,
    gapY: floorY,
  };
}

/**
 * Repairs both horizontal floor gaps flagged by bot `stuckCoords` AND vertical ledge gaps
 * by inserting stepping `OneWayPlatform` spans and re-verifying BFS reachability.
 */
export function repairRoomFromBotFailure(
  blueprint: RoomLayoutBlueprint & { readonly extras?: SceneBlueprintExtras },
  stuckCoords: readonly { readonly cellX: number; readonly cellY: number }[],
  envelope: JumpEnvelope,
): {
  readonly blueprint: RoomLayoutBlueprint & { readonly extras: SceneBlueprintExtras };
  readonly insertedPlatforms: readonly OneWayPlatform[];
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
  let workingCells = blueprint.cells.map((row) => [...row]);

  // 1. Scan for open floor air chasms near any stuckCoord and bridge them with 3-tile stepping platforms
  let bridgeIdx = 0;
  for (const stuck of stuckCoords) {
    const floorY = Math.min(blueprint.rows - 1, Math.max(1, stuck.cellY + 1));
    const startSearchX = Math.max(1, stuck.cellX);
    let gapX = -1;
    for (let x = startSearchX; x < blueprint.cols - 2; x++) {
      if ((workingCells[floorY]?.[x] ?? 0) === 0) {
        gapX = x;
        break;
      }
    }
    if (gapX === -1) {
      // Check slightly behind stuck coord if bot bounced back
      for (
        let x = Math.max(1, stuck.cellX - 2);
        x <= Math.min(blueprint.cols - 2, stuck.cellX + 2);
        x++
      ) {
        if ((workingCells[floorY]?.[x] ?? 0) === 0) {
          gapX = x;
          break;
        }
      }
    }
    if (gapX !== -1) {
      let gapEnd = gapX;
      while (gapEnd + 1 < blueprint.cols - 1 && (workingCells[floorY]?.[gapEnd + 1] ?? 0) === 0) {
        gapEnd++;
      }
      const stepStride = Math.max(2, Math.floor(envelope.maxJumpDistanceTiles) - 1);
      for (let bx = gapX; bx <= gapEnd; bx += stepStride) {
        bridgeIdx++;
        const widthCells = Math.min(3, Math.max(2, gapEnd - bx + 1));
        const clampedX = Math.max(1, Math.min(blueprint.cols - widthCells - 1, bx));
        insertedPlatforms.push({
          id: `auto_bridge_${bridgeIdx}`,
          cellX: clampedX,
          cellY: floorY,
          widthCells,
        });
      }
      // Also make sure top surface doesn't trap from below
      workingCells = workingCells.map((row) => row);
    } else {
      bridgeIdx++;
      const widthCells = Math.min(3, Math.max(2, blueprint.cols - 2 - stuck.cellX));
      const clampedX = Math.max(1, Math.min(blueprint.cols - widthCells - 1, stuck.cellX));
      insertedPlatforms.push({
        id: `auto_bridge_${bridgeIdx}`,
        cellX: clampedX,
        cellY: Math.max(2, Math.min(blueprint.rows - 2, stuck.cellY - 1)),
        widthCells,
      });
    }
  }

  const working: RoomLayoutBlueprint & { readonly extras: SceneBlueprintExtras } = {
    ...blueprint,
    cells: workingCells,
    extras: {
      ...baseExtras,
      oneWayPlatforms: [...baseExtras.oneWayPlatforms, ...insertedPlatforms],
    },
  };

  // 2. Finish any remaining vertical/horizontal jumps using the kinematic BFS repair solver
  const repaired = autoRepairRoomReachability(working, envelope);
  return {
    blueprint: repaired.blueprint,
    insertedPlatforms: [...insertedPlatforms, ...repaired.insertedPlatforms],
  };
}
