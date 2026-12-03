import {
  sanitizeRoomPlacements,
  sanitizeRoomSlug,
  type RoomCellKind,
  type RoomEntityPlacement,
  type RoomLayoutBlueprint,
  type StoredRoomRecord,
} from './roomLayoutCore';
import {
  autoRepairRoomReachability,
  computePlayerJumpEnvelope,
  draftSceneExtrasForRoom,
  type JumpEnvelope,
} from './sceneReachability';

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildPatternCells(
  cols: number,
  rows: number,
  patternIndex: number,
  rand: () => number,
): RoomCellKind[][] {
  const cells: RoomCellKind[][] = Array.from({ length: rows }, (_, y) =>
    Array.from({ length: cols }, (__, x) =>
      y === 0 || y === rows - 1 || x === 0 || x === cols - 1 ? (1 as const) : (0 as const),
    ),
  );

  const midY = Math.max(4, Math.min(rows - 4, Math.floor(rows * 0.55)));

  if (patternIndex === 0) {
    // Twin symmetric pillars + suspended catwalk row
    const leftCol = 6 + Math.floor(rand() * 3);
    const rightCol = Math.max(leftCol + 6, cols - 7 - Math.floor(rand() * 3));
    const platY = Math.max(4, rows - 5);
    for (let y = rows - 4; y < rows - 1; y++) {
      cells[y]![leftCol] = 1;
      cells[y]![rightCol] = 1;
    }
    for (let x = leftCol + 1; x < rightCol; x++) {
      cells[platY]![x] = 2;
    }
  } else if (patternIndex === 1) {
    // Split chamber with central cover partition & passable doorway
    const dividerCol = 9 + Math.floor(rand() * 5);
    const gapRow = Math.max(4, Math.min(rows - 3, midY + Math.floor(rand() * 3) - 1));
    for (let y = 3; y < rows - 2; y++) {
      if (Math.abs(y - gapRow) > 1) {
        cells[y]![dividerCol] = 1;
      }
    }
    for (let x = Math.max(3, dividerCol - 4); x <= Math.min(cols - 4, dividerCol - 2); x++) {
      cells[rows - 5]![x] = 2;
    }
  } else if (patternIndex === 2) {
    // Staggered ledges across left and right chambers
    const leftX = 4 + Math.floor(rand() * 3);
    const rightX = Math.min(cols - 7, leftX + 8 + Math.floor(rand() * 3));
    const yLeft = rows - 4;
    const yRight = Math.max(4, rows - 6);
    for (let dx = 0; dx < 4; dx++) {
      cells[yLeft]![leftX + dx] = 2;
      cells[yRight]![rightX + dx] = 2;
    }
    const pillarX = Math.min(cols - 4, leftX + 6);
    cells[rows - 2]![pillarX] = 1;
    cells[rows - 3]![pillarX] = 1;
  } else {
    // 4-corner arena cover blocks + elevated bridge
    const offsetX = 5 + Math.floor(rand() * 3);
    const rightBlockX = cols - 1 - offsetX;
    for (const bx of [offsetX, rightBlockX]) {
      cells[4]![bx] = 1;
      cells[5]![bx] = 1;
      cells[rows - 3]![bx] = 1;
    }
    for (let x = offsetX + 2; x <= rightBlockX - 2; x++) {
      cells[rows - 5]![x] = 2;
    }
  }

  return cells;
}

export interface GenerateRogueliteRoomsParams {
  readonly projectId: string;
  readonly seed: number;
  readonly roomCount?: number;
  readonly cols?: number;
  readonly rows?: number;
  readonly tileSizePx?: number;
  readonly availableEntitySlugs?: readonly string[];
  readonly envelope?: JumpEnvelope;
  readonly tileSetNodeId?: string | null;
  readonly tileSetMode?: 'blob47' | 'wang16';
  readonly parallaxNodeId?: string | null;
}

/**
 * Generates deterministic, reachability-verified procedural Roguelite dungeon rooms from `seed`.
 */
export function generateSeededRogueliteRooms(
  params: GenerateRogueliteRoomsParams,
): StoredRoomRecord[] {
  const safeSeed = Math.trunc(Number.isFinite(params.seed) ? params.seed : 42);
  const roomCount = Math.max(3, Math.min(8, Math.round(params.roomCount ?? 3)));
  const cols = Math.max(16, Math.min(36, Math.round(params.cols ?? 24)));
  const rows = Math.max(10, Math.min(20, Math.round(params.rows ?? 14)));
  const tileSizePx = Math.max(16, Math.min(64, Math.round(params.tileSizePx ?? 32)));
  const rand = createMulberry32(safeSeed);
  const envelope =
    params.envelope ??
    computePlayerJumpEnvelope({
      moveSpeedPx: 140,
      jumpVelocityPx: -310,
      gravityPx: 980,
      tileSizePx,
      hasDoubleJump: true,
      hasDash: true,
    });

  const normalizedEntitySlugs = (params.availableEntitySlugs ?? []).map((s) => sanitizeRoomSlug(s));
  const heroSlug =
    normalizedEntitySlugs.find((s) => s.includes('hero') || s.includes('player')) ?? null;
  const nonPlayerSlugs = normalizedEntitySlugs.filter(
    (s) => !s.includes('player') && !s.includes('hero'),
  );
  const enemyPool = nonPlayerSlugs.length > 0 ? nonPlayerSlugs : ['security_drone', 'riot_bot'];

  const basePatternOffset = Math.floor(rand() * 4);
  const records: StoredRoomRecord[] = [];

  for (let i = 0; i < roomCount; i++) {
    const patternIndex = (basePatternOffset + i) % 4;
    const cells = buildPatternCells(cols, rows, patternIndex, rand);
    const spawnCellX = 2 + Math.floor(rand() * 2);
    const spawnCellY = rows - 2;
    // Keep spawn cell clear
    cells[spawnCellY]![spawnCellX] = 0;
    cells[rows - 1]![spawnCellX] = 1;

    const slug = sanitizeRoomSlug(`roguelite_s${Math.abs(safeSeed)}_room_${i + 1}`);
    const entities: RoomEntityPlacement[] = [];
    if (i === 0 && heroSlug) {
      entities.push({
        id: `${slug}_${heroSlug}_spawn`,
        entitySlug: heroSlug,
        cellX: spawnCellX,
        cellY: spawnCellY,
        facing: 'right',
      });
    }
    const enemyCount = 1 + (Math.floor(rand() * 2) % 2);
    for (let e = 0; e < enemyCount; e++) {
      const entitySlug = enemyPool[(i + e) % enemyPool.length] ?? 'security_drone';
      const ex = Math.max(
        6,
        Math.min(cols - 3, Math.floor(cols * (0.45 + e * 0.22 + rand() * 0.08))),
      );
      const ey = rows - 2;
      entities.push({
        id: `${slug}_${entitySlug}_${e + 1}`,
        entitySlug,
        cellX: ex,
        cellY: ey,
        patrolSpanCells: 3,
        facing: e % 2 === 0 ? 'left' : 'right',
      });
    }

    const baseBlueprint: RoomLayoutBlueprint = sanitizeRoomPlacements({
      slug,
      displayName: `Dungeon Vault ${i + 1} (Seed ${safeSeed})`,
      prompt: `Seeded roguelite chamber #${i + 1} (seed ${safeSeed})`,
      cols,
      rows,
      tileSizePx,
      cells,
      playerSpawn: { cellX: spawnCellX, cellY: spawnCellY },
      entities,
    });

    const extras = draftSceneExtrasForRoom(baseBlueprint, {
      isStartRoom: i === 0,
      isBossRoom: i === roomCount - 1,
    });
    const repaired = autoRepairRoomReachability({ ...baseBlueprint, extras }, envelope);

    records.push({
      id: `room_rogue_${Math.abs(safeSeed)}_${i + 1}`,
      projectId: params.projectId,
      slug,
      tileSetNodeId: params.tileSetNodeId ?? null,
      tileSetMode: params.tileSetMode ?? 'blob47',
      parallaxNodeId: params.parallaxNodeId ?? null,
      blueprint: repaired.blueprint,
      updatedAt: 1700000000000 + i,
    });
  }

  return records;
}

function fnv1aHex(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Computes a deterministic structural hash for a set of generated Roguelite room records.
 */
export function computeRogueliteLayoutHash(rooms: readonly StoredRoomRecord[]): string {
  const payload = rooms.map((r) => ({
    slug: r.slug,
    cols: r.blueprint.cols,
    rows: r.blueprint.rows,
    spawn: r.blueprint.playerSpawn,
    cells: r.blueprint.cells,
    entities: r.blueprint.entities.map((e) => ({
      entitySlug: e.entitySlug,
      cellX: e.cellX,
      cellY: e.cellY,
    })),
    extras: r.blueprint.extras ?? null,
  }));
  return fnv1aHex(JSON.stringify(payload));
}
