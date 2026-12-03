import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  Mic,
  ShieldAlert,
  Sparkles,
  Square,
} from 'lucide-react';
import type { TaskRoutingTable } from '../../../packages/model-router/src/routerCore';
import { db } from '../../db/database';
import {
  ASSET_MANIFEST_CATEGORIES,
  ASSET_MANIFEST_CATEGORY_LABELS,
  deriveAssetManifest,
  type AssetManifestCategory,
  type AssetManifestItem,
  type AssetManifestWorkshopLink,
} from '../../domain/assetManifest';
import { validateManifestSfxBindings } from '../../domain/audioGameplay';
import type { EntityDefinition } from '../../domain/entitySchema';
import type { GameDesignSpec } from '../../domain/gameDesignSpec';
import {
  SFX_SIGNAL_BINDING_VALUES,
  type AudioAsset,
  type Project,
  type ProviderConfig,
  type SfxSignalBinding,
  type SpriteNode,
} from '../../domain/schemas';
import type { GameKitTemplateId } from '../../export/godotGameKitExporter';
import type { GodotGraphValidationReport } from '../../export/godotProjectCompiler';
import type { ProjectNarrativeBundle } from '../../narrative/dialogueSchemas';
import type { StoredRoomRecord } from '../../processing/roomLayoutCore';
import {
  estimateManifestBatchCost,
  runAssetManifestBatchFill,
} from '../../providers/assetManifestBatchFill';
import { ProjectCostLedger, type CostLedgerEntry } from '../../providers/costLedger';
import { useAppStore, type ScreenRoute } from '../../store/useAppStore';
import { collectAndValidateProjectGodotSyncFiles } from '../../sync/fsaaSyncEngine';
import type { WorldGraph } from '../../world/worldGraphCore';

export interface AssetManifestPanelProps {
  readonly project: Project;
  readonly genre: GameKitTemplateId;
  readonly gameDesignSpec: GameDesignSpec | null;
  readonly worldGraph: WorldGraph | null;
  readonly entities: readonly EntityDefinition[];
  readonly spriteNodes: readonly SpriteNode[];
  readonly audioAssets: readonly AudioAsset[];
  readonly rooms: readonly StoredRoomRecord[];
  readonly narrativeBundle: ProjectNarrativeBundle | null;
  readonly providers: readonly ProviderConfig[];
  readonly selectedProviderId: string | null;
  readonly routingTable: TaskRoutingTable;
  readonly providerAvailability: Readonly<Record<string, boolean>>;
  readonly budgetCapUsd: number | null;
  readonly checkAndReserveBudget: (estimatedUsd: number) => boolean;
  readonly recordCostLedgerEntry: (entry: CostLedgerEntry) => void;
  readonly onRoutingNotice: (notice: string | null) => void;
  readonly refreshSpriteNodes: (projectId: string) => Promise<void>;
  readonly refreshEntities: (projectId: string) => Promise<void>;
  readonly refreshAudioAssets: (projectId: string) => Promise<void>;
  readonly refreshRooms: (projectId: string) => Promise<void>;
  readonly navigate: (route: ScreenRoute) => Promise<void> | void;
}

/**
 * Milestone 76: Live Asset Needs Manifest & Batch Fill Coverage Dashboard.
 * Computes completeness across characters x clips, tiles, parallax layers, UI, SFX, music stems, and fonts,
 * provides upfront routed cost estimation, and fills missing slots cleanly.
 */
export function AssetManifestPanel(props: AssetManifestPanelProps) {
  const {
    project,
    genre,
    gameDesignSpec,
    worldGraph,
    entities,
    spriteNodes,
    audioAssets,
    rooms,
    narrativeBundle,
    providers,
    selectedProviderId,
    routingTable,
    providerAvailability,
    budgetCapUsd,
    checkAndReserveBudget,
    recordCostLedgerEntry,
    onRoutingNotice,
    refreshSpriteNodes,
    refreshEntities,
    refreshAudioAssets,
    refreshRooms,
    navigate,
  } = props;

  const [categoryFilter, setCategoryFilter] = useState<AssetManifestCategory | 'all'>('all');
  const [isFilling, setIsFilling] = useState(false);
  const [fillProgressText, setFillProgressText] = useState<string | null>(null);
  const [batchBanner, setBatchBanner] = useState<string | null>(null);
  const [placeholderValidation, setPlaceholderValidation] =
    useState<GodotGraphValidationReport | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const setManifestSfxDisposition = useAppStore((s) => s.setManifestSfxDisposition);
  const updateAudioAssetSignal = useAppStore((s) => s.updateAudioAssetSignal);

  const manifest = useMemo(
    () =>
      deriveAssetManifest(gameDesignSpec, worldGraph, {
        entities,
        spriteNodes,
        audioAssets,
        rooms,
        narrativeBundle,
      }),
    [gameDesignSpec, worldGraph, entities, spriteNodes, audioAssets, rooms, narrativeBundle],
  );

  const sfxValidation = useMemo(
    () => validateManifestSfxBindings(manifest, audioAssets, project.manifestSfxDispositions),
    [manifest, audioAssets, project.manifestSfxDispositions],
  );

  const audioAssetById = useMemo(() => new Map(audioAssets.map((a) => [a.id, a])), [audioAssets]);

  const costEstimate = useMemo(
    () =>
      estimateManifestBatchCost(manifest, {
        providers,
        selectedProviderId,
        routingTable,
        providerAvailability,
      }),
    [manifest, providers, selectedProviderId, routingTable, providerAvailability],
  );

  useEffect(() => {
    let cancelled = false;
    void collectAndValidateProjectGodotSyncFiles(
      db,
      project,
      entities,
      spriteNodes,
      audioAssets,
      rooms,
      {
        gameKitTemplate: genre,
        substituteMissingPlaceholders: true,
      },
    )
      .then((res) => {
        if (!cancelled) {
          setPlaceholderValidation(res.validation);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPlaceholderValidation(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    project,
    entities,
    spriteNodes,
    audioAssets,
    rooms,
    genre,
    gameDesignSpec,
    worldGraph,
    narrativeBundle,
    project.manifestSfxDispositions,
  ]);

  const filteredItems = useMemo(() => {
    if (categoryFilter === 'all') return manifest.items;
    return manifest.items.filter((item) => item.category === categoryFilter);
  }, [manifest.items, categoryFilter]);

  const remainingCount = manifest.summary.missing + manifest.summary.placeholder;

  const handleOpenWorkshop = (link: AssetManifestWorkshopLink) => {
    if (link.screen === 'inspector' && link.nodeId) {
      void navigate({
        screen: 'inspector',
        projectId: project.id,
        nodeId: link.nodeId,
        ...(link.inspectorTab ? { initialTab: link.inspectorTab } : {}),
      });
      return;
    }
    if (link.screen === 'entities') {
      void navigate({
        screen: 'entities',
        projectId: project.id,
        ...(link.entityId ? { playtestEntityId: link.entityId } : {}),
      });
      return;
    }
    if (link.screen === 'audio') {
      void navigate({ screen: 'audio', projectId: project.id });
      return;
    }
    if (link.screen === 'world') {
      void navigate({ screen: 'world', projectId: project.id });
      return;
    }
    if (link.screen === 'dialogue') {
      void navigate({ screen: 'dialogue', projectId: project.id });
      return;
    }
    void navigate({ screen: 'studio', projectId: project.id });
  };

  const handleGenerateMissing = async () => {
    if (isFilling || remainingCount === 0) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setIsFilling(true);
    setBatchBanner(null);
    setFillProgressText(`Starting fill for ${remainingCount} missing asset(s)...`);

    try {
      const ledger = new ProjectCostLedger(budgetCapUsd);
      const result = await runAssetManifestBatchFill({
        database: db,
        project,
        gameDesignSpec,
        worldGraph,
        providers,
        selectedProviderId,
        routingTable,
        providerAvailability,
        ledger,
        checkBudget: checkAndReserveBudget,
        onLedgerEntry: (entry) => recordCostLedgerEntry(entry),
        onRoutingNotice: (notice) => onRoutingNotice(notice),
        onProgress: ({ completed, total, currentItem }) => {
          setFillProgressText(`Generating ${completed + 1}/${total}: ${currentItem.label}`);
        },
        signal: controller.signal,
      });

      await Promise.all([
        refreshSpriteNodes(project.id),
        refreshEntities(project.id),
        refreshAudioAssets(project.id),
        refreshRooms(project.id),
      ]);

      if (result.budgetBanner) {
        setBatchBanner(result.budgetBanner);
      } else if (result.errors.length > 0) {
        setBatchBanner(`Completed with ${result.errors.length} error(s): ${result.errors[0]}`);
      } else {
        setBatchBanner(
          `Batch fill complete: ${result.manifest.summary.ready}/${result.manifest.summary.total} ready ($${result.totalSpentUsd.toFixed(2)}).`,
        );
      }
    } finally {
      setIsFilling(false);
      setFillProgressText(null);
    }
  };

  const handleCancelFill = () => {
    abortRef.current?.abort();
  };

  const placeholderCount = placeholderValidation?.placeholderReferences.length ?? 0;
  const brokenCount = placeholderValidation?.brokenReferences.length ?? 0;

  return (
    <section
      data-testid="asset-manifest-panel"
      className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold tracking-wider text-zinc-400 uppercase">
              Asset Needs Manifest
            </span>
            <span
              data-testid="asset-manifest-coverage"
              className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                manifest.summary.coveragePercent === 100
                  ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                  : 'border-amber-500/45 bg-amber-500/15 text-amber-200'
              }`}
            >
              {manifest.summary.ready}/{manifest.summary.total} assets ready (
              {manifest.summary.coveragePercent}%)
            </span>
            <span
              data-testid="asset-manifest-cost-estimate"
              className="rounded border border-[#2E2E35] bg-[#16161B] px-2 py-0.5 font-mono text-[11px] text-zinc-300"
            >
              Est. batch fill: ${costEstimate.totalEstimatedUsd.toFixed(2)} · {remainingCount}{' '}
              missing
            </span>
          </div>
          <p className="text-[11px] text-zinc-400">
            Required characters × clips, room tilesets, parallax layers, UI kit, SFX, music stems,
            and bitmap fonts derived from GDD &amp; World Graph.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="asset-manifest-placeholder-status"
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-mono text-[11px] ${
              placeholderCount === 0 && brokenCount === 0
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
            }`}
          >
            {placeholderCount === 0 && brokenCount === 0 ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5" />
            )}
            {placeholderCount} placeholder_* refs · {brokenCount} broken res:// refs
          </span>

          <span
            data-testid="asset-manifest-sfx-binding-status"
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-mono text-[11px] ${
              sfxValidation.ok
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
            }`}
          >
            {sfxValidation.unboundIssues.length} unbound SFX ({sfxValidation.boundCount} bound ·{' '}
            {sfxValidation.unusedCount} unused)
          </span>

          {isFilling ? (
            <button
              type="button"
              data-testid="asset-manifest-cancel-btn"
              onClick={handleCancelFill}
              className="inline-flex items-center gap-1.5 rounded border border-rose-500/50 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25"
            >
              <Square className="h-3 w-3" />
              Stop Fill
            </button>
          ) : (
            <button
              type="button"
              data-testid="asset-manifest-generate-missing-btn"
              disabled={remainingCount === 0}
              onClick={() => void handleGenerateMissing()}
              className="inline-flex items-center gap-1.5 rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Generate missing ({remainingCount})
            </button>
          )}
        </div>
      </div>

      {/* Coverage Progress Bar */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
        <div
          className="h-full bg-emerald-500 transition-all duration-300"
          style={{ width: `${manifest.summary.coveragePercent}%` }}
        />
      </div>

      {fillProgressText && (
        <div className="flex items-center gap-2 rounded border border-sky-500/40 bg-sky-950/25 px-3 py-1.5 text-[11px] text-sky-200">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>{fillProgressText}</span>
        </div>
      )}

      {batchBanner && (
        <div
          data-testid="asset-manifest-batch-banner"
          className="rounded border border-amber-500/40 bg-amber-950/25 px-3 py-1.5 text-[11px] text-amber-200"
        >
          {batchBanner}
        </div>
      )}

      {/* Category Filter Pills */}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setCategoryFilter('all')}
          className={`rounded border px-2 py-0.5 text-[11px] ${
            categoryFilter === 'all'
              ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
              : 'border-[#2E2E35] bg-[#16161B] text-zinc-400 hover:text-zinc-200'
          }`}
        >
          All ({manifest.summary.ready}/{manifest.summary.total})
        </button>
        {ASSET_MANIFEST_CATEGORIES.map((cat) => {
          const stats = manifest.summary.byCategory[cat];
          return (
            <button
              key={cat}
              type="button"
              data-testid={`manifest-filter-${cat}`}
              onClick={() => setCategoryFilter(cat)}
              className={`rounded border px-2 py-0.5 text-[11px] ${
                categoryFilter === cat
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                  : 'border-[#2E2E35] bg-[#16161B] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {ASSET_MANIFEST_CATEGORY_LABELS[cat]} ({stats.ready}/{stats.total})
            </button>
          );
        })}
      </div>

      {/* Manifest Checklist */}
      <div className="max-h-60 overflow-y-auto rounded-md border border-[#2A2A2E] bg-[#121216]">
        <table className="w-full border-collapse text-left text-[11px]">
          <thead className="sticky top-0 bg-[#18181D] text-zinc-400">
            <tr>
              <th className="px-2.5 py-1.5 font-medium">Asset</th>
              <th className="px-2.5 py-1.5 font-medium">Category</th>
              <th className="px-2.5 py-1.5 font-medium">Status</th>
              <th className="px-2.5 py-1.5 font-medium">Godot Target</th>
              <th className="px-2.5 py-1.5 text-right font-medium">Workshop</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#222228]">
            {filteredItems.map((item: AssetManifestItem) => {
              const matchedAudio = item.matchedAssetId
                ? audioAssetById.get(item.matchedAssetId)
                : undefined;
              const effectiveSfxBinding: SfxSignalBinding | '' =
                item.category === 'sfx'
                  ? (project.manifestSfxDispositions?.[item.id] ?? matchedAudio?.eventSignal ?? '')
                  : '';
              return (
                <tr
                  key={item.id}
                  data-testid="asset-manifest-item"
                  data-status={item.status}
                  data-category={item.category}
                  className="hover:bg-[#191920]"
                >
                  <td className="px-2.5 py-1.5 font-medium text-zinc-200">{item.label}</td>
                  <td className="px-2.5 py-1.5 font-mono text-[10px] text-zinc-400">
                    {item.category}
                  </td>
                  <td className="px-2.5 py-1.5">
                    <span
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase ${
                        item.status === 'ready'
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                          : item.status === 'placeholder'
                            ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                            : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                      }`}
                    >
                      {item.status}
                    </span>
                  </td>
                  <td className="px-2.5 py-1.5 font-mono text-[10px] text-zinc-400">
                    {item.status === 'ready' ? item.targetResPath : item.placeholderResPath}
                  </td>
                  <td className="px-2.5 py-1.5 text-right">
                    <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                      {item.category === 'sfx' && (
                        <>
                          <select
                            aria-label={`EventBus signal binding for ${item.label}`}
                            data-testid={`manifest-sfx-binding-${item.id}`}
                            value={effectiveSfxBinding}
                            onChange={(e) => {
                              const nextVal = e.target.value as SfxSignalBinding | '';
                              void setManifestSfxDisposition(project.id, item.id, nextVal || null);
                              if (matchedAudio) {
                                void updateAudioAssetSignal(
                                  matchedAudio.id,
                                  project.id,
                                  nextVal || undefined,
                                );
                              }
                            }}
                            className="rounded border border-[#2E2E35] bg-[#16161B] px-1.5 py-0.5 font-mono text-[10px] text-zinc-200"
                          >
                            <option value="">Unbound</option>
                            {SFX_SIGNAL_BINDING_VALUES.map((sig) => (
                              <option key={sig} value={sig}>
                                {sig === 'unused' ? 'unused (explicit)' : `EventBus: ${sig}`}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            data-testid={`manifest-hum-btn-${item.id}`}
                            onClick={() =>
                              void navigate({
                                screen: 'audio',
                                projectId: project.id,
                                initialSourceTab: 'mic-sketch',
                                cueSlug: item.id,
                                cuePrompt: item.prompt,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 text-[10px] text-cyan-200 hover:bg-cyan-500/20"
                          >
                            <Mic className="h-2.5 w-2.5" />
                            Hum to Sound
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        data-testid={`manifest-open-workshop-${item.id}`}
                        onClick={() => handleOpenWorkshop(item.workshopLink)}
                        className="inline-flex items-center gap-1 rounded border border-[#2E2E35] bg-[#1A1A20] px-2 py-0.5 text-[10px] text-zinc-300 hover:border-amber-500/50 hover:text-amber-200"
                      >
                        {item.workshopLink.label}
                        <ExternalLink className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
