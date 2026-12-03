import { z } from 'zod';
import type { PlaytestReport } from '../processing/playtestTriage';

export const GAME_READINESS_PILLAR_IDS = [
  'asset-coverage',
  'playtest-bot',
  'style-health',
  'res-integrity',
] as const;

export type GameReadinessPillarId = (typeof GAME_READINESS_PILLAR_IDS)[number];

export const GameReadinessDeepLinkSchema = z.object({
  label: z.string().min(1),
  screen: z.enum(['director', 'studio', 'entities', 'audit', 'inspector', 'ship']),
  inspectorTab: z.string().optional(),
});
export type GameReadinessDeepLink = z.infer<typeof GameReadinessDeepLinkSchema>;

export const GameReadinessPillarSchema = z.object({
  id: z.enum(GAME_READINESS_PILLAR_IDS),
  label: z.string().min(1),
  weight: z.number().int().positive(),
  earnedPoints: z.number().int().min(0),
  passed: z.boolean(),
  summary: z.string().min(1),
  fixLink: GameReadinessDeepLinkSchema,
});
export type GameReadinessPillar = z.infer<typeof GameReadinessPillarSchema>;

export const GameReadinessSnapshotSchema = z.object({
  score: z.number().int().min(0).max(100),
  isShipReady: z.boolean(),
  assetCoveragePercent: z.number().int().min(0).max(100),
  playtestBotPassed: z.boolean(),
  localReachabilityPassed: z.boolean().optional(),
  styleHealthPercent: z.number().int().min(0).max(100),
  brokenResRefCount: z.number().int().min(0),
  resIntegrityChecked: z.boolean(),
  pillars: z.array(GameReadinessPillarSchema).length(4),
  updatedAt: z.string().min(1),
});
export type GameReadinessSnapshot = z.infer<typeof GameReadinessSnapshotSchema>;

export interface GameReadinessInput {
  readonly assetCoverageRatio: number;
  readonly placeholderCount: number;
  readonly missingCount: number;
  readonly totalAssets: number;
  readonly playtestBotPassed: boolean;
  readonly localReachabilityPassed?: boolean;
  readonly playtestRoomsCompleted?: number;
  readonly playtestRoomsTotal?: number;
  readonly styleHealthRatio: number;
  readonly styleIssueCount?: number;
  readonly resIntegrityChecked: boolean;
  readonly brokenResRefCount: number;
  readonly updatedAt?: string;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Pure Milestone 85 readiness evaluator combining M76 asset coverage (35%), M82 playtest bot
 * pass state (25%), M49/M75 style health (20%), and M50 `res://` scene integrity (20%).
 *
 * Returns `score === 100` (and `isShipReady === true`) strictly if and only if asset coverage is
 * `100%` with zero placeholders/missing items, the playtest bot passed, style health is `100%`,
 * and `res://` integrity has been checked with `0` broken references.
 */
export function computeGameReadiness(input: GameReadinessInput): GameReadinessSnapshot {
  const coverageRatio = clamp01(input.assetCoverageRatio);
  const styleRatio = clamp01(input.styleHealthRatio);
  const placeholders = Math.max(0, Math.floor(input.placeholderCount));
  const missing = Math.max(0, Math.floor(input.missingCount));
  const totalAssets = Math.max(0, Math.floor(input.totalAssets));
  const brokenRefs = Math.max(0, Math.floor(input.brokenResRefCount));

  const assetsFullyCovered =
    coverageRatio >= 1 && placeholders === 0 && missing === 0 && totalAssets > 0;
  const assetCoveragePercent = assetsFullyCovered
    ? 100
    : Math.min(99, Math.round(coverageRatio * 100));
  const rawAssetPts = Math.round(coverageRatio * 35);
  const assetPts = assetsFullyCovered ? 35 : Math.min(34, rawAssetPts);

  const botPassed = input.playtestBotPassed === true;
  const localReachable = input.localReachabilityPassed === true;
  const botPts = botPassed ? 25 : localReachable ? 10 : 0;

  const styleHealthy = styleRatio >= 1 && (input.styleIssueCount ?? 0) === 0;
  const styleHealthPercent = styleHealthy ? 100 : Math.min(99, Math.round(styleRatio * 100));
  const stylePts = styleHealthy ? 20 : Math.min(19, Math.round(styleRatio * 20));

  const resPassed = input.resIntegrityChecked === true && brokenRefs === 0;
  const resPts = resPassed
    ? 20
    : input.resIntegrityChecked
      ? Math.max(0, Math.min(19, 20 - brokenRefs * 5))
      : 0;

  const isShipReady = assetsFullyCovered && botPassed && styleHealthy && resPassed;
  const rawScore = assetPts + botPts + stylePts + resPts;
  const score = isShipReady ? 100 : Math.min(99, Math.max(0, rawScore));

  const roomsCompleted = input.playtestRoomsCompleted ?? 0;
  const roomsTotal = input.playtestRoomsTotal ?? 0;
  const botSummary = botPassed
    ? roomsTotal > 0
      ? `Passed (${roomsCompleted}/${roomsTotal} rooms completed)`
      : 'Passed headless playtest bot verification'
    : localReachable
      ? 'Local reachability passed — run headless bot or import playtest_report.json'
      : 'Bot verification pending or failed';

  const pillars: GameReadinessPillar[] = [
    {
      id: 'asset-coverage',
      label: 'Asset Coverage',
      weight: 35,
      earnedPoints: assetPts,
      passed: assetsFullyCovered,
      summary: assetsFullyCovered
        ? `100% ready (${totalAssets}/${totalAssets} assets, 0 placeholders)`
        : `${assetCoveragePercent}% ready (${missing} missing, ${placeholders} placeholders)`,
      fixLink: {
        label: 'Fix in Director',
        screen: 'director',
      },
    },
    {
      id: 'playtest-bot',
      label: 'Playtest Bot',
      weight: 25,
      earnedPoints: botPts,
      passed: botPassed,
      summary: botSummary,
      fixLink: {
        label: 'Inspect Room Builder',
        screen: 'inspector',
        inspectorTab: 'room',
      },
    },
    {
      id: 'style-health',
      label: 'Style Health',
      weight: 20,
      earnedPoints: stylePts,
      passed: styleHealthy,
      summary: styleHealthy
        ? '100% ArtBible palette & font compliance'
        : `${styleHealthPercent}% compliance (${input.styleIssueCount ?? 1} Fix-It issue(s))`,
      fixLink: {
        label: 'Fix in Audit Matrix',
        screen: 'audit',
      },
    },
    {
      id: 'res-integrity',
      label: 'res:// Scene Graph Integrity',
      weight: 20,
      earnedPoints: resPts,
      passed: resPassed,
      summary: resPassed
        ? '0 broken res:// references verified'
        : input.resIntegrityChecked
          ? `${brokenRefs} broken res:// reference(s) detected`
          : 'Run pre-flight or GameKit validation',
      fixLink: {
        label: 'Verify in Ship to Godot',
        screen: 'ship',
      },
    },
  ];

  return GameReadinessSnapshotSchema.parse({
    score,
    isShipReady,
    assetCoveragePercent,
    playtestBotPassed: botPassed,
    localReachabilityPassed: localReachable,
    styleHealthPercent,
    brokenResRefCount: brokenRefs,
    resIntegrityChecked: input.resIntegrityChecked,
    pillars,
    updatedAt: input.updatedAt ?? new Date().toISOString(),
  });
}

/**
 * Derives strict playtest bot pass state from either a headless Godot `playtest_report.json`
 * payload or completed bot metrics.
 */
export function derivePlaytestBotPassed(report: PlaytestReport | null | undefined): boolean {
  if (!report || !report.ok) return false;
  const total = report.rooms_total ?? 0;
  const completed = report.rooms_completed ?? 0;
  if (total > 0 && completed < total) {
    return false;
  }
  return true;
}

/**
 * Computes a normalized `[0, 1]` style health score from ArtBible lock presence and Fix-It card count.
 */
export function deriveStyleHealthRatio(opts: {
  readonly hasArtBiblePalette: boolean;
  readonly fixItCardCount: number;
  readonly spriteCount: number;
}): number {
  if (!opts.hasArtBiblePalette) return 0;
  if (opts.fixItCardCount <= 0) return 1;
  const denom = Math.max(opts.spriteCount + 1, opts.fixItCardCount + 1);
  return Math.max(0.1, Number((1 - opts.fixItCardCount / denom).toFixed(2)));
}
