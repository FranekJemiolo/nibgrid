import type { GameGenre } from '../domain/genre';

export type GameKitTemplateId = GameGenre;

export interface GameKitTemplateMeta {
  readonly id: GameKitTemplateId;
  readonly label: string;
  readonly description: string;
  readonly defaultGravity: number;
  readonly topDownMovement: boolean;
  readonly defaultComponents: readonly string[];
}

export const GAMEKIT_TEMPLATES: readonly GameKitTemplateMeta[] = [
  {
    id: 'side-platformer',
    label: 'Side-Platformer GameKit',
    description:
      'Gravity, coyote-time jump, horizontal run, melee hitbox tracks & 2D platform layers.',
    defaultGravity: 980,
    topDownMovement: false,
    defaultComponents: ['Health', 'HitboxHurtbox', 'StateMachine', 'Checkpoint', 'ScreenShake'],
  },
  {
    id: 'top-down-action',
    label: 'Top-Down Action GameKit',
    description: '8-way movement, zero-gravity arena physics, dash cooldown & directional combat.',
    defaultGravity: 0,
    topDownMovement: true,
    defaultComponents: ['Health', 'HitboxHurtbox', 'ChaseAI', 'StateMachine', 'ScreenShake'],
  },
  {
    id: 'cozy-rpg',
    label: 'Cozy RPG GameKit',
    description:
      'Smooth top-down town navigation, NPC interact prompt, dialogue HUD & item pickups.',
    defaultGravity: 0,
    topDownMovement: true,
    defaultComponents: ['Health', 'Interactable', 'Pickup', 'StateMachine', 'CameraZone'],
  },
  {
    id: 'metroidvania',
    label: 'Metroidvania GameKit',
    description:
      'Gravity platforming, interconnected camera zones, unlock checkpoints & backtracking traversal.',
    defaultGravity: 980,
    topDownMovement: false,
    defaultComponents: ['Health', 'HitboxHurtbox', 'CameraZone', 'Checkpoint', 'StateMachine'],
  },
  {
    id: 'twin-stick',
    label: 'Twin-Stick Arena GameKit',
    description:
      'Zero-gravity 8-way movement, twin-stick directional projectiles, dash & arena wave spawners.',
    defaultGravity: 0,
    topDownMovement: true,
    defaultComponents: ['Health', 'HitboxHurtbox', 'Projectile', 'Spawner', 'ScreenShake'],
  },
  {
    id: 'roguelite',
    label: 'Roguelite Dungeon GameKit',
    description:
      'Seeded procedural room blueprints, loot pickups, wave spawners & zero-gravity dungeon action.',
    defaultGravity: 0,
    topDownMovement: true,
    defaultComponents: ['Health', 'Projectile', 'Spawner', 'Pickup', 'ChaseAI'],
  },
  {
    id: 'shmup',
    label: "Shoot 'Em Up (Shmup) GameKit",
    description:
      'Zero-gravity 8-way flight, rapid projectile streams, enemy wave spawners & impact screen shake.',
    defaultGravity: 0,
    topDownMovement: true,
    defaultComponents: ['Health', 'HitboxHurtbox', 'Projectile', 'Spawner', 'ScreenShake'],
  },
];

function escapeGodotString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function makeInputKeyEvent(physicalKeycode: number): string {
  return `Object(InputEventKey,"resource_local_to_scene":false,"resource_name":"","device":-1,"window_id":0,"alt_pressed":false,"shift_pressed":false,"ctrl_pressed":false,"meta_pressed":false,"pressed":false,"keycode":0,"physical_keycode":${physicalKeycode},"key_label":0,"unicode":0,"location":0,"echo":false,"script":null)`;
}

function makeJoypadButtonEvent(buttonIndex: number): string {
  return `Object(InputEventJoypadButton,"resource_local_to_scene":false,"resource_name":"","device":-1,"button_index":${buttonIndex},"pressure":0.0,"pressed":true,"script":null)`;
}

/**
 * Generates a turnkey Godot 4.3+ `project.godot` (`config_version=5`) with pre-wired InputMap
 * (`move_left`, `move_right`, `move_up`, `move_down`, `jump`, `attack`, `interact`, `pause`),
 * named 2D physics layers (`1: World` .. `7: Interactable`), pixel-perfect scaling, autoloads,
 * and `addons/nibgrid_sync/plugin.cfg` enabled.
 */
export function exportProjectGodot(opts: {
  readonly projectName: string;
  readonly templateId: GameKitTemplateId;
  readonly viewportWidth?: number;
  readonly viewportHeight?: number;
  readonly isPixelArt?: boolean;
  readonly includeWorldAutoload?: boolean;
  readonly includeDialogueAutoload?: boolean;
  readonly includeSaveAutoload?: boolean;
  readonly includeEventBusAutoload?: boolean;
  readonly includeSfxAutoload?: boolean;
  readonly includeInventoryAutoload?: boolean;
  readonly includeMusicAutoload?: boolean;
  readonly includeCutsceneAutoload?: boolean;
}): string {
  const name = escapeGodotString(opts.projectName.trim() || 'NibgridGame');
  const vw = Math.max(160, Math.round(opts.viewportWidth ?? 320));
  const vh = Math.max(120, Math.round(opts.viewportHeight ?? 180));
  const isPixelArt = opts.isPixelArt ?? true;
  const tpl = GAMEKIT_TEMPLATES.find((t) => t.id === opts.templateId) ?? GAMEKIT_TEMPLATES[0]!;

  const inputActions: readonly (readonly [string, readonly string[]])[] = [
    ['move_left', [makeInputKeyEvent(65), makeInputKeyEvent(4194319)]],
    ['move_right', [makeInputKeyEvent(68), makeInputKeyEvent(4194321)]],
    ['move_up', [makeInputKeyEvent(87), makeInputKeyEvent(4194320)]],
    ['move_down', [makeInputKeyEvent(83), makeInputKeyEvent(4194322)]],
    ['jump', [makeInputKeyEvent(32), makeJoypadButtonEvent(0)]],
    ['attack', [makeInputKeyEvent(90), makeJoypadButtonEvent(2)]],
    ['interact', [makeInputKeyEvent(69), makeJoypadButtonEvent(3)]],
    ['dash', [makeInputKeyEvent(4194325), makeJoypadButtonEvent(1)]],
    ['inventory', [makeInputKeyEvent(73), makeJoypadButtonEvent(4)]],
    ['pause', [makeInputKeyEvent(4194305), makeJoypadButtonEvent(6)]],
  ];

  const autoloadLines: string[] = [];
  if (opts.includeEventBusAutoload) {
    autoloadLines.push('EventBus="*res://scripts/core/EventBus.gd"');
  }
  if (opts.includeSfxAutoload) {
    autoloadLines.push('SfxManager="*res://scripts/systems/SfxManager.gd"');
  }
  if (opts.includeWorldAutoload) {
    autoloadLines.push('WorldTransitionManager="*res://world/WorldTransitionManager.gd"');
  }
  if (opts.includeDialogueAutoload) {
    autoloadLines.push('DialogueRunner="*res://narrative/DialogueRunner.gd"');
  }
  if (opts.includeSaveAutoload) {
    autoloadLines.push('SaveManager="*res://scripts/runtime/SaveManager.gd"');
  }
  if (opts.includeInventoryAutoload) {
    autoloadLines.push('InventoryQuestManager="*res://scripts/systems/InventoryQuestManager.gd"');
  }
  if (opts.includeMusicAutoload) {
    autoloadLines.push('MusicManager="*res://scripts/systems/MusicManager.gd"');
  }
  if (opts.includeCutsceneAutoload) {
    autoloadLines.push('CutsceneRunner="*res://scripts/systems/CutsceneRunner.gd"');
  }

  return [
    '; Engine configuration file.',
    '; Auto-generated by Nibgrid Milestone 50 (Turnkey GameKit)',
    'config_version=5',
    '',
    '[application]',
    `config/name="${name}"`,
    `config/description="Built with Nibgrid (${tpl.label})"`,
    'run/main_scene="res://main.tscn"',
    'config/features=PackedStringArray("4.3", "Forward Plus")',
    'audio/buses/default_bus_layout="res://default_bus_layout.tres"',
    '',
    ...(autoloadLines.length > 0 ? ['[autoload]', ...autoloadLines, ''] : []),
    '[display]',
    `window/size/viewport_width=${vw}`,
    `window/size/viewport_height=${vh}`,
    'window/size/window_width_override=1280',
    'window/size/window_height_override=720',
    ...(isPixelArt
      ? ['window/stretch/mode="canvas_items"', 'window/stretch/scale_mode="integer"']
      : ['window/stretch/mode="canvas_items"']),
    '',
    '[editor_plugins]',
    'enabled=PackedStringArray("res://addons/nibgrid_sync/plugin.cfg", "res://addons/nibgrid_link/plugin.cfg")',
    '',
    '[input]',
    ...inputActions.map(
      ([action, events]) => `${action}={\n"deadzone": 0.2,\n"events": [${events.join(', ')}]\n}`,
    ),
    '',
    '[layer_names]',
    '2d_physics/layer_1="World"',
    '2d_physics/layer_2="Player"',
    '2d_physics/layer_3="Enemy"',
    '2d_physics/layer_4="Hitbox"',
    '2d_physics/layer_5="Hurtbox"',
    '2d_physics/layer_6="Portal"',
    '2d_physics/layer_7="Interactable"',
    '',
    '[physics]',
    `2d/default_gravity=${tpl.defaultGravity}.0`,
    '',
    '[rendering]',
    'renderer/rendering_method="gl_compatibility"',
    'renderer/rendering_method.web="gl_compatibility"',
    'textures/vram_compression/import_etc2_astc=true',
    ...(isPixelArt ? ['textures/canvas_textures/default_texture_filter=0'] : []),
    '2d/snap/snap_2d_transforms_to_pixel=' + (isPixelArt ? 'true' : 'false'),
    '2d/snap/snap_2d_vertices_to_pixel=' + (isPixelArt ? 'true' : 'false'),
    '',
  ].join('\n');
}

/**
 * Generates Godot 4 `default_bus_layout.tres` with `Master`, `SFX`, `Music`, and `Ambience` buses.
 */
export function exportDefaultAudioBusLayoutTres(): string {
  return [
    '[gd_resource type="AudioBusLayout" format=3]',
    '',
    '[resource]',
    'bus/1/name = &"SFX"',
    'bus/1/solo = false',
    'bus/1/mute = false',
    'bus/1/bypass_fx = false',
    'bus/1/volume_db = 0.0',
    'bus/1/send = &"Master"',
    'bus/2/name = &"Music"',
    'bus/2/solo = false',
    'bus/2/mute = false',
    'bus/2/bypass_fx = false',
    'bus/2/volume_db = -3.0',
    'bus/2/send = &"Master"',
    'bus/3/name = &"Ambience"',
    'bus/3/solo = false',
    'bus/3/mute = false',
    'bus/3/bypass_fx = false',
    'bus/3/volume_db = -6.0',
    'bus/3/send = &"Master"',
    '',
  ].join('\n');
}

export function exportGodotExportPresetsCfg(opts: { readonly projectName: string }): string {
  const safeName = escapeGodotString(opts.projectName.trim() || 'NibgridGame');
  const slug =
    safeName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'nibgrid-game';
  const bundleSlug = slug.replace(/[^a-z0-9]/g, '') || 'nibgridgame';
  return [
    '[preset.0]\n',
    'name="Web"',
    'platform="Web"',
    'runnable=true',
    'dedicated_server=false',
    'custom_features=""',
    'export_filter="all_resources"',
    'include_filter=""',
    'exclude_filter=""',
    'export_path="builds/web/index.html"',
    'encryption_include_filters=""',
    'encryption_exclude_filters=""',
    'encrypt_pck=false',
    'encrypt_directory=false\n',
    '[preset.0.options]\n',
    'custom_template/debug=""',
    'custom_template/release=""',
    'variant/extensions_support=false',
    'variant/thread_support=false',
    'vram_texture_compression/for_desktop=true',
    'vram_texture_compression/for_mobile=false',
    'html/export_icon=true',
    'html/custom_html_shell=""',
    'html/head_include=""',
    'html/canvas_resize_policy=2',
    'html/focus_canvas_on_start=true',
    'html/experimental_virtual_keyboard=false',
    'progressive_web_app/enabled=false',
    'progressive_web_app/ensure_cross_origin_isolation_headers=false',
    `application/config_name="${safeName}"\n`,
    '[preset.1]\n',
    'name="Windows Desktop"',
    'platform="Windows Desktop"',
    'runnable=true',
    'dedicated_server=false',
    'custom_features=""',
    'export_filter="all_resources"',
    'include_filter=""',
    'exclude_filter=""',
    `export_path="builds/windows/${slug}.exe"`,
    'encryption_include_filters=""',
    'encryption_exclude_filters=""',
    'encrypt_pck=false',
    'encrypt_directory=false\n',
    '[preset.1.options]\n',
    'custom_template/debug=""',
    'custom_template/release=""',
    'binary_format/architecture="x86_64"',
    'binary_format/embed_pck=false',
    'texture_format/s3tc_bptc=true\n',
    '[preset.2]\n',
    'name="macOS"',
    'platform="macOS"',
    'runnable=true',
    'dedicated_server=false',
    'custom_features=""',
    'export_filter="all_resources"',
    'include_filter=""',
    'exclude_filter=""',
    `export_path="builds/macos/${slug}.zip"`,
    'encryption_include_filters=""',
    'encryption_exclude_filters=""',
    'encrypt_pck=false',
    'encrypt_directory=false\n',
    '[preset.2.options]\n',
    'custom_template/debug=""',
    'custom_template/release=""',
    `application/bundle_identifier="com.nibgrid.${bundleSlug}"`,
    'application/short_version="1.0.0"',
    'application/version="1.0.0"',
    'codesign/codesign=0',
    'texture_format/s3tc_bptc=true',
    'texture_format/etc2_astc=true\n',
    '[preset.3]\n',
    'name="Linux/X11"',
    'platform="Linux"',
    'runnable=true',
    'dedicated_server=false',
    'custom_features=""',
    'export_filter="all_resources"',
    'include_filter=""',
    'exclude_filter=""',
    `export_path="builds/linux/${slug}.x86_64"`,
    'encryption_include_filters=""',
    'encryption_exclude_filters=""',
    'encrypt_pck=false',
    'encrypt_directory=false\n',
    '[preset.3.options]\n',
    'custom_template/debug=""',
    'custom_template/release=""',
    'binary_format/architecture="x86_64"',
    'binary_format/embed_pck=false',
    'texture_format/s3tc_bptc=true\n',
  ].join('\n');
}

export { exportGameShellGd, exportPlayableMainTscn } from './godotGameShellExporter';
