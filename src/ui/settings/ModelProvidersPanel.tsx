import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArchiveRestore,
  CheckCircle2,
  Cpu,
  DollarSign,
  Download,
  FolderArchive,
  HardDrive,
  Link2,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { db } from '../../db/database';
import {
  backupProjectToGitHubRepo,
  backupProjectToLocalFolder,
  restoreProjectFromGitHubRepo,
  restoreProjectFromLocalFolder,
} from '../../sync/projectBackup';
import { formatByteSize } from '../../sync/storageHealth';
import {
  createDefaultModelProfiles,
  probeModelProviderHealth,
  resolveModelRoute,
  type ModelProviderProfile,
  type ModelTaskKind,
  type ProviderHealthStatus,
} from '../../../packages/model-router/src/routerCore';
import {
  createDefaultLocalStudioConfig,
  exportPortableSettingsJson,
  importPortableSettingsJson,
  type LocalStudioConfig,
} from '../../../packages/vscode-extension/src/firstRunConfig';
import { getActiveHostAdapter } from '../../platform/browserHostAdapter';
import { aggregateLedgerByTask, roundUsd } from '../../providers/costLedger';
import { deriveProfileAvailability, loadPersistedRoutingTable } from '../../providers/taskRouter';
import { useAppStore } from '../../store/useAppStore';

const LOCAL_CONFIG_STORAGE_KEY = 'nibgrid.localConfig.v1';

const TASK_LABELS: Record<ModelTaskKind, { readonly title: string; readonly subtitle: string }> = {
  'planning-composer': {
    title: 'Planning & Asset Composer (M37/M38)',
    subtitle: 'Single-prompt Vertical Slice planning & @-mention multi-tool edits',
  },
  'sprite-inpaint': {
    title: 'Sprite & Masked Inpainting (M3/M31)',
    subtitle: 'Sprite generation, ControlNet OpenPose strips & masked region redraws',
  },
  'vision-qa': {
    title: 'Art Director Vision QA (M32)',
    subtitle: 'Paginated contact-sheet critique for lighting, palette & 1× clarity',
  },
  audio: {
    title: 'Game Audio & Lyria / SFX (M14/M15)',
    subtitle: 'Procedural 16-bit WAV foley, Lyria music & Gemini SFX cues',
  },
  'game-design-architect': {
    title: 'Game Design Architect (M65)',
    subtitle: 'Structured GDD-as-Code generation: mechanics, progression gates & boss pacing',
  },
  'mechanics-coder': {
    title: 'Godot 4 Mechanics Coder (M66)',
    subtitle: 'Strictly typed AbilityModule, Boss FSM & EventBus GDScript synthesis',
  },
  'level-architect': {
    title: 'Multi-Layer Level Architect (M67)',
    subtitle: 'Jump-arc validated platforms, hazards, switches, lighting & secrets',
  },
  'narrative-writer': {
    title: 'Narrative & Quest Writer (M47/M68)',
    subtitle: 'Branching dialogues, NPC lore, cutscene beats & multi-locale copy',
  },
  'music-composer': {
    title: 'Adaptive Music Composer (M68)',
    subtitle: 'Crossfading explore, combat & boss stems synchronized to EventBus signals',
  },
  'playtest-agent': {
    title: 'Playtest Triage Analyst (M69)',
    subtitle: 'Interprets headless Godot telemetry & proposes minimal scene/balance fixes',
  },
};

function loadPersistedLocalConfig(): LocalStudioConfig {
  if (typeof window === 'undefined') return createDefaultLocalStudioConfig();
  try {
    const raw = window.localStorage.getItem(LOCAL_CONFIG_STORAGE_KEY);
    if (!raw) return createDefaultLocalStudioConfig();
    return importPortableSettingsJson(raw);
  } catch {
    return createDefaultLocalStudioConfig();
  }
}

export function ModelProvidersPanel() {
  const {
    modelSettingsOpen,
    setModelSettingsOpen,
    providers,
    activeProject,
    routingTable,
    setRoutingTable,
    providerAvailability,
    setProviderAvailability,
    budgetCapUsd,
    setBudgetCapUsd,
    costLedgerEntries,
    clearCostLedger,
    budgetBanner,
    storageHealth,
    refreshStorageHealth,
    refreshProjects,
    navigate,
  } = useAppStore();

  const [profiles] = useState<ModelProviderProfile[]>(() => createDefaultModelProfiles());
  const [localConfig, setLocalConfig] = useState<LocalStudioConfig>(loadPersistedLocalConfig);
  const [portableSettingsDraft, setPortableSettingsDraft] = useState<string>(() =>
    exportPortableSettingsJson({
      ...loadPersistedLocalConfig(),
      taskRoutingTable: loadPersistedRoutingTable(),
    }),
  );
  const [portableStatus, setPortableStatus] = useState<string | null>(null);
  const [healthMap, setHealthMap] = useState<Record<string, ProviderHealthStatus>>({});
  const [linkStatus, setLinkStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [ghOwner, setGhOwner] = useState('');
  const [ghRepo, setGhRepo] = useState('');
  const [ghBranch, setGhBranch] = useState('main');
  const [ghPath, setGhPath] = useState('');
  const [ghToken, setGhToken] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const merged = { ...localConfig, taskRoutingTable: routingTable };
      window.localStorage.setItem(LOCAL_CONFIG_STORAGE_KEY, exportPortableSettingsJson(merged));
    } catch {
      // Ignore invalid draft or storage quota restrictions
    }
  }, [localConfig, routingTable]);

  // Reflect configured cloud/local entries in availability until an explicit ping tests them
  const effectiveAvailability = useMemo<Record<string, boolean>>(
    () => deriveProfileAvailability(providers, providerAvailability),
    [providerAvailability, providers],
  );

  const ledgerByTask = useMemo(() => aggregateLedgerByTask(costLedgerEntries), [costLedgerEntries]);
  const totalSpentUsd = useMemo(
    () =>
      roundUsd(
        costLedgerEntries
          .filter((e) => e.status === 'completed')
          .reduce((sum, e) => sum + e.actualUsd, 0),
      ),
    [costLedgerEntries],
  );

  if (!modelSettingsOpen) {
    return null;
  }

  const handleLinkAntigravity = async () => {
    setBusy(true);
    try {
      const host = getActiveHostAdapter();
      const res = await host.antigravity.linkAntigravityMcp({
        configDir: '~/.gemini/config',
        workspacePath: activeProject?.name ?? 'nibgrid-workspace',
      });
      setLinkStatus(res.backupPath ? `${res.message} (Backup: ${res.backupPath})` : res.message);
      if (res.ok) {
        setProviderAvailability({ ...providerAvailability, 'antigravity-acp': true });
      }
    } catch (err) {
      setLinkStatus(err instanceof Error ? err.message : 'Failed to link Google Antigravity MCP.');
    } finally {
      setBusy(false);
    }
  };

  const handlePingProviders = async () => {
    setBusy(true);
    try {
      const host = getActiveHostAdapter();
      const detectRes = await host.antigravity.detectAntigravity();
      const nextAvail: Record<string, boolean> = { ...effectiveAvailability };
      const nextHealth: Record<string, ProviderHealthStatus> = {};

      const fetchFn =
        typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined;
      for (const prof of profiles) {
        const matchingVault =
          prof.kind === 'cloud-byok'
            ? providers.find((p) => p.kind === 'gemini' && p.enabled && p.apiKey.trim().length > 0)
            : prof.kind === 'openai-compatible'
              ? providers.find(
                  (p) => p.kind === 'openai-compatible' && p.enabled && p.apiKey.trim().length > 0,
                )
              : undefined;
        const status = await probeModelProviderHealth(prof, {
          fetchImpl: fetchFn,
          timeoutMs: 2500,
          antigravityDetected:
            detectRes.detected || Boolean(providerAvailability['antigravity-acp']),
          secrets: matchingVault?.apiKey ? [matchingVault.apiKey] : [],
        });
        nextHealth[prof.id] = status;
        nextAvail[prof.id] = status.ok;
      }

      setProviderAvailability(nextAvail);
      setHealthMap(nextHealth);
    } finally {
      setBusy(false);
    }
  };

  const updatePrimaryRoute = (task: ModelTaskKind, primaryId: string) => {
    setRoutingTable(
      {
        ...routingTable,
        [task]: {
          ...routingTable[task],
          primaryId,
        },
      },
      true,
    );
  };

  return (
    <div
      data-testid="model-providers-panel"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[#2A2A2E] bg-[#16161A] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#2A2A2E] bg-[#1C1C22] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/40">
              <Cpu className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Pluggable ModelRouter & Google Antigravity Auto-Linker
              </h2>
              <p className="text-[11px] text-zinc-400">
                Route tasks across Antigravity ACP/MCP, LiteRT (.litertlm), Ollama/LM Studio,
                ComfyUI & Cloud Keychain with $0.00 fallback
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="close-models-btn"
            onClick={() => setModelSettingsOpen(false)}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* 1. Google Antigravity Linker */}
          <div
            data-testid="antigravity-linker-card"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-500/40 bg-sky-950/20 p-4"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <Link2 className="h-4 w-4 text-sky-400" />
                <h3 className="text-xs font-semibold text-zinc-100">
                  Google Antigravity 1-Click MCP Integration (`~/.gemini/config/mcp_config.json`)
                </h3>
              </div>
              <p className="text-[11px] text-zinc-400">
                Safely registers Nibgrid Studio&apos;s 9 MCP tools (`run_vertical_slice`, M38 tools)
                after writing a timestamped `.bak` backup with zero credential serialization.
              </p>
              {linkStatus && (
                <p
                  data-testid="antigravity-link-status"
                  className="mt-1 rounded border border-emerald-500/40 bg-emerald-950/35 px-2.5 py-1 text-[11px] text-emerald-200"
                >
                  {linkStatus}
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                data-testid="ping-providers-btn"
                disabled={busy}
                onClick={() => void handlePingProviders()}
                className="inline-flex items-center gap-1.5 rounded border border-[#2E2E35] bg-[#1B1B20] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-zinc-500 disabled:opacity-50"
              >
                <Activity className="h-3.5 w-3.5 text-amber-400" />
                Ping Providers
              </button>
              <button
                type="button"
                data-testid="link-antigravity-btn"
                disabled={busy}
                onClick={() => void handleLinkAntigravity()}
                className="inline-flex items-center gap-1.5 rounded bg-sky-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
              >
                <PlugZap className="h-3.5 w-3.5" />
                Link Google Antigravity
              </button>
            </div>
          </div>

          {/* 2. Provider Profiles */}
          <div data-testid="model-provider-list" className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Pluggable Model & Runtime Backends
            </h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {profiles.map((prof) => {
                const status = healthMap[prof.id];
                const isOnline = Boolean(effectiveAvailability[prof.id]);
                return (
                  <div
                    key={prof.id}
                    data-testid={`model-profile-${prof.id}`}
                    className="rounded-lg border border-[#2A2A2E] bg-[#121216] p-3 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-zinc-100">{prof.displayName}</span>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] ${
                          isOnline
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        {isOnline ? 'Online' : 'Offline · Fallback'}
                      </span>
                    </div>
                    <p className="mt-1 truncate font-mono text-[10px] text-zinc-400">
                      {prof.kind === 'antigravity-acp'
                        ? `${prof.command} ${prof.args.join(' ')} (${prof.model})`
                        : prof.kind === 'litert-local'
                          ? `${prof.accelerator} · :${prof.port}`
                          : prof.kind === 'openai-compatible' || prof.kind === 'comfyui-local'
                            ? prof.baseUrl
                            : prof.kind === 'cloud-byok'
                              ? `Keychain (${prof.provider})`
                              : '$0.00 deterministic'}
                    </p>
                    {status && (
                      <p className="mt-1.5 flex items-center gap-1 text-[10px] text-zinc-300">
                        {status.ok ? (
                          <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <RefreshCw className="h-3 w-3 text-amber-400" />
                        )}
                        {status.message}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3. Task-Level Routing Matrix */}
          <div
            data-testid="task-routing-table"
            className="space-y-2.5 rounded-lg border border-[#2A2A2E] bg-[#121216] p-4"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Per-Task Model Routing & Automatic Fallback
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                Zero-Crash Fallback Active
              </span>
            </div>

            <div className="space-y-2">
              {(Object.keys(TASK_LABELS) as ModelTaskKind[]).map((task) => {
                const resolved = resolveModelRoute(
                  task,
                  routingTable,
                  profiles,
                  effectiveAvailability,
                );
                return (
                  <div
                    key={task}
                    className="grid grid-cols-1 items-center gap-3 rounded border border-[#24242B] bg-[#18181E] p-2.5 sm:grid-cols-12"
                  >
                    <div className="sm:col-span-5">
                      <p className="text-xs font-semibold text-zinc-100">
                        {TASK_LABELS[task].title}
                      </p>
                      <p className="text-[10px] text-zinc-400">{TASK_LABELS[task].subtitle}</p>
                    </div>
                    <div className="sm:col-span-4">
                      <select
                        data-testid={`route-select-${task}`}
                        value={routingTable[task].primaryId}
                        onChange={(e) => updatePrimaryRoute(task, e.target.value)}
                        className="w-full rounded border border-[#2E2E35] bg-[#121216] px-2 py-1 text-xs text-zinc-100"
                      >
                        {profiles.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.displayName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="text-right sm:col-span-3">
                      <span
                        data-testid={`resolved-route-${task}`}
                        className="inline-block rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300"
                      >
                        Active: {resolved.profile.displayName}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3.5 Cost & Latency Ledger + Budget Cap (M73) */}
          <div
            data-testid="cost-ledger-panel"
            className="space-y-3 rounded-lg border border-[#2A2A2E] bg-[#121216] p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <DollarSign className="h-4 w-4 text-amber-400" />
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
                    Project Cost &amp; Latency Ledger + Budget Cap
                  </h3>
                  <p className="text-[11px] text-zinc-400">
                    Tracks estimated/actual spend and latency per routed task; halts new batches
                    before exceeding the cap.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span
                  data-testid="cost-ledger-total"
                  className="rounded border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 font-mono text-xs font-semibold text-amber-200"
                >
                  Total: ${totalSpentUsd.toFixed(3)}
                  {budgetCapUsd !== null ? ` / $${budgetCapUsd.toFixed(2)}` : ''}
                </span>
                <button
                  type="button"
                  data-testid="cost-ledger-reset-btn"
                  onClick={() => clearCostLedger()}
                  className="inline-flex items-center gap-1 rounded border border-[#2E2E35] bg-[#1B1B20] px-2.5 py-1 text-[11px] text-zinc-300 hover:border-zinc-500 hover:text-white"
                >
                  <Trash2 className="h-3 w-3" />
                  Reset Ledger
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-zinc-300">
                <span className="font-medium text-zinc-400">Budget Cap ($ USD):</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  data-testid="budget-cap-input"
                  value={budgetCapUsd === null ? '' : String(budgetCapUsd)}
                  onChange={(e) => {
                    const raw = e.target.value.trim();
                    if (!raw) {
                      setBudgetCapUsd(null);
                    } else {
                      const num = Number(raw);
                      if (Number.isFinite(num) && num >= 0) {
                        setBudgetCapUsd(num);
                      }
                    }
                  }}
                  placeholder="Unlimited (e.g. 2.00)"
                  className="w-40 rounded border border-[#2E2E35] bg-[#18181E] px-2.5 py-1 font-mono text-xs text-zinc-100"
                />
              </label>
              <span className="text-[11px] text-zinc-400">
                {costLedgerEntries.length} recorded event(s)
              </span>
            </div>

            {budgetBanner && (
              <div className="flex items-center gap-2 rounded border border-amber-500/45 bg-amber-950/35 px-3 py-2 text-xs text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>{budgetBanner}</span>
              </div>
            )}

            {ledgerByTask.length > 0 && (
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {ledgerByTask.map((row) => (
                  <div
                    key={row.task}
                    className="flex items-center justify-between rounded border border-[#24242B] bg-[#18181E] px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="font-mono text-zinc-200">{row.task}</span>
                    <span className="font-mono text-zinc-400">
                      {row.callCount}× · ${row.totalUsd.toFixed(3)} · {row.avgLatencyMs}ms avg
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 4. Local Godot 4 & Portable Settings (M41B) */}
          <div
            data-testid="local-config-card"
            className="space-y-3 rounded-lg border border-[#2A2A2E] bg-[#121216] p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  Local Godot 4 &amp; Portable Settings (`nibgrid.settings.json`)
                </h3>
                <p className="text-[11px] text-zinc-400">
                  100% offline-usable with secret fields automatically stripped on export/import.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="export-portable-settings-btn"
                  onClick={() => {
                    try {
                      const json = exportPortableSettingsJson({
                        ...localConfig,
                        taskRoutingTable: routingTable,
                      });
                      setPortableSettingsDraft(json);
                      setPortableStatus(
                        'Exported clean nibgrid.settings.json (zero secrets included).',
                      );
                    } catch (err) {
                      setPortableStatus(
                        err instanceof Error ? err.message : 'Failed to export local settings.',
                      );
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded border border-[#2E2E35] bg-[#1B1B20] px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-zinc-500"
                >
                  <Download className="h-3 w-3 text-sky-400" />
                  Export JSON
                </button>
                <button
                  type="button"
                  data-testid="import-portable-settings-btn"
                  onClick={() => {
                    try {
                      const imported = importPortableSettingsJson(portableSettingsDraft);
                      setLocalConfig(imported);
                      setRoutingTable(imported.taskRoutingTable);
                      setPortableSettingsDraft(exportPortableSettingsJson(imported));
                      setPortableStatus(
                        'Imported nibgrid.settings.json (local routing + Godot path updated).',
                      );
                    } catch (err) {
                      setPortableStatus(
                        err instanceof Error ? err.message : 'Invalid nibgrid.settings.json input.',
                      );
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded bg-emerald-600/90 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
                >
                  <Upload className="h-3 w-3" />
                  Import JSON
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-[11px] text-zinc-300">
                <span className="block font-medium text-zinc-400">Godot 4 Executable Path</span>
                <input
                  type="text"
                  data-testid="godot-binary-input"
                  value={localConfig.godotBinaryPath}
                  onChange={(e) =>
                    setLocalConfig((prev) => ({ ...prev, godotBinaryPath: e.target.value }))
                  }
                  placeholder="godot"
                  className="w-full rounded border border-[#2E2E35] bg-[#18181E] px-2.5 py-1.5 font-mono text-xs text-zinc-100"
                />
              </label>
              <label className="space-y-1 text-[11px] text-zinc-300">
                <span className="block font-medium text-zinc-400">Default Godot res:// Subdir</span>
                <input
                  type="text"
                  data-testid="res-subdir-input"
                  value={localConfig.defaultResSyncSubdir}
                  onChange={(e) =>
                    setLocalConfig((prev) => ({ ...prev, defaultResSyncSubdir: e.target.value }))
                  }
                  placeholder="assets/nibgrid"
                  className="w-full rounded border border-[#2E2E35] bg-[#18181E] px-2.5 py-1.5 font-mono text-xs text-zinc-100"
                />
              </label>
            </div>

            <textarea
              data-testid="portable-settings-textarea"
              rows={5}
              value={portableSettingsDraft}
              onChange={(e) => setPortableSettingsDraft(e.target.value)}
              spellCheck={false}
              className="w-full rounded border border-[#2E2E35] bg-[#0D0D11] p-2.5 font-mono text-[10px] text-zinc-300"
            />
            {portableStatus && (
              <p
                data-testid="portable-settings-status"
                className="rounded border border-emerald-500/35 bg-emerald-950/30 px-2.5 py-1 text-[11px] text-emerald-200"
              >
                {portableStatus}
              </p>
            )}
          </div>

          {/* 5. M86 Browser Storage Persistence & Quota */}
          <div
            data-testid="storage-health-settings-card"
            className="space-y-3 rounded-lg border border-[#2A2A2E] bg-[#121216] p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-sky-400" />
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                    Storage Persistence &amp; Quota (Chromium)
                  </h3>
                  <p className="text-[11px] text-zinc-400">
                    Protects local IndexedDB assets and OPFS workspaces from browser eviction.
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="storage-request-persist-btn"
                onClick={() => void refreshStorageHealth(true)}
                className="inline-flex items-center gap-1.5 rounded border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/25"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Request Persistent Storage
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span
                data-testid="storage-persist-status"
                className={`rounded-full px-2.5 py-0.5 font-medium ${
                  storageHealth?.persisted
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-amber-500/15 text-amber-200'
                }`}
              >
                {storageHealth?.persisted ? 'Persistent (Protected)' : 'Best-Effort (Unpersisted)'}
              </span>
              <span data-testid="storage-quota-summary" className="font-mono text-zinc-300">
                {storageHealth
                  ? `${formatByteSize(storageHealth.usageBytes)} / ${formatByteSize(storageHealth.quotaBytes)} (${Math.round(storageHealth.usageRatio * 100)}%)`
                  : 'Checking storage estimate...'}
              </span>
            </div>
          </div>

          {/* 6. M86 Project Backup & Restore (Local Folder / GitHub) */}
          <div
            data-testid="project-backup-card"
            className="space-y-3 rounded-lg border border-[#2A2A2E] bg-[#121216] p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  Project Backup &amp; Restore (Local Folder / GitHub Repo)
                </h3>
                <p className="text-[11px] text-zinc-400">
                  Lossless SHA-256 verified project archive (.nibgrid.zip) with zero exported API
                  keys.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="backup-local-folder-btn"
                  disabled={backupBusy || !activeProject}
                  onClick={() => {
                    if (!activeProject) return;
                    setBackupBusy(true);
                    setBackupStatus(null);
                    void backupProjectToLocalFolder(db, activeProject.id)
                      .then((res) => {
                        setBackupStatus(
                          `Backed up ${res.filename} (${res.blobSha256s.length} hashed blobs) to "${res.folderName}".`,
                        );
                      })
                      .catch((err) => {
                        setBackupStatus(
                          err instanceof Error ? err.message : 'Local folder backup failed.',
                        );
                      })
                      .finally(() => setBackupBusy(false));
                  }}
                  className="inline-flex items-center gap-1.5 rounded border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                >
                  <FolderArchive className="h-3.5 w-3.5" />
                  Backup to Local Folder
                </button>
                <button
                  type="button"
                  data-testid="restore-local-folder-btn"
                  disabled={backupBusy}
                  onClick={() => {
                    setBackupBusy(true);
                    setBackupStatus(null);
                    void restoreProjectFromLocalFolder(db)
                      .then(async (res) => {
                        await refreshProjects();
                        await navigate({ screen: 'director', projectId: res.project.id });
                        setBackupStatus(
                          `Restored "${res.project.name}" (${res.blobSha256s.length} SHA-256 verified blobs).`,
                        );
                      })
                      .catch((err) => {
                        setBackupStatus(
                          err instanceof Error ? err.message : 'Local folder restore failed.',
                        );
                      })
                      .finally(() => setBackupBusy(false));
                  }}
                  className="inline-flex items-center gap-1.5 rounded border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-[11px] font-semibold text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
                >
                  <ArchiveRestore className="h-3.5 w-3.5" />
                  Restore from Local Folder
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">
              <input
                type="text"
                data-testid="backup-github-owner"
                value={ghOwner}
                onChange={(e) => setGhOwner(e.target.value)}
                placeholder="GitHub owner"
                className="rounded border border-[#2E2E35] bg-[#18181E] px-2.5 py-1.5 text-xs text-zinc-100"
              />
              <input
                type="text"
                data-testid="backup-github-repo"
                value={ghRepo}
                onChange={(e) => setGhRepo(e.target.value)}
                placeholder="Repo name"
                className="rounded border border-[#2E2E35] bg-[#18181E] px-2.5 py-1.5 text-xs text-zinc-100"
              />
              <input
                type="text"
                data-testid="backup-github-branch"
                value={ghBranch}
                onChange={(e) => setGhBranch(e.target.value)}
                placeholder="main"
                className="rounded border border-[#2E2E35] bg-[#18181E] px-2.5 py-1.5 text-xs text-zinc-100"
              />
              <input
                type="text"
                data-testid="backup-github-path"
                value={ghPath}
                onChange={(e) => setGhPath(e.target.value)}
                placeholder="backups/project.nibgrid.zip"
                className="rounded border border-[#2E2E35] bg-[#18181E] px-2.5 py-1.5 text-xs text-zinc-100"
              />
              <input
                type="password"
                data-testid="backup-github-token"
                value={ghToken}
                onChange={(e) => setGhToken(e.target.value)}
                placeholder="GitHub PAT (session only)"
                className="rounded border border-[#2E2E35] bg-[#18181E] px-2.5 py-1.5 text-xs text-zinc-100"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="backup-github-btn"
                disabled={
                  backupBusy ||
                  !activeProject ||
                  !ghOwner.trim() ||
                  !ghRepo.trim() ||
                  !ghToken.trim()
                }
                onClick={() => {
                  if (!activeProject) return;
                  setBackupBusy(true);
                  setBackupStatus(null);
                  void backupProjectToGitHubRepo(db, activeProject.id, {
                    owner: ghOwner,
                    repo: ghRepo,
                    branch: ghBranch,
                    path: ghPath,
                    token: ghToken,
                  })
                    .then((res) => {
                      setBackupStatus(
                        `Backed up ${res.path} to GitHub commit ${res.commitSha.slice(0, 7)} (${res.blobSha256s.length} blobs).`,
                      );
                    })
                    .catch((err) => {
                      setBackupStatus(err instanceof Error ? err.message : 'GitHub backup failed.');
                    })
                    .finally(() => setBackupBusy(false));
                }}
                className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-zinc-200 hover:border-zinc-500 disabled:opacity-50"
              >
                <Upload className="h-3 w-3 text-emerald-400" />
                Backup to GitHub Repo
              </button>
              <button
                type="button"
                data-testid="restore-github-btn"
                disabled={backupBusy || !ghOwner.trim() || !ghRepo.trim() || !ghPath.trim()}
                onClick={() => {
                  setBackupBusy(true);
                  setBackupStatus(null);
                  void restoreProjectFromGitHubRepo(db, {
                    owner: ghOwner,
                    repo: ghRepo,
                    branch: ghBranch,
                    path: ghPath,
                    token: ghToken,
                  })
                    .then(async (res) => {
                      await refreshProjects();
                      await navigate({ screen: 'director', projectId: res.project.id });
                      setBackupStatus(
                        `Restored "${res.project.name}" from GitHub (${res.blobSha256s.length} SHA-256 verified blobs).`,
                      );
                    })
                    .catch((err) => {
                      setBackupStatus(
                        err instanceof Error ? err.message : 'GitHub restore failed.',
                      );
                    })
                    .finally(() => setBackupBusy(false));
                }}
                className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-zinc-200 hover:border-zinc-500 disabled:opacity-50"
              >
                <Download className="h-3 w-3 text-sky-400" />
                Restore from GitHub Repo
              </button>
            </div>

            {backupStatus && (
              <p
                data-testid="backup-status-notice"
                className="rounded border border-emerald-500/35 bg-emerald-950/30 px-2.5 py-1.5 text-[11px] text-emerald-200"
              >
                {backupStatus}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
