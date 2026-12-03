import type { SliceNodeKind } from '../processing/sliceDagRunner';
import {
  GameDesignSpecSchema,
  type AbilitySpec,
  type BossEncounterSpec,
  type BossPhaseSpec,
  type EnemySpec,
  type GameDesignSpec,
} from './gameDesignSpec';

export type GddDiffOp = 'added' | 'removed' | 'modified';

export interface GddDiffEntry {
  readonly path: string;
  readonly op: GddDiffOp;
  readonly before: unknown;
  readonly after: unknown;
  readonly summary: string;
  readonly affectedNodeKinds: readonly SliceNodeKind[];
}

export interface GddChangeRequestProposal {
  readonly requestText: string;
  readonly baseSpec: GameDesignSpec;
  readonly proposedSpec: GameDesignSpec;
  readonly diff: readonly GddDiffEntry[];
  readonly affectedNodeKinds: readonly SliceNodeKind[];
  readonly usedFallback: boolean;
  readonly fallbackNotice: string | null;
}

function stableEquals(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function diffById<T extends { readonly id: string }>(
  prefix: string,
  beforeList: readonly T[],
  afterList: readonly T[],
  affectedNodeKinds: readonly SliceNodeKind[],
  labeler: (item: T) => string,
): GddDiffEntry[] {
  const entries: GddDiffEntry[] = [];
  const beforeMap = new Map(beforeList.map((item) => [item.id, item]));
  const afterMap = new Map(afterList.map((item) => [item.id, item]));

  for (const [id, afterItem] of afterMap) {
    const beforeItem = beforeMap.get(id);
    if (!beforeItem) {
      entries.push({
        path: `${prefix}.${id}`,
        op: 'added',
        before: undefined,
        after: afterItem,
        summary: `Added ${prefix} "${labeler(afterItem)}"`,
        affectedNodeKinds,
      });
    } else if (!stableEquals(beforeItem, afterItem)) {
      entries.push({
        path: `${prefix}.${id}`,
        op: 'modified',
        before: beforeItem,
        after: afterItem,
        summary: `Updated ${prefix} "${labeler(afterItem)}"`,
        affectedNodeKinds,
      });
    }
  }

  for (const [id, beforeItem] of beforeMap) {
    if (!afterMap.has(id)) {
      entries.push({
        path: `${prefix}.${id}`,
        op: 'removed',
        before: beforeItem,
        after: undefined,
        summary: `Removed ${prefix} "${labeler(beforeItem)}"`,
        affectedNodeKinds,
      });
    }
  }

  return entries;
}

function diffBossEncounter(
  prefix: string,
  beforeBoss: BossEncounterSpec | undefined,
  afterBoss: BossEncounterSpec | undefined,
): GddDiffEntry[] {
  const affected: readonly SliceNodeKind[] = ['boss-encounter', 'gamekit-bundle'];
  if (!beforeBoss && afterBoss) {
    return [
      {
        path: `${prefix}.encounter`,
        op: 'added',
        before: undefined,
        after: afterBoss,
        summary: `Added boss "${afterBoss.displayName}" (${afterBoss.phases.length} phase(s))`,
        affectedNodeKinds: affected,
      },
    ];
  }
  if (beforeBoss && !afterBoss) {
    return [
      {
        path: `${prefix}.encounter`,
        op: 'removed',
        before: beforeBoss,
        after: undefined,
        summary: `Removed boss "${beforeBoss.displayName}"`,
        affectedNodeKinds: affected,
      },
    ];
  }
  if (!beforeBoss || !afterBoss) return [];

  const entries: GddDiffEntry[] = [];
  const fields: ReadonlyArray<keyof BossEncounterSpec> = [
    'id',
    'displayName',
    'archetype',
    'description',
    'roomSlug',
    'maxHp',
    'arenaMusicStem',
    'phases',
  ];
  for (const field of fields) {
    const prevVal = beforeBoss[field];
    const nextVal = afterBoss[field];
    if (!stableEquals(prevVal, nextVal)) {
      const summary =
        field === 'phases'
          ? `boss.phases: ${(prevVal as BossPhaseSpec[]).length} phase(s) -> ${(nextVal as BossPhaseSpec[]).length} phase(s)`
          : `${prefix}.${field}: ${String(prevVal)} -> ${String(nextVal)}`;
      entries.push({
        path: `${prefix}.${field}`,
        op: 'modified',
        before: prevVal,
        after: nextVal,
        summary,
        affectedNodeKinds: affected,
      });
    }
  }
  return entries;
}

/**
 * Computes a deterministic structural diff between two `GameDesignSpec` versions,
 * annotating each entry with the Director DAG `SliceNodeKind[]` requiring re-execution.
 */
export function computeGameDesignSpecDiff(
  before: GameDesignSpec,
  after: GameDesignSpec,
): readonly GddDiffEntry[] {
  const entries: GddDiffEntry[] = [];

  const scalarFields: ReadonlyArray<keyof GameDesignSpec> = [
    'title',
    'genre',
    'pitch',
    'coreLoop',
    'targetPlaytimeMinutes',
    'maxAcceptableDeathRate',
  ];
  for (const field of scalarFields) {
    if (!stableEquals(before[field], after[field])) {
      entries.push({
        path: `spec.${field}`,
        op: 'modified',
        before: before[field],
        after: after[field],
        summary: `spec.${field} updated`,
        affectedNodeKinds: ['gamekit-bundle'],
      });
    }
  }

  entries.push(
    ...diffById('abilities', before.abilities, after.abilities, ['gamekit-bundle'], (a) => a.name),
    ...diffById(
      'enemies',
      before.enemies,
      after.enemies,
      ['game-data', 'gamekit-bundle'],
      (e) => e.displayName,
    ),
    ...diffById(
      'gates',
      before.progressionGates,
      after.progressionGates,
      ['world-graph', 'gamekit-bundle'],
      (g) => g.id,
    ),
    ...diffById('music', before.musicStems, after.musicStems, ['gamekit-bundle'], (m) => m.id),
    ...diffById(
      'cutscene',
      before.introCutscene,
      after.introCutscene,
      ['narrative-l10n', 'gamekit-bundle'],
      (c) => c.id,
    ),
  );

  const bossCount = Math.max(before.bossEncounters.length, after.bossEncounters.length);
  for (let i = 0; i < bossCount; i++) {
    const prefix = i === 0 ? 'boss' : `boss[${i}]`;
    entries.push(...diffBossEncounter(prefix, before.bossEncounters[i], after.bossEncounters[i]));
  }

  return entries;
}

function toTitleCase(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

function toSnakeId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'custom_item';
}

function toKebabSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'custom-pattern';
}

function parsePhaseCount(text: string): number | null {
  const digitMatch = /\b(\d+)\s*phases?\b/i.exec(text);
  if (digitMatch?.[1]) {
    const n = Number(digitMatch[1]);
    if (Number.isFinite(n) && n >= 1) {
      return Math.min(5, Math.round(n));
    }
  }
  const wordMap: ReadonlyArray<[RegExp, number]> = [
    [/\b(?:single|one)\s+phase\b/i, 1],
    [/\btwo\s+phases?\b/i, 2],
    [/\bthree\s+phases?\b/i, 3],
    [/\bfour\s+phases?\b/i, 4],
    [/\bfive\s+phases?\b/i, 5],
  ];
  for (const [re, count] of wordMap) {
    if (re.test(text)) return count;
  }
  return null;
}

function buildPhasesForCount(
  count: number,
  existingPhases: readonly BossPhaseSpec[],
  isWorm: boolean,
): BossPhaseSpec[] {
  const defaultPatterns = isWorm
    ? ['burrow-lunge', 'acid-spray', 'tremor-barrage', 'radial-barrage', 'laser-sweep']
    : ['charge', 'laser-sweep', 'radial-barrage', 'summon-drones', 'charge'];
  const out: BossPhaseSpec[] = [];
  for (let i = 0; i < count; i++) {
    const existing = existingPhases[i];
    const hpThresholdRatio =
      i === 0 ? 1.0 : Number(Math.max(0.1, 1.0 - (i / count) * 0.95).toFixed(2));
    const attackPattern = isWorm
      ? (defaultPatterns[i % defaultPatterns.length] ?? 'burrow-lunge')
      : (existing?.attackPattern ?? defaultPatterns[i % defaultPatterns.length] ?? 'charge');
    out.push({
      phaseIndex: i + 1,
      hpThresholdRatio,
      moveSpeedMultiplier: existing?.moveSpeedMultiplier ?? Number((1.0 + i * 0.35).toFixed(2)),
      attackPattern,
      telegraphSec: existing?.telegraphSec ?? Number(Math.max(0.25, 0.55 - i * 0.1).toFixed(2)),
      damage: existing?.damage ?? 16 + i * 6,
    });
  }
  return out;
}

/**
 * Deterministically applies natural-language Change Requests (offline `$0` / fallback path),
 * keeping untouched GDD sections byte-identical so downstream DAG nodes are skipped cleanly.
 */
export function applyDeterministicChangeRequest(
  baseSpec: GameDesignSpec,
  requestText: string,
): GameDesignSpec {
  const trimmed = requestText.trim();
  if (!trimmed) return baseSpec;

  const lower = trimmed.toLowerCase();
  let nextSpec: GameDesignSpec = { ...baseSpec };

  const primaryBoss = baseSpec.bossEncounters[0];
  const mentionsBoss =
    Boolean(primaryBoss) &&
    (/\bboss\b/i.test(lower) ||
      /\bphase/i.test(lower) ||
      (primaryBoss ? lower.includes(primaryBoss.displayName.toLowerCase()) : false));

  if (mentionsBoss && primaryBoss) {
    let nextBoss: BossEncounterSpec = { ...primaryBoss };

    const bossRenameMatch =
      /(?:make|change|turn|rename|set)(?:\s+the)?\s+boss(?:\s+into|\s+to|\s+as|\s+be|\s+a|\s+an)*\s+(?:a|an)?\s*([a-z0-9][a-z0-9\s-]{2,36}?)(?=\s+with\b|\s+that\b|\s+having\b|\s+instead\b|[.,;!?]|$)/i.exec(
        trimmed,
      );
    const explicitWorm = /\bgiant\s+worm\b/i.test(trimmed);
    const extractedName = explicitWorm
      ? 'Giant Worm'
      : bossRenameMatch?.[1] && !/^\d+\s+phases?$/i.test(bossRenameMatch[1].trim())
        ? toTitleCase(bossRenameMatch[1])
        : null;

    if (extractedName) {
      nextBoss = {
        ...nextBoss,
        id: toSnakeId(extractedName),
        displayName: extractedName,
        archetype: explicitWorm ? 'burrowing-worm' : toKebabSlug(extractedName),
      };
    }

    const hpMatch =
      /(?:boss\s+hp|max\s*hp)\s*(?:to|of|=|:)?\s*(\d{2,5})/i.exec(trimmed) ??
      /(\d{2,5})\s*hp\b/i.exec(trimmed);
    if (hpMatch?.[1]) {
      const hp = Number(hpMatch[1]);
      if (Number.isFinite(hp) && hp >= 20) {
        nextBoss = { ...nextBoss, maxHp: hp };
      }
    }

    const requestedPhaseCount = parsePhaseCount(trimmed);
    if (requestedPhaseCount !== null) {
      const isWorm =
        explicitWorm || nextBoss.archetype === 'burrowing-worm' || /\bworm\b/i.test(trimmed);
      nextBoss = {
        ...nextBoss,
        phases: buildPhasesForCount(requestedPhaseCount, primaryBoss.phases, isWorm),
      };
    }

    nextSpec = {
      ...nextSpec,
      bossEncounters: [nextBoss, ...baseSpec.bossEncounters.slice(1)],
    };
  }

  const addAbilityMatch = /\badd\s+ability\s+([a-z0-9][a-z0-9\s_-]{1,36})/i.exec(trimmed);
  if (addAbilityMatch?.[1]) {
    const abName = toTitleCase(addAbilityMatch[1]);
    const abSlug = toKebabSlug(abName);
    const abId = toSnakeId(abName);
    if (!nextSpec.abilities.some((a) => a.id === abId)) {
      const added: AbilitySpec = {
        id: abId,
        name: abName,
        kind: abSlug,
        cooldownSec: 1.0,
        strength: 220,
        enabled: true,
        description: `Custom composable ability: ${abName}.`,
      };
      nextSpec = {
        ...nextSpec,
        abilities: [...nextSpec.abilities, added],
      };
    }
  }

  const addEnemyMatch = /\badd\s+enemy\s+([a-z0-9][a-z0-9\s_-]{1,36})/i.exec(trimmed);
  if (addEnemyMatch?.[1]) {
    const enName = toTitleCase(addEnemyMatch[1]);
    const enId = toSnakeId(enName);
    if (!nextSpec.enemies.some((e) => e.id === enId)) {
      const addedEnemy: EnemySpec = {
        id: enId,
        displayName: enName,
        archetype: toKebabSlug(enName),
        maxHp: 75,
        moveSpeed: 95,
        attackDamage: 14,
        behaviorRecipe: `${toKebabSlug(enName)}-pursue-and-strike`,
      };
      nextSpec = {
        ...nextSpec,
        enemies: [...nextSpec.enemies, addedEnemy],
      };
    }
  }

  return GameDesignSpecSchema.parse(nextSpec);
}
