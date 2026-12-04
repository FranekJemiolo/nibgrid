import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Sparkles } from 'lucide-react';
import { ShipHeaderBar } from './ShipHeaderBar';
import { ShipLiveLinkPanel } from './ShipLiveLinkPanel';
import {
  ShipGameKitTemplatePicker,
  ShipHeadlessCheckBox,
  ShipPlaytestTriageSection,
} from './ShipPlaytestTriageSection';
import { db, repository } from '../../db/database';
import {
  computeAnalyticJumpApexPx,
  feelProfileFromLegacyPhysics,
  FEEL_PRESET_LABELS,
  getFeelPreset,
  type FeelProfile,
} from '../../domain/feelProfile';
import { type GameKitTemplateId } from '../../export/godotGameKitExporter';
import type { GodotGraphValidationReport } from '../../export/godotProjectCompiler';
import { exportGameKitRuntimeScripts } from '../../export/godotRuntimeScripts';
import { packageStorefrontKitZip } from '../../export/storefrontKitExporter';
import { createDefaultProjectNarrative } from '../../narrative/dialogueSchemas';
import {
  PlaytestReportSchema,
  repairUnreachableRooms,
  runLocalPreFlightPlaytestAudit,
  triagePlaytestReport,
  type LocalPlaytestAuditSummary,
  type PlaytestTriageDirective,
} from '../../processing/playtestTriage';
import {
  computeRogueliteLayoutHash,
  generateSeededRogueliteRooms,
} from '../../processing/rogueliteRoomGenerator';
import type { SelfHealingReport } from '../../processing/selfHealingQa';
import { useAppStore } from '../../store/useAppStore';
import {
  collectAndValidateProjectGodotSyncFiles,
  downloadGodotSyncZip,
  ensureBoundDirectoryHandle,
  isFsaaSupported,
  pullGodotEditorDeltaFromDirectory,
  syncFilesToGodotDirectory,
} from '../../sync/fsaaSyncEngine';
import { syncFilesToOpfsWorkspace } from '../../sync/opfsWorkspace';
import { runAndCommitSelfHealingPreFlight } from '../../sync/selfHealingCommit';
import { LiveGodotLinkClient, type LiveLinkConnectionState } from '../../sync/liveLinkClient';
import { LIVE_LINK_DEFAULT_URL, type LiveLinkScriptErrorEvent } from '../../sync/liveLinkProtocol';
import { reconcileLivePropertyTweakAndAudit } from '../../sync/liveLinkTweaks';
import { FixItCardList } from '../audit/FixItCardList';
import { buildFixItCards } from '../audit/fixItEngine';
import { GameFeelTuningPanel } from '../entities/GameFeelTuningPanel';
import { ContextualInspector } from '../layout/ContextualInspector';
import { GamePipelineRibbon } from '../layout/GamePipelineRibbon';
import { GameReadinessCard } from './GameReadinessCard';
import { ReleasePipelinePanel } from './ReleasePipelinePanel';
import { WebPlayPreviewPanel } from './WebPlayPreviewPanel';

const AUTOSYNC_STORAGE_KEY = 'nibgrid.autoSync';
const PRESERVE_SCAFFOLDS_STORAGE_KEY = 'nibgrid.preserveUserScaffolds';
const HEADLESS_CHECK_CMD = 'godot4 --headless --path . --quit --check-only';

function readStoredFlag(key: string, fallback: boolean): boolean {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === 'true';
  } catch {
    return fallback;
  }
}

/**
 * Milestones 49–51 Workspace 4: Ship to Godot panel hosting GameKit Template selection
 * (`side-platformer`, `top-down-action`, `cozy-rpg`), `addons/nibgrid_sync` EditorPlugin export,
 * canonical scene-graph referential integrity badge, Pre-Flight Fix-It Cards, and Contextual Creator/Pro Presets.
 */
export function ShipToGodotPanel() {
  const {
    activeProject,
    entities,
    spriteNodes,
    audioAssets,
    rooms,
    worldGraph,
    narrativeBundle,
    navigate,
    setImportedPlaytestReport,
    refreshSyncTarget,
    refreshSpriteNodes,
    refreshEntities,
    refreshRooms,
    refreshWorldGraph,
    refreshGameDataRegistry,
    refreshNarrativeBundle,
  } = useAppStore();

  const [selectedTemplate, setSelectedTemplate] = useState<GameKitTemplateId>('side-platformer');
  const [rogueliteSeed, setRogueliteSeed] = useState<number>(42);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [opfsStatus, setOpfsStatus] = useState<string | null>(null);
  const [persistedHandleReused, setPersistedHandleReused] = useState(false);
  const [deltaNotice, setDeltaNotice] = useState<string | null>(null);
  const [copiedCli, setCopiedCli] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isPullingDelta, setIsPullingDelta] = useState(false);
  const [isHealing, setIsHealing] = useState(false);
  const [healReport, setHealReport] = useState<SelfHealingReport | null>(null);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState<boolean>(() =>
    readStoredFlag(AUTOSYNC_STORAGE_KEY, false),
  );
  const [preserveUserScaffolds, setPreserveUserScaffolds] = useState<boolean>(() =>
    readStoredFlag(PRESERVE_SCAFFOLDS_STORAGE_KEY, true),
  );
  const [graphReport, setGraphReport] = useState<GodotGraphValidationReport | null>(null);
  const [auditSummary, setAuditSummary] = useState<LocalPlaytestAuditSummary | null>(null);
  const [triageDirectives, setTriageDirectives] = useState<readonly PlaytestTriageDirective[]>([]);
  const [isAuditing, setIsAuditing] = useState(false);
  const deltaFileInputRef = useRef<HTMLInputElement | null>(null);
  const playtestReportInputRef = useRef<HTMLInputElement | null>(null);
  const liveLinkClientRef = useRef<LiveGodotLinkClient | null>(null);
  const liveLinkUnsubsRef = useRef<(() => void)[]>([]);
  const [liveLinkUrl, setLiveLinkUrl] = useState<string>(LIVE_LINK_DEFAULT_URL);
  const [liveLinkToken, setLiveLinkToken] = useState('');
  const [liveLinkState, setLiveLinkState] = useState<LiveLinkConnectionState>('disconnected');
  const [liveLinkBusy, setLiveLinkBusy] = useState(false);
  const [liveLinkStatus, setLiveLinkStatus] = useState<string | null>(null);
  const [liveLinkTweakStatus, setLiveLinkTweakStatus] = useState<string | null>(null);
  const [streamedErrors, setStreamedErrors] = useState<readonly LiveLinkScriptErrorEvent[]>([]);
  const [viewportScreenshotSrc, setViewportScreenshotSrc] = useState<string | null>(null);
  const [feelStatusNotice, setFeelStatusNotice] = useState<string | null>(null);

  const heroEntity = useMemo(() => {
    return (
      entities.find((ent) => {
        const lower = ent.slug.toLowerCase();
        return lower.includes('player') || lower.includes('hero') || lower.includes('cat');
      }) ?? entities[0]
    );
  }, [entities]);

  const currentHeroFeel = useMemo<FeelProfile>(() => {
    if (heroEntity?.playtestConfig?.feelProfile) {
      return heroEntity.playtestConfig.feelProfile;
    }
    if (heroEntity?.playtestConfig) {
      return feelProfileFromLegacyPhysics({
        moveSpeedPx: heroEntity.playtestConfig.moveSpeedPx,
        jumpVelocityPx: heroEntity.playtestConfig.jumpVelocityPx,
        gravityPx: heroEntity.playtestConfig.gravityPx,
        hitstopMs: heroEntity.playtestConfig.hitstopMs,
      });
    }
    return getFeelPreset('tight');
  }, [heroEntity]);

  const liveContextRef = useRef({
    activeProject,
    entities,
    spriteNodes,
    rooms,
    graphReport,
  });
  liveContextRef.current = {
    activeProject,
    entities,
    spriteNodes,
    rooms,
    graphReport,
  };

  useEffect(() => {
    return () => {
      for (const unsub of liveLinkUnsubsRef.current) {
        unsub();
      }
      liveLinkUnsubsRef.current = [];
      liveLinkClientRef.current?.disconnect();
      liveLinkClientRef.current = null;
    };
  }, []);

  const effectiveRooms = useMemo(() => {
    if (selectedTemplate !== 'roguelite' || !activeProject) {
      return rooms;
    }
    const firstMeta = rooms[0];
    return generateSeededRogueliteRooms({
      projectId: activeProject.id,
      seed: rogueliteSeed,
      roomCount: 3,
      tileSizePx: firstMeta?.blueprint.tileSizePx ?? 32,
      availableEntitySlugs: entities.map((e) => e.slug),
      tileSetNodeId: firstMeta?.tileSetNodeId ?? null,
      tileSetMode: firstMeta?.tileSetMode ?? 'blob47',
      parallaxNodeId: firstMeta?.parallaxNodeId ?? null,
    });
  }, [selectedTemplate, activeProject, rogueliteSeed, entities, rooms]);

  const rogueliteLayoutHash = useMemo(
    () => (selectedTemplate === 'roguelite' ? computeRogueliteLayoutHash(effectiveRooms) : ''),
    [selectedTemplate, effectiveRooms],
  );

  useEffect(() => {
    if (!activeProject) {
      setGraphReport(null);
      return;
    }
    let cancelled = false;
    void collectAndValidateProjectGodotSyncFiles(
      db,
      activeProject,
      entities,
      spriteNodes,
      audioAssets,
      effectiveRooms,
      { gameKitTemplate: selectedTemplate },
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
  }, [activeProject, entities, spriteNodes, audioAssets, effectiveRooms, selectedTemplate]);

  const effectiveBundle = useMemo(
    () =>
      narrativeBundle ?? (activeProject ? createDefaultProjectNarrative(activeProject.id) : null),
    [narrativeBundle, activeProject],
  );

  const fixItCards = useMemo(() => {
    if (!activeProject) return [];
    return buildFixItCards({
      narrativeBundle: effectiveBundle,
      worldGraph,
      paletteHex: activeProject.artBible.palette,
    });
  }, [activeProject, effectiveBundle, worldGraph]);

  const handleToggleAutoSync = () => {
    const next = !autoSyncEnabled;
    setAutoSyncEnabled(next);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(AUTOSYNC_STORAGE_KEY, next ? 'true' : 'false');
      } catch {
        // Ignore storage failure
      }
    }
  };

  const handleTogglePreserveScaffolds = () => {
    const next = !preserveUserScaffolds;
    setPreserveUserScaffolds(next);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(PRESERVE_SCAFFOLDS_STORAGE_KEY, next ? 'true' : 'false');
      } catch {
        // Ignore storage failure
      }
    }
  };

  const handlePullDelta = async (rawJsonOverride?: string) => {
    if (!activeProject) return;
    setIsPullingDelta(true);
    setErrorMsg(null);
    try {
      const res = await pullGodotEditorDeltaFromDirectory(
        db,
        activeProject.id,
        entities,
        rooms,
        rawJsonOverride,
      );
      await Promise.all([refreshEntities(activeProject.id), refreshRooms(activeProject.id)]);
      const unmatchedSuffix =
        res.unmatchedSlugs.length > 0 ? ` (${res.unmatchedSlugs.length} unmatched)` : '';
      setDeltaNotice(
        `Pulled Godot tweaks: ${res.updatedEntityCount} entity(s), ${res.updatedRoomCount} room(s) updated${unmatchedSuffix}.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to pull .nibgrid_sync_delta.json.');
    } finally {
      setIsPullingDelta(false);
    }
  };

  const handleDeltaFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void file.text().then((text) => handlePullDelta(text));
  };

  const handleRunAutotestAudit = async () => {
    if (!activeProject) return;
    setIsAuditing(true);
    setErrorMsg(null);
    try {
      const [spec, validated] = await Promise.all([
        repository.getGameDesignSpec(activeProject.id),
        collectAndValidateProjectGodotSyncFiles(
          db,
          activeProject,
          entities,
          spriteNodes,
          audioAssets,
          effectiveRooms,
          { gameKitTemplate: selectedTemplate },
        ),
      ]);
      setGraphReport(validated.validation);
      const summary = runLocalPreFlightPlaytestAudit({
        rooms: effectiveRooms,
        gameDesignSpec: spec ?? null,
        graphValidation: validated.validation,
        ...(heroEntity?.playtestConfig
          ? {
              playerPhysics: {
                moveSpeedPx:
                  heroEntity.playtestConfig.feelProfile?.move_speed ??
                  heroEntity.playtestConfig.moveSpeedPx,
                jumpVelocityPx:
                  heroEntity.playtestConfig.feelProfile?.jump_velocity ??
                  heroEntity.playtestConfig.jumpVelocityPx,
                gravityPx:
                  heroEntity.playtestConfig.feelProfile?.gravity_up ??
                  heroEntity.playtestConfig.gravityPx,
                ...(heroEntity.playtestConfig.feelProfile
                  ? { feelProfile: heroEntity.playtestConfig.feelProfile }
                  : {}),
              },
            }
          : {}),
      });
      setAuditSummary(summary);
      setTriageDirectives(summary.directives);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Automated playtest audit failed.');
    } finally {
      setIsAuditing(false);
    }
  };

  const handleApplyHeroFeel = async (nextFeel: FeelProfile) => {
    if (!activeProject) return;
    setErrorMsg(null);
    try {
      let nextEntities = entities;
      if (heroEntity) {
        const baseCfg = heroEntity.playtestConfig ?? {
          mode: 'side-platformer' as const,
          moveSpeedPx: nextFeel.move_speed,
          jumpVelocityPx: nextFeel.jump_velocity,
          gravityPx: Math.min(2400, nextFeel.gravity_up),
          hitstopMs: Math.min(250, Math.round(nextFeel.hitstop * 1000)),
          screenShakePx: 4,
          knockbackPx: 18,
          flashDurationMs: 120,
          attackDamage: 15,
        };
        const updatedHero = {
          ...heroEntity,
          playtestConfig: {
            ...baseCfg,
            moveSpeedPx: nextFeel.move_speed,
            jumpVelocityPx: nextFeel.jump_velocity,
            gravityPx: Math.min(2400, nextFeel.gravity_up),
            hitstopMs: Math.min(250, Math.round(nextFeel.hitstop * 1000)),
            feelProfile: nextFeel,
          },
          updatedAt: Date.now(),
        };
        await repository.saveEntity(updatedHero);
        nextEntities = entities.map((e) => (e.id === updatedHero.id ? updatedHero : e));
        await refreshEntities(activeProject.id);
      }

      const [spec, validated] = await Promise.all([
        repository.getGameDesignSpec(activeProject.id),
        collectAndValidateProjectGodotSyncFiles(
          db,
          activeProject,
          nextEntities,
          spriteNodes,
          audioAssets,
          effectiveRooms,
          { gameKitTemplate: selectedTemplate },
        ),
      ]);
      setGraphReport(validated.validation);
      const summary = runLocalPreFlightPlaytestAudit({
        rooms: effectiveRooms,
        gameDesignSpec: spec ?? null,
        graphValidation: validated.validation,
        playerPhysics: {
          moveSpeedPx: nextFeel.move_speed,
          jumpVelocityPx: nextFeel.jump_velocity,
          gravityPx: nextFeel.gravity_up,
          feelProfile: nextFeel,
        },
      });
      setAuditSummary(summary);
      setTriageDirectives(summary.directives);

      let pushedLive = false;
      if (liveLinkState === 'connected' && liveLinkClientRef.current) {
        const runtimeFiles = exportGameKitRuntimeScripts(selectedTemplate, nextFeel);
        const playerScript = runtimeFiles.find((f) =>
          f.relativePath.endsWith('PlayerController.gd'),
        );
        if (playerScript) {
          await liveLinkClientRef.current.pushFiles([playerScript], { triggerImport: true });
          pushedLive = true;
        }
      }

      const apexPx = computeAnalyticJumpApexPx(nextFeel);
      setFeelStatusNotice(
        `Applied ${FEEL_PRESET_LABELS[nextFeel.preset]} · Apex ${apexPx.toFixed(1)} px · ${
          summary.unreachableTargetCount === 0
            ? `All ${summary.checkedRooms} room(s) reachable`
            : `${summary.unreachableTargetCount} unreachable gap(s)`
        }${pushedLive ? ' · Pushed to Live Link' : ''}.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed updating game-feel profile.');
    }
  };

  const handleAutoRepairReachability = async () => {
    if (!activeProject || !auditSummary) return;
    setIsAuditing(true);
    setErrorMsg(null);
    try {
      const repaired = repairUnreachableRooms(rooms, auditSummary.envelope);
      for (const updatedRoom of repaired.updatedRooms) {
        await repository.saveRoom(updatedRoom);
      }
      await refreshRooms(activeProject.id);
      setStatusNotice(
        `Auto-repaired ${repaired.updatedRooms.length} room(s) by inserting ${repaired.totalInsertedPlatforms} stepping platform(s).`,
      );
      await handleRunAutotestAudit();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Reachability auto-repair failed.');
    } finally {
      setIsAuditing(false);
    }
  };

  const handleImportPlaytestReport = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void file
      .text()
      .then((text) => {
        const parsed = PlaytestReportSchema.parse(JSON.parse(text) as unknown);
        setImportedPlaytestReport(parsed);
        const directives = triagePlaytestReport(parsed);
        setTriageDirectives(directives);
        setStatusNotice(
          `Loaded Godot playtest_report.json (${parsed.scriptsVerified} scripts, ${parsed.roomsChecked} rooms, ok=${String(parsed.ok)}).`,
        );
      })
      .catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : 'Invalid playtest_report.json file.');
      });
  };

  const handleDownloadStorefrontKit = async () => {
    if (!activeProject) return;
    try {
      const spec = await repository.getGameDesignSpec(activeProject.id);
      packageStorefrontKitZip({
        projectName: activeProject.name,
        artBible: activeProject.artBible,
        gameDesignSpec: spec ?? null,
      });
      setStatusNotice('Downloaded Steam & itch.io Storefront Capsule Kit (.zip).');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to package Storefront Kit.');
    }
  };

  const handleCopyCli = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(HEADLESS_CHECK_CMD);
    }
    setCopiedCli(true);
    window.setTimeout(() => setCopiedCli(false), 1800);
  };

  const handleToggleLiveLinkConnect = async () => {
    if (liveLinkBusy) return;
    if (liveLinkState === 'connected' && liveLinkClientRef.current) {
      for (const unsub of liveLinkUnsubsRef.current) {
        unsub();
      }
      liveLinkUnsubsRef.current = [];
      liveLinkClientRef.current.disconnect();
      setLiveLinkState('disconnected');
      setLiveLinkStatus('Disconnected from Godot Live Link.');
      return;
    }
    setLiveLinkBusy(true);
    setLiveLinkState('connecting');
    setLiveLinkStatus(null);
    const client = liveLinkClientRef.current ?? new LiveGodotLinkClient();
    liveLinkClientRef.current = client;

    for (const unsub of liveLinkUnsubsRef.current) {
      unsub();
    }
    liveLinkUnsubsRef.current = [
      client.onScriptError((ev) => {
        setStreamedErrors((prev) => [ev, ...prev].slice(0, 50));
      }),
      client.onPropertyChanged((ev) => {
        const ctx = liveContextRef.current;
        if (!ctx.activeProject) return;
        const projId = ctx.activeProject.id;
        void (async () => {
          const spec = await repository.getGameDesignSpec(projId);
          const fallbackValidation: GodotGraphValidationReport = ctx.graphReport ?? {
            ok: true,
            totalFiles: 0,
            checkedReferences: 0,
            brokenReferences: [],
            placeholderReferences: [],
          };
          const res = await reconcileLivePropertyTweakAndAudit({
            database: db,
            entities: ctx.entities,
            rooms: ctx.rooms,
            gameDesignSpec: spec ?? null,
            graphValidation: fallbackValidation,
            event: ev,
          });
          if (res.updatedEntity) {
            await refreshEntities(projId);
          }
          if (res.auditSummary) {
            setAuditSummary(res.auditSummary);
            setTriageDirectives(res.auditSummary.directives);
          }
          setLiveLinkTweakStatus(
            `Live tweak synced: ${ev.propertyName} = ${String(ev.value)} (${ev.entitySlug})${
              res.auditSummary
                ? ` · Reachability re-audited (${res.auditSummary.ok ? 'OK' : `${res.auditSummary.unreachableTargetCount} unreachable`})`
                : ''
            }`,
          );
        })();
      }),
    ];

    try {
      const ack = await client.connect({ url: liveLinkUrl, token: liveLinkToken });
      setLiveLinkState('connected');
      setLiveLinkStatus(
        `Connected to Godot ${ack.godotVersion} (${ack.projectName || 'Project'}${ack.headless ? ', headless' : ''}).`,
      );
    } catch (err) {
      for (const unsub of liveLinkUnsubsRef.current) {
        unsub();
      }
      liveLinkUnsubsRef.current = [];
      setLiveLinkState('error');
      setLiveLinkStatus(err instanceof Error ? err.message : 'Live Link handshake failed.');
    } finally {
      setLiveLinkBusy(false);
    }
  };

  const handleLiveLinkCaptureScreenshot = async () => {
    if (liveLinkBusy || !liveLinkClientRef.current) return;
    setLiveLinkBusy(true);
    try {
      const ack = await liveLinkClientRef.current.captureScreenshot('editor');
      setViewportScreenshotSrc(`data:image/png;base64,${ack.pngBase64}`);
      setLiveLinkStatus(
        `Captured Godot ${ack.target} viewport screenshot (${ack.width}×${ack.height}).`,
      );
    } catch (err) {
      setLiveLinkStatus(err instanceof Error ? err.message : 'Failed capturing screenshot.');
    } finally {
      setLiveLinkBusy(false);
    }
  };

  const handleLiveLinkPushGameKit = async () => {
    if (!activeProject || liveLinkBusy || !liveLinkClientRef.current) return;
    setLiveLinkBusy(true);
    try {
      const { files, validation } = await collectAndValidateProjectGodotSyncFiles(
        db,
        activeProject,
        entities,
        spriteNodes,
        audioAssets,
        effectiveRooms,
        { gameKitTemplate: selectedTemplate },
      );
      setGraphReport(validation);
      const ack = await liveLinkClientRef.current.pushFiles(files, { triggerImport: true });
      setLiveLinkStatus(
        `Pushed ${ack.writtenPaths.length} file(s) via Live Link (${ack.importedCount} imported in ${ack.elapsedMs}ms).`,
      );
    } catch (err) {
      setLiveLinkStatus(err instanceof Error ? err.message : 'Live Link push failed.');
    } finally {
      setLiveLinkBusy(false);
    }
  };

  const handleLiveLinkRunScene = async () => {
    if (liveLinkBusy || !liveLinkClientRef.current) return;
    setLiveLinkBusy(true);
    try {
      const ack = await liveLinkClientRef.current.runScene('res://main.tscn');
      setLiveLinkStatus(`Scene ${ack.sceneResPath}: ${ack.status}.`);
    } catch (err) {
      setLiveLinkStatus(err instanceof Error ? err.message : 'Failed starting scene.');
    } finally {
      setLiveLinkBusy(false);
    }
  };

  const handleLiveLinkStop = async () => {
    if (liveLinkBusy || !liveLinkClientRef.current) return;
    setLiveLinkBusy(true);
    try {
      const ack = await liveLinkClientRef.current.stop();
      setLiveLinkStatus(`Scene playback: ${ack.status}.`);
    } catch (err) {
      setLiveLinkStatus(err instanceof Error ? err.message : 'Failed stopping scene.');
    } finally {
      setLiveLinkBusy(false);
    }
  };

  const handleSync = async (withGameKit: boolean, forceZip = false) => {
    if (!activeProject) return;
    setIsSyncing(true);
    setErrorMsg(null);
    try {
      const { files, validation } = await collectAndValidateProjectGodotSyncFiles(
        db,
        activeProject,
        entities,
        spriteNodes,
        audioAssets,
        effectiveRooms,
        withGameKit ? { gameKitTemplate: selectedTemplate } : undefined,
      );
      setGraphReport(validation);

      if (forceZip || !isFsaaSupported()) {
        downloadGodotSyncZip(activeProject.name, files);
        setStatusNotice(
          withGameKit
            ? `Downloaded Turnkey GameKit (${selectedTemplate}) ZIP (${files.length} files · ${validation.brokenReferences.length} broken res:// refs).`
            : `Downloaded Godot 4 assets ZIP (${files.length} files).`,
        );
        return;
      }

      const { reusedPersisted } = await ensureBoundDirectoryHandle(db, activeProject.id);
      setPersistedHandleReused(reusedPersisted);
      const summary = await syncFilesToGodotDirectory(db, activeProject.id, files, {
        preserveUserScaffolds,
      });
      await refreshSyncTarget(activeProject.id);
      const removedSuffix = summary.removedCount > 0 ? `, ${summary.removedCount} pruned` : '';
      const preservedSuffix =
        summary.preservedCount > 0 ? `, ${summary.preservedCount} scaffold(s) preserved` : '';
      setStatusNotice(
        withGameKit
          ? `Synced Turnkey GameKit (${selectedTemplate}) + addons/nibgrid_sync to Godot res:// (${summary.writtenCount} written, ${summary.plan.unchangedPaths.length} unchanged${removedSuffix}${preservedSuffix}).`
          : `Synced project assets to Godot res:// (${summary.writtenCount} written, ${summary.plan.unchangedPaths.length} unchanged${removedSuffix}${preservedSuffix}).`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to sync project to Godot.');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSyncOpfs = async () => {
    if (!activeProject) return;
    setIsSyncing(true);
    setErrorMsg(null);
    try {
      const { files, validation } = await collectAndValidateProjectGodotSyncFiles(
        db,
        activeProject,
        entities,
        spriteNodes,
        audioAssets,
        effectiveRooms,
        { gameKitTemplate: selectedTemplate },
      );
      setGraphReport(validation);
      const summary = await syncFilesToOpfsWorkspace(activeProject.id, files, {
        preserveUserScaffolds,
      });
      const removedSuffix = summary.removedCount > 0 ? `, ${summary.removedCount} pruned` : '';
      const preservedSuffix =
        summary.preservedCount > 0 ? `, ${summary.preservedCount} scaffold(s) preserved` : '';
      setOpfsStatus(
        `OPFS incremental export (${summary.folderName}): ${summary.writtenCount} written, ${summary.unchangedCount} unchanged${removedSuffix}${preservedSuffix}.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed incremental OPFS export.');
    } finally {
      setIsSyncing(false);
    }
  };

  if (!activeProject) {
    return (
      <div className="p-6 text-sm text-slate-400" data-testid="ship-godot-panel">
        Open a project to configure your turnkey Godot 4 GameKit and live res:// sync.
      </div>
    );
  }

  return (
    <div data-testid="ship-godot-panel" className="flex flex-1 flex-col gap-4 p-4 text-slate-100">
      <ShipHeaderBar
        activeProject={activeProject}
        graphReport={graphReport}
        preserveUserScaffolds={preserveUserScaffolds}
        autoSyncEnabled={autoSyncEnabled}
        isPullingDelta={isPullingDelta}
        isSyncing={isSyncing}
        deltaFileInputRef={deltaFileInputRef}
        onTogglePreserveScaffolds={handleTogglePreserveScaffolds}
        onToggleAutoSync={handleToggleAutoSync}
        onDeltaFileUpload={handleDeltaFileUpload}
        onPullDelta={handlePullDelta}
        onDownloadStorefrontKit={handleDownloadStorefrontKit}
        onSync={handleSync}
        onSyncOpfs={handleSyncOpfs}
      />

      <GamePipelineRibbon currentStageId="ship" />

      <GameReadinessCard graphReport={graphReport} localAuditSummary={auditSummary} />

      {statusNotice && (
        <div
          data-testid="ship-status-notice"
          className="flex flex-wrap items-center justify-between gap-2 rounded border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
        >
          <span>{statusNotice}</span>
          {persistedHandleReused && (
            <span
              data-testid="ship-persisted-handle-badge"
              className="rounded-full bg-emerald-500/20 px-2 py-0.5 font-mono text-[10px] text-emerald-100"
            >
              Persisted FSAA handle reused (0 prompts)
            </span>
          )}
        </div>
      )}
      {opfsStatus && (
        <div
          data-testid="ship-opfs-status"
          className="rounded border border-indigo-500/35 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200"
        >
          {opfsStatus}
        </div>
      )}
      {deltaNotice && (
        <div
          data-testid="ship-delta-status"
          className="rounded border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
        >
          {deltaNotice}
        </div>
      )}
      {errorMsg && (
        <div className="rounded border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="flex flex-col gap-4 lg:col-span-7">
          {/* M77: Live Godot Link (Token-Paired WebSocket Bridge, No FSAA Required) */}
          <ShipLiveLinkPanel
            activeProject={activeProject}
            entities={entities}
            spriteNodes={spriteNodes}
            rooms={rooms}
            liveLinkState={liveLinkState}
            liveLinkUrl={liveLinkUrl}
            liveLinkToken={liveLinkToken}
            liveLinkBusy={liveLinkBusy}
            liveLinkStatus={liveLinkStatus}
            liveLinkTweakStatus={liveLinkTweakStatus}
            viewportScreenshotSrc={viewportScreenshotSrc}
            streamedErrors={streamedErrors}
            onChangeLiveLinkUrl={setLiveLinkUrl}
            onChangeLiveLinkToken={setLiveLinkToken}
            onToggleConnect={handleToggleLiveLinkConnect}
            onPushGameKit={handleLiveLinkPushGameKit}
            onRunScene={handleLiveLinkRunScene}
            onStop={handleLiveLinkStop}
            onCaptureScreenshot={handleLiveLinkCaptureScreenshot}
            onClearErrors={() => setStreamedErrors([])}
            navigate={navigate}
          />

          {/* Turnkey GameKit Template Picker */}
          <ShipGameKitTemplatePicker
            selectedTemplate={selectedTemplate}
            onSelectTemplate={setSelectedTemplate}
            rogueliteSeed={rogueliteSeed}
            onChangeRogueliteSeed={setRogueliteSeed}
            effectiveRoomCount={effectiveRooms.length}
            rogueliteLayoutHash={rogueliteLayoutHash}
          />

          {/* Fix-It Cards + Self-Healing Pre-Flight */}
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold tracking-wider text-slate-300 uppercase">
                Pre-Flight Fix-It Cards ({fixItCards.length})
              </h3>
              <button
                type="button"
                data-testid="ship-autoheal-btn"
                disabled={isHealing}
                onClick={() => {
                  if (!activeProject || isHealing) return;
                  setIsHealing(true);
                  setErrorMsg(null);
                  void runAndCommitSelfHealingPreFlight(db, activeProject)
                    .then(async (res) => {
                      setHealReport(res.report);
                      await Promise.all([
                        refreshSpriteNodes(activeProject.id),
                        refreshWorldGraph(activeProject.id),
                        refreshGameDataRegistry(activeProject.id),
                        refreshNarrativeBundle(activeProject.id),
                      ]);
                    })
                    .catch((err) => {
                      setErrorMsg(err instanceof Error ? err.message : 'Auto-heal failed.');
                    })
                    .finally(() => setIsHealing(false));
                }}
                className="inline-flex items-center gap-1.5 rounded border border-indigo-500/45 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-semibold text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
              >
                <Sparkles className="h-3 w-3" />
                {isHealing ? 'Healing...' : 'Auto-Heal Pre-Flight'}
              </button>
            </div>
            {healReport && (
              <div
                data-testid="ship-autoheal-report"
                className="mb-2 rounded border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-200"
              >
                Self-Healed {healReport.appliedFixes.length} issue(s) (before:{' '}
                {healReport.beforeIssueCount} → after: {healReport.afterIssueCount} unresolved).
              </div>
            )}
            <FixItCardList cards={fixItCards} />
          </div>

          {/* M79: Game-Feel Tuning Panel (Live Preset + Reachability Re-Audit) */}
          <section
            data-testid="ship-feel-panel"
            className="space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3"
          >
            <GameFeelTuningPanel
              testIdPrefix="ship-feel"
              value={currentHeroFeel}
              onChange={(nextFeel) => {
                void handleApplyHeroFeel(nextFeel);
              }}
              extraActionLabel="Push Feel Profile & Re-Audit"
              onExtraAction={(nextFeel) => {
                void handleApplyHeroFeel(nextFeel);
              }}
            />
            {feelStatusNotice && (
              <p
                data-testid="ship-feel-status"
                className="rounded border border-amber-500/35 bg-amber-950/25 px-2.5 py-1.5 font-mono text-[11px] text-amber-200"
              >
                {feelStatusNotice}
              </p>
            )}
          </section>

          {/* M80: In-Studio Single-Threaded Web Play Preview */}
          <WebPlayPreviewPanel projectName={activeProject?.name ?? 'Nibgrid Game'} />

          {/* M88: One-Click 4-Platform Release Pipeline & itch.io */}
          <ReleasePipelinePanel selectedTemplate={selectedTemplate} />

          {/* M69: Automated Playtest & Self-Healing Triage */}
          <ShipPlaytestTriageSection
            playtestReportInputRef={playtestReportInputRef}
            auditSummary={auditSummary}
            isAuditing={isAuditing}
            triageDirectives={triageDirectives}
            onImportPlaytestReport={handleImportPlaytestReport}
            onAutoRepairReachability={handleAutoRepairReachability}
            onRunAutotestAudit={handleRunAutotestAudit}
          />
        </div>

        <div className="flex flex-col gap-4 lg:col-span-5">
          <ContextualInspector />

          <ShipHeadlessCheckBox
            cmd={HEADLESS_CHECK_CMD}
            copiedCli={copiedCli}
            onCopyCli={handleCopyCli}
          />
        </div>
      </div>
    </div>
  );
}
