import type { Dispatch, SetStateAction } from 'react';
import { Save } from 'lucide-react';
import { feelProfileFromLegacyPhysics, type FeelProfile } from '../../domain/feelProfile';
import type { PlaytestJuiceConfig } from '../../processing/playtestEngineCore';
import { ScrubInput } from '../primitives/ScrubInput';
import { GameFeelTuningPanel } from './GameFeelTuningPanel';

export interface EntityPlaytestSidebarProps {
  readonly config: PlaytestJuiceConfig;
  readonly setConfig: Dispatch<SetStateAction<PlaytestJuiceConfig>>;
  readonly savingStats: boolean;
  readonly statusNotice: string | null;
  readonly onApplyStats: () => Promise<void>;
}

export function EntityPlaytestSidebar({
  config,
  setConfig,
  savingStats,
  statusNotice,
  onApplyStats,
}: EntityPlaytestSidebarProps) {
  return (
    <aside className="flex w-full shrink-0 flex-col gap-3 overflow-y-auto border-t border-[var(--border-hairline)] bg-[var(--bg-panel)] p-4 text-xs md:w-72 md:border-t-0 md:border-l">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold tracking-wide text-slate-300 uppercase">
          Live Game Juice
        </span>
        <select
          data-testid="playtest-mode-select"
          value={config.mode}
          onChange={(e) =>
            setConfig((prev) => ({
              ...prev,
              mode: e.target.value as PlaytestJuiceConfig['mode'],
            }))
          }
          className="rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2 py-0.5 text-[11px] text-slate-200"
        >
          <option value="side-platformer">Side-Platformer</option>
          <option value="top-down">Top-Down (8-Way)</option>
        </select>
      </div>

      <div className="space-y-2">
        <ScrubInput
          label="Move Speed"
          testId="playtest-scrub-move-speed"
          value={config.moveSpeedPx}
          min={20}
          max={400}
          step={5}
          unit="px/s"
          onChange={(moveSpeedPx) => setConfig((prev) => ({ ...prev, moveSpeedPx }))}
        />
        <ScrubInput
          label="Gravity"
          testId="playtest-scrub-gravity"
          value={config.gravityPx}
          min={100}
          max={2000}
          step={20}
          disabled={config.mode === 'top-down'}
          onChange={(gravityPx) => setConfig((prev) => ({ ...prev, gravityPx }))}
        />
        <ScrubInput
          label="Hitstop"
          testId="playtest-scrub-hitstop"
          value={config.hitstopMs}
          min={0}
          max={250}
          step={5}
          unit="ms"
          onChange={(hitstopMs) => setConfig((prev) => ({ ...prev, hitstopMs }))}
        />
        <ScrubInput
          label="Screen Shake"
          testId="playtest-scrub-shake"
          value={config.screenShakePx}
          min={0}
          max={24}
          step={1}
          unit="px"
          onChange={(screenShakePx) => setConfig((prev) => ({ ...prev, screenShakePx }))}
        />
        <ScrubInput
          label="Knockback"
          testId="playtest-scrub-knockback"
          value={config.knockbackPx}
          min={0}
          max={320}
          step={10}
          unit="px"
          onChange={(knockbackPx) => setConfig((prev) => ({ ...prev, knockbackPx }))}
        />
        <ScrubInput
          label="Flash"
          testId="playtest-scrub-flash"
          value={config.flashDurationMs}
          min={0}
          max={400}
          step={10}
          unit="ms"
          onChange={(flashDurationMs) => setConfig((prev) => ({ ...prev, flashDurationMs }))}
        />
        <ScrubInput
          label="Attack Damage"
          testId="playtest-scrub-damage"
          value={config.attackDamage}
          min={1}
          max={100}
          step={1}
          onChange={(attackDamage) =>
            setConfig((prev) => ({ ...prev, attackDamage: Math.round(attackDamage) }))
          }
        />
      </div>

      <GameFeelTuningPanel
        compact
        value={
          config.feelProfile ??
          feelProfileFromLegacyPhysics({
            moveSpeedPx: config.moveSpeedPx,
            jumpVelocityPx: config.jumpVelocityPx,
            gravityPx: config.gravityPx,
            hitstopMs: config.hitstopMs,
          })
        }
        onChange={(nextFeel: FeelProfile) =>
          setConfig((prev) => ({
            ...prev,
            moveSpeedPx: nextFeel.move_speed,
            jumpVelocityPx: nextFeel.jump_velocity,
            gravityPx: Math.min(2400, nextFeel.gravity_up),
            hitstopMs: Math.min(250, Math.round(nextFeel.hitstop * 1000)),
            feelProfile: nextFeel,
          }))
        }
      />

      {statusNotice && (
        <div
          data-testid="playtest-status-notice"
          className="rounded border border-emerald-500/40 bg-emerald-500/15 p-2 text-[11px] text-emerald-200"
        >
          {statusNotice}
        </div>
      )}

      <button
        type="button"
        data-testid="playtest-apply-stats-btn"
        disabled={savingStats}
        onClick={() => void onApplyStats()}
        className="mt-auto flex items-center justify-center gap-1.5 rounded bg-[#F5B82E] px-3 py-2 text-xs font-semibold text-zinc-950 hover:bg-[#fbcb57] disabled:opacity-50"
      >
        <Save className="h-3.5 w-3.5" />
        {savingStats ? 'Applying...' : 'Apply Stats to Entity .gd'}
      </button>
    </aside>
  );
}
