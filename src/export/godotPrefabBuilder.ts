import { exportComposableComponentLibraryFiles } from './godotComponentLibrary';

export interface EntityAnimationClipSpec {
  readonly name: string;
  readonly frameCount: number;
  readonly fps: number;
  readonly loop: boolean;
}

export interface ComposableEntityInput {
  readonly slug: string;
  readonly displayName: string;
  readonly role?: 'player' | 'enemy' | 'npc' | 'prop';
  readonly spriteResPath?: string;
  readonly canvasTextureResPath?: string;
  readonly spriteFramesResPath?: string;
  readonly shaderMatResPath?: string;
  readonly audioResPath?: string;
  readonly maxHp?: number;
  readonly moveSpeedPx?: number;
  readonly isPixelArt?: boolean;
  readonly activeAttackFrames?: readonly number[];
  readonly colliderHalfSizePx?: { readonly x: number; readonly y: number };
  readonly controllerScriptResPath?: string;
  readonly topDownMovement?: boolean;
  readonly jumpVelocityPx?: number;
  readonly attackDamage?: number;
  readonly animationClips?: readonly EntityAnimationClipSpec[];
}

function escapeGodotString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function toPascalCase(slug: string): string {
  const clean = slug
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join('');
  return clean.length > 0 ? clean : 'NibgridEntity';
}

function finiteFloat(v: number | undefined, fallback: number): string {
  const num = Number.isFinite(v) ? (v as number) : fallback;
  const rounded = Number(num.toFixed(3));
  return Number.isInteger(rounded) ? `${rounded}.0` : String(rounded);
}

/**
 * Generates shared modular GDScript components + 12 headless component self-test `.tscn` scenes
 * used by M50/M83 turnkey entity `.tscn` scenes.
 */
export function exportEntityComponentScripts(): readonly {
  readonly relativePath: string;
  readonly content: string;
}[] {
  return exportComposableComponentLibraryFiles();
}

/**
 * Builds a modular, F5-ready Godot 4.3+ composable Entity `.tscn` prefab (`CharacterBody2D`,
 * `CollisionShape2D`, `Sprite2D` wired to M44 `CanvasTexture`, `LightOccluder2D`, `AnimationPlayer`
 * driving frames + `HitboxComponent` `activeFrames` + `hit_flash` + SFX cue, `HealthComponent`,
 * `HurtboxComponent`, and `StateMachine`).
 */
export function exportComposableEntityTscn(input: ComposableEntityInput): string {
  const slug = input.slug.trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || 'entity';
  const rootName = toPascalCase(slug);
  const role = input.role ?? 'enemy';
  const maxHp = Math.max(1, Math.round(input.maxHp ?? 100));
  const halfX = Math.max(4, input.colliderHalfSizePx?.x ?? 10);
  const halfY = Math.max(4, input.colliderHalfSizePx?.y ?? 14);
  const filter = input.isPixelArt === false ? 1 : 0;
  const activeFrames = input.activeAttackFrames ?? [1, 2];
  const firstActiveSec = ((activeFrames[0] ?? 1) * 0.1).toFixed(2);
  const endActiveSec = (((activeFrames[activeFrames.length - 1] ?? 2) + 1) * 0.1).toFixed(2);

  // Layer bits: Player=2 (mask World 1 + Portal 6 + Interactable 7), Enemy=3 (mask World 1)
  const collisionLayer = role === 'player' ? 2 : 4;
  const collisionMask = role === 'player' ? 1 | 32 | 64 : 1;

  const extResources: string[] = [
    '[ext_resource type="Script" path="res://scripts/components/HealthComponent.gd" id="1_health"]',
    '[ext_resource type="Script" path="res://scripts/components/StateMachine.gd" id="2_fsm"]',
    '[ext_resource type="Script" path="res://scripts/components/HitboxHurtboxComponent.gd" id="3_combatbox"]',
  ];
  let nextExt = 4;

  let projectileExtId: string | null = null;
  let screenShakeExtId: string | null = null;
  let patrolAiExtId: string | null = null;
  let chaseAiExtId: string | null = null;
  let interactableExtId: string | null = null;
  if (role === 'player') {
    projectileExtId = `${nextExt++}_proj`;
    extResources.push(
      `[ext_resource type="Script" path="res://scripts/components/ProjectileComponent.gd" id="${projectileExtId}"]`,
    );
    screenShakeExtId = `${nextExt++}_shake`;
    extResources.push(
      `[ext_resource type="Script" path="res://scripts/components/ScreenShakeComponent.gd" id="${screenShakeExtId}"]`,
    );
  } else if (role === 'enemy') {
    patrolAiExtId = `${nextExt++}_patrol`;
    extResources.push(
      `[ext_resource type="Script" path="res://scripts/components/PatrolAiComponent.gd" id="${patrolAiExtId}"]`,
    );
    chaseAiExtId = `${nextExt++}_chase`;
    extResources.push(
      `[ext_resource type="Script" path="res://scripts/components/ChaseAiComponent.gd" id="${chaseAiExtId}"]`,
    );
  } else if (role === 'npc') {
    interactableExtId = `${nextExt++}_interact`;
    extResources.push(
      `[ext_resource type="Script" path="res://scripts/components/InteractableComponent.gd" id="${interactableExtId}"]`,
    );
  }

  const texResPath = input.canvasTextureResPath ?? input.spriteResPath;
  let texExtId: string | null = null;
  if (texResPath?.trim()) {
    texExtId = `${nextExt++}_tex`;
    extResources.push(
      `[ext_resource type="Texture2D" path="${escapeGodotString(texResPath.trim())}" id="${texExtId}"]`,
    );
  }

  let matExtId: string | null = null;
  if (input.shaderMatResPath?.trim()) {
    matExtId = `${nextExt++}_mat`;
    extResources.push(
      `[ext_resource type="Material" path="${escapeGodotString(input.shaderMatResPath.trim())}" id="${matExtId}"]`,
    );
  }

  let audioExtId: string | null = null;
  if (input.audioResPath?.trim()) {
    audioExtId = `${nextExt++}_sfx`;
    extResources.push(
      `[ext_resource type="AudioStream" path="${escapeGodotString(input.audioResPath.trim())}" id="${audioExtId}"]`,
    );
  }

  let ctrlExtId: string | null = null;
  if (input.controllerScriptResPath?.trim()) {
    ctrlExtId = `${nextExt++}_ctrl`;
    extResources.push(
      `[ext_resource type="Script" path="${escapeGodotString(input.controllerScriptResPath.trim())}" id="${ctrlExtId}"]`,
    );
  }

  let framesExtId: string | null = null;
  if (input.spriteFramesResPath?.trim()) {
    framesExtId = `${nextExt++}_frames`;
    extResources.push(
      `[ext_resource type="SpriteFrames" path="${escapeGodotString(input.spriteFramesResPath.trim())}" id="${framesExtId}"]`,
    );
  }

  const buildAttackTracks = (durationSec: number): readonly string[] => [
    'tracks/1/type = "value"',
    'tracks/1/imported = false',
    'tracks/1/enabled = true',
    'tracks/1/path = NodePath("HitboxComponent/HitShape:disabled")',
    'tracks/1/interp = 1',
    `tracks/1/keys = {\n"times": PackedFloat32Array(0, ${firstActiveSec}, ${Math.min(durationSec, Number(endActiveSec)).toFixed(2)}),\n"transitions": PackedFloat32Array(1, 1, 1),\n"update": 1,\n"values": [true, false, true]\n}`,
    'tracks/2/type = "value"',
    'tracks/2/imported = false',
    'tracks/2/enabled = true',
    'tracks/2/path = NodePath("Sprite2D:material:shader_parameter/hit_flash")',
    'tracks/2/interp = 1',
    'tracks/2/keys = {\n"times": PackedFloat32Array(0, 0.15),\n"transitions": PackedFloat32Array(1, 1),\n"update": 0,\n"values": [0.0, 0.0]\n}',
    ...(audioExtId
      ? [
          'tracks/3/type = "method"',
          'tracks/3/imported = false',
          'tracks/3/enabled = true',
          'tracks/3/path = NodePath("AudioStreamPlayer2D")',
          'tracks/3/keys = {\n"times": PackedFloat32Array(0.05),\n"transitions": PackedFloat32Array(1),\n"values": [{"args": [0.0], "method": &"play"}]\n}',
        ]
      : []),
  ];

  const animationSubResources: string[] = [];
  const libraryEntries: string[] = [];

  if (input.animationClips && input.animationClips.length > 0) {
    const seenClips = new Set<string>();
    for (const clip of input.animationClips) {
      const cleanClipName =
        clip.name
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9_]+/g, '_') || 'idle';
      if (seenClips.has(cleanClipName)) continue;
      seenClips.add(cleanClipName);

      const safeFps = Math.max(1, clip.fps);
      const frames = Math.max(2, clip.frameCount);
      const lengthSec = Number((frames / safeFps).toFixed(2));
      const subId = `Anim_${cleanClipName}`;
      const times = [0, Number((lengthSec * 0.5).toFixed(2))];
      const values = cleanClipName === 'attack' ? [0, 1] : [0, 0];
      const extraTracks: readonly string[] =
        cleanClipName === 'attack'
          ? buildAttackTracks(lengthSec)
          : cleanClipName === 'hurt'
            ? [
                'tracks/1/type = "value"',
                'tracks/1/imported = false',
                'tracks/1/enabled = true',
                'tracks/1/path = NodePath("Sprite2D:material:shader_parameter/hit_flash")',
                'tracks/1/interp = 1',
                `tracks/1/keys = {\n"times": PackedFloat32Array(0, ${Math.min(lengthSec, 0.14).toFixed(2)}),\n"transitions": PackedFloat32Array(1, 1),\n"update": 0,\n"values": [1.0, 0.0]\n}`,
              ]
            : [];

      animationSubResources.push(
        [
          `[sub_resource type="Animation" id="${subId}"]`,
          `resource_name = "${cleanClipName}"`,
          `length = ${finiteFloat(lengthSec, 0.5)}`,
          ...(clip.loop ? ['loop_mode = 1'] : []),
          'tracks/0/type = "value"',
          'tracks/0/imported = false',
          'tracks/0/enabled = true',
          'tracks/0/path = NodePath("Sprite2D:frame")',
          'tracks/0/interp = 1',
          `tracks/0/keys = {\n"times": PackedFloat32Array(${times.join(', ')}),\n"transitions": PackedFloat32Array(1, 1),\n"update": 1,\n"values": [${values.join(', ')}]\n}`,
          ...extraTracks,
        ].join('\n'),
      );
      libraryEntries.push(`&"${cleanClipName}": SubResource("${subId}")`);
    }
    libraryEntries.sort();
  } else {
    animationSubResources.push(
      [
        '[sub_resource type="Animation" id="Anim_idle"]',
        'resource_name = "idle"',
        'length = 0.6',
        'loop_mode = 1',
        'tracks/0/type = "value"',
        'tracks/0/imported = false',
        'tracks/0/enabled = true',
        'tracks/0/path = NodePath("Sprite2D:frame")',
        'tracks/0/interp = 1',
        'tracks/0/keys = {\n"times": PackedFloat32Array(0, 0.3),\n"transitions": PackedFloat32Array(1, 1),\n"update": 1,\n"values": [0, 0]\n}',
      ].join('\n'),
      [
        '[sub_resource type="Animation" id="Anim_attack"]',
        'resource_name = "attack"',
        'length = 0.45',
        'tracks/0/type = "value"',
        'tracks/0/imported = false',
        'tracks/0/enabled = true',
        'tracks/0/path = NodePath("Sprite2D:frame")',
        'tracks/0/interp = 1',
        'tracks/0/keys = {\n"times": PackedFloat32Array(0, 0.1, 0.25),\n"transitions": PackedFloat32Array(1, 1, 1),\n"update": 1,\n"values": [0, 1, 0]\n}',
        ...buildAttackTracks(0.45),
      ].join('\n'),
    );
    libraryEntries.push(
      '&"attack": SubResource("Anim_attack")',
      '&"idle": SubResource("Anim_idle")',
    );
  }

  const subResources: string[] = [
    [
      '[sub_resource type="RectangleShape2D" id="BodyShape_1"]',
      `size = Vector2(${finiteFloat(halfX * 2, 20)}, ${finiteFloat(halfY * 2, 28)})`,
    ].join('\n'),
    [
      '[sub_resource type="OccluderPolygon2D" id="Occluder_1"]',
      `polygon = PackedVector2Array(${-halfX}, ${-halfY}, ${halfX}, ${-halfY}, ${halfX}, ${halfY}, ${-halfX}, ${halfY})`,
    ].join('\n'),
    ...animationSubResources,
    [
      '[sub_resource type="AnimationLibrary" id="AnimLib_1"]',
      `_data = {\n${libraryEntries.join(',\n')}\n}`,
    ].join('\n'),
  ];

  const loadSteps = 1 + extResources.length + subResources.length;

  return [
    `[gd_scene load_steps=${loadSteps} format=3]`,
    '',
    ...extResources,
    '',
    ...subResources.map((s) => `${s}\n`),
    `[node name="${rootName}" type="CharacterBody2D"]`,
    ...(ctrlExtId ? [`script = ExtResource("${ctrlExtId}")`] : []),
    ...(ctrlExtId && input.moveSpeedPx !== undefined
      ? [`move_speed = ${finiteFloat(input.moveSpeedPx, 140)}`]
      : []),
    ...(ctrlExtId && role === 'player' && input.jumpVelocityPx !== undefined
      ? [`jump_velocity = ${finiteFloat(input.jumpVelocityPx, -310)}`]
      : []),
    ...(ctrlExtId && input.attackDamage !== undefined && role !== 'npc'
      ? [`attack_damage = ${finiteFloat(input.attackDamage, 20)}`]
      : []),
    ...(ctrlExtId && input.topDownMovement !== undefined && role !== 'npc'
      ? [`top_down_movement = ${input.topDownMovement ? 'true' : 'false'}`]
      : []),
    `collision_layer = ${collisionLayer}`,
    `collision_mask = ${collisionMask}`,
    `metadata/nibgrid_entity_slug = "${escapeGodotString(slug)}"`,
    '',
    '[node name="CollisionShape2D" type="CollisionShape2D" parent="."]',
    'shape = SubResource("BodyShape_1")',
    '',
    '[node name="Sprite2D" type="Sprite2D" parent="."]',
    `texture_filter = ${filter}`,
    ...(framesExtId ? ['visible = false'] : []),
    ...(texExtId ? [`texture = ExtResource("${texExtId}")`] : []),
    ...(matExtId ? [`material = ExtResource("${matExtId}")`] : []),
    ...(framesExtId
      ? [
          '',
          '[node name="AnimatedSprite2D" type="AnimatedSprite2D" parent="."]',
          `texture_filter = ${filter}`,
          `sprite_frames = ExtResource("${framesExtId}")`,
          'animation = &"idle"',
          'autoplay = "idle"',
          ...(matExtId ? [`material = ExtResource("${matExtId}")`] : []),
        ]
      : []),
    '',
    '[node name="LightOccluder2D" type="LightOccluder2D" parent="Sprite2D"]',
    'occluder = SubResource("Occluder_1")',
    '',
    '[node name="AnimationPlayer" type="AnimationPlayer" parent="."]',
    'libraries = {\n&"": SubResource("AnimLib_1")\n}',
    '',
    '[node name="HealthComponent" type="Node" parent="."]',
    'script = ExtResource("1_health")',
    `max_hp = ${finiteFloat(maxHp, 100)}`,
    '',
    '[node name="HurtboxComponent" type="Area2D" parent="."]',
    'script = ExtResource("3_combatbox")',
    'role = "hurtbox"',
    `faction = &"${role === 'player' ? 'player' : role === 'npc' ? 'neutral' : 'enemy'}"`,
    'collision_layer = 16',
    'collision_mask = 8',
    '',
    '[node name="HurtShape" type="CollisionShape2D" parent="HurtboxComponent"]',
    'shape = SubResource("BodyShape_1")',
    '',
    '[node name="HitboxComponent" type="Area2D" parent="."]',
    'script = ExtResource("3_combatbox")',
    'role = "hitbox"',
    `damage = ${finiteFloat(input.attackDamage, 15)}`,
    `faction = &"${role === 'player' ? 'player' : role === 'npc' ? 'neutral' : 'enemy'}"`,
    'collision_layer = 8',
    'collision_mask = 16',
    '',
    '[node name="HitShape" type="CollisionShape2D" parent="HitboxComponent"]',
    'disabled = true',
    'shape = SubResource("BodyShape_1")',
    ...(projectileExtId && screenShakeExtId
      ? [
          '',
          '[node name="ProjectileComponent" type="Node2D" parent="."]',
          `script = ExtResource("${projectileExtId}")`,
          '',
          '[node name="ScreenShakeComponent" type="Node" parent="."]',
          `script = ExtResource("${screenShakeExtId}")`,
        ]
      : []),
    ...(patrolAiExtId && chaseAiExtId
      ? [
          '',
          '[node name="PatrolAiComponent" type="Node" parent="."]',
          `script = ExtResource("${patrolAiExtId}")`,
          '',
          '[node name="ChaseAiComponent" type="Node" parent="."]',
          `script = ExtResource("${chaseAiExtId}")`,
        ]
      : []),
    ...(interactableExtId
      ? [
          '',
          '[node name="InteractableComponent" type="Node2D" parent="."]',
          `script = ExtResource("${interactableExtId}")`,
        ]
      : []),
    '',
    '[node name="AudioStreamPlayer2D" type="AudioStreamPlayer2D" parent="."]',
    ...(audioExtId ? [`stream = ExtResource("${audioExtId}")`] : []),
    'bus = &"SFX"',
    '',
    '[node name="StateMachine" type="Node" parent="."]',
    'script = ExtResource("2_fsm")',
    '',
    '[node name="Idle" type="Node" parent="StateMachine"]',
    '[node name="Move" type="Node" parent="StateMachine"]',
    '[node name="Attack" type="Node" parent="StateMachine"]',
    '[node name="Hurt" type="Node" parent="StateMachine"]',
    '[node name="Dead" type="Node" parent="StateMachine"]',
    '',
  ].join('\n');
}
