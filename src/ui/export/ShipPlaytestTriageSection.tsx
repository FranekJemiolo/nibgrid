import type { ChangeEvent, MutableRefObject } from 'react';
import { Copy, Gamepad2, Terminal } from 'lucide-react';
import { GAMEKIT_TEMPLATES, type GameKitTemplateId } from '../../export/godotGameKitExporter';
import type {
  LocalPlaytestAuditSummary,
  PlaytestTriageDirective,
} from '../../processing/playtestTriage';

export interface ShipTemplateAndTriageProps {
  readonly selectedTemplate: GameKitTemplateId;
  readonly onSelectTemplate: (id: GameKitTemplateId) => void;
  readonly rogueliteSeed: number;
  readonly onChangeRogueliteSeed: (seed: number) => void;
  readonly effectiveRoomCount: number;
  readonly rogueliteLayoutHash: string;
}

export function ShipGameKitTemplatePicker({
  selectedTemplate,
  onSelectTemplate,
  rogueliteSeed,
  onChangeRogueliteSeed,
  effectiveRoomCount,
  rogueliteLayoutHash,
}: ShipTemplateAndTriageProps) {
  return (
    <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
      <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-wider text-slate-300 uppercase">
        <Gamepad2 className="h-3.5 w-3.5 text-indigo-400" />
        Godot 4.3+ Starter GameKit Template
      </h3>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {GAMEKIT_TEMPLATES.map((tpl) => {
          const active = selectedTemplate === tpl.id;
          return (
            <button
              key={tpl.id}
              type="button"
              data-testid={`gamekit-template-${tpl.id}`}
              onClick={() => onSelectTemplate(tpl.id)}
              className={`rounded border p-2.5 text-left text-xs transition-colors ${
                active
                  ? 'border-emerald-400 bg-emerald-500/15 text-white'
                  : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-600'
              }`}
            >
              <div className="font-semibold">{tpl.label}</div>
              <div className="mt-1 text-[11px] text-slate-400">{tpl.description}</div>
            </button>
          );
        })}
      </div>
      {selectedTemplate === 'roguelite' && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded border border-slate-800 bg-slate-900/70 p-2.5 text-xs text-slate-200">
          <label className="flex items-center gap-2 font-medium">
            <span>Roguelite Dungeon Seed</span>
            <input
              type="number"
              data-testid="ship-roguelite-seed-input"
              value={rogueliteSeed}
              onChange={(e) => {
                const next = Number(e.target.value);
                onChangeRogueliteSeed(Number.isFinite(next) ? Math.trunc(next) : 42);
              }}
              className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
            />
          </label>
          <span data-testid="ship-roguelite-rooms-summary" className="text-[11px] text-emerald-300">
            {effectiveRoomCount} seeded procedural rooms · hash {rogueliteLayoutHash}
          </span>
        </div>
      )}
    </div>
  );
}

export interface ShipPlaytestTriageSectionProps {
  readonly playtestReportInputRef: MutableRefObject<HTMLInputElement | null>;
  readonly auditSummary: LocalPlaytestAuditSummary | null;
  readonly isAuditing: boolean;
  readonly triageDirectives: readonly PlaytestTriageDirective[];
  readonly onImportPlaytestReport: (e: ChangeEvent<HTMLInputElement>) => void;
  readonly onAutoRepairReachability: () => Promise<void>;
  readonly onRunAutotestAudit: () => Promise<void>;
}

export function ShipPlaytestTriageSection({
  playtestReportInputRef,
  auditSummary,
  isAuditing,
  triageDirectives,
  onImportPlaytestReport,
  onAutoRepairReachability,
  onRunAutotestAudit,
}: ShipPlaytestTriageSectionProps) {
  return (
    <div
      data-testid="ship-autotest-panel"
      className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold tracking-wider text-slate-300 uppercase">
          Automated Playtest &amp; Reachability Triage
        </h3>
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={playtestReportInputRef}
            type="file"
            accept=".json"
            data-testid="ship-import-playtest-input"
            onChange={onImportPlaytestReport}
            className="hidden"
          />
          <button
            type="button"
            data-testid="ship-import-playtest-btn"
            onClick={() => playtestReportInputRef.current?.click()}
            className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-200 hover:border-slate-500"
          >
            Import playtest_report.json
          </button>
          {auditSummary && auditSummary.unreachableTargetCount > 0 && (
            <button
              type="button"
              data-testid="ship-repair-reachability-btn"
              disabled={isAuditing}
              onClick={() => void onAutoRepairReachability()}
              className="rounded border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
            >
              Auto-Repair Unreachable Gaps ({auditSummary.unreachableTargetCount})
            </button>
          )}
          <button
            type="button"
            data-testid="ship-run-autotest-btn"
            disabled={isAuditing}
            onClick={() => void onRunAutotestAudit()}
            className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {isAuditing ? 'Auditing...' : 'Run Playtest Audit'}
          </button>
        </div>
      </div>
      <p className="mb-2 text-[11px] text-slate-400">
        Proves Layer-1 jump-arc reachability in-browser and pairs with headless{' '}
        <code>godot4 --headless --path . --script res://addons/nibgrid_autotest/run_bot.gd</code>.
      </p>
      {triageDirectives.length > 0 && (
        <div data-testid="ship-triage-results" className="space-y-1.5">
          {triageDirectives.map((dir) => (
            <div
              key={dir.id}
              className={`rounded border px-2.5 py-1.5 text-[11px] ${
                dir.severity === 'error'
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                  : dir.severity === 'warn'
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                    : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
              }`}
            >
              <div className="font-semibold">{dir.title}</div>
              <div className="text-[10px] opacity-90">{dir.details}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ShipHeadlessCheckBox({
  cmd,
  copiedCli,
  onCopyCli,
}: {
  readonly cmd: string;
  readonly copiedCli: boolean;
  readonly onCopyCli: () => void;
}) {
  return (
    <div
      data-testid="ship-headless-check-box"
      className="flex flex-col gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-xs text-slate-200"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-white">
          <Terminal className="h-3.5 w-3.5 text-emerald-400" />
          <span>Headless Godot 4 Verification</span>
        </div>
        <button
          type="button"
          data-testid="ship-copy-headless-cli-btn"
          onClick={onCopyCli}
          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:border-slate-500 hover:text-white"
        >
          <Copy className="h-3 w-3" />
          {copiedCli ? 'Copied' : 'Copy CLI'}
        </button>
      </div>
      <p className="text-[11px] text-slate-400">
        Run in your bound Godot folder after syncing to compile-check all `.gd` and `.tscn` scenes
        headlessly (auto-run inside the VS Code Extension):
      </p>
      <code className="overflow-x-auto rounded border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-[10px] text-emerald-300">
        {cmd}
      </code>
    </div>
  );
}
