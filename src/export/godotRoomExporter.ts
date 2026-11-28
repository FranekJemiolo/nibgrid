import { strToU8, zipSync } from 'fflate';
import type { VirtualSyncFile } from './godotPrefabAssembler';
import { AssetRecipeSchema, type AssetRecipe } from './recipeBuilder';
import {
  encodeGodotTileMapData,
  resolveRoomAutoTileCells,
  sanitizeRoomSlug,
  type RoomLayoutBlueprint,
  type RoomTileSetMode,
} from '../processing/roomLayoutCore';

export interface RoomDialogueNpcConfig {
  readonly scriptResPath: string;
  readonly entryNodeId: string;
  readonly displayTitle?: string;
  readonly cellX?: number;
  readonly cellY?: number;
}

export interface ExportGodotRoomTscnParams {
  readonly blueprint: RoomLayoutBlueprint;
  readonly tileSetMode: RoomTileSetMode;
  readonly tileSetResPath?: string;
  readonly parallaxResPath?: string;
  readonly entityResPaths?: Readonly<Record<string, string>>;
  readonly entityStatResPaths?: Readonly<Record<string, string>>;
  readonly dialogueNpc?: RoomDialogueNpcConfig;
  readonly isPixelArt?: boolean;
  readonly portalNodesSnippet?: string;
}

function escapeGodotString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function toPascalCase(raw: string, fallback: string): string {
  const parts = raw
    .split(/[^a-zA-Z0-9]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return fallback;
  const joined = parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('');
  return /^[0-9]/.test(joined) ? `Room${joined}` : joined;
}

function roundTo(value: number, decimals = 2): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Number(value.toFixed(decimals));
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Generates a valid Godot 4.3+ `.tscn` level scene combining a `TileMapLayer` (`tile_map_data`),
 * optional M23 `Parallax2D` background instance, `PlayerSpawn` `Marker2D`, clamped `Camera2D`,
 * and instanced M25 Entity `.tscn` prefabs.
 */
export function exportGodotRoomTscn(params: ExportGodotRoomTscnParams): string {
  const { blueprint, tileSetMode } = params;
  const isPixelArt = params.isPixelArt ?? true;
  const slug = sanitizeRoomSlug(blueprint.slug || blueprint.displayName);
  const rootName = toPascalCase(slug, 'NibgridRoom');
  const tileSize = blueprint.tileSizePx;

  const extLines: string[] = [];
  let nextExtCounter = 1;

  let tileSetExtId: string | null = null;
  if (params.tileSetResPath?.trim()) {
    tileSetExtId = `${nextExtCounter++}_tileset`;
    extLines.push(
      `[ext_resource type="TileSet" path="${escapeGodotString(params.tileSetResPath.trim())}" id="${tileSetExtId}"]`,
    );
  }

  let parallaxExtId: string | null = null;
  if (params.parallaxResPath?.trim()) {
    parallaxExtId = `${nextExtCounter++}_parallax`;
    extLines.push(
      `[ext_resource type="PackedScene" path="${escapeGodotString(params.parallaxResPath.trim())}" id="${parallaxExtId}"]`,
    );
  }

  const entityExtIdBySlug = new Map<string, string>();
  const entityStatExtIdBySlug = new Map<string, string>();
  for (const placement of blueprint.entities) {
    const entSlug = sanitizeRoomSlug(placement.entitySlug);
    if (!entityExtIdBySlug.has(entSlug)) {
      const extId = `${nextExtCounter++}_entity_${entSlug}`;
      const resolvedPath =
        params.entityResPaths?.[entSlug]?.trim() || `res://entities/${entSlug}/${entSlug}.tscn`;
      entityExtIdBySlug.set(entSlug, extId);
      extLines.push(
        `[ext_resource type="PackedScene" path="${escapeGodotString(resolvedPath)}" id="${extId}"]`,
      );
    }
    const statPath = params.entityStatResPaths?.[entSlug]?.trim();
    if (statPath && !entityStatExtIdBySlug.has(entSlug)) {
      const statExtId = `${nextExtCounter++}_stat_${entSlug}`;
      entityStatExtIdBySlug.set(entSlug, statExtId);
      extLines.push(
        `[ext_resource type="Resource" path="${escapeGodotString(statPath)}" id="${statExtId}"]`,
      );
    }
  }

  let npcScriptExtId: string | null = null;
  const subLines: string[] = [];
  let subResourceCount = 0;
  if (params.dialogueNpc?.scriptResPath.trim()) {
    npcScriptExtId = `${nextExtCounter++}_npc_ctrl`;
    extLines.push(
      `[ext_resource type="Script" path="${escapeGodotString(params.dialogueNpc.scriptResPath.trim())}" id="${npcScriptExtId}"]`,
    );
    subLines.push(
      '[sub_resource type="RectangleShape2D" id="NpcBodyShape_1"]',
      'size = Vector2(18.0, 24.0)',
    );
    subResourceCount += 1;
  }

  const extras = blueprint.extras;
  const hasOneWay = (extras?.oneWayPlatforms.length ?? 0) > 0;
  const hasHazards = (extras?.hazards.length ?? 0) > 0;
  const hasMoving = (extras?.movingPlatforms.length ?? 0) > 0;
  const hasMechanisms = (extras?.mechanisms.length ?? 0) > 0;
  const hasLighting = (extras?.lightingZones.length ?? 0) > 0;

  let mechScriptExtId: string | null = null;
  if (hasHazards || hasMechanisms) {
    mechScriptExtId = `${nextExtCounter++}_mech_ctrl`;
    extLines.push(
      `[ext_resource type="Script" path="res://scripts/interactables/SceneMechanism.gd" id="${mechScriptExtId}"]`,
    );
    subLines.push(
      '[sub_resource type="RectangleShape2D" id="MechShape_1"]',
      `size = Vector2(${tileSize}.0, ${tileSize}.0)`,
    );
    subResourceCount += 1;
  }
  if (hasOneWay) {
    subLines.push(
      '[sub_resource type="RectangleShape2D" id="OneWayShape_1"]',
      `size = Vector2(${tileSize * 2}.0, 6.0)`,
    );
    subResourceCount += 1;
  }
  if (hasMoving) {
    subLines.push(
      '[sub_resource type="RectangleShape2D" id="MovingPlatShape_1"]',
      `size = Vector2(${tileSize * 3}.0, 8.0)`,
    );
    subResourceCount += 1;
  }

  const loadSteps = extLines.length + subResourceCount + 1;
  const resolvedCells = resolveRoomAutoTileCells(blueprint, tileSetMode);
  const packedBytes = encodeGodotTileMapData(resolvedCells);
  const packedByteStr = Array.from(packedBytes).join(', ');

  const lines: string[] = [`[gd_scene load_steps=${loadSteps} format=3]`];
  if (extLines.length > 0) {
    lines.push('', ...extLines);
  }
  if (subLines.length > 0) {
    lines.push('', ...subLines);
  }

  lines.push('', `[node name="${rootName}" type="Node2D"]`);

  if (parallaxExtId) {
    lines.push('', `[node name="Background" parent="." instance=ExtResource("${parallaxExtId}")]`);
  }

  const terrainBlock = [
    '',
    '[node name="Terrain" type="TileMapLayer" parent="."]',
    `tile_map_data = PackedByteArray(${packedByteStr})`,
  ];
  if (tileSetExtId) {
    terrainBlock.push(`tile_set = ExtResource("${tileSetExtId}")`);
  }
  if (isPixelArt) {
    terrainBlock.push('texture_filter = 1');
  }
  lines.push(...terrainBlock);

  const spawnX = roundTo((blueprint.playerSpawn.cellX + 0.5) * tileSize);
  const spawnY = roundTo((blueprint.playerSpawn.cellY + 0.5) * tileSize);
  lines.push(
    '',
    '[node name="PlayerSpawn" type="Marker2D" parent="."]',
    `position = Vector2(${spawnX}, ${spawnY})`,
  );

  lines.push(
    '',
    '[node name="Camera2D" type="Camera2D" parent="."]',
    'limit_left = 0',
    'limit_top = 0',
    `limit_right = ${blueprint.cols * tileSize}`,
    `limit_bottom = ${blueprint.rows * tileSize}`,
  );

  lines.push('', '[node name="Entities" type="Node2D" parent="."]');
  blueprint.entities.forEach((placement, idx) => {
    const entSlug = sanitizeRoomSlug(placement.entitySlug);
    const extId = entityExtIdBySlug.get(entSlug);
    if (!extId) return;
    const nodeName = `${toPascalCase(entSlug, 'Entity')}_${idx + 1}`;
    const posX = roundTo((placement.cellX + 0.5) * tileSize);
    const posY = roundTo((placement.cellY + 0.5) * tileSize);
    lines.push(
      '',
      `[node name="${nodeName}" parent="Entities" instance=ExtResource("${extId}")]`,
      `position = Vector2(${posX}, ${posY})`,
    );
    const statExtId = entityStatExtIdBySlug.get(entSlug);
    if (statExtId) {
      lines.push(`stat_resource = ExtResource("${statExtId}")`);
    }
    if (placement.facing === 'left') {
      lines.push('scale = Vector2(-1, 1)');
    }
  });

  if (npcScriptExtId && params.dialogueNpc) {
    const npcCellX =
      params.dialogueNpc.cellX ??
      Math.max(1, Math.min(blueprint.cols - 2, blueprint.playerSpawn.cellX + 2));
    const npcCellY = params.dialogueNpc.cellY ?? blueprint.playerSpawn.cellY;
    const npcX = roundTo((npcCellX + 0.5) * tileSize);
    const npcY = roundTo((npcCellY + 0.5) * tileSize);
    const safeTitle = escapeGodotString(params.dialogueNpc.displayTitle?.trim() || 'Comms Officer');
    const safeEntry = escapeGodotString(params.dialogueNpc.entryNodeId.trim());
    lines.push(
      '',
      '[node name="DialogueNpc" type="CharacterBody2D" parent="Entities"]',
      `script = ExtResource("${npcScriptExtId}")`,
      `position = Vector2(${npcX}, ${npcY})`,
      `display_title = "${safeTitle}"`,
      `dialogue_entry_id = "${safeEntry}"`,
      '',
      '[node name="NpcShape" type="CollisionShape2D" parent="Entities/DialogueNpc"]',
      'shape = SubResource("NpcBodyShape_1")',
    );
  }

  if (params.portalNodesSnippet?.trim()) {
    lines.push('', params.portalNodesSnippet.trimEnd());
  }

  if (hasOneWay && extras) {
    lines.push('', '[node name="OneWayPlatforms" type="Node2D" parent="."]');
    extras.oneWayPlatforms.forEach((plat, idx) => {
      const nodeName = toPascalCase(plat.id, `OneWayPlatform_${idx + 1}`);
      const posX = roundTo((plat.cellX + plat.widthCells * 0.5) * tileSize);
      const posY = roundTo(plat.cellY * tileSize + 3);
      lines.push(
        '',
        `[node name="${nodeName}" type="StaticBody2D" parent="OneWayPlatforms"]`,
        `position = Vector2(${posX}, ${posY})`,
        '',
        `[node name="${nodeName}Shape" type="CollisionShape2D" parent="OneWayPlatforms/${nodeName}"]`,
        'shape = SubResource("OneWayShape_1")',
        'one_way_collision = true',
      );
    });
  }

  if (hasMoving && extras) {
    lines.push('', '[node name="MovingPlatforms" type="Node2D" parent="."]');
    extras.movingPlatforms.forEach((mov, idx) => {
      const nodeName = toPascalCase(mov.id, `MovingPlatform_${idx + 1}`);
      const posX = roundTo((mov.startCellX + mov.widthCells * 0.5) * tileSize);
      const posY = roundTo(mov.startCellY * tileSize + 4);
      const endX = roundTo((mov.endCellX + mov.widthCells * 0.5) * tileSize);
      const endY = roundTo(mov.endCellY * tileSize + 4);
      lines.push(
        '',
        `[node name="${nodeName}" type="AnimatableBody2D" parent="MovingPlatforms"]`,
        `position = Vector2(${posX}, ${posY})`,
        `metadata/end_pos = Vector2(${endX}, ${endY})`,
        `metadata/speed_px = ${roundTo(mov.speedPx, 1)}`,
        '',
        `[node name="${nodeName}Shape" type="CollisionShape2D" parent="MovingPlatforms/${nodeName}"]`,
        'shape = SubResource("MovingPlatShape_1")',
      );
    });
  }

  if ((hasHazards || hasMechanisms) && mechScriptExtId && extras) {
    lines.push('', '[node name="Mechanisms" type="Node2D" parent="."]');
    extras.hazards.forEach((haz, idx) => {
      const nodeName = toPascalCase(haz.id, `Hazard_${idx + 1}`);
      const posX = roundTo((haz.cellX + haz.widthCells * 0.5) * tileSize);
      const posY = roundTo((haz.cellY + 0.5) * tileSize);
      lines.push(
        '',
        `[node name="${nodeName}" type="Area2D" parent="Mechanisms"]`,
        `script = ExtResource("${mechScriptExtId}")`,
        `position = Vector2(${posX}, ${posY})`,
        'mechanism_kind = "hazard"',
        `damage_amount = ${roundTo(haz.damage, 1)}`,
        'one_shot = false',
        '',
        `[node name="${nodeName}Shape" type="CollisionShape2D" parent="Mechanisms/${nodeName}"]`,
        'shape = SubResource("MechShape_1")',
      );
    });
    extras.mechanisms.forEach((mech, idx) => {
      const nodeName = toPascalCase(mech.id, `Mechanism_${idx + 1}`);
      const posX = roundTo((mech.cellX + 0.5) * tileSize);
      const posY = roundTo((mech.cellY + 0.5) * tileSize);
      lines.push(
        '',
        `[node name="${nodeName}" type="Area2D" parent="Mechanisms"]`,
        `script = ExtResource("${mechScriptExtId}")`,
        `position = Vector2(${posX}, ${posY})`,
        `mechanism_kind = "${escapeGodotString(mech.kind)}"`,
        ...(mech.targetFlag ? [`target_flag = "${escapeGodotString(mech.targetFlag)}"`] : []),
        ...(mech.itemId ? [`item_id = "${escapeGodotString(mech.itemId)}"`] : []),
        ...(mech.questId ? [`quest_id = "${escapeGodotString(mech.questId)}"`] : []),
        ...(mech.cutsceneId ? [`cutscene_id = "${escapeGodotString(mech.cutsceneId)}"`] : []),
        '',
        `[node name="${nodeName}Shape" type="CollisionShape2D" parent="Mechanisms/${nodeName}"]`,
        'shape = SubResource("MechShape_1")',
      );
    });
  }

  if (hasLighting && extras) {
    lines.push('', '[node name="LightingZones" type="Node2D" parent="."]');
    extras.lightingZones.forEach((lz, idx) => {
      const nodeName = toPascalCase(lz.id, `LightZone_${idx + 1}`);
      const posX = roundTo((lz.cellX + 0.5) * tileSize);
      const posY = roundTo((lz.cellY + 0.5) * tileSize);
      lines.push(
        '',
        `[node name="${nodeName}" type="Node2D" parent="LightingZones"]`,
        `position = Vector2(${posX}, ${posY})`,
        `metadata/color_hex = "${escapeGodotString(lz.colorHex)}"`,
        `metadata/radius_px = ${roundTo(lz.radiusPx, 1)}`,
        `metadata/energy = ${roundTo(lz.energy, 2)}`,
      );
    });
  }

  lines.push('');
  return lines.join('\n');
}

/**
 * Produces virtual `levels/<slug>.tscn` files for M25 Live `res://` Sync and standalone exports.
 */
export function assembleGodotRoomFiles(
  params: ExportGodotRoomTscnParams,
): readonly VirtualSyncFile[] {
  const slug = sanitizeRoomSlug(params.blueprint.slug || params.blueprint.displayName);
  const tscn = exportGodotRoomTscn(params);
  return [
    {
      relativePath: `levels/${slug}.tscn`,
      content: tscn,
    },
  ];
}

const SENSITIVE_KEY_PATTERNS: readonly RegExp[] = [
  /(^|[^A-Za-z0-9_-])AIza[0-9A-Za-z_-]{8,}/,
  /(^|[^A-Za-z0-9_-])sk-[0-9A-Za-z_-]{12,}/,
  /(^|[^A-Za-z0-9_-])nbg_[0-9A-Za-z_-]{6,}/,
  /"apiKey"\s*:/i,
];

/**
 * Packages `levels/<slug>.tscn` alongside a strictly schema-validated, secret-free `recipe.json`.
 */
export function packageRoomBundleZip(params: {
  readonly slug: string;
  readonly tscnContent: string;
  readonly recipe: AssetRecipe;
}): Uint8Array {
  const safeSlug = sanitizeRoomSlug(params.slug);
  const validatedRecipe = AssetRecipeSchema.parse(params.recipe);
  const recipeJson = `${JSON.stringify(validatedRecipe, null, 2)}\n`;

  for (const pattern of SENSITIVE_KEY_PATTERNS) {
    if (pattern.test(recipeJson) || pattern.test(params.tscnContent)) {
      throw new Error('Refusing to package room bundle containing sensitive key material.');
    }
  }

  return zipSync(
    {
      [`levels/${safeSlug}.tscn`]: strToU8(params.tscnContent),
      'recipe.json': strToU8(recipeJson),
    },
    { level: 6 },
  );
}
