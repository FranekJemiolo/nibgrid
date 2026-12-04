import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Play, Sparkles, XCircle } from 'lucide-react';
import { DirectorDagAndDeliverySection } from './DirectorDagAndDeliverySection';
import { DirectorGddCard } from './DirectorGddCard';
import { db, repository } from '../../db/database';
import { type GameDesignSpec } from '../../domain/gameDesignSpec';
import type { GddChangeRequestProposal } from '../../domain/gddDiff';
import { CANONICAL_GENRES, GENRE_LABELS } from '../../domain/genre';
import type { GodotGraphValidationReport } from '../../export/godotProjectCompiler';
import {
  applyGddHashesToBlueprint,
  createSliceJobRecord,
  invalidateStaleDagNodes,
  runSliceDag,
  type SliceDagNode,
  type SliceJobRecord,
} from '../../processing/sliceDagRunner';
import {
  estimateSliceCostUsd,
  type SliceExecutionTier,
  type SliceGenre,
  type SliceScope,
} from '../../processing/verticalSliceSchema';
import {
  draftGameDesignSpecWithArchitect,
  proposeGddChangeRequest,
} from '../../providers/gddArchitectAdapter';
import { synthesizeCustomMechanicsForSpec } from '../../providers/directorMechanicsPipeline';
import { getProviderForTask } from '../../providers/taskRouter';
import {
  buildMockVerticalSliceBlueprint,
  collectVerticalSliceGodotSyncFiles,
  createSliceNodeExecutor,
  draftVerticalSliceBlueprint,
} from '../../providers/verticalSliceDirector';
import { useAppStore } from '../../store/useAppStore';
import {
  bindGodotDirectory,
  collectAndValidateProjectGodotSyncFiles,
  downloadGodotSyncZip,
  getBoundDirectoryHandle,
  isFsaaSupported,
  syncFilesToGodotDirectory,
} from '../../sync/fsaaSyncEngine';
import { GamePipelineRibbon } from '../layout/GamePipelineRibbon';
import { AssetManifestPanel } from './AssetManifestPanel';

const DIRECTOR_PITCH_PRESETS: readonly {
  readonly label: string;
  readonly genre: SliceGenre;
  readonly scope: SliceScope;
  readonly prompt: string;
}[] = [
  {
    label: 'Gothic 3-Room Crypt',
    genre: 'side-platformer',
    scope: 'multi-room-dungeon',
    prompt:
      '16-bit gothic platformer: armored knight hero, 2 skeleton enemies, crypt stone tileset, moonlit parallax, gothic HUD, and a boss arena',
  },
  {
    label: 'Meadow Town & Boss',
    genre: 'cozy-rpg',
    scope: 'town-and-boss',
    prompt:
      'Sunlit top-down pixel RPG: forest ranger hero, mossy slime and goblin enemies, grass cliff tileset, meadow parallax, oak HUD, and sanctum clearing',
  },
  {
    label: 'Cyber Arena Slice',
    genre: 'side-platformer',
    scope: 'single-arena',
    prompt:
      'Neon cyberpunk platformer: blade runner hero, 2 security drones, steel grating tileset, rainy rooftop parallax, cyan HUD, and reactor arena',
  },
];

/**
 * Milestone 53: Minimal-input Director Studio Workspace (`#/project/:id/director`).
 * Guides the studio director from a single pitch + scope to an approved Visual Style Anchor,
 * reactive full-game DAG build (Cast, Multi-Room World Map, Balanced GameData, L10n, Self-Heal QA),
 * and validated turnkey Godot 4 `project.godot` + `main.tscn` sync.
 */
export function DirectorStudioView() {
  const {
    activeProject,
    spriteNodes,
    entities,
    rooms,
    audioAssets,
    worldGraph,
    narrativeBundle,
    sliceJobs,
    providers,
    selectedProviderId,
    routingTable,
    providerAvailability,
    budgetCapUsd,
    setLastRoutingNotice,
    checkAndReserveBudget,
    recordCostLedgerEntry,
    navigate,
    saveSliceJobRecord,
    refreshProjects,
    refreshSpriteNodes,
    refreshEntities,
    refreshRooms,
    refreshAudioAssets,
    refreshWorldGraph,
    refreshGameDataRegistry,
    refreshNarrativeBundle,
    refreshSliceJobs,
    refreshSyncTarget,
  } = useAppStore();

  const [prompt, setPrompt] = useState(DIRECTOR_PITCH_PRESETS[0]!.prompt);
  const [genre, setGenre] = useState<SliceGenre>('side-platformer');
  const [scope, setScope] = useState<SliceScope>('multi-room-dungeon');
  const [tier, setTier] = useState<SliceExecutionTier>('instant-draft');
  const [activeJob, setActiveJob] = useState<SliceJobRecord | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [anchorBlobId, setAnchorBlobId] = useState<string | null>(null);
  const [graphReport, setGraphReport] = useState<GodotGraphValidationReport | null>(null);
  const [gameDesignSpec, setGameDesignSpec] = useState<GameDesignSpec | null>(null);
  const [gddBusy, setGddBusy] = useState(false);
  const [gddUsedFallback, setGddUsedFallback] = useState<boolean>(true);
  const [changeRequestInput, setChangeRequestInput] = useState('');
  const [pendingGddProposal, setPendingGddProposal] = useState<GddChangeRequestProposal | null>(
    null,
  );
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!activeProject) {
      setGameDesignSpec(null);
      return;
    }
    let cancelled = false;
    void repository.getGameDesignSpec(activeProject.id).then((spec) => {
      if (!cancelled) {
        setGameDesignSpec(spec ?? null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeProject, activeJob?.updatedAt]);

  useEffect(() => {
    if (isRunning) return;
    const latest = sliceJobs[0] ?? null;
    setActiveJob(latest);
    if (latest) {
      setGenre(latest.blueprint.genre);
      setScope(latest.blueprint.scope ?? 'multi-room-dungeon');
      setTier(latest.tier);
      setPrompt(latest.blueprint.artBiblePrompt);
    }
  }, [activeProject?.id, sliceJobs, isRunning]);

  const anchorArtifactId =
    activeJob?.nodes.find((n) => n.id === 'golden_ref_hero')?.artifactId ?? null;

  useEffect(() => {
    let cancelled = false;
    if (!anchorArtifactId) {
      setAnchorBlobId(null);
      return;
    }
    const found = spriteNodes.find((n) => n.id === anchorArtifactId);
    if (found) {
      setAnchorBlobId(found.processedBlobId ?? found.imageBlobId);
      return;
    }
    void db.spriteNodes.get(anchorArtifactId).then((node) => {
      if (!cancelled && node) {
        setAnchorBlobId(node.processedBlobId ?? node.imageBlobId);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [anchorArtifactId, spriteNodes]);

  useEffect(() => {
    if (!activeProject || activeJob?.status !== 'completed') {
      setGraphReport(null);
      return;
    }
    let cancelled = false;
    const templateId = activeJob.blueprint.genre;
    void collectAndValidateProjectGodotSyncFiles(
      db,
      activeProject,
      entities,
      spriteNodes,
      audioAssets,
      rooms,
      { gameKitTemplate: templateId },
    )
      .then((res) => {
        if (!cancelled) {
          setGraphReport(res.validation);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setGraphReport(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeProject, activeJob, entities, spriteNodes, audioAssets, rooms]);

  const previewBlueprint = useMemo(() => {
    if (activeJob) return activeJob.blueprint;
    return {
      ...buildMockVerticalSliceBlueprint(prompt, genre),
      scope,
      includeFullGameKit: true,
    };
  }, [activeJob, prompt, genre, scope]);

  const costEstimate = useMemo(
    () => estimateSliceCostUsd(previewBlueprint, tier),
    [previewBlueprint, tier],
  );

  const resolveEffectiveOverride = (effectiveTier: SliceExecutionTier) =>
    effectiveTier !== 'instant-draft' && selectedProviderId === 'offline-mock'
      ? undefined
      : selectedProviderId;

  const resolvedDirectorTask = useMemo(
    () =>
      getProviderForTask('planning-composer', {
        providers,
        routingTable,
        availability: providerAvailability,
        overrideProviderId:
          tier !== 'instant-draft' && selectedProviderId === 'offline-mock'
            ? undefined
            : selectedProviderId,
        forceMock: tier === 'instant-draft',
      }),
    [providers, routingTable, providerAvailability, selectedProviderId, tier],
  );
  const selectedProvider = resolvedDirectorTask.config;

  if (!activeProject) {
    return (
      <div className="p-6 text-sm text-slate-400" data-testid="director-studio-view">
        Open or create a project to use Director Studio.
      </div>
    );
  }

  const refreshAll = async (projectId: string) => {
    await Promise.all([
      refreshProjects(),
      refreshSpriteNodes(projectId),
      refreshEntities(projectId),
      refreshRooms(projectId),
      refreshWorldGraph(projectId),
      refreshGameDataRegistry(projectId),
      refreshNarrativeBundle(projectId),
      refreshSliceJobs(projectId),
    ]);
  };

  const executeDag = async (startJob: SliceJobRecord, approvedAnchor: boolean) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setIsRunning(true);
    setErrorMsg(null);
    setSyncMessage(null);

    try {
      const startResolved = getProviderForTask('planning-composer', {
        providers,
        routingTable,
        availability: providerAvailability,
        overrideProviderId: resolveEffectiveOverride(startJob.tier),
        forceMock: startJob.tier === 'instant-draft',
      });
      setLastRoutingNotice(startResolved.fallbackNotice);
      const executor = createSliceNodeExecutor({
        database: db,
        projectId: startJob.projectId,
        tier: startJob.tier,
        providerConfig: startResolved.config,
        routingTable,
        availability: providerAvailability,
        overrideProviderId: resolveEffectiveOverride(startJob.tier),
      });

      const finalJob = await runSliceDag(startJob, executor, {
        approvedAnchor,
        maxConcurrency: 2,
        signal: controller.signal,
        onJobUpdate: async (snap) => {
          setActiveJob(snap);
          await saveSliceJobRecord(snap);
        },
      });
      setActiveJob(finalJob);
      await saveSliceJobRecord(finalJob);
      await refreshAll(startJob.projectId);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setErrorMsg(err instanceof Error ? err.message : 'Director build failed.');
      }
    } finally {
      abortRef.current = null;
      setIsRunning(false);
    }
  };

  const handleStartPlan = async () => {
    if (isRunning || !prompt.trim()) return;
    setErrorMsg(null);
    setSyncMessage(null);
    try {
      setLastRoutingNotice(resolvedDirectorTask.fallbackNotice);
      const drafted = await draftVerticalSliceBlueprint({
        prompt,
        genre,
        providerConfig: selectedProvider,
      });
      const baseBlueprint = {
        ...drafted.blueprint,
        scope,
        includeFullGameKit: true,
      };
      const enrichedBlueprint = gameDesignSpec
        ? applyGddHashesToBlueprint(baseBlueprint, gameDesignSpec)
        : baseBlueprint;
      const freshJob = createSliceJobRecord(activeProject.id, enrichedBlueprint, tier);
      setActiveJob(freshJob);
      await saveSliceJobRecord(freshJob);
      await executeDag(freshJob, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to build production plan.');
    }
  };

  const handleEditCastName = async (index: number, nextPrompt: string) => {
    if (!activeJob || isRunning) return;
    const nextCast = activeJob.blueprint.cast.map((c, idx) =>
      idx === index ? { ...c, prompt: nextPrompt } : c,
    );
    const nextBp = { ...activeJob.blueprint, cast: nextCast };
    const invalidated = invalidateStaleDagNodes(activeJob, nextBp);
    setActiveJob(invalidated);
    await saveSliceJobRecord(invalidated);
  };

  const handleGenerateGdd = async () => {
    if (!activeProject || isRunning || gddBusy) return;
    setGddBusy(true);
    setErrorMsg(null);
    try {
      const res = await draftGameDesignSpecWithArchitect({
        projectId: activeProject.id,
        title: activeProject.name,
        prompt,
        genre,
        providers,
        routingTable,
        availability: providerAvailability,
        overrideProviderId: resolveEffectiveOverride(tier),
        forceMock: tier === 'instant-draft',
      });
      setLastRoutingNotice(res.fallbackNotice);
      if (
        res.estimatedUsd > 0 &&
        !checkAndReserveBudget(res.estimatedUsd, 'game-design-architect')
      ) {
        setErrorMsg(useAppStore.getState().budgetBanner ?? 'Project budget cap reached.');
        return;
      }
      recordCostLedgerEntry({
        projectId: activeProject.id,
        task: 'game-design-architect',
        providerId: res.providerId,
        modelId: res.modelId,
        estimatedUsd: res.estimatedUsd,
        actualUsd: res.usedFallback ? 0 : res.estimatedUsd,
        latencyMs: res.latencyMs,
        status: 'completed',
      });
      const mechSynth = await synthesizeCustomMechanicsForSpec({
        spec: res.spec,
        providers,
        routingTable,
        availability: providerAvailability,
        overrideProviderId: resolveEffectiveOverride(tier),
        forceMock: tier === 'instant-draft',
      });
      if (mechSynth.fallbackNotice) {
        setLastRoutingNotice(mechSynth.fallbackNotice);
      }
      const saved = await repository.saveGameDesignSpec(mechSynth.spec);
      setGameDesignSpec(saved);
      setGddUsedFallback(res.usedFallback);
      setPendingGddProposal(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate GameDesignSpec.');
    } finally {
      setGddBusy(false);
    }
  };

  const handlePreviewGddChange = async () => {
    if (!gameDesignSpec || !changeRequestInput.trim() || gddBusy || isRunning) return;
    setGddBusy(true);
    setErrorMsg(null);
    try {
      const res = await proposeGddChangeRequest({
        baseSpec: gameDesignSpec,
        requestText: changeRequestInput,
        providers,
        routingTable,
        availability: providerAvailability,
        overrideProviderId: resolveEffectiveOverride(tier),
        forceMock: tier === 'instant-draft',
      });
      setLastRoutingNotice(res.fallbackNotice);
      if (
        res.estimatedUsd > 0 &&
        !checkAndReserveBudget(res.estimatedUsd, 'game-design-architect')
      ) {
        setErrorMsg(useAppStore.getState().budgetBanner ?? 'Project budget cap reached.');
        return;
      }
      recordCostLedgerEntry({
        projectId: gameDesignSpec.projectId,
        task: 'game-design-architect',
        providerId: res.providerId,
        modelId: res.modelId,
        estimatedUsd: res.estimatedUsd,
        actualUsd: res.usedFallback ? 0 : res.estimatedUsd,
        latencyMs: res.latencyMs,
        status: 'completed',
      });
      setPendingGddProposal(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to preview GDD change request.');
    } finally {
      setGddBusy(false);
    }
  };

  const handleAcceptGddChange = async () => {
    if (!activeProject || !pendingGddProposal || isRunning) return;
    setGddBusy(true);
    try {
      const mechSynth = await synthesizeCustomMechanicsForSpec({
        spec: pendingGddProposal.proposedSpec,
        providers,
        routingTable,
        availability: providerAvailability,
        overrideProviderId: resolveEffectiveOverride(tier),
        forceMock: tier === 'instant-draft',
        forceResynthesize: true,
      });
      if (mechSynth.fallbackNotice) {
        setLastRoutingNotice(mechSynth.fallbackNotice);
      }
      const savedSpec = await repository.saveGameDesignSpec({
        ...mechSynth.spec,
        updatedAt: Date.now(),
      });
      setGameDesignSpec(savedSpec);
      setGddUsedFallback(pendingGddProposal.usedFallback);
      setPendingGddProposal(null);
      setChangeRequestInput('');

      if (activeJob) {
        const nextBlueprint = applyGddHashesToBlueprint(activeJob.blueprint, savedSpec);
        const invalidated = invalidateStaleDagNodes(activeJob, nextBlueprint);
        setActiveJob(invalidated);
        await saveSliceJobRecord(invalidated);

        const anchorApproved =
          activeJob.status === 'completed' ||
          activeJob.nodes.some((n) => n.id === 'golden_ref_hero' && n.status === 'done');
        if (anchorApproved) {
          await executeDag(invalidated, true);
        }
      }
    } finally {
      setGddBusy(false);
    }
  };

  const handleRerollAnchor = async () => {
    if (!activeJob || isRunning) return;
    const resetJob: SliceJobRecord = {
      ...activeJob,
      status: 'idle',
      nodes: activeJob.nodes.map((n) =>
        n.id === 'golden_ref_hero'
          ? { ...n, status: 'pending', artifactId: undefined, errorMessage: undefined }
          : n,
      ),
      updatedAt: Date.now(),
    };
    await executeDag(resetJob, false);
  };

  const handleApproveAndBuild = async () => {
    if (!activeJob || isRunning) return;
    await executeDag(activeJob, true);
  };

  const handleSyncToGodot = async (forceZip = false) => {
    if (!activeJob) return;
    setErrorMsg(null);
    try {
      const freshProj = (await repository.getProject(activeProject.id)) ?? activeProject;
      const files = await collectVerticalSliceGodotSyncFiles(db, freshProj, activeJob);

      if (forceZip || !isFsaaSupported()) {
        downloadGodotSyncZip(activeJob.blueprint.projectSlug, files);
        setSyncMessage(
          `Downloaded ${files.length} Godot 4 GameKit files (${activeJob.blueprint.projectSlug}_godot_sync.zip).`,
        );
        return;
      }

      const existingHandle = await getBoundDirectoryHandle(db, freshProj.id);
      if (!existingHandle) {
        await bindGodotDirectory(db, freshProj.id);
      }
      const res = await syncFilesToGodotDirectory(db, freshProj.id, files);
      await refreshSyncTarget(freshProj.id);
      setSyncMessage(
        `Synced ${res.writtenCount} file(s) (${files.length} total in GameKit) to "${res.folderName}" — press F5 in Godot 4.3+.`,
      );
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setErrorMsg(err instanceof Error ? err.message : 'Godot res:// sync failed.');
      }
    }
  };

  const handleInspectNode = async (node: SliceDagNode) => {
    if (node.status !== 'done') return;
    if (node.kind === 'art-bible') {
      await navigate({ screen: 'bible', projectId: activeProject.id });
    } else if (node.kind === 'entity') {
      await navigate({ screen: 'entities', projectId: activeProject.id });
    } else if (node.kind === 'world-graph') {
      await navigate({ screen: 'world', projectId: activeProject.id });
    } else if (node.kind === 'game-data') {
      await navigate({ screen: 'data', projectId: activeProject.id });
    } else if (node.kind === 'narrative-l10n') {
      await navigate({ screen: 'dialogue', projectId: activeProject.id });
    } else if (node.kind === 'visual-qa' || node.kind === 'self-heal-qa') {
      await navigate({ screen: 'audit', projectId: activeProject.id });
    } else if (node.kind === 'gamekit-bundle' || node.kind === 'main-scene') {
      await navigate({ screen: 'ship', projectId: activeProject.id });
    } else if (node.artifactId) {
      const tabMap: Partial<
        Record<
          SliceDagNode['kind'],
          'postprocess' | 'autotile' | 'parallax' | 'bmfont' | 'uikit' | 'room'
        >
      > = {
        'golden-ref': 'postprocess',
        tileset: 'autotile',
        parallax: 'parallax',
        bmfont: 'bmfont',
        'ui-theme': 'uikit',
        room: 'room',
      };
      await navigate({
        screen: 'inspector',
        projectId: activeProject.id,
        nodeId: node.artifactId,
        initialTab: tabMap[node.kind] ?? 'postprocess',
      });
    }
  };

  const anchorAwaiting = activeJob?.status === 'awaiting-approval';
  const completedCount = activeJob?.nodes.filter((n) => n.status === 'done').length ?? 0;
  const totalCount = activeJob?.nodes.length ?? 0;

  return (
    <div
      data-testid="director-studio-view"
      className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 p-4 sm:p-6"
    >
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-panel)] px-5 py-3.5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/40">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              Director Studio · Minimal-Input Full Godot 4 Game Builder
            </h2>
            <p className="text-[11px] text-zinc-400">
              Pitch → Production Plan → Style Anchor Gate → Reactive Multi-Room DAG → Self-Healing
              QA → Turnkey Godot 4 GameKit
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {graphReport && (
            <span
              data-testid="director-integrity-badge"
              className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium ${
                graphReport.ok
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
              }`}
            >
              {graphReport.brokenReferences.length} broken res:// refs · {graphReport.totalFiles}{' '}
              files
            </span>
          )}
          <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300">
            {costEstimate.label}
          </span>
        </div>
      </div>

      <GamePipelineRibbon currentStageId="vision" />

      {/* 1. Creative Brief & Scope */}
      <section className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold tracking-wider text-zinc-400 uppercase">
            1. Creative Brief &amp; Production Scope
          </span>
          <div className="flex flex-wrap gap-1.5">
            {DIRECTOR_PITCH_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                disabled={isRunning}
                onClick={() => {
                  setPrompt(preset.prompt);
                  setGenre(preset.genre);
                  setScope(preset.scope);
                }}
                className="rounded border border-[#2E2E35] bg-[#1B1B20] px-2.5 py-1 text-[11px] text-zinc-300 hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-50"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <textarea
          data-testid="director-prompt-input"
          rows={2}
          value={prompt}
          disabled={isRunning}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Describe your game world, hero, enemies, biome, and mood..."
          className="w-full rounded-md border border-[#2E2E35] bg-[#16161B] p-2.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-amber-500/60 focus:outline-none disabled:opacity-60"
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <label className="space-y-1 text-[11px] text-zinc-400">
            <span>Genre</span>
            <select
              data-testid="director-genre-select"
              value={genre}
              disabled={isRunning}
              onChange={(e) => setGenre(e.target.value as SliceGenre)}
              className="w-full rounded border border-[#2E2E35] bg-[#16161B] px-2.5 py-1.5 text-xs text-zinc-100"
            >
              {CANONICAL_GENRES.map((g) => (
                <option key={g} value={g}>
                  {GENRE_LABELS[g]}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-[11px] text-zinc-400">
            <span>Game Scope</span>
            <select
              data-testid="director-scope-select"
              value={scope}
              disabled={isRunning}
              onChange={(e) => setScope(e.target.value as SliceScope)}
              className="w-full rounded border border-[#2E2E35] bg-[#16161B] px-2.5 py-1.5 text-xs text-zinc-100"
            >
              <option value="multi-room-dungeon">3-Room Dungeon Loop</option>
              <option value="town-and-boss">Town + Boss Sanctum</option>
              <option value="single-arena">Single Arena Slice</option>
            </select>
          </label>

          <label className="space-y-1 text-[11px] text-zinc-400">
            <span>Execution Tier</span>
            <select
              data-testid="director-tier-select"
              value={tier}
              disabled={isRunning}
              onChange={(e) => setTier(e.target.value as SliceExecutionTier)}
              className="w-full rounded border border-[#2E2E35] bg-[#16161B] px-2.5 py-1.5 text-xs text-zinc-100"
            >
              <option value="instant-draft">Instant Draft ($0.00 Local)</option>
              <option value="hybrid-prod">Hybrid Production</option>
              <option value="full-genai">Full GenAI Production</option>
            </select>
          </label>

          <div className="flex items-end">
            <button
              type="button"
              data-testid="director-start-btn"
              disabled={isRunning || !prompt.trim()}
              onClick={() => void handleStartPlan()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-50"
            >
              {isRunning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              Plan &amp; Lock Style Anchor
            </button>
          </div>
        </div>
      </section>

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-950/35 px-3 py-2 text-xs text-rose-200">
          <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* M65/M74: Game Design Spec (GDD-as-Code) Panel */}
      <DirectorGddCard
        gameDesignSpec={gameDesignSpec}
        gddUsedFallback={gddUsedFallback}
        setGameDesignSpec={setGameDesignSpec}
        isRunning={isRunning}
        gddBusy={gddBusy}
        changeRequestInput={changeRequestInput}
        setChangeRequestInput={setChangeRequestInput}
        pendingGddProposal={pendingGddProposal}
        setPendingGddProposal={setPendingGddProposal}
        onGenerateGdd={handleGenerateGdd}
        onPreviewGddChange={handlePreviewGddChange}
        onAcceptGddChange={handleAcceptGddChange}
      />

      {/* M76: Live Asset Needs Manifest & Batch Fill */}
      <AssetManifestPanel
        project={activeProject}
        genre={genre}
        gameDesignSpec={gameDesignSpec}
        worldGraph={worldGraph}
        entities={entities}
        spriteNodes={spriteNodes}
        audioAssets={audioAssets}
        rooms={rooms}
        narrativeBundle={narrativeBundle}
        providers={providers}
        selectedProviderId={selectedProviderId}
        routingTable={routingTable}
        providerAvailability={providerAvailability}
        budgetCapUsd={budgetCapUsd}
        checkAndReserveBudget={checkAndReserveBudget}
        recordCostLedgerEntry={recordCostLedgerEntry}
        onRoutingNotice={setLastRoutingNotice}
        refreshSpriteNodes={refreshSpriteNodes}
        refreshEntities={refreshEntities}
        refreshAudioAssets={refreshAudioAssets}
        refreshRooms={refreshRooms}
        navigate={navigate}
      />

      {activeJob && (
        <DirectorDagAndDeliverySection
          activeProject={activeProject}
          activeJob={activeJob}
          entities={entities}
          anchorAwaiting={anchorAwaiting}
          anchorBlobId={anchorBlobId}
          completedCount={completedCount}
          totalCount={totalCount}
          isRunning={isRunning}
          syncMessage={syncMessage}
          onRerollAnchor={handleRerollAnchor}
          onApproveAndBuild={handleApproveAndBuild}
          onEditCastName={handleEditCastName}
          onInspectNode={handleInspectNode}
          onSyncToGodot={handleSyncToGodot}
          navigate={navigate}
        />
      )}
    </div>
  );
}
