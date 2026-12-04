import type { QuestBossPack } from '../domain/questBossExpansion';
import type { VirtualSyncFile } from './godotPrefabAssembler';

/**
 * Serializes NPC quest chains into `res://data/quest_chains.json`.
 */
export function exportQuestChainsJson(pack: QuestBossPack): string {
  return `${JSON.stringify({ version: '1.0', quests: pack.quests }, null, 2)}\n`;
}

/**
 * Serializes multi-phase boss telegraph cues into `res://data/boss_telegraphs.json`.
 */
export function exportBossTelegraphsJson(pack: QuestBossPack): string {
  return `${JSON.stringify({ version: '1.0', bosses: pack.bossTelegraphs }, null, 2)}\n`;
}

/**
 * Generates typed Godot 4.3+ `QuestChainOverlay.gd` (`CanvasLayer`) tracking quest objectives
 * and active boss telegraph wind-up warnings.
 */
export function exportQuestChainOverlayGd(): string {
  return [
    'extends CanvasLayer',
    'class_name QuestChainOverlay',
    '',
    '@export var quest_data_path: String = "res://data/quest_chains.json"',
    '@export var telegraph_data_path: String = "res://data/boss_telegraphs.json"',
    'var active_quest_id: String = "quest_floodgate_seal"',
    'var active_step_index: int = 0',
    'var active_telegraph_label: String = ""',
    '',
    'func advance_step() -> void:',
    '\tactive_step_index += 1',
    '',
    'func show_boss_telegraph(label: String) -> void:',
    '\tactive_telegraph_label = label',
    '',
    'func get_active_summary() -> String:',
    '\treturn "%s#%d" % [active_quest_id, active_step_index]',
    '',
    'func run_self_test() -> Dictionary:',
    '\tactive_step_index = 0',
    '\tadvance_step()',
    '\tshow_boss_telegraph("Phase 1: pincer slam")',
    '\tvar ok: bool = active_step_index == 1 and active_telegraph_label != ""',
    '\treturn { "ok": ok, "summary": get_active_summary(), "telegraph": active_telegraph_label }',
    '',
  ].join('\n');
}

/**
 * Emits all M91 quest chains and boss telegraph files for turnkey Godot 4.3+ export.
 */
export function exportQuestBossFiles(pack: QuestBossPack): VirtualSyncFile[] {
  return [
    {
      relativePath: 'data/quest_chains.json',
      content: exportQuestChainsJson(pack),
    },
    {
      relativePath: 'data/boss_telegraphs.json',
      content: exportBossTelegraphsJson(pack),
    },
    {
      relativePath: 'scripts/systems/QuestChainOverlay.gd',
      content: exportQuestChainOverlayGd(),
    },
  ];
}
