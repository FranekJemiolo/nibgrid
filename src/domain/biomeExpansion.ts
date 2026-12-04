import { z } from 'zod';
import {
  StoredRoomRecordSchema,
  type RoomCellKind,
  type StoredRoomRecord,
} from '../processing/roomLayoutCore';
import { auditRoomReachability, computePlayerJumpEnvelope } from '../processing/sceneReachability';
import {
  WorldGraphSchema,
  auditWorldReachability,
  type WorldGraph,
  type WorldPortalEdge,
  type WorldRoomNode,
} from '../world/worldGraphCore';
import type { GameKitTemplateId } from '../export/godotGameKitExporter';

export const WeatherKindSchema = z.enum(['none', 'rain', 'spores', 'embers', 'snow']);
export type WeatherKind = z.infer<typeof WeatherKindSchema>;

export const BiomeThemeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  slug: z.string().min(1),
  weather: WeatherKindSchema,
  weatherIntensity: z.number().min(0).max(1),
  paletteHex: z
    .array(z.string().regex(/^#[0-9A-F]{6}$/))
    .min(4)
    .max(8),
  ambientLightColor: z.string().regex(/^#[0-9A-F]{6}$/),
  torchCountPerRoom: z.number().int().min(0).max(8),
  description: z.string().min(1),
});
export type BiomeTheme = z.infer<typeof BiomeThemeSchema>;

export const LootDropEntrySchema = z.object({
  itemId: z.string().min(1),
  displayName: z.string().min(1),
  weight: z.number().positive(),
  minQty: z.number().int().min(1),
  maxQty: z.number().int().min(1),
  dropSource: z.enum(['crate', 'enemy', 'boss']),
});
export type LootDropEntry = z.infer<typeof LootDropEntrySchema>;

export const LootTableSchema = z.object({
  version: z.literal('1.0'),
  entries: z.array(LootDropEntrySchema).min(1),
});
export type LootTable = z.infer<typeof LootTableSchema>;

export const BiomeRoomAssignmentSchema = z.object({
  roomSlug: z.string().min(1),
  displayName: z.string().min(1),
  biomeId: z.string().min(1),
  difficultyTier: z.number().int().min(1).max(5),
  crateCount: z.number().int().min(0).max(16),
  torchPositions: z.array(
    z.object({
      cellX: z.number().int().nonnegative(),
      cellY: z.number().int().nonnegative(),
    }),
  ),
  enemySlugs: z.array(z.string().min(1)),
  isBossArena: z.boolean(),
});
export type BiomeRoomAssignment = z.infer<typeof BiomeRoomAssignmentSchema>;

export const CampaignExpansionSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  title: z.string().min(1),
  seed: z.number().int().nonnegative(),
  biomes: z.array(BiomeThemeSchema).min(3),
  rooms: z.array(BiomeRoomAssignmentSchema).min(6),
  lootTable: LootTableSchema,
  updatedAt: z.string().min(1),
});
export type CampaignExpansion = z.infer<typeof CampaignExpansionSchema>;

export interface GeneratedMultiBiomeBundle {
  readonly expansion: CampaignExpansion;
  readonly rooms: readonly StoredRoomRecord[];
  readonly worldGraph: WorldGraph;
}

const DEFAULT_BIOMES: readonly BiomeTheme[] = [
  {
    id: 'biome-sunken-courtyard',
    name: 'Sunken Courtyard',
    slug: 'sunken_courtyard',
    weather: 'rain',
    weatherIntensity: 0.7,
    paletteHex: ['#131B2E', '#263C5A', '#446E8C', '#7CB5B8', '#DCECEB', '#E5A93C'],
    ambientLightColor: '#8FBCD4',
    torchCountPerRoom: 2,
    description:
      'Flooded obsidian battlements lashed by steady coastal rain and flickering oil braziers.',
  },
  {
    id: 'biome-bioluminescent-grotto',
    name: 'Bioluminescent Grotto',
    slug: 'bioluminescent_grotto',
    weather: 'spores',
    weatherIntensity: 0.8,
    paletteHex: ['#101E26', '#1B4347', '#2D7D6E', '#57D9A3', '#C8FCE3', '#F48FB1'],
    ambientLightColor: '#5EEAD4',
    torchCountPerRoom: 3,
    description:
      'Subterranean cavern illuminated by drifting cyan fungal spores and moss-clad stone.',
  },
  {
    id: 'biome-clockwork-spire',
    name: 'Clockwork Spire',
    slug: 'clockwork_spire',
    weather: 'embers',
    weatherIntensity: 0.85,
    paletteHex: ['#1A131A', '#4A252D', '#8C3B32', '#D97236', '#F4C44E', '#FFF3D1'],
    ambientLightColor: '#FDBA74',
    torchCountPerRoom: 4,
    description:
      'Molten brass belltower bathed in rising forge embers leading to the Citadel Throne.',
  },
];

const DEFAULT_LOOT_TABLE: LootTable = {
  version: '1.0',
  entries: [
    {
      itemId: 'healing_dewdrop',
      displayName: 'Healing Dewdrop',
      weight: 45,
      minQty: 1,
      maxQty: 2,
      dropSource: 'crate',
    },
    {
      itemId: 'relic_coin',
      displayName: 'Tarnished Relic Coin',
      weight: 55,
      minQty: 2,
      maxQty: 6,
      dropSource: 'crate',
    },
    {
      itemId: 'grotto_spore_vial',
      displayName: 'Bioluminescent Spore Vial',
      weight: 40,
      minQty: 1,
      maxQty: 1,
      dropSource: 'enemy',
    },
    {
      itemId: 'spire_brass_cog',
      displayName: 'Tempered Brass Cog',
      weight: 35,
      minQty: 1,
      maxQty: 2,
      dropSource: 'enemy',
    },
    {
      itemId: 'sovereign_crest',
      displayName: 'Sovereign Crown Crest',
      weight: 100,
      minQty: 1,
      maxQty: 1,
      dropSource: 'boss',
    },
  ],
};

function buildBiomeRoomBlueprint(opts: {
  readonly slug: string;
  readonly displayName: string;
  readonly biome: BiomeTheme;
  readonly difficultyTier: number;
  readonly isBossArena: boolean;
  readonly enemySlugs: readonly string[];
  readonly crateCount: number;
}): ReturnType<typeof StoredRoomRecordSchema.parse>['blueprint'] {
  const cols = 24;
  const rows = 14;
  const cells: RoomCellKind[][] = Array.from({ length: rows }, (_, y) =>
    Array.from({ length: cols }, (_, x) => {
      if (y === 0 || y === rows - 1 || x === 0 || x === cols - 1) return 1;
      if (y >= rows - 2) return 1;
      return 0;
    }),
  );

  // Add navigable one-way ledges tuned within standard jump height (3 tiles step)
  const ledges = opts.isBossArena
    ? [
        { y: 9, startX: 4, endX: 8 },
        { y: 9, startX: 15, endX: 19 },
      ]
    : [
        { y: 9, startX: 5, endX: 9 },
        { y: 7, startX: 10, endX: 14 },
        { y: 9, startX: 15, endX: 19 },
      ];
  for (const ledge of ledges) {
    for (let x = ledge.startX; x <= ledge.endX; x += 1) {
      cells[ledge.y]![x] = 2;
    }
  }

  const entities = opts.enemySlugs.map((enemySlug, idx) => ({
    id: `m90_${opts.slug}_ent_${idx + 1}`,
    entitySlug: enemySlug,
    cellX: opts.isBossArena ? 17 : Math.min(20, 9 + idx * 5),
    cellY: rows - 3,
    patrolSpanCells: opts.isBossArena ? 4 : 3,
    facing: 'left' as const,
  }));

  return {
    slug: opts.slug,
    displayName: opts.displayName,
    prompt: `${opts.biome.name} (${opts.biome.weather} weather, ${opts.crateCount} breakable crates): ${opts.biome.description}`,
    cols,
    rows,
    tileSizePx: 16,
    cells,
    playerSpawn: { cellX: 2, cellY: rows - 3 },
    entities,
    extras: {
      oneWayPlatforms: ledges.map((l, idx) => ({
        id: `ledge_${opts.slug}_${idx + 1}`,
        cellX: l.startX,
        cellY: l.y,
        widthCells: l.endX - l.startX + 1,
      })),
      hazards: [],
      movingPlatforms: [],
      mechanisms: [],
      lightingZones: [
        {
          id: `torch_${opts.slug}_1`,
          cellX: 5,
          cellY: 8,
          radiusPx: 72,
          colorHex: opts.biome.ambientLightColor,
          energy: 0.9,
        },
      ],
    },
    notes: `${opts.biome.name} · ${opts.biome.weather} · ${opts.crateCount} crates`,
  };
}

/**
 * Deterministically builds a 3-biome, 6-room interconnected campaign expansion with
 * per-biome weather (`rain`, `spores`, `embers`), torch coordinates, breakable crate
 * placements, and Zod-validated loot drops, verifying reachability end-to-end.
 */
export function generateMultiBiomeCampaign(opts: {
  readonly projectId: string;
  readonly title?: string;
  readonly seed?: number;
  readonly templateId?: GameKitTemplateId;
}): GeneratedMultiBiomeBundle {
  const seed = Math.max(1, Math.trunc(opts.seed ?? 90));
  const nowIso = new Date().toISOString();
  const roomSpecs: readonly {
    slug: string;
    displayName: string;
    biomeIdx: 0 | 1 | 2;
    difficultyTier: number;
    crateCount: number;
    enemySlugs: readonly string[];
    isBossArena: boolean;
    gridPos: { x: number; y: number };
    grantsFlags: readonly string[];
    gateFlags: readonly string[];
  }[] = [
    {
      slug: 'courtyard_gate',
      displayName: 'Courtyard Gate',
      biomeIdx: 0,
      difficultyTier: 1,
      crateCount: 3,
      enemySlugs: ['sentry_patrol'],
      isBossArena: false,
      gridPos: { x: 0, y: 0 },
      grantsFlags: [],
      gateFlags: [],
    },
    {
      slug: 'rainy_cloister',
      displayName: 'Rainy Cloister',
      biomeIdx: 0,
      difficultyTier: 2,
      crateCount: 4,
      enemySlugs: ['sentry_patrol'],
      isBossArena: false,
      gridPos: { x: 1, y: 0 },
      grantsFlags: ['courtyard_key'],
      gateFlags: [],
    },
    {
      slug: 'mushroom_bridge',
      displayName: 'Mushroom Bridge',
      biomeIdx: 1,
      difficultyTier: 2,
      crateCount: 3,
      enemySlugs: ['spore_lurker'],
      isBossArena: false,
      gridPos: { x: 2, y: 0 },
      grantsFlags: [],
      gateFlags: ['courtyard_key'],
    },
    {
      slug: 'spore_sanctum',
      displayName: 'Spore Sanctum',
      biomeIdx: 1,
      difficultyTier: 3,
      crateCount: 5,
      enemySlugs: ['spore_lurker'],
      isBossArena: false,
      gridPos: { x: 2, y: 1 },
      grantsFlags: ['grotto_sigil'],
      gateFlags: [],
    },
    {
      slug: 'gear_ascension',
      displayName: 'Gear Ascension',
      biomeIdx: 2,
      difficultyTier: 4,
      crateCount: 4,
      enemySlugs: ['clockwork_knight'],
      isBossArena: false,
      gridPos: { x: 3, y: 1 },
      grantsFlags: [],
      gateFlags: ['grotto_sigil'],
    },
    {
      slug: 'spire_throne',
      displayName: 'Spire Throne',
      biomeIdx: 2,
      difficultyTier: 5,
      crateCount: 2,
      enemySlugs: ['overseer_boss'],
      isBossArena: true,
      gridPos: { x: 3, y: 0 },
      grantsFlags: ['campaign_victory'],
      gateFlags: [],
    },
  ];

  const assignments: BiomeRoomAssignment[] = [];
  const storedRooms: StoredRoomRecord[] = [];
  const graphNodes: WorldRoomNode[] = [];
  const graphEdges: WorldPortalEdge[] = [];

  const jumpEnvelope = computePlayerJumpEnvelope({
    moveSpeedPx: 145,
    jumpVelocityPx: 330,
    gravityPx: 980,
    tileSizePx: 16,
    hasDoubleJump: true,
  });

  for (let i = 0; i < roomSpecs.length; i += 1) {
    const spec = roomSpecs[i]!;
    const biome = DEFAULT_BIOMES[spec.biomeIdx]!;
    const roomId = `m90-room-${opts.projectId}-${spec.slug}`;
    const blueprint = buildBiomeRoomBlueprint({
      slug: spec.slug,
      displayName: spec.displayName,
      biome,
      difficultyTier: spec.difficultyTier,
      isBossArena: spec.isBossArena,
      enemySlugs: spec.enemySlugs,
      crateCount: spec.crateCount,
    });
    const roomAudit = auditRoomReachability(blueprint, jumpEnvelope);
    if (!roomAudit.ok) {
      throw new Error(`Room ${spec.slug} failed reachability: ${roomAudit.issues.join('; ')}`);
    }

    storedRooms.push(
      StoredRoomRecordSchema.parse({
        id: roomId,
        projectId: opts.projectId,
        slug: spec.slug,
        tileSetNodeId: null,
        tileSetMode: 'blob47',
        blueprint,
        updatedAt: Date.now() + i,
      }),
    );

    const torchPositions = Array.from({ length: biome.torchCountPerRoom }, (_, tIdx) => ({
      cellX: 4 + tIdx * 5,
      cellY: 8,
    }));

    assignments.push({
      roomSlug: spec.slug,
      displayName: spec.displayName,
      biomeId: biome.id,
      difficultyTier: spec.difficultyTier,
      crateCount: spec.crateCount,
      torchPositions,
      enemySlugs: [...spec.enemySlugs],
      isBossArena: spec.isBossArena,
    });

    graphNodes.push({
      roomId,
      label: spec.displayName,
      worldGridPos: spec.gridPos,
      isStart: i === 0,
      isGoal: i === roomSpecs.length - 1,
      grantsFlags: [...spec.grantsFlags],
    });

    if (i > 0) {
      const prevRoomId = `m90-room-${opts.projectId}-${roomSpecs[i - 1]!.slug}`;
      graphEdges.push({
        id: `m90-portal-${i}`,
        fromRoomId: prevRoomId,
        fromDoorId: `door_${i - 1}_to_${i}`,
        toRoomId: roomId,
        toSpawnId: `spawn_${i}_from_${i - 1}`,
        bidirectional: true,
        requiredFlags: [...spec.gateFlags],
      });
    }
  }

  const worldGraph = WorldGraphSchema.parse({
    id: `world-${opts.projectId}`,
    projectId: opts.projectId,
    name: opts.title?.trim() || 'Multi-Biome Campaign',
    rooms: graphNodes,
    edges: graphEdges,
    updatedAt: Date.now(),
  });

  const audit = auditWorldReachability(worldGraph);
  if (!audit.ok) {
    throw new Error(
      `Generated M90 multi-biome campaign failed reachability audit: unreachable=${audit.unreachableRoomIds.join(',')}`,
    );
  }

  const expansion = CampaignExpansionSchema.parse({
    id: `campaign-${opts.projectId}-${seed}`,
    projectId: opts.projectId,
    title: opts.title?.trim() || 'Flooded Citadel Campaign',
    seed,
    biomes: [...DEFAULT_BIOMES],
    rooms: assignments,
    lootTable: DEFAULT_LOOT_TABLE,
    updatedAt: nowIso,
  });

  return { expansion, rooms: storedRooms, worldGraph };
}
