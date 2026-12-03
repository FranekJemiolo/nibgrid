import type { ResolvedSfxSignalPaths } from '../domain/audioGameplay';
import { sanitizeEntitySlug, type EntityDefinition } from '../domain/entitySchema';
import {
  GAMEKIT_TEMPLATES,
  exportDefaultAudioBusLayoutTres,
  exportGameShellGd,
  exportGodotExportPresetsCfg,
  exportPlayableMainTscn,
  exportProjectGodot,
  type GameKitTemplateId,
} from './godotGameKitExporter';
import { exportGameKitRuntimeScripts } from './godotRuntimeScripts';
import { assembleGodotMechanicsFiles } from './godotMechanicsExporter';
import { assembleGodotSystemsFiles } from './godotSystemsExporter';
import { exportGodotBotPlaytesterGd } from './godotBotPlaytesterExporter';
import { exportNibgridLinkPlugin } from './godotLiveLinkExporter';
import type { GameDesignSpec } from '../domain/gameDesignSpec';
import { buildProjectBotPlansJson } from '../processing/playtestBotPlan';
import type { StoredRoomRecord } from '../processing/roomLayoutCore';
import { computePlayerJumpEnvelope } from '../processing/sceneReachability';
import {
  exportComposableEntityTscn,
  exportEntityComponentScripts,
  type ComposableEntityInput,
} from './godotPrefabBuilder';
import type { VirtualSyncFile } from './godotPrefabAssembler';
import type { ResolvedEntityGameKitAssets } from './godotProjectCompiler';

export interface NibgridSyncPluginFiles {
  readonly pluginCfg: string;
  readonly pluginGd: string;
}

/**
 * Emits Godot 4 `addons/nibgrid_sync/plugin.cfg` and `addons/nibgrid_sync/nibgrid_sync.gd` (`@tool extends EditorPlugin`):
 * - Polls `.nibgrid_sync_manifest.json` on a lightweight timer to call `EditorInterface.get_resource_filesystem().scan()`.
 * - Contributes an Inspector "Edit in Nibgrid" button opening `nibgrid://open?assetId=<id>` (Desktop)
 *   with PWA fallback URL (`https://franekjemiolo.github.io/nibgrid/`).
 */
export function exportNibgridSyncPlugin(opts?: {
  readonly pwaBaseUrl?: string;
}): NibgridSyncPluginFiles {
  const pwaUrl = opts?.pwaBaseUrl ?? 'https://franekjemiolo.github.io/nibgrid/';

  const pluginCfg = [
    '[plugin]',
    'name="Nibgrid Live Sync"',
    'description="Auto-scans res:// assets when Nibgrid syncs changes and adds Edit in Nibgrid inspector shortcut."',
    'author="Nibgrid Studio"',
    'version="0.1.0"',
    'script="nibgrid_sync.gd"',
    '',
  ].join('\n');

  const pluginGd = [
    '@tool',
    'extends EditorPlugin',
    '',
    'const MANIFEST_PATH := "res://.nibgrid_sync_manifest.json"',
    `const PWA_FALLBACK_URL := "${pwaUrl}"`,
    '',
    'var _poll_timer: Timer = null',
    'var _last_mtime: int = -1',
    'var _inspector_plugin: EditorInspectorPlugin = null',
    '',
    'class NibgridInspectorPlugin extends EditorInspectorPlugin:',
    '\tfunc _can_handle(object: Object) -> bool:',
    '\t\treturn object is Node or object is Resource',
    '',
    '\tfunc _parse_begin(object: Object) -> void:',
    '\t\tif object == null:',
    '\t\t\treturn',
    '\t\tvar asset_id := ""',
    '\t\tif object.has_meta("nibgrid_entity_slug"):',
    '\t\t\tasset_id = String(object.get_meta("nibgrid_entity_slug"))',
    '\t\telif object is Resource and not (object as Resource).resource_path.is_empty():',
    '\t\t\tasset_id = (object as Resource).resource_path.get_file().get_basename()',
    '\t\tif asset_id.is_empty():',
    '\t\t\treturn',
    '\t\tvar btn := Button.new()',
    '\t\tbtn.text = "Edit in Nibgrid"',
    '\t\tbtn.pressed.connect(func():',
    '\t\t\tvar deep_link := "nibgrid://open?assetId=%s" % asset_id.uri_encode()',
    '\t\t\tvar err := OS.shell_open(deep_link)',
    '\t\t\tif err != OK:',
    '\t\t\t\tOS.shell_open(PWA_FALLBACK_URL)',
    '\t\t)',
    '\t\tadd_custom_control(btn)',
    '\t\tvar push_btn := Button.new()',
    '\t\tpush_btn.text = "Push Tweaks to Nibgrid"',
    '\t\tpush_btn.pressed.connect(func(): _export_editor_delta(object, asset_id))',
    '\t\tadd_custom_control(push_btn)',
    '',
    '\tfunc _export_editor_delta(object: Object, asset_id: String) -> void:',
    '\t\tvar payload := { "version": 1, "updatedAt": Time.get_unix_time_from_system(), "entityStatOverrides": [], "roomSpawnOverrides": [] }',
    '\t\tif object is Node and object.get("move_speed") != null:',
    '\t\t\tpayload["entityStatOverrides"].append({ "slug": asset_id, "moveSpeedPx": float(object.get("move_speed")) })',
    '\t\tvar f := FileAccess.open("res://.nibgrid_sync_delta.json", FileAccess.WRITE)',
    '\t\tif f != null:',
    '\t\t\tf.store_string(JSON.stringify(payload, "  "))',
    '\t\t\tf.close()',
    '',
    'func _enter_tree() -> void:',
    '\t_inspector_plugin = NibgridInspectorPlugin.new()',
    '\tadd_inspector_plugin(_inspector_plugin)',
    '\t_poll_timer = Timer.new()',
    '\t_poll_timer.wait_time = 2.0',
    '\t_poll_timer.autostart = true',
    '\t_poll_timer.timeout.connect(_check_manifest)',
    '\tadd_child(_poll_timer)',
    '',
    'func _exit_tree() -> void:',
    '\tif _poll_timer != null:',
    '\t\t_poll_timer.queue_free()',
    '\t\t_poll_timer = null',
    '\tif _inspector_plugin != null:',
    '\t\tremove_inspector_plugin(_inspector_plugin)',
    '\t\t_inspector_plugin = null',
    '',
    'func _check_manifest() -> void:',
    '\tif not FileAccess.file_exists(MANIFEST_PATH):',
    '\t\treturn',
    '\tvar mtime := int(FileAccess.get_modified_time(MANIFEST_PATH))',
    '\tif _last_mtime == -1:',
    '\t\t_last_mtime = mtime',
    '\t\treturn',
    '\tif mtime != _last_mtime:',
    '\t\t_last_mtime = mtime',
    '\t\tvar efs := EditorInterface.get_resource_filesystem()',
    '\t\tif efs != null:',
    '\t\t\tefs.scan()',
    '',
  ].join('\n');

  return { pluginCfg, pluginGd };
}

export interface AssembleGameKitInput {
  readonly projectName: string;
  readonly templateId: GameKitTemplateId;
  readonly viewportWidth?: number;
  readonly viewportHeight?: number;
  readonly isPixelArt?: boolean;
  readonly entities: readonly EntityDefinition[];
  readonly rooms?: readonly StoredRoomRecord[];
  readonly levelResPath?: string;
  readonly themeResPath?: string;
  readonly minimapResPath?: string;
  readonly hasWorldGraph?: boolean;
  readonly hasDialogue?: boolean;
  readonly gameDesignSpec?: GameDesignSpec | null;
  readonly sfxBindings?: ResolvedSfxSignalPaths;
  readonly resolvedEntityAssets?: Readonly<Record<string, ResolvedEntityGameKitAssets>>;
  readonly managedFiles?: readonly string[];
}

/**
 * Assembles turnkey F5-ready Godot 4 files (`project.godot`, `main.tscn`, `default_bus_layout.tres`,
 * `GameShell.gd`, component scripts, composable entity `.tscn` prefabs, `.nibgrid_sync_manifest.json`,
 * and `addons/nibgrid_sync/` EditorPlugin).
 */
export function assembleGodotGameKitFiles(input: AssembleGameKitInput): VirtualSyncFile[] {
  const files: VirtualSyncFile[] = [];

  files.push({
    relativePath: 'project.godot',
    content: exportProjectGodot({
      projectName: input.projectName,
      templateId: input.templateId,
      ...(input.viewportWidth !== undefined ? { viewportWidth: input.viewportWidth } : {}),
      ...(input.viewportHeight !== undefined ? { viewportHeight: input.viewportHeight } : {}),
      ...(input.isPixelArt !== undefined ? { isPixelArt: input.isPixelArt } : {}),
      includeWorldAutoload: input.hasWorldGraph,
      includeDialogueAutoload: input.hasDialogue,
      includeSaveAutoload: true,
      includeEventBusAutoload: true,
      includeSfxAutoload: true,
      includeInventoryAutoload: true,
      includeMusicAutoload: true,
      includeCutsceneAutoload: true,
    }),
  });

  files.push({
    relativePath: 'default_bus_layout.tres',
    content: exportDefaultAudioBusLayoutTres(),
  });

  files.push({
    relativePath: 'export_presets.cfg',
    content: exportGodotExportPresetsCfg({ projectName: input.projectName }),
  });

  files.push({
    relativePath: 'scripts/GameShell.gd',
    content: exportGameShellGd(input.templateId, input.projectName),
  });

  const heroEntity =
    input.entities.find((ent) => {
      const slug = sanitizeEntitySlug(ent.slug || ent.displayName);
      return slug.includes('player') || slug.includes('hero') || slug.includes('cat');
    }) ?? input.entities[0];
  const heroFeelProfile =
    heroEntity && 'playtestConfig' in heroEntity
      ? heroEntity.playtestConfig?.feelProfile
      : undefined;

  for (const rtScript of exportGameKitRuntimeScripts(input.templateId, heroFeelProfile)) {
    files.push(rtScript);
  }

  for (const mechScript of assembleGodotMechanicsFiles(input.gameDesignSpec)) {
    files.push(mechScript);
  }

  for (const sysScript of assembleGodotSystemsFiles(input.gameDesignSpec, input.sfxBindings)) {
    files.push(sysScript);
  }

  files.push({
    relativePath: 'addons/nibgrid_autotest/run_bot.gd',
    content: exportGodotBotPlaytesterGd(),
  });

  const planHero =
    input.entities.find((ent) => {
      const slug = sanitizeEntitySlug(ent.slug || ent.displayName);
      return slug.includes('player') || slug.includes('hero') || slug.includes('cat');
    }) ?? input.entities[0];
  const planFeel = planHero?.playtestConfig?.feelProfile;
  const planSpeed = planFeel?.move_speed ?? planHero?.playtestConfig?.moveSpeedPx ?? 140;
  const planJump = planFeel?.jump_velocity ?? planHero?.playtestConfig?.jumpVelocityPx ?? -310;
  const planGrav = planFeel?.gravity_up ?? planHero?.playtestConfig?.gravityPx ?? 980;
  const planEnv = computePlayerJumpEnvelope({
    moveSpeedPx: planSpeed,
    jumpVelocityPx: planJump,
    gravityPx: planGrav,
    tileSizePx: input.rooms?.[0]?.blueprint.tileSizePx ?? 32,
    hasDoubleJump: Boolean(
      input.gameDesignSpec?.abilities.some((a) => a.enabled && a.kind === 'double-jump'),
    ),
    hasDash: Boolean(input.gameDesignSpec?.abilities.some((a) => a.enabled && a.kind === 'dash')),
    ...(planFeel ? { feelProfile: planFeel } : {}),
  });
  if (input.rooms && input.rooms.length > 0) {
    files.push({
      relativePath: 'addons/nibgrid_autotest/bot_plans.json',
      content: buildProjectBotPlansJson(input.rooms, planEnv, planSpeed),
    });
  }

  files.push({
    relativePath: 'main.tscn',
    content: exportPlayableMainTscn({
      projectName: input.projectName,
      templateId: input.templateId,
      ...(input.levelResPath ? { levelResPath: input.levelResPath } : {}),
      ...(input.themeResPath ? { themeResPath: input.themeResPath } : {}),
      ...(input.minimapResPath ? { minimapResPath: input.minimapResPath } : {}),
    }),
  });

  for (const comp of exportEntityComponentScripts()) {
    files.push(comp);
  }

  const activeTemplate =
    GAMEKIT_TEMPLATES.find((t) => t.id === input.templateId) ?? GAMEKIT_TEMPLATES[0]!;

  const targetEntities =
    input.entities.length > 0
      ? input.entities
      : [
          {
            slug: 'hero',
            displayName: 'Hero',
            role: 'player' as const,
            resSubpath: 'entities',
            stats: { maxHp: 120, moveSpeedPx: 140 },
          },
        ];

  for (const ent of targetEntities) {
    const slug = sanitizeEntitySlug(ent.slug || ent.displayName);
    const subpath =
      (ent.resSubpath || 'entities').replace(/^res:\/\//i, '').replace(/^\/+|\/+$/g, '') ||
      'entities';
    const maxHp =
      'stats' in ent && ent.stats && typeof ent.stats === 'object' && 'maxHp' in ent.stats
        ? Number(ent.stats.maxHp)
        : 100;
    const inferredRole: 'player' | 'npc' | 'enemy' =
      'role' in ent
        ? ent.role
        : slug.includes('hero') || slug.includes('player')
          ? 'player'
          : slug.includes('npc') || slug.includes('guard')
            ? 'npc'
            : 'enemy';
    const moveSpeedPx =
      'playtestConfig' in ent && ent.playtestConfig ? ent.playtestConfig.moveSpeedPx : undefined;
    const jumpVelocityPx =
      'playtestConfig' in ent && ent.playtestConfig ? ent.playtestConfig.jumpVelocityPx : undefined;
    const attackDamage =
      'playtestConfig' in ent && ent.playtestConfig ? ent.playtestConfig.attackDamage : undefined;
    const controllerScriptResPath =
      inferredRole === 'player'
        ? 'res://scripts/runtime/PlayerController.gd'
        : inferredRole === 'npc'
          ? 'res://scripts/runtime/NpcController.gd'
          : 'res://scripts/runtime/EnemyAiController.gd';
    const resolvedAssets = input.resolvedEntityAssets?.[slug];
    let spriteFramesResPath = resolvedAssets?.spriteFramesResPath;
    if (!spriteFramesResPath && inferredRole === 'player') {
      const texRes = resolvedAssets?.canvasTextureResPath ?? resolvedAssets?.spriteResPath;
      const fallbackClipNames = ['idle', 'run', 'jump', 'fall', 'attack', 'hurt', 'death'];
      const extBlock = texRes
        ? [`[ext_resource type="Texture2D" path="${texRes}" id="1_tex"]\n`]
        : [];
      const blocks = fallbackClipNames.map((name) => {
        const frameEntry = texRes ? '{\n"duration": 1.0,\n"texture": ExtResource("1_tex")\n}' : '';
        const loopStr = name === 'idle' || name === 'run' || name === 'fall' ? 'true' : 'false';
        return `{\n"frames": [${frameEntry}],\n"loop": ${loopStr},\n"name": &"${name}",\n"speed": 10.0\n}`;
      });
      const fallbackRel = `${subpath}/${slug}/${slug}_frames.tres`;
      files.push({
        relativePath: fallbackRel,
        content: [
          `[gd_resource type="SpriteFrames" load_steps=${texRes ? 2 : 1} format=3]`,
          '',
          ...extBlock,
          '[resource]',
          `animations = [${blocks.join(', ')}]`,
          '',
        ].join('\n'),
      });
      spriteFramesResPath = `res://${fallbackRel}`;
    }

    const clips =
      'clips' in ent && Array.isArray(ent.clips) && ent.clips.length > 0
        ? ent.clips.map((c) => ({
            name: String(c.name || 'idle'),
            frameCount:
              'frameCount' in c && typeof c.frameCount === 'number' && Number.isFinite(c.frameCount)
                ? c.frameCount
                : 4,
            fps: typeof c.fps === 'number' && Number.isFinite(c.fps) ? c.fps : 8,
            loop: Boolean(c.loop),
          }))
        : undefined;
    const prefabInput: ComposableEntityInput = {
      slug,
      displayName: ent.displayName,
      role: inferredRole,
      maxHp,
      controllerScriptResPath,
      topDownMovement: activeTemplate.topDownMovement,
      ...(clips ? { animationClips: clips } : {}),
      ...(moveSpeedPx !== undefined ? { moveSpeedPx } : {}),
      ...(jumpVelocityPx !== undefined ? { jumpVelocityPx } : {}),
      ...(attackDamage !== undefined ? { attackDamage } : {}),
      ...(resolvedAssets?.spriteResPath ? { spriteResPath: resolvedAssets.spriteResPath } : {}),
      ...(resolvedAssets?.canvasTextureResPath
        ? { canvasTextureResPath: resolvedAssets.canvasTextureResPath }
        : {}),
      ...(spriteFramesResPath ? { spriteFramesResPath } : {}),
      ...(resolvedAssets?.shaderMatResPath
        ? { shaderMatResPath: resolvedAssets.shaderMatResPath }
        : {}),
      ...(resolvedAssets?.audioResPath ? { audioResPath: resolvedAssets.audioResPath } : {}),
      isPixelArt: input.isPixelArt,
    };
    files.push({
      relativePath: `${subpath}/${slug}/${slug}_prefab.tscn`,
      content: exportComposableEntityTscn(prefabInput),
    });
  }

  const plugin = exportNibgridSyncPlugin();
  files.push({
    relativePath: 'addons/nibgrid_sync/plugin.cfg',
    content: plugin.pluginCfg,
  });
  files.push({
    relativePath: 'addons/nibgrid_sync/nibgrid_sync.gd',
    content: plugin.pluginGd,
  });

  for (const linkFile of exportNibgridLinkPlugin()) {
    files.push(linkFile);
  }

  const manifestPaths = Array.from(
    new Set([
      ...(input.managedFiles ?? []),
      ...files.map((f) => f.relativePath),
      '.nibgrid_sync_manifest.json',
    ]),
  ).sort();

  files.push({
    relativePath: '.nibgrid_sync_manifest.json',
    content: `${JSON.stringify(
      {
        generator: 'nibgrid-m51',
        templateId: input.templateId,
        projectName: input.projectName,
        entityCount: targetEntities.length,
        managedFiles: manifestPaths,
      },
      null,
      2,
    )}\n`,
  });

  return files;
}
