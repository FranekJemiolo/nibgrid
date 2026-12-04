import { z } from 'zod';
import { NibgridRepository, type NibgridDatabase } from '../db/database';
import { EntityDefinitionSchema } from '../domain/entitySchema';
import {
  AudioAssetSchema,
  SpriteNodeSchema,
  type ProviderConfig,
  type ProviderKind,
} from '../domain/schemas';
import { estimateInpaintCost } from '../providers/inpaintAdapter';
import { GameDataRegistrySchema } from '../data/gameDataSchemas';
import { ProjectNarrativeBundleSchema } from '../narrative/dialogueSchemas';
import { StoredRoomRecordSchema } from '../processing/roomLayoutCore';
import { WorldGraphSchema } from '../world/worldGraphCore';
import {
  executeVisualStudioToolCall,
  type StudioToolExecutionContext,
} from './studioToolVisualHandlers';
import { executeWorldStudioToolCall } from './studioToolWorldHandlers';

export const STUDIO_TOOL_NAMES = [
  'inpaint_sprite_region',
  'repalette_sprites',
  'update_gdshader_uniforms',
  'add_or_move_socket',
  'recompute_colliders',
  'generate_sfx_cue',
  'patch_room_layout',
  'sync_godot_diff',
  'create_entity_from_prompt',
  'create_or_connect_room',
  'tune_game_balance',
  'author_dialogue_node',
  'run_preflight_autofix',
] as const;

export type StudioToolName = (typeof STUDIO_TOOL_NAMES)[number];

export const InpaintSpriteRegionArgsSchema = z.object({
  targetSlug: z.string().min(1),
  promptDelta: z.string().min(1),
  snapToPalette: z.boolean().optional(),
  maskRegion: z.enum(['center', 'upper', 'lower', 'full']).optional(),
});

export const RepaletteSpritesArgsSchema = z.object({
  targetSlugs: z.array(z.string().min(1)).min(1).max(8),
  outlineTintHex: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .optional(),
  dither: z.boolean().optional(),
});

export const UpdateGdShaderUniformsArgsSchema = z.object({
  targetSlug: z.string().min(1),
  presetId: z.string().min(1).optional(),
  tintHex: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .optional(),
  uniformOverrides: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).optional(),
  gdshaderSource: z.string().min(10).optional(),
});

export const AddOrMoveSocketArgsSchema = z.object({
  targetSlug: z.string().min(1),
  socketName: z
    .string()
    .trim()
    .min(1)
    .max(48)
    .regex(/^[a-z0-9_]+$/),
  normX: z.number().min(0).max(1).optional(),
  normY: z.number().min(0).max(1).optional(),
  baseAngleDeg: z.number().min(-360).max(360).optional(),
});

export const RecomputeCollidersArgsSchema = z.object({
  targetSlug: z.string().min(1),
  kind: z.enum(['convex-hull', 'polygon', 'aabb', 'capsule']).optional(),
  maxVertices: z.number().int().min(3).max(32).optional(),
  addHitbox: z.boolean().optional(),
});

export const GenerateSfxCueArgsSchema = z.object({
  cueName: z.string().trim().min(1).max(64),
  proceduralPreset: z.enum(['attack', 'hit', 'jump', 'pickup', 'footstep']).optional(),
  attachEntitySlug: z.string().optional(),
  clipName: z.string().optional(),
  frameIndex: z.number().int().min(0).max(64).optional(),
});

export const PatchRoomLayoutArgsSchema = z.object({
  roomSlug: z.string().min(1),
  addPlatforms: z
    .array(
      z.object({
        row: z.number().int().min(1).max(31),
        startCol: z.number().int().min(0).max(63),
        endCol: z.number().int().min(0).max(63),
      }),
    )
    .optional(),
  spawnEntities: z
    .array(
      z.object({
        entitySlug: z.string().min(1),
        cellX: z.number().int().min(0).max(63),
        cellY: z.number().int().min(0).max(31),
      }),
    )
    .optional(),
  clearEntitySlug: z.string().optional(),
});

export const SyncGodotDiffArgsSchema = z.object({
  scope: z.enum(['all', 'entities', 'rooms']).default('all'),
});

export const CreateEntityFromPromptArgsSchema = z.object({
  slug: z.string().min(1),
  prompt: z.string().min(1),
  role: z.enum(['hero', 'enemy', 'npc', 'prop']).optional(),
  bodyType: z.enum(['CharacterBody2D', 'StaticBody2D', 'Area2D', 'RigidBody2D']).optional(),
});

export const CreateOrConnectRoomArgsSchema = z.object({
  roomSlug: z.string().min(1),
  prompt: z.string().min(1).optional(),
  connectFromRoomSlug: z.string().min(1).optional(),
  cols: z.number().int().min(12).max(48).optional(),
  rows: z.number().int().min(8).max(24).optional(),
});

export const TuneGameBalanceArgsSchema = z.object({
  enemySlug: z.string().min(1),
  maxHp: z.number().finite().gt(0).optional(),
  attackDamage: z.number().finite().min(0).optional(),
  armor: z.number().finite().min(0).optional(),
  targetTtkSec: z.number().finite().min(1).max(30).optional(),
});

export const AuthorDialogueNodeArgsSchema = z.object({
  nodeId: z.string().min(1),
  speaker: z.string().min(1),
  enText: z.string().min(1),
  plText: z.string().optional(),
  deText: z.string().optional(),
});

export const RunPreflightAutofixArgsSchema = z.object({
  scope: z.enum(['all', 'sprites', 'world', 'data', 'narrative']).default('all'),
});

export const STUDIO_TOOL_SCHEMAS = {
  inpaint_sprite_region: InpaintSpriteRegionArgsSchema,
  repalette_sprites: RepaletteSpritesArgsSchema,
  update_gdshader_uniforms: UpdateGdShaderUniformsArgsSchema,
  add_or_move_socket: AddOrMoveSocketArgsSchema,
  recompute_colliders: RecomputeCollidersArgsSchema,
  generate_sfx_cue: GenerateSfxCueArgsSchema,
  patch_room_layout: PatchRoomLayoutArgsSchema,
  sync_godot_diff: SyncGodotDiffArgsSchema,
  create_entity_from_prompt: CreateEntityFromPromptArgsSchema,
  create_or_connect_room: CreateOrConnectRoomArgsSchema,
  tune_game_balance: TuneGameBalanceArgsSchema,
  author_dialogue_node: AuthorDialogueNodeArgsSchema,
  run_preflight_autofix: RunPreflightAutofixArgsSchema,
} as const;

export const StudioToolCallSchema = z.discriminatedUnion('toolName', [
  z.object({ toolName: z.literal('inpaint_sprite_region'), args: InpaintSpriteRegionArgsSchema }),
  z.object({ toolName: z.literal('repalette_sprites'), args: RepaletteSpritesArgsSchema }),
  z.object({
    toolName: z.literal('update_gdshader_uniforms'),
    args: UpdateGdShaderUniformsArgsSchema,
  }),
  z.object({ toolName: z.literal('add_or_move_socket'), args: AddOrMoveSocketArgsSchema }),
  z.object({ toolName: z.literal('recompute_colliders'), args: RecomputeCollidersArgsSchema }),
  z.object({ toolName: z.literal('generate_sfx_cue'), args: GenerateSfxCueArgsSchema }),
  z.object({ toolName: z.literal('patch_room_layout'), args: PatchRoomLayoutArgsSchema }),
  z.object({ toolName: z.literal('sync_godot_diff'), args: SyncGodotDiffArgsSchema }),
  z.object({
    toolName: z.literal('create_entity_from_prompt'),
    args: CreateEntityFromPromptArgsSchema,
  }),
  z.object({ toolName: z.literal('create_or_connect_room'), args: CreateOrConnectRoomArgsSchema }),
  z.object({ toolName: z.literal('tune_game_balance'), args: TuneGameBalanceArgsSchema }),
  z.object({ toolName: z.literal('author_dialogue_node'), args: AuthorDialogueNodeArgsSchema }),
  z.object({ toolName: z.literal('run_preflight_autofix'), args: RunPreflightAutofixArgsSchema }),
]);
export type StudioToolCall = z.infer<typeof StudioToolCallSchema>;

export const STUDIO_GEMINI_TOOL_DECLARATIONS = [
  {
    name: 'inpaint_sprite_region',
    description:
      'Redraw a localized mask region on a sprite while keeping unmasked pixels byte-identical.',
    parameters: {
      type: 'OBJECT',
      properties: {
        targetSlug: { type: 'STRING' },
        promptDelta: { type: 'STRING' },
        snapToPalette: { type: 'BOOLEAN' },
        maskRegion: { type: 'STRING', enum: ['center', 'upper', 'lower', 'full'] },
      },
      required: ['targetSlug', 'promptDelta'],
    },
  },
  {
    name: 'repalette_sprites',
    description:
      'Deterministically snap sprites to the locked ArtBible OKLab palette or apply an outline tint.',
    parameters: {
      type: 'OBJECT',
      properties: {
        targetSlugs: { type: 'ARRAY', items: { type: 'STRING' } },
        outlineTintHex: { type: 'STRING' },
        dither: { type: 'BOOLEAN' },
      },
      required: ['targetSlugs'],
    },
  },
  {
    name: 'update_gdshader_uniforms',
    description:
      'Update a Godot 4 canvas_item .gdshader source or uniform color/float values on an entity or sprite.',
    parameters: {
      type: 'OBJECT',
      properties: {
        targetSlug: { type: 'STRING' },
        presetId: { type: 'STRING' },
        tintHex: { type: 'STRING' },
        gdshaderSource: { type: 'STRING' },
      },
      required: ['targetSlug'],
    },
  },
  {
    name: 'add_or_move_socket',
    description:
      'Add or reposition a normalized M21 attachment Marker2D socket (hand_r, muzzle, cape_tip, exhaust) on a sprite.',
    parameters: {
      type: 'OBJECT',
      properties: {
        targetSlug: { type: 'STRING' },
        socketName: { type: 'STRING' },
        normX: { type: 'NUMBER' },
        normY: { type: 'NUMBER' },
        baseAngleDeg: { type: 'NUMBER' },
      },
      required: ['targetSlug', 'socketName', 'normX', 'normY'],
    },
  },
  {
    name: 'recompute_colliders',
    description:
      'Rebuild Marching Squares + RDP M16 collision hulls and optional attack hitboxes on a sprite.',
    parameters: {
      type: 'OBJECT',
      properties: {
        targetSlug: { type: 'STRING' },
        kind: { type: 'STRING', enum: ['convex-hull', 'polygon', 'aabb', 'capsule'] },
        maxVertices: { type: 'INTEGER' },
        addHitbox: { type: 'BOOLEAN' },
      },
      required: ['targetSlug'],
    },
  },
  {
    name: 'generate_sfx_cue',
    description:
      'Synthesize a procedural 16-bit WAV SFX cue and optionally bind it to an Entity animation clip frame.',
    parameters: {
      type: 'OBJECT',
      properties: {
        cueName: { type: 'STRING' },
        proceduralPreset: { type: 'STRING', enum: ['attack', 'hit', 'jump', 'pickup', 'footstep'] },
        attachEntitySlug: { type: 'STRING' },
        clipName: { type: 'STRING' },
        frameIndex: { type: 'INTEGER' },
      },
      required: ['cueName', 'proceduralPreset'],
    },
  },
  {
    name: 'patch_room_layout',
    description:
      'Add platforms or entity spawn coordinates to an M35 TileMapLayer room while sanitizing overlaps.',
    parameters: {
      type: 'OBJECT',
      properties: {
        roomSlug: { type: 'STRING' },
      },
      required: ['roomSlug'],
    },
  },
  {
    name: 'sync_godot_diff',
    description:
      'Preview pending Godot 4 res:// file changes requiring explicit user confirmation before disk sync.',
    parameters: {
      type: 'OBJECT',
      properties: {
        scope: { type: 'STRING', enum: ['all', 'entities', 'rooms'] },
      },
      required: ['scope'],
    },
  },
  {
    name: 'create_entity_from_prompt',
    description:
      'Synthesize a complete Godot 4 Entity (sprite, normal map, collider, sockets, shader, SFX, and .gd script) from a prompt.',
    parameters: {
      type: 'OBJECT',
      properties: {
        slug: { type: 'STRING' },
        prompt: { type: 'STRING' },
        role: { type: 'STRING', enum: ['hero', 'enemy', 'npc', 'prop'] },
        bodyType: {
          type: 'STRING',
          enum: ['CharacterBody2D', 'StaticBody2D', 'Area2D', 'RigidBody2D'],
        },
      },
      required: ['slug', 'prompt'],
    },
  },
  {
    name: 'create_or_connect_room',
    description:
      'Create a new M35 TileMapLayer room or connect an existing room into the M45 WorldGraph with bidirectional portals.',
    parameters: {
      type: 'OBJECT',
      properties: {
        roomSlug: { type: 'STRING' },
        prompt: { type: 'STRING' },
        connectFromRoomSlug: { type: 'STRING' },
        cols: { type: 'INTEGER' },
        rows: { type: 'INTEGER' },
      },
      required: ['roomSlug'],
    },
  },
  {
    name: 'tune_game_balance',
    description:
      'Adjust enemy HP/damage/armor or calibrate TTK in GameDataRegistry via seeded combat simulation.',
    parameters: {
      type: 'OBJECT',
      properties: {
        enemySlug: { type: 'STRING' },
        maxHp: { type: 'NUMBER' },
        attackDamage: { type: 'NUMBER' },
        armor: { type: 'NUMBER' },
        targetTtkSec: { type: 'NUMBER' },
      },
      required: ['enemySlug'],
    },
  },
  {
    name: 'author_dialogue_node',
    description:
      'Add or update a localized DialogueNode and auto-append missing Unicode glyphs to the M24 Bitmap Font charset.',
    parameters: {
      type: 'OBJECT',
      properties: {
        nodeId: { type: 'STRING' },
        speaker: { type: 'STRING' },
        enText: { type: 'STRING' },
        plText: { type: 'STRING' },
        deText: { type: 'STRING' },
      },
      required: ['nodeId', 'speaker', 'enText'],
    },
  },
  {
    name: 'run_preflight_autofix',
    description:
      'Run the autonomous M52 Self-Healing QA pass across off-palette sprites, softlocks, combat balance, and font glyphs.',
    parameters: {
      type: 'OBJECT',
      properties: {
        scope: { type: 'STRING', enum: ['all', 'sprites', 'world', 'data', 'narrative'] },
      },
      required: ['scope'],
    },
  },
] as const;

export const StagedAssetPatchSchema = z.discriminatedUnion('patchKind', [
  z.object({
    patchKind: z.literal('sprite-node'),
    spriteNode: SpriteNodeSchema,
  }),
  z.object({
    patchKind: z.literal('entity-def'),
    entity: EntityDefinitionSchema,
  }),
  z.object({
    patchKind: z.literal('audio-asset'),
    audioAsset: AudioAssetSchema,
    updatedEntity: EntityDefinitionSchema.optional(),
  }),
  z.object({
    patchKind: z.literal('room-record'),
    room: StoredRoomRecordSchema,
  }),
  z.object({
    patchKind: z.literal('entity-bundle'),
    spriteNode: SpriteNodeSchema,
    entity: EntityDefinitionSchema,
    audioAsset: AudioAssetSchema.optional(),
  }),
  z.object({
    patchKind: z.literal('world-graph'),
    worldGraph: WorldGraphSchema,
    room: StoredRoomRecordSchema.optional(),
  }),
  z.object({
    patchKind: z.literal('game-data'),
    registry: GameDataRegistrySchema,
  }),
  z.object({
    patchKind: z.literal('narrative-bundle'),
    bundle: ProjectNarrativeBundleSchema,
  }),
  z.object({
    patchKind: z.literal('self-heal-batch'),
    spriteNodes: z.array(SpriteNodeSchema),
    worldGraph: WorldGraphSchema.optional(),
    gameData: GameDataRegistrySchema.optional(),
    narrativeBundle: ProjectNarrativeBundleSchema.optional(),
  }),
  z.object({
    patchKind: z.literal('sync-preview'),
    changedPathCount: z.number().int().nonnegative(),
  }),
]);
export type StagedAssetPatch = z.infer<typeof StagedAssetPatchSchema>;

export const StagedAssetChangeSchema = z.object({
  changeId: z.string().min(1),
  toolName: z.enum(STUDIO_TOOL_NAMES),
  targetId: z.string().min(1),
  targetSlug: z.string().min(1),
  kind: z.enum(['sprite', 'shader', 'audio', 'entity', 'room']),
  summary: z.string().min(1),
  beforeBlobId: z.string().min(1).optional(),
  afterBlobId: z.string().min(1).optional(),
  textDiff: z
    .object({
      before: z.string(),
      after: z.string(),
    })
    .optional(),
  requiresExplicitConfirm: z.boolean().optional(),
  estimatedUsd: z.number().nonnegative(),
  status: z.enum(['pending', 'accepted', 'rejected']),
  patch: StagedAssetPatchSchema,
});
export type StagedAssetChange = z.infer<typeof StagedAssetChangeSchema>;

export function estimateToolCallCostUsd(call: StudioToolCall, providerKind: ProviderKind): number {
  if (call.toolName === 'inpaint_sprite_region') {
    return estimateInpaintCost(providerKind).estimatedUsd;
  }
  return 0;
}

/**
 * Executes a validated `StudioToolCall` into an isolated `StagedAssetChange` buffer.
 * Never mutates `spriteNodes`, `entities`, `audioAssets`, or `rooms` directly—only
 * writes deduplicated temporary output blobs to `blobs` until committed or purged.
 */
export async function executeStagedToolCall(
  database: NibgridDatabase,
  projectId: string,
  call: StudioToolCall,
  providerConfig: ProviderConfig,
  options: { readonly customMask?: Uint8Array } = {},
): Promise<StagedAssetChange[]> {
  const repo = new NibgridRepository(database);
  const project = await repo.getProject(projectId);
  if (!project) {
    throw new Error(`Project "${projectId}" not found.`);
  }

  const [spriteNodes, entities, audioAssets, rooms] = await Promise.all([
    repo.listSpriteNodes(projectId),
    repo.listEntities(projectId),
    repo.listAudioAssets(projectId),
    repo.listRooms(projectId),
  ]);

  const ctx: StudioToolExecutionContext = {
    database,
    repo,
    projectId,
    project,
    spriteNodes,
    entities,
    audioAssets,
    rooms,
    providerConfig,
    estimatedUsd: estimateToolCallCostUsd(call, providerConfig.kind),
    options,
  };

  switch (call.toolName) {
    case 'inpaint_sprite_region':
    case 'repalette_sprites':
    case 'update_gdshader_uniforms':
    case 'add_or_move_socket':
    case 'recompute_colliders':
    case 'generate_sfx_cue':
      return executeVisualStudioToolCall(call, ctx);
    case 'patch_room_layout':
    case 'sync_godot_diff':
    case 'create_entity_from_prompt':
    case 'create_or_connect_room':
    case 'tune_game_balance':
    case 'author_dialogue_node':
    case 'run_preflight_autofix':
      return executeWorldStudioToolCall(call, ctx);
  }
}
