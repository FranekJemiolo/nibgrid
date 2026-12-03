import type { AbilitySpec, BossEncounterSpec } from '../domain/gameDesignSpec';
import {
  exportBossControllerGd,
  assembleGodotMechanicsFiles,
} from '../export/godotMechanicsExporter';
import { stripGdScriptFences, validateGdScript } from '../export/gdscriptGenerator';
import type { ProviderConfig } from '../domain/schemas';
import type { TaskRoutingTable } from '../../packages/model-router/src/routerCore';
import { getProviderForTask } from './taskRouter';

export function getRoutedMechanicsProvider(
  opts: {
    readonly providers?: readonly ProviderConfig[];
    readonly routingTable?: TaskRoutingTable;
    readonly availability?: Readonly<Record<string, boolean>>;
    readonly overrideProviderId?: string;
  } = {},
) {
  return getProviderForTask('mechanics-coder', opts);
}

export interface MechanicsCompileCheckResult {
  readonly ok: boolean;
  readonly stderr: string;
}

export type HeadlessCompileVerifier = (code: string) => Promise<MechanicsCompileCheckResult>;

export interface SynthesizeMechanicResult {
  readonly ok: boolean;
  readonly attempts: number;
  readonly script: string;
  readonly usedFallback: boolean;
  readonly providerIdUsed: string;
  readonly repairLog: readonly string[];
}

const FORBIDDEN_AUTOLOAD_NAMES = [
  'EventBus',
  'SaveManager',
  'MusicManager',
  'CutsceneRunner',
  'InventoryQuestManager',
  'DialogueRunner',
  'WorldTransitionManager',
] as const;

/**
 * Repairs common GDScript 3 -> Godot 4.3+ mistakes or autoload class_name collisions
 * emitted by LLMs during the compile-repair loop.
 */
export function repairCommonGdScriptMistakes(
  rawCode: string,
  expectedBase: 'Node' | 'CharacterBody2D',
): string {
  let code = stripGdScriptFences(rawCode);
  code = code.replace(/\bKinematicBody2D\b/g, 'CharacterBody2D');
  code = code.replace(/^\s*export\s+(var\b)/gm, '@export $1');
  code = code.replace(/^\s*onready\s+(var\b)/gm, '@onready $1');
  code = code.replace(/\bmove_and_slide\s*\([^)]+\)/g, 'move_and_slide()');

  for (const reserved of FORBIDDEN_AUTOLOAD_NAMES) {
    const classRx = new RegExp(`^(\\s*class_name\\s+)${reserved}\\b`, 'gm');
    code = code.replace(classRx, `$1Nibgrid${reserved}`);
  }

  if (!new RegExp(`^\\s*extends\\s+${expectedBase}\\b`, 'm').test(code)) {
    code = `extends ${expectedBase}\n${code}`;
  }
  return code.endsWith('\n') ? code : `${code}\n`;
}

function deterministicAbilityScript(spec: AbilitySpec): string {
  const files = assembleGodotMechanicsFiles();
  const match =
    spec.kind === 'double-jump'
      ? files.find((f) => f.relativePath.endsWith('DoubleJumpAbility.gd'))
      : spec.kind === 'wall-jump'
        ? files.find((f) => f.relativePath.endsWith('WallJumpAbility.gd'))
        : spec.kind === 'deflect'
          ? files.find((f) => f.relativePath.endsWith('DeflectAbility.gd'))
          : files.find((f) => f.relativePath.endsWith('DashAbility.gd'));
  return typeof match?.content === 'string'
    ? match.content
    : (files.find((f) => f.relativePath.endsWith('AbilityModule.gd'))!.content as string);
}

/**
 * Bounded 3-attempt GenAI + static + optional headless Godot compile-repair loop for M66.
 * Calls the routed `mechanics-coder` generator if supplied, validates Godot 4.3 syntax and
 * autoload hygiene, auto-repairs deprecated tokens across retries, and cleanly falls back to
 * the deterministic typed GDScript module so generation never ships broken code.
 */
export async function synthesizeAndRepairMechanicModule(opts: {
  readonly ability?: AbilitySpec;
  readonly boss?: BossEncounterSpec;
  readonly providerId?: string;
  readonly maxAttempts?: number;
  readonly generateCandidate?: (attempt: number, lastError: string | null) => Promise<string>;
  readonly verifyHeadless?: HeadlessCompileVerifier;
}): Promise<SynthesizeMechanicResult> {
  const expectedBase: 'Node' | 'CharacterBody2D' = opts.boss ? 'CharacterBody2D' : 'Node';
  const expectedValidateType = opts.boss ? 'CharacterBody2D' : 'Node2D';
  const maxAttempts = Math.max(1, Math.min(5, opts.maxAttempts ?? 3));
  const repairLog: string[] = [];
  let lastError: string | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const rawCandidate = opts.generateCandidate
      ? await opts.generateCandidate(attempt, lastError)
      : opts.boss
        ? exportBossControllerGd(opts.boss)
        : deterministicAbilityScript(
            opts.ability ?? {
              id: 'plasma_dash',
              name: 'Plasma Dash',
              kind: 'dash',
              cooldownSec: 0.75,
              strength: 320,
              enabled: true,
              description: 'Burst horizontal dash.',
            },
          );

    const candidate = repairCommonGdScriptMistakes(rawCandidate, expectedBase);
    const staticCheck =
      expectedBase === 'Node'
        ? validateGdScript(
            candidate.replace(/^\s*extends\s+Node\b/m, 'extends Node2D'),
            expectedValidateType,
          )
        : validateGdScript(candidate, 'CharacterBody2D');

    if (!staticCheck.valid) {
      lastError = staticCheck.reasons.join(' | ');
      repairLog.push(`Attempt ${attempt} static failure: ${lastError}`);
      continue;
    }

    if (opts.verifyHeadless) {
      const headless = await opts.verifyHeadless(candidate);
      if (!headless.ok) {
        lastError = headless.stderr || 'Godot headless compile check failed.';
        repairLog.push(`Attempt ${attempt} Godot compile failure: ${lastError}`);
        continue;
      }
    }

    return {
      ok: true,
      attempts: attempt,
      script: candidate,
      usedFallback: !opts.generateCandidate,
      providerIdUsed: opts.providerId ?? 'offline-mock',
      repairLog,
    };
  }

  const fallbackScript = opts.boss
    ? exportBossControllerGd(opts.boss)
    : deterministicAbilityScript(
        opts.ability ?? {
          id: 'plasma_dash',
          name: 'Plasma Dash',
          kind: 'dash',
          cooldownSec: 0.75,
          strength: 320,
          enabled: true,
          description: 'Burst horizontal dash.',
        },
      );

  repairLog.push(
    `Activated deterministic Godot 4.3+ fallback after ${maxAttempts} failed attempt(s).`,
  );

  return {
    ok: true,
    attempts: maxAttempts,
    script: fallbackScript,
    usedFallback: true,
    providerIdUsed: 'offline-mock',
    repairLog,
  };
}
