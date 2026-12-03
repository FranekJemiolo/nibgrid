import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, CircleAlert, ShieldCheck, Wrench } from 'lucide-react';
import { repository } from '../../db/database';
import { deriveAssetManifest } from '../../domain/assetManifest';
import type { GameDesignSpec } from '../../domain/gameDesignSpec';
import {
  computeGameReadiness,
  derivePlaytestBotPassed,
  deriveStyleHealthRatio,
  type GameReadinessDeepLink,
  type GameReadinessSnapshot,
} from '../../domain/gameReadiness';
import type { GodotGraphValidationReport } from '../../export/godotProjectCompiler';
import type { LocalPlaytestAuditSummary } from '../../processing/playtestTriage';
import { useAppStore } from '../../store/useAppStore';
import { buildFixItCards } from '../audit/fixItEngine';

interface GameReadinessCardProps {
  readonly spec?: GameDesignSpec | null;
  readonly graphReport?: GodotGraphValidationReport | null;
  readonly localAuditSummary?: LocalPlaytestAuditSummary | null;
  readonly onSnapshotChange?: (snapshot: GameReadinessSnapshot) => void;
  readonly compact?: boolean;
}

/**
 * Milestone 85 persistent Game Readiness card combining M76 asset coverage, M82 playtest bot
 * status, style health, and `res://` scene integrity into an objective 0–100% score.
 */
export function GameReadinessCard({
  spec = null,
  graphReport = null,
  localAuditSummary = null,
  onSnapshotChange,
  compact = false,
}: GameReadinessCardProps) {
  const {
    activeProject,
    entities,
    spriteNodes,
    audioAssets,
    rooms,
    worldGraph,
    narrativeBundle,
    importedPlaytestReport,
    saveProjectReadinessSnapshot,
    navigate,
  } = useAppStore();

  const [loadedSpec, setLoadedSpec] = useState<GameDesignSpec | null>(spec);
  const [specResolved, setSpecResolved] = useState<boolean>(spec !== null);

  useEffect(() => {
    if (spec !== null) {
      setLoadedSpec(spec);
      setSpecResolved(true);
      return;
    }
    if (!activeProject) {
      setLoadedSpec(null);
      setSpecResolved(false);
      return;
    }
    let cancelled = false;
    setSpecResolved(false);
    void repository.getGameDesignSpec(activeProject.id).then((found) => {
      if (!cancelled) {
        setLoadedSpec(found ?? null);
        setSpecResolved(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeProject, spec]);

  const effectiveSpec = spec ?? loadedSpec;

  const liveSnapshot = useMemo<GameReadinessSnapshot | null>(() => {
    if (!activeProject || !specResolved) return null;

    const manifest = deriveAssetManifest(effectiveSpec, worldGraph, {
      entities,
      spriteNodes,
      audioAssets,
      rooms,
      narrativeBundle,
    });

    const fixItCards = buildFixItCards({
      narrativeBundle,
      worldGraph,
      paletteHex: activeProject.artBible.palette,
    });

    const botPassed =
      importedPlaytestReport !== null
        ? derivePlaytestBotPassed(importedPlaytestReport)
        : (activeProject.readinessSnapshot?.playtestBotPassed ?? false);

    const brokenResRefCount =
      graphReport !== null
        ? graphReport.brokenReferences.length
        : (activeProject.readinessSnapshot?.brokenResRefCount ?? 0);

    const resIntegrityChecked =
      graphReport !== null ? true : (activeProject.readinessSnapshot?.resIntegrityChecked ?? false);

    return computeGameReadiness({
      assetCoverageRatio: manifest.summary.coverageRatio,
      placeholderCount: manifest.summary.placeholder,
      missingCount: manifest.summary.missing,
      totalAssets: manifest.summary.total,
      playtestBotPassed: botPassed,
      localReachabilityPassed:
        localAuditSummary !== null
          ? localAuditSummary.unreachableTargetCount === 0
          : (activeProject.readinessSnapshot?.localReachabilityPassed ?? false),
      playtestRoomsCompleted: importedPlaytestReport?.rooms_completed,
      playtestRoomsTotal: importedPlaytestReport?.rooms_total,
      styleHealthRatio: deriveStyleHealthRatio({
        hasArtBiblePalette: activeProject.artBible.palette.length > 0,
        fixItCardCount: fixItCards.length,
        spriteCount: spriteNodes.length,
      }),
      styleIssueCount: fixItCards.length,
      resIntegrityChecked,
      brokenResRefCount,
      updatedAt: activeProject.readinessSnapshot?.updatedAt ?? new Date().toISOString(),
    });
  }, [
    activeProject,
    audioAssets,
    effectiveSpec,
    entities,
    graphReport,
    importedPlaytestReport,
    localAuditSummary,
    narrativeBundle,
    rooms,
    specResolved,
    spriteNodes,
    worldGraph,
  ]);

  useEffect(() => {
    if (!activeProject || !liveSnapshot) return;
    onSnapshotChange?.(liveSnapshot);

    const prev = activeProject.readinessSnapshot;
    const changed =
      !prev ||
      prev.score !== liveSnapshot.score ||
      prev.isShipReady !== liveSnapshot.isShipReady ||
      prev.assetCoveragePercent !== liveSnapshot.assetCoveragePercent ||
      prev.playtestBotPassed !== liveSnapshot.playtestBotPassed ||
      Boolean(prev.localReachabilityPassed) !== Boolean(liveSnapshot.localReachabilityPassed) ||
      prev.styleHealthPercent !== liveSnapshot.styleHealthPercent ||
      prev.brokenResRefCount !== liveSnapshot.brokenResRefCount ||
      prev.resIntegrityChecked !== liveSnapshot.resIntegrityChecked;

    if (changed) {
      void saveProjectReadinessSnapshot(activeProject.id, liveSnapshot);
    }
  }, [activeProject, liveSnapshot, onSnapshotChange, saveProjectReadinessSnapshot]);

  const snapshot = liveSnapshot ?? activeProject?.readinessSnapshot ?? null;
  if (!activeProject || !snapshot) return null;

  const handleDeepLink = (link: GameReadinessDeepLink) => {
    if (link.screen === 'inspector') {
      const nodeId = spriteNodes[0]?.id;
      if (nodeId) {
        void navigate({
          screen: 'inspector',
          projectId: activeProject.id,
          nodeId,
          initialTab: (link.inspectorTab as 'room' | undefined) ?? 'room',
        });
        return;
      }
      void navigate({ screen: 'studio', projectId: activeProject.id });
      return;
    }
    void navigate({ screen: link.screen, projectId: activeProject.id });
  };

  return (
    <section
      data-testid="game-readiness-card"
      className={`rounded-lg border ${
        snapshot.isShipReady
          ? 'border-emerald-500/45 bg-emerald-950/20'
          : 'border-indigo-500/35 bg-slate-900/75'
      } ${compact ? 'p-3' : 'p-4'}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck
            className={`h-4 w-4 ${snapshot.isShipReady ? 'text-emerald-400' : 'text-indigo-400'}`}
          />
          <div>
            <h3 className="text-xs font-semibold text-slate-100">Game Readiness Score</h3>
            <p className="text-[11px] text-slate-400">
              Combines Asset Coverage (35%), Playtest Bot (25%), Style Health (20%), and{' '}
              <code>res://</code> Integrity (20%).
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span
            data-testid="game-readiness-score"
            className={`rounded-md px-2.5 py-1 font-mono text-sm font-bold ${
              snapshot.isShipReady
                ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/50'
                : 'bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-400/40'
            }`}
          >
            {snapshot.score}%
          </span>
          <span
            data-testid="game-readiness-status"
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              snapshot.isShipReady
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-amber-500/15 text-amber-200'
            }`}
          >
            {snapshot.isShipReady ? 'Ship Ready (100%)' : 'Action Needed'}
          </span>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {snapshot.pillars.map((pillar) => (
          <div
            key={pillar.id}
            data-testid={`readiness-pillar-${pillar.id}`}
            className="flex flex-col justify-between gap-1.5 rounded border border-slate-800 bg-slate-950/60 px-2.5 py-2 text-[11px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                {pillar.passed ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <CircleAlert className="h-3.5 w-3.5 text-amber-400" />
                )}
                {pillar.label}
              </span>
              <span className="font-mono text-[10px] text-slate-400">
                {pillar.earnedPoints}/{pillar.weight}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">{pillar.summary}</span>
              {!pillar.passed && !compact && (
                <button
                  type="button"
                  data-testid={`readiness-fix-${pillar.id}`}
                  onClick={() => handleDeepLink(pillar.fixLink)}
                  className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-200 hover:bg-amber-500/20"
                >
                  <Wrench className="h-2.5 w-2.5" />
                  Fix it
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
