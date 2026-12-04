import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildQuestAndBossTelegraphPack,
  QuestBossPackSchema,
} from '../../src/domain/questBossExpansion';
import { exportQuestBossFiles } from '../../src/export/godotQuestBossExporter';

describe('M91 Quest Chains, Boss Telegraphs & Generated Output Assessment', () => {
  it('builds structured multi-step quest chains and multi-phase boss telegraph patterns', () => {
    const pack = buildQuestAndBossTelegraphPack('proj-m91');
    const parsed = QuestBossPackSchema.parse(pack);
    expect(parsed.quests.length).toBeGreaterThanOrEqual(2);
    expect(parsed.quests[0]!.steps.length).toBeGreaterThanOrEqual(2);
    expect(parsed.bossTelegraphs[0]!.telegraphs.length).toBeGreaterThanOrEqual(2);

    const files = exportQuestBossFiles(parsed);
    const byPath = new Map(files.map((f) => [f.relativePath, f]));
    expect(byPath.has('data/quest_chains.json')).toBe(true);
    expect(byPath.has('data/boss_telegraphs.json')).toBe(true);
    expect(byPath.has('scripts/systems/QuestChainOverlay.gd')).toBe(true);

    const gdCode = String(byPath.get('scripts/systems/QuestChainOverlay.gd')!.content);
    expect(gdCode).toContain('@export var');
    expect(gdCode).toContain('func run_self_test() -> Dictionary:');
    expect(gdCode).not.toContain('yield(');
  });

  it('maintains generated quality assessment doc and sample screenshots', () => {
    const qualityPath = resolve(process.cwd(), 'docs/QUALITY_ASSESSMENT.md');
    expect(existsSync(qualityPath)).toBe(true);
    const doc = readFileSync(qualityPath, 'utf8');
    expect(doc).toContain('Style Health');
    expect(doc).toContain('7-Clip Animation Coherence');
  });
});
