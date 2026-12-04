import { validateGameDesignSpecCoherence, type GameDesignSpec } from '../../domain/gameDesignSpec';
import type { GddChangeRequestProposal } from '../../domain/gddDiff';
import { repository } from '../../db/database';
import { Sparkles } from 'lucide-react';

export interface DirectorGddCardProps {
  readonly gameDesignSpec: GameDesignSpec | null;
  readonly gddUsedFallback: boolean;
  readonly setGameDesignSpec: (spec: GameDesignSpec) => void;
  readonly isRunning: boolean;
  readonly gddBusy: boolean;
  readonly changeRequestInput: string;
  readonly setChangeRequestInput: (v: string) => void;
  readonly pendingGddProposal: GddChangeRequestProposal | null;
  readonly setPendingGddProposal: (p: GddChangeRequestProposal | null) => void;
  readonly onGenerateGdd: () => Promise<void>;
  readonly onPreviewGddChange: () => Promise<void>;
  readonly onAcceptGddChange: () => Promise<void>;
}

export function DirectorGddCard({
  gameDesignSpec,
  gddUsedFallback,
  setGameDesignSpec,
  isRunning,
  gddBusy,
  changeRequestInput,
  setChangeRequestInput,
  pendingGddProposal,
  setPendingGddProposal,
  onGenerateGdd,
  onPreviewGddChange,
  onAcceptGddChange,
}: DirectorGddCardProps) {
  return (
    <section
      data-testid="director-gdd-panel"
      className="space-y-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold tracking-wider text-zinc-400 uppercase">
              Game Design Spec (GDD-as-Code)
            </span>
            {gameDesignSpec && (
              <span
                data-testid="gdd-mode-badge"
                className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300"
              >
                {gddUsedFallback ? '$0 Deterministic' : 'LLM Authored'}
              </span>
            )}
          </div>
          <p className="text-[11px] text-zinc-400">
            {gameDesignSpec
              ? `${gameDesignSpec.coreLoop}`
              : 'No GDD spec saved yet — generate abilities, boss phases, gates & adaptive music stems.'}
          </p>
        </div>
        <button
          type="button"
          data-testid="director-generate-gdd-btn"
          disabled={isRunning || gddBusy}
          onClick={() => void onGenerateGdd()}
          className="inline-flex items-center gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
        >
          <Sparkles className="h-3.5 w-3.5" />
          {gddBusy ? 'Drafting...' : gameDesignSpec ? 'Regenerate GDD' : 'Generate GDD Spec'}
        </button>
      </div>

      {gameDesignSpec && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="rounded border border-[#2A2A2E] bg-[#141418] p-2 text-[11px]">
              <div className="font-semibold text-zinc-200">
                Abilities ({gameDesignSpec.abilities.filter((a) => a.enabled).length}/
                {gameDesignSpec.abilities.length})
              </div>
              <div className="mt-1 flex flex-wrap gap-1">
                {gameDesignSpec.abilities.map((ab) => (
                  <button
                    key={ab.id}
                    type="button"
                    data-testid={`gdd-ability-toggle-${ab.id}`}
                    onClick={() => {
                      const updated: GameDesignSpec = {
                        ...gameDesignSpec,
                        abilities: gameDesignSpec.abilities.map((it) =>
                          it.id === ab.id ? { ...it, enabled: !it.enabled } : it,
                        ),
                        updatedAt: Date.now(),
                      };
                      void repository.saveGameDesignSpec(updated).then(setGameDesignSpec);
                    }}
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                      ab.enabled
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                        : 'border-zinc-700 bg-zinc-900 text-zinc-400 line-through'
                    }`}
                  >
                    {ab.name}
                  </button>
                ))}
              </div>
            </div>
            <div
              data-testid="gdd-boss-summary"
              className="rounded border border-[#2A2A2E] bg-[#141418] p-2 text-[11px]"
            >
              <div className="font-semibold text-zinc-200">Boss Encounter</div>
              <div className="mt-1 text-zinc-400">
                {gameDesignSpec.bossEncounters[0]
                  ? `${gameDesignSpec.bossEncounters[0].displayName} (${gameDesignSpec.bossEncounters[0].maxHp} HP · ${gameDesignSpec.bossEncounters[0].phases.length} phases)`
                  : 'None configured'}
              </div>
            </div>
            <div className="rounded border border-[#2A2A2E] bg-[#141418] p-2 text-[11px]">
              <div className="font-semibold text-zinc-200">Audio &amp; Cutscenes</div>
              <div className="mt-1 text-zinc-400">
                Stems: {gameDesignSpec.musicStems.map((s) => s.id).join(' / ')} · Beats:{' '}
                {gameDesignSpec.introCutscene.length} ·{' '}
                {validateGameDesignSpecCoherence(gameDesignSpec).ok
                  ? 'Coherent ✓'
                  : 'Check warnings'}
              </div>
            </div>
          </div>

          {(gameDesignSpec.customMechanics?.length ?? 0) > 0 && (
            <div
              data-testid="director-custom-mechanics-panel"
              className="rounded border border-indigo-500/30 bg-indigo-950/20 p-2.5 text-[11px] text-indigo-100"
            >
              <div className="font-semibold text-indigo-200">
                Custom Mechanics Synthesized ({gameDesignSpec.customMechanics.length})
              </div>
              <ul className="mt-1 space-y-1">
                {gameDesignSpec.customMechanics.map((mod) => (
                  <li
                    key={mod.abilityId}
                    data-testid={`custom-mechanic-${mod.abilityId}`}
                    className="rounded border border-indigo-500/20 bg-black/25 px-2 py-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-emerald-300">{mod.scriptRelativePath}</span>
                      <span className="text-[10px] text-zinc-300">
                        attempts: {mod.attempts} ·{' '}
                        {mod.usedFallback ? 'fallback' : mod.providerIdUsed}
                      </span>
                    </div>
                    {mod.repairLog.length > 0 && (
                      <div className="mt-0.5 text-[10px] text-amber-300">
                        {mod.repairLog.join(' | ')}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 rounded border border-[#2A2A2E] bg-[#121216] p-2.5">
            <input
              type="text"
              data-testid="gdd-change-request-input"
              value={changeRequestInput}
              onChange={(e) => setChangeRequestInput(e.target.value)}
              placeholder='Change request (e.g. "make the boss a giant worm with 2 phases")'
              className="min-w-[240px] flex-1 rounded border border-[#2E2E35] bg-[#18181E] px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500"
            />
            <button
              type="button"
              data-testid="gdd-change-request-submit-btn"
              disabled={isRunning || gddBusy || !changeRequestInput.trim()}
              onClick={() => void onPreviewGddChange()}
              className="rounded border border-sky-500/45 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
            >
              Preview Diff
            </button>
          </div>

          {pendingGddProposal && (
            <div
              data-testid="gdd-change-diff-panel"
              className="space-y-2 rounded border border-sky-500/40 bg-sky-950/20 p-3 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-sky-200">
                  Proposed GDD Diff ({pendingGddProposal.diff.length} change(s))
                </span>
                <span
                  data-testid="gdd-diff-affected-nodes"
                  className="font-mono text-[10px] text-amber-300"
                >
                  Re-runs:{' '}
                  {pendingGddProposal.affectedNodeKinds.length > 0
                    ? pendingGddProposal.affectedNodeKinds.join(', ')
                    : 'none'}
                </span>
              </div>
              {pendingGddProposal.diff.length === 0 ? (
                <p className="text-[11px] text-zinc-400">
                  No structural changes detected from request.
                </p>
              ) : (
                <ul className="space-y-1 font-mono text-[11px]">
                  {pendingGddProposal.diff.map((entry) => (
                    <li
                      key={entry.path}
                      data-testid="gdd-diff-entry"
                      className="rounded border border-[#2A2A2E] bg-[#121216] px-2 py-1 text-zinc-200"
                    >
                      <span className="text-sky-300">[{entry.op}]</span> {entry.path} —{' '}
                      {entry.summary}
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  data-testid="gdd-change-accept-btn"
                  disabled={isRunning}
                  onClick={() => void onAcceptGddChange()}
                  className="rounded bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  Accept &amp; Apply Change
                </button>
                <button
                  type="button"
                  data-testid="gdd-change-cancel-btn"
                  onClick={() => setPendingGddProposal(null)}
                  className="rounded border border-[#2E2E35] bg-[#18181E] px-3 py-1 text-xs text-zinc-300 hover:text-white"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
