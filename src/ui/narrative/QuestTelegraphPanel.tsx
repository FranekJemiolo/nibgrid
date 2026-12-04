import { ScrollText, Skull, Sparkles } from 'lucide-react';
import { type QuestBossPack } from '../../domain/questBossExpansion';

interface QuestTelegraphPanelProps {
  readonly pack: QuestBossPack;
  readonly onRegenerate: () => void;
}

/**
 * Displays structured M91 multi-step NPC quest chains and multi-phase boss telegraph
 * patterns alongside one-click deterministic generation from the project's active GDD.
 */
export function QuestTelegraphPanel({ pack, onRegenerate }: QuestTelegraphPanelProps) {
  return (
    <div
      data-testid="quest-telegraph-panel"
      className="mt-4 grid grid-cols-1 gap-3 border-t border-[var(--border-hairline)] pt-4 lg:grid-cols-2"
    >
      <section
        data-testid="quest-chains-panel"
        className="space-y-2 rounded-lg border border-slate-800 bg-[var(--bg-surface)] p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h4 className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-amber-200 uppercase">
            <ScrollText className="h-3.5 w-3.5 text-amber-400" />
            NPC Quest Chains ({pack.quests.length})
          </h4>
          <button
            type="button"
            data-testid="generate-quests-telegraphs-btn"
            onClick={onRegenerate}
            className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25"
          >
            <Sparkles className="h-3 w-3" />
            Sync from GDD
          </button>
        </div>

        <div className="space-y-2">
          {pack.quests.map((quest) => (
            <div
              key={quest.id}
              className="rounded border border-slate-800 bg-[var(--bg-panel)] p-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white">{quest.title}</span>
                <span className="font-mono text-[10px] text-emerald-300">{quest.rewardLabel}</span>
              </div>
              <ol className="mt-1.5 space-y-1 text-[11px] text-slate-300">
                {quest.steps.map((step, idx) => (
                  <li key={step.id}>
                    <span className="font-mono text-amber-300">{idx + 1}.</span> [{step.kind}]{' '}
                    {step.summary}
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      </section>

      <section
        data-testid="boss-telegraphs-panel"
        className="space-y-2 rounded-lg border border-slate-800 bg-[var(--bg-surface)] p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h4 className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-rose-200 uppercase">
            <Skull className="h-3.5 w-3.5 text-rose-400" />
            Boss Telegraph Patterns ({pack.bossTelegraphs[0]?.telegraphs.length ?? 0} phases)
          </h4>
          <span className="font-mono text-[10px] text-slate-400">data/boss_telegraphs.json</span>
        </div>

        <div className="space-y-2">
          {pack.bossTelegraphs.map((boss) => (
            <div
              key={boss.bossId}
              className="space-y-1.5 rounded border border-slate-800 bg-[var(--bg-panel)] p-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white">{boss.bossDisplayName}</span>
                <span className="font-mono text-[10px] text-slate-400">{boss.roomSlug}</span>
              </div>
              {boss.telegraphs.map((t) => (
                <div
                  key={`${boss.bossId}-${t.stepIndex}`}
                  className="flex flex-col gap-0.5 rounded border border-slate-800/80 bg-slate-950/60 px-2 py-1 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-rose-200">{t.label}</span>
                    <span
                      className="rounded px-1.5 py-0.5 font-mono text-[10px] text-slate-950 font-semibold"
                      style={{ backgroundColor: t.warningColorHex }}
                    >
                      {t.attackShape} · {t.telegraphDurationSec}s windup · {t.damage} dmg
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-400">Safe zone: {t.safeZoneHint}</p>
                </div>
              ))}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
