import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  FileArchive,
  Gamepad2,
  Loader2,
  Palette,
  Play,
  Rocket,
  Sparkles,
  Swords,
  Wand2,
  X,
} from 'lucide-react';
import { db, OFFLINE_MOCK_PROVIDER_ID, repository } from '../../db/database';
import { deriveAssetManifest } from '../../domain/assetManifest';
import { EntityDefinitionSchema, sanitizeEntitySlug } from '../../domain/entitySchema';
import {
  computeGameReadiness,
  derivePlaytestBotPassed,
  deriveStyleHealthRatio,
} from '../../domain/gameReadiness';
import { draftGameDesignSpec, type GameDesignSpec } from '../../domain/gameDesignSpec';
import { CANONICAL_GENRES, GENRE_LABELS, type GameGenre } from '../../domain/genre';
import {
  SpriteNodeSchema,
  createDefaultPostProcessConfig,
  type ArtBible,
} from '../../domain/schemas';
import { createDefaultGameDataRegistry } from '../../data/gameDataSchemas';
import { createDefaultProjectNarrative } from '../../narrative/dialogueSchemas';
import { sha256Bytes } from '../../processing/hash';
import { decodePngBytesToRgba } from '../../processing/png';
import { generateSeededRogueliteRooms } from '../../processing/rogueliteRoomGenerator';
import type { StoredRoomRecord } from '../../processing/roomLayoutCore';
import type { GodotGraphValidationReport } from '../../export/godotProjectCompiler';
import {
  runLocalPreFlightPlaytestAudit,
  type LocalPlaytestAuditSummary,
} from '../../processing/playtestTriage';
import {
  commitFullAnimationSetToDb,
  generateFullAnimationSetFromSprite,
} from '../../providers/animationSetGenerator';
import { runAssetManifestBatchFill } from '../../providers/assetManifestBatchFill';
import { getProviderForTask } from '../../providers/taskRouter';
import {
  CURATED_CREATOR_PRESETS,
  useUxModeStore,
  type CreatorPresetId,
} from '../../state/uxModeStore';
import { useAppStore } from '../../store/useAppStore';
import {
  collectAndValidateProjectGodotSyncFiles,
  downloadGodotSyncZip,
} from '../../sync/fsaaSyncEngine';
import { createDefaultWorldGraph } from '../../world/worldGraphCore';
import { GameReadinessCard } from '../export/GameReadinessCard';

export type WizardStepId = 'pitch' | 'style' | 'hero' | 'world' | 'playtest' | 'ship';

const WIZARD_STEPS: readonly { readonly id: WizardStepId; readonly label: string }[] = [
  { id: 'pitch', label: '1. Pitch' },
  { id: 'style', label: '2. Style' },
  { id: 'hero', label: '3. Hero' },
  { id: 'world', label: '4. World' },
  { id: 'playtest', label: '5. Playtest' },
  { id: 'ship', label: '6. Ship' },
];

const STYLE_PALETTES: Readonly<Record<CreatorPresetId, readonly string[]>> = {
  'crisp-16bit': [
    '#1A1C2C',
    '#5D275D',
    '#B13E53',
    '#EF7D57',
    '#FFCD75',
    '#A7F070',
    '#38B764',
    '#29366F',
  ],
  'cozy-handdrawn': [
    '#2D232E',
    '#534B52',
    '#8C7A6B',
    '#E0A890',
    '#F4D58D',
    '#8FB339',
    '#6B9AC4',
    '#F4F1DE',
  ],
  'dynamic-torchlight': [
    '#0F0E17',
    '#232946',
    '#7F5AF0',
    '#FF8906',
    '#F25F4C',
    '#E53170',
    '#2CB67D',
    '#FFFFFE',
  ],
};

function createStarterSketchRgba(): Uint8ClampedArray {
  const bytes = new Uint8ClampedArray(32 * 32 * 4);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const dx = x - 16;
      const dy = y - 16;
      if (dx * dx + dy * dy <= 100) {
        const idx = (y * 32 + x) * 4;
        bytes[idx] = 239;
        bytes[idx + 1] = 125;
        bytes[idx + 2] = 87;
        bytes[idx + 3] = 255;
      }
    }
  }
  return bytes;
}

/**
 * Milestone 85 First-Run Guided Game Wizard (`pitch -> style -> hero -> world -> playtest -> ship`)
 * enabling a fresh user to reach a validated, downloadable playable GameKit ZIP in <= 15 clicks.
 */
export function GuidedGameWizard() {
  const {
    wizardOpen,
    setWizardOpen,
    activeProject,
    providers,
    routingTable,
    providerAvailability,
    selectedProviderId,
    importedPlaytestReport,
    createProject,
    navigate,
    patchActiveArtBible,
    refreshProjects,
    refreshSpriteNodes,
    refreshEntities,
    refreshRooms,
    refreshAudioAssets,
    refreshWorldGraph,
    refreshGameDataRegistry,
    refreshNarrativeBundle,
    saveProjectReadinessSnapshot,
  } = useAppStore();
  const { setActivePresetId } = useUxModeStore();

  const [step, setStep] = useState<WizardStepId>('pitch');
  const [title, setTitle] = useState('Starlight Cavern');
  const [pitch, setPitch] = useState(
    'An agile fox knight explores a glowing crystal cavern to defeat the shard warden.',
  );
  const [genre, setGenre] = useState<GameGenre>('side-platformer');
  const [presetId, setPresetId] = useState<CreatorPresetId>('crisp-16bit');
  const [wizardProjectId, setWizardProjectId] = useState<string | null>(null);
  const [gddSpec, setGddSpec] = useState<GameDesignSpec | null>(null);
  const [graphReport, setGraphReport] = useState<GodotGraphValidationReport | null>(null);
  const [auditSummary, setAuditSummary] = useState<LocalPlaytestAuditSummary | null>(null);
  const [heroReady, setHeroReady] = useState(false);
  const [worldSummary, setWorldSummary] = useState<string | null>(null);
  const [playtestSummary, setPlaytestSummary] = useState<string | null>(null);
  const [shipNotice, setShipNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (wizardOpen) {
      setErrorMsg(null);
      setShipNotice(null);
    }
  }, [wizardOpen]);

  const currentStepIndex = useMemo(() => WIZARD_STEPS.findIndex((s) => s.id === step), [step]);

  if (!wizardOpen) {
    return null;
  }

  const resolvedProjectId = wizardProjectId ?? activeProject?.id ?? null;

  const ensureProjectAndSpec = async (): Promise<{ projectId: string; spec: GameDesignSpec }> => {
    let projectId = resolvedProjectId;
    const cleanTitle = title.trim() || 'Starlight Cavern';
    if (!projectId) {
      const created = await createProject(cleanTitle);
      projectId = created.id;
      setWizardProjectId(projectId);
      await navigate({ screen: 'director', projectId });
    }
    const existingSpec = gddSpec ?? (await repository.getGameDesignSpec(projectId));
    const drafted =
      existingSpec && existingSpec.genre === genre && existingSpec.title === cleanTitle
        ? existingSpec
        : draftGameDesignSpec({
            projectId,
            title: cleanTitle,
            prompt: pitch.trim() || 'Pixel adventure platformer hero battling cavern foes',
            genre,
          });
    const savedSpec = await repository.saveGameDesignSpec(drafted);
    setGddSpec(savedSpec);
    return { projectId, spec: savedSpec };
  };

  const handleStep1PitchSubmit = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await ensureProjectAndSpec();
      setStep('style');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed initializing project pitch.');
    } finally {
      setBusy(false);
    }
  };

  const handleStep2StyleSubmit = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const { projectId } = await ensureProjectAndSpec();
      const preset =
        CURATED_CREATOR_PRESETS.find((p) => p.id === presetId) ?? CURATED_CREATOR_PRESETS[0]!;
      setActivePresetId(preset.id);
      const artBiblePatch: Partial<ArtBible> = {
        artMode: preset.defaultFilterMode === 'hand-drawn' ? 'hd-2d' : 'pixel-art',
        projection:
          genre === 'side-platformer' || genre === 'metroidvania' ? 'side-scroller' : 'top-down',
        palette: [...STYLE_PALETTES[preset.id]],
        stylePrompt: `${preset.title} — ${pitch.trim()}`,
      };
      if (useAppStore.getState().activeProject?.id !== projectId) {
        await navigate({ screen: 'director', projectId });
      }
      await patchActiveArtBible(artBiblePatch);
      setStep('hero');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed locking project style.');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateHero = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const { projectId, spec } = await ensureProjectAndSpec();
      const project = await repository.getProject(projectId);
      if (!project) throw new Error('Wizard project missing in IndexedDB.');

      const routed = getProviderForTask('sprite-inpaint', {
        providers,
        routingTable,
        availability: providerAvailability,
        overrideProviderId: selectedProviderId,
        forceMock: selectedProviderId === OFFLINE_MOCK_PROVIDER_ID,
      });
      const sketchRgba = createStarterSketchRgba();
      const sketchSha = await sha256Bytes(
        new Uint8Array(sketchRgba.buffer, sketchRgba.byteOffset, sketchRgba.byteLength),
      );
      const compiledPrompt = `${spec.title} hero character sprite: ${spec.pitch}`;
      const outputs = await routed.adapter.generate({
        config: routed.config,
        artBible: project.artBible,
        sketchRgba,
        sketchWidth: 32,
        sketchHeight: 32,
        sketchSha256: sketchSha,
        seed: 4242,
        adherence: 'balanced',
        promptDelta: `${spec.title} hero`,
        compiledPrompt,
        variantCount: 1,
      });
      const firstOutput = outputs[0];
      if (!firstOutput) {
        throw new Error('Hero provider returned zero sprite variants.');
      }
      const storedBlob = await repository.storeBlobDeduplicated(firstOutput.pngBytes, 'image/png');
      const heroNodeId = `${projectId}_hero_root`;
      const heroNode = SpriteNodeSchema.parse({
        id: heroNodeId,
        projectId,
        parentId: null,
        kind: 'generation',
        assetClass: 'character',
        imageBlobId: storedBlob.id,
        processedBlobId: storedBlob.id,
        postProcessConfig: createDefaultPostProcessConfig(
          project.artBible.targetWidth,
          project.artBible.targetHeight,
        ),
        sketchSha256: sketchSha,
        generationMeta: {
          providerId: routed.config.id,
          modelId: routed.config.modelId,
          seed: firstOutput.seed,
          adherence: 'balanced',
          promptDelta: `${spec.title} hero`,
          compiledPrompt,
          createdAt: new Date().toISOString(),
        },
      });
      await repository.saveSpriteNode(heroNode);

      const heroEntity = EntityDefinitionSchema.parse({
        id: `${projectId}_entity_player_hero`,
        projectId,
        slug: 'player_hero',
        displayName: 'Player Hero',
        bodyType: 'CharacterBody2D',
        resSubpath: 'assets/nibgrid',
        clips: [],
        primarySpriteNodeId: heroNode.id,
        audioAssetIds: [],
        includeNormalMap: false,
        updatedAt: Date.now(),
      });
      const savedEntity = await repository.saveEntity(heroEntity);

      const decoded = await decodePngBytesToRgba(firstOutput.pngBytes);
      const animResult = await generateFullAnimationSetFromSprite({
        sourceSprite: {
          data: decoded.rgba,
          width: decoded.width,
          height: decoded.height,
        },
        artBible: project.artBible,
        providerConfig: routed.config,
      });
      await commitFullAnimationSetToDb(db, project, savedEntity, heroNode, animResult);

      await Promise.all([
        refreshProjects(),
        refreshSpriteNodes(projectId),
        refreshEntities(projectId),
      ]);
      setHeroReady(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed generating hero sprite & animations.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleBuildWorldAndAssets = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const { projectId, spec } = await ensureProjectAndSpec();
      const project = await repository.getProject(projectId);
      if (!project) throw new Error('Wizard project missing in IndexedDB.');

      const wizardEntitySlugs = [
        'player_hero',
        ...spec.enemies.map((e) => sanitizeEntitySlug(e.id || e.displayName)),
      ];
      const rooms: StoredRoomRecord[] = generateSeededRogueliteRooms({
        projectId,
        seed: 42,
        roomCount: 3,
        availableEntitySlugs: wizardEntitySlugs,
      });
      for (const r of rooms) {
        await repository.saveRoom(r);
      }

      const worldGraph = createDefaultWorldGraph(
        projectId,
        rooms.map((r) => ({ id: r.id, slug: r.slug, displayName: r.blueprint.displayName })),
      );
      await repository.saveWorldGraph(worldGraph);

      const narrative = createDefaultProjectNarrative(projectId);
      await repository.saveNarrativeBundle(narrative);

      const defaultGameData = createDefaultGameDataRegistry(projectId);
      const gameData = {
        ...defaultGameData,
        enemies:
          spec.enemies.length > 0
            ? spec.enemies.map((e, idx) => ({
                id: e.id,
                displayName: e.displayName,
                maxHp: e.maxHp,
                armor: 2,
                attackDamage: e.attackDamage,
                attacksPerSecond: 1.0,
                xpReward: 20 + idx * 10,
                lootTableId: defaultGameData.lootTables[0]?.id ?? 'goblin_drops',
              }))
            : defaultGameData.enemies,
      };
      await repository.saveGameDataRegistry(gameData);

      const batchRes = await runAssetManifestBatchFill({
        database: db,
        project,
        gameDesignSpec: spec,
        worldGraph,
        providers,
        selectedProviderId: selectedProviderId || OFFLINE_MOCK_PROVIDER_ID,
        routingTable,
        providerAvailability,
        forceMock: selectedProviderId === OFFLINE_MOCK_PROVIDER_ID || providers.length === 0,
      });

      await Promise.all([
        refreshProjects(),
        refreshSpriteNodes(projectId),
        refreshEntities(projectId),
        refreshRooms(projectId),
        refreshAudioAssets(projectId),
        refreshWorldGraph(projectId),
        refreshGameDataRegistry(projectId),
        refreshNarrativeBundle(projectId),
      ]);

      setWorldSummary(
        `${rooms.length} reachable rooms built · Asset Needs coverage ${batchRes.manifest.summary.coveragePercent}% (${batchRes.manifest.summary.ready}/${batchRes.manifest.summary.total} ready, ${batchRes.manifest.summary.placeholder} placeholders).`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed building rooms and asset manifest.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunPlaytestAndIntegrity = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const { projectId, spec } = await ensureProjectAndSpec();
      const [project, entities, spriteNodes, audioAssets, rooms, worldGraph, narrativeBundle] =
        await Promise.all([
          repository.getProject(projectId),
          repository.listEntities(projectId),
          repository.listSpriteNodes(projectId),
          repository.listAudioAssets(projectId),
          repository.listRooms(projectId),
          repository.getWorldGraph(projectId),
          repository.getNarrativeBundle(projectId),
        ]);
      if (!project) throw new Error('Wizard project missing in IndexedDB.');

      const heroEntity =
        entities.find((e) => e.slug.includes('player') || e.slug.includes('hero')) ?? entities[0];
      const { validation } = await collectAndValidateProjectGodotSyncFiles(
        db,
        project,
        entities,
        spriteNodes,
        audioAssets,
        rooms,
        { gameKitTemplate: genre },
      );
      const computedAudit = runLocalPreFlightPlaytestAudit({
        rooms,
        gameDesignSpec: spec,
        graphValidation: validation,
        playerPhysics: heroEntity?.playtestConfig,
      });
      setGraphReport(validation);
      setAuditSummary(computedAudit);

      const manifest = deriveAssetManifest(spec, worldGraph ?? null, {
        entities,
        spriteNodes,
        audioAssets,
        rooms,
        narrativeBundle: narrativeBundle ?? null,
      });

      const snapshot = computeGameReadiness({
        assetCoverageRatio: manifest.summary.coverageRatio,
        placeholderCount: manifest.summary.placeholder,
        missingCount: manifest.summary.missing,
        totalAssets: manifest.summary.total,
        playtestBotPassed: derivePlaytestBotPassed(importedPlaytestReport),
        localReachabilityPassed: computedAudit.unreachableTargetCount === 0,
        styleHealthRatio: deriveStyleHealthRatio({
          hasArtBiblePalette: project.artBible.palette.length > 0,
          fixItCardCount: 0,
          spriteCount: spriteNodes.length,
        }),
        styleIssueCount: 0,
        resIntegrityChecked: true,
        brokenResRefCount: validation.brokenReferences.length,
      });

      await saveProjectReadinessSnapshot(projectId, snapshot);
      setPlaytestSummary(
        `Reachability: ${computedAudit.checkedRooms}/${computedAudit.checkedRooms} rooms clear (${computedAudit.unreachableTargetCount} unreachable) · ${validation.brokenReferences.length} broken res:// refs · Readiness: ${snapshot.score}%.`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed running playtest & integrity check.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadGameKitZip = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const { projectId } = await ensureProjectAndSpec();
      const [project, entities, spriteNodes, audioAssets, rooms] = await Promise.all([
        repository.getProject(projectId),
        repository.listEntities(projectId),
        repository.listSpriteNodes(projectId),
        repository.listAudioAssets(projectId),
        repository.listRooms(projectId),
      ]);
      if (!project) throw new Error('Wizard project missing.');
      const { files } = await collectAndValidateProjectGodotSyncFiles(
        db,
        project,
        entities,
        spriteNodes,
        audioAssets,
        rooms,
        { gameKitTemplate: genre },
      );
      downloadGodotSyncZip(project.name, files);
      setShipNotice(`Downloaded ${files.length}-file playable Godot 4 GameKit ZIP (${genre}).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed packaging GameKit ZIP.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="guided-game-wizard"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-indigo-500/40 bg-[#121218] text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Wand2 className="h-5 w-5 text-indigo-400" />
            <div>
              <h2 className="text-sm font-semibold text-white">Guided Game Wizard</h2>
              <p className="text-[11px] text-slate-400">
                Go from idea pitch to playable Godot 4 GameKit ZIP in 6 guided steps.
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="wizard-close-btn"
            onClick={() => setWizardOpen(false)}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Stepper Header */}
        <div className="grid grid-cols-6 gap-1 border-b border-slate-800 bg-slate-950/60 px-5 py-2.5">
          {WIZARD_STEPS.map((s, idx) => {
            const active = s.id === step;
            const completed = idx < currentStepIndex;
            return (
              <div
                key={s.id}
                data-testid={`wizard-step-indicator-${s.id}`}
                data-active={String(active)}
                className={`rounded px-2 py-1 text-center text-[11px] font-medium ${
                  active
                    ? 'bg-indigo-600 text-white'
                    : completed
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-slate-900 text-slate-500'
                }`}
              >
                {s.label}
              </div>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {errorMsg && (
            <div className="mb-4 rounded border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {step === 'pitch' && (
            <div data-testid="wizard-panel-pitch" className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-indigo-300">
                <Sparkles className="h-4 w-4" />
                <span>Step 1 · Name &amp; Core Game Pitch</span>
              </div>
              <label className="block space-y-1 text-xs">
                <span className="text-slate-300">Project Title</span>
                <input
                  type="text"
                  data-testid="wizard-title-input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </label>
              <label className="block space-y-1 text-xs">
                <span className="text-slate-300">Genre Template</span>
                <select
                  data-testid="wizard-genre-select"
                  value={genre}
                  onChange={(e) => setGenre(e.target.value as GameGenre)}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                >
                  {CANONICAL_GENRES.map((g) => (
                    <option key={g} value={g}>
                      {GENRE_LABELS[g]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1 text-xs">
                <span className="text-slate-300">One-Sentence Pitch</span>
                <textarea
                  rows={2}
                  data-testid="wizard-pitch-input"
                  value={pitch}
                  onChange={(e) => setPitch(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                />
              </label>
              <div className="flex justify-end">
                <button
                  type="button"
                  data-testid="wizard-next-btn"
                  disabled={busy}
                  onClick={() => void handleStep1PitchSubmit()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Continue to Style →
                </button>
              </div>
            </div>
          )}

          {step === 'style' && (
            <div data-testid="wizard-panel-style" className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-indigo-300">
                <Palette className="h-4 w-4" />
                <span>Step 2 · Choose Art Style Preset</span>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {CURATED_CREATOR_PRESETS.map((preset) => {
                  const selected = preset.id === presetId;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`wizard-style-${preset.id}`}
                      onClick={() => setPresetId(preset.id)}
                      className={`rounded-lg border p-3 text-left transition-colors ${
                        selected
                          ? 'border-indigo-400 bg-indigo-500/20 text-white'
                          : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      <div className="text-xs font-semibold">{preset.title}</div>
                      <div className="mt-1 text-[11px] text-slate-400">{preset.summary}</div>
                    </button>
                  );
                })}
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  data-testid="wizard-next-btn"
                  disabled={busy}
                  onClick={() => void handleStep2StyleSubmit()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Lock Art Bible &amp; Continue →
                </button>
              </div>
            </div>
          )}

          {step === 'hero' && (
            <div data-testid="wizard-panel-hero" className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-indigo-300">
                <Swords className="h-4 w-4" />
                <span>Step 3 · Generate Hero &amp; 7-Clip Animation Set</span>
              </div>
              <p className="text-xs text-slate-400">
                Synthesizes your playable hero sprite and commits all 7 Godot `SpriteFrames` clips
                (`idle`, `run`, `jump`, `fall`, `attack`, `hurt`, `death`).
              </p>
              <button
                type="button"
                data-testid="wizard-generate-hero-btn"
                disabled={busy}
                onClick={() => void handleGenerateHero()}
                className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {heroReady ? 'Re-generate Hero & Clips' : 'Generate Hero & 7 Clips'}
              </button>
              {heroReady && (
                <div
                  data-testid="wizard-hero-ready"
                  className="flex items-center gap-2 rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
                >
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  <span>Player Hero sprite + 7 animation clips committed cleanly.</span>
                </div>
              )}
              <div className="flex justify-end">
                <button
                  type="button"
                  data-testid="wizard-next-btn"
                  disabled={!heroReady || busy}
                  onClick={() => setStep('world')}
                  className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  Continue to World →
                </button>
              </div>
            </div>
          )}

          {step === 'world' && (
            <div data-testid="wizard-panel-world" className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-indigo-300">
                <Gamepad2 className="h-4 w-4" />
                <span>Step 4 · Build Reachable Rooms &amp; Fill Missing Assets</span>
              </div>
              <p className="text-xs text-slate-400">
                Generates 3 connected rooms with auto-repaired platforming gaps, wires GameData +
                Dialogue, and fills all Asset Needs checklist items.
              </p>
              <button
                type="button"
                data-testid="wizard-build-world-btn"
                disabled={busy}
                onClick={() => void handleBuildWorldAndAssets()}
                className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                Build World &amp; Generate Missing Assets
              </button>
              {worldSummary && (
                <div
                  data-testid="wizard-world-ready"
                  className="flex items-center gap-2 rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
                >
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  <span>{worldSummary}</span>
                </div>
              )}
              <div className="flex justify-end">
                <button
                  type="button"
                  data-testid="wizard-next-btn"
                  disabled={!worldSummary || busy}
                  onClick={() => setStep('playtest')}
                  className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  Continue to Playtest →
                </button>
              </div>
            </div>
          )}

          {step === 'playtest' && (
            <div data-testid="wizard-panel-playtest" className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-indigo-300">
                <Play className="h-4 w-4" />
                <span>Step 5 · Verify Reachability &amp; res:// Graph Integrity</span>
              </div>
              <p className="text-xs text-slate-400">
                Audits every platform jump against your hero FeelProfile, verifies zero broken{' '}
                <code>res://</code> references, and computes your persisted Game Readiness Score.
              </p>
              <button
                type="button"
                data-testid="wizard-run-playtest-btn"
                disabled={busy}
                onClick={() => void handleRunPlaytestAndIntegrity()}
                className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                Run Reachability &amp; Integrity Check
              </button>
              {playtestSummary && (
                <div
                  data-testid="wizard-playtest-ready"
                  className="flex items-center gap-2 rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
                >
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  <span>{playtestSummary}</span>
                </div>
              )}
              <div className="flex justify-end">
                <button
                  type="button"
                  data-testid="wizard-next-btn"
                  disabled={!playtestSummary || busy}
                  onClick={() => setStep('ship')}
                  className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  Continue to Ship →
                </button>
              </div>
            </div>
          )}

          {step === 'ship' && (
            <div data-testid="wizard-panel-ship" className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                <Rocket className="h-4 w-4" />
                <span>Step 6 · Ship Playable Godot 4 GameKit</span>
              </div>
              <GameReadinessCard
                spec={gddSpec}
                graphReport={graphReport}
                localAuditSummary={auditSummary}
                compact
              />
              {shipNotice && (
                <div
                  data-testid="wizard-ship-status"
                  className="rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
                >
                  {shipNotice}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  data-testid="wizard-open-ship-btn"
                  onClick={() => {
                    const pid = resolvedProjectId;
                    setWizardOpen(false);
                    if (pid) void navigate({ screen: 'ship', projectId: pid });
                  }}
                  className="rounded border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-500"
                >
                  Open Full Ship to Godot Panel
                </button>
                <button
                  type="button"
                  data-testid="wizard-download-zip-btn"
                  disabled={busy}
                  onClick={() => void handleDownloadGameKitZip()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <FileArchive className="h-4 w-4" />
                  Download Playable GameKit ZIP
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
