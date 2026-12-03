import { describe, expect, it } from 'vitest';
import {
  computeGameReadiness,
  derivePlaytestBotPassed,
  deriveStyleHealthRatio,
} from '../../src/domain/gameReadiness';
import { PlaytestReportSchema } from '../../src/processing/playtestTriage';
import {
  ALL_INSPECTOR_TABS,
  CREATOR_ESSENTIAL_INSPECTOR_TABS,
  SPECIALIST_WORKSHOP_FIXIT_LINKS,
  SPECIALIST_WORKSHOP_TABS,
  resolveInspectorTabs,
} from '../../src/ui/inspector/workspaceTabs';

const ALL_GREEN_READINESS_INPUT = {
  assetCoverageRatio: 1,
  placeholderCount: 0,
  missingCount: 0,
  totalAssets: 12,
  playtestBotPassed: true,
  localReachabilityPassed: true,
  playtestRoomsCompleted: 3,
  playtestRoomsTotal: 3,
  styleHealthRatio: 1,
  styleIssueCount: 0,
  resIntegrityChecked: true,
  brokenResRefCount: 0,
} as const;

describe('M85: Game Readiness Formula & Creator/Pro Workshop Disclosure', () => {
  it('returns 100% strictly if and only if asset coverage is 100%, bot passes, style health is 100%, and broken res:// refs equal 0', () => {
    const perfect = computeGameReadiness(ALL_GREEN_READINESS_INPUT);
    expect(perfect.score).toBe(100);
    expect(perfect.isShipReady).toBe(true);
    expect(perfect.pillars.every((p) => p.passed)).toBe(true);

    // Dropping any single gate must force score < 100 and isShipReady = false
    const partialCoverage = computeGameReadiness({
      ...ALL_GREEN_READINESS_INPUT,
      assetCoverageRatio: 0.99,
      missingCount: 1,
    });
    expect(partialCoverage.score).toBeLessThan(100);
    expect(partialCoverage.isShipReady).toBe(false);

    const withPlaceholders = computeGameReadiness({
      ...ALL_GREEN_READINESS_INPUT,
      placeholderCount: 1,
    });
    expect(withPlaceholders.score).toBeLessThan(100);
    expect(withPlaceholders.isShipReady).toBe(false);

    const botFailedButLocalOk = computeGameReadiness({
      ...ALL_GREEN_READINESS_INPUT,
      playtestBotPassed: false,
      localReachabilityPassed: true,
    });
    expect(botFailedButLocalOk.score).toBeLessThan(100);
    expect(botFailedButLocalOk.isShipReady).toBe(false);

    const styleDrift = computeGameReadiness({
      ...ALL_GREEN_READINESS_INPUT,
      styleHealthRatio: 0.9,
      styleIssueCount: 1,
    });
    expect(styleDrift.score).toBeLessThan(100);
    expect(styleDrift.isShipReady).toBe(false);

    const brokenResRef = computeGameReadiness({
      ...ALL_GREEN_READINESS_INPUT,
      brokenResRefCount: 1,
    });
    expect(brokenResRef.score).toBeLessThan(100);
    expect(brokenResRef.isShipReady).toBe(false);

    const uncheckedRes = computeGameReadiness({
      ...ALL_GREEN_READINESS_INPUT,
      resIntegrityChecked: false,
    });
    expect(uncheckedRes.score).toBeLessThan(100);
    expect(uncheckedRes.isShipReady).toBe(false);
  });

  it('derives playtest bot pass and style health strictly from structured telemetry', () => {
    const baseReport = PlaytestReportSchema.parse({
      ok: true,
      engineVersion: 'Godot 4.3-stable',
      scriptsVerified: 20,
      roomsChecked: 3,
      entitiesChecked: 4,
      saveLoadVerified: true,
      abilitiesVerified: true,
      musicVerified: true,
      audioVerified: true,
      rooms_completed: 3,
      rooms_total: 3,
    });
    expect(derivePlaytestBotPassed(baseReport)).toBe(true);
    expect(derivePlaytestBotPassed({ ...baseReport, ok: false })).toBe(false);
    expect(derivePlaytestBotPassed({ ...baseReport, rooms_completed: 2 })).toBe(false);
    expect(derivePlaytestBotPassed(null)).toBe(false);

    expect(
      deriveStyleHealthRatio({ hasArtBiblePalette: true, fixItCardCount: 0, spriteCount: 4 }),
    ).toBe(1);
    expect(
      deriveStyleHealthRatio({ hasArtBiblePalette: true, fixItCardCount: 2, spriteCount: 4 }),
    ).toBeLessThan(1);
    expect(
      deriveStyleHealthRatio({ hasArtBiblePalette: false, fixItCardCount: 0, spriteCount: 4 }),
    ).toBe(0);
  });

  it('hides at least 15 specialist workshops in Creator Mode while keeping contextual Fix-It deep links for every one', () => {
    expect(SPECIALIST_WORKSHOP_TABS.length).toBeGreaterThanOrEqual(15);
    expect(ALL_INSPECTOR_TABS.length).toBe(
      CREATOR_ESSENTIAL_INSPECTOR_TABS.length + SPECIALIST_WORKSHOP_TABS.length,
    );

    const creatorDefault = resolveInspectorTabs('character', false, 'creator');
    expect(creatorDefault.primary).toEqual([...CREATOR_ESSENTIAL_INSPECTOR_TABS]);
    expect(creatorDefault.overflow).toEqual([]);
    expect(creatorDefault.hiddenSpecialistTabs.length).toBe(SPECIALIST_WORKSHOP_TABS.length);
    expect(creatorDefault.hiddenSpecialistTabs.length).toBeGreaterThanOrEqual(15);

    const fixLinkTabs = SPECIALIST_WORKSHOP_FIXIT_LINKS.map((l) => l.tab);
    expect([...fixLinkTabs].sort()).toEqual([...SPECIALIST_WORKSHOP_TABS].sort());

    for (const specialistTab of SPECIALIST_WORKSHOP_TABS) {
      const deepLinked = resolveInspectorTabs('character', false, 'creator', specialistTab);
      expect(deepLinked.primary).toContain(specialistTab);
      expect(deepLinked.hiddenSpecialistTabs).not.toContain(specialistTab);
    }
  });
});
