import type {
  ModelProviderProfile,
  TaskRoutingTable,
} from '../../packages/model-router/src/routerCore';
import type { AbilitySpec, BossEncounterSpec } from '../domain/gameDesignSpec';
import type { ProviderConfig } from '../domain/schemas';
import { stripGdScriptFences, validateGdScript } from '../export/gdscriptGenerator';
import {
  assembleGodotMechanicsFiles,
  buildDeterministicCustomAbilityGd,
  exportBossControllerGd,
} from '../export/godotMechanicsExporter';
import type { LiveGodotLinkClient } from '../sync/liveLinkClient';
import { redactSecrets } from './errors';
import { resolveGeminiBaseUrl } from './geminiProvider';
import { OpenAiCompatibleProvider } from './openaiCompatibleProvider';
import { postRoutedModelJson } from './routedTransport';
import { getProviderForTask } from './taskRouter';

export const BUILTIN_COVERED_ABILITY_KINDS = [
  'dash',
  'double-jump',
  'wall-jump',
  'deflect',
] as const;

export function isCustomAbilityNeedingSynthesis(ability: AbilitySpec): boolean {
  if (!ability.enabled) return false;
  return !(BUILTIN_COVERED_ABILITY_KINDS as readonly string[]).includes(ability.kind.toLowerCase());
}

function toPascalAbilityPrefix(raw: string): string {
  const parts = raw
    .split(/[^a-zA-Z0-9]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return 'Custom';
  return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('');
}

function toSnakeAbilitySlug(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'custom_ability'
  );
}

export function resolveCustomAbilityPaths(ability: AbilitySpec): {
  readonly scriptRelativePath: string;
  readonly selfTestSceneRelativePath: string;
} {
  const base = ability.id || ability.name;
  const pascal = toPascalAbilityPrefix(base);
  const slug = toSnakeAbilitySlug(base);
  const cleanPascal = pascal.endsWith('Ability') ? pascal : `${pascal}Ability`;
  return {
    scriptRelativePath: `scripts/abilities/${cleanPascal}.gd`,
    selfTestSceneRelativePath: `tests/abilities/test_${slug}.tscn`,
  };
}

export function getRoutedMechanicsProvider(
  opts: {
    readonly providers?: readonly ProviderConfig[];
    readonly routingTable?: TaskRoutingTable;
    readonly profiles?: readonly ModelProviderProfile[];
    readonly availability?: Readonly<Record<string, boolean>>;
    readonly overrideProviderId?: string;
    readonly forceMock?: boolean;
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
  readonly fallbackNotice: string | null;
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

  const hasCustomExtends = /^\s*extends\s+[A-Za-z0-9_]+\b/m.test(code);
  if (!hasCustomExtends) {
    code = `extends ${expectedBase}\n${code}`;
  }
  return code.endsWith('\n') ? code : `${code}\n`;
}

function validateMechanicStaticSyntax(
  code: string,
  expectedBase: 'Node' | 'CharacterBody2D',
): { readonly valid: boolean; readonly reasons: readonly string[] } {
  const cleaned = stripGdScriptFences(code);
  const reasons: string[] = [];

  for (const reserved of FORBIDDEN_AUTOLOAD_NAMES) {
    if (new RegExp(`^\\s*class_name\\s+${reserved}\\b`, 'm').test(cleaned)) {
      reasons.push(`Class name "${reserved}" shadows a Nibgrid autoload singleton.`);
    }
  }

  const normalizedForCheck =
    expectedBase === 'Node'
      ? cleaned.replace(
          /^\s*extends\s+(?:Node|Node2D|CharacterBody2D|NibgridAbilityModule)\b/m,
          'extends Node2D',
        )
      : cleaned;
  const baseCheck = validateGdScript(
    normalizedForCheck,
    expectedBase === 'Node' ? 'Node2D' : 'CharacterBody2D',
  );
  reasons.push(...baseCheck.reasons);
  return {
    valid: reasons.length === 0,
    reasons,
  };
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
          : spec.kind === 'dash'
            ? files.find((f) => f.relativePath.endsWith('DashAbility.gd'))
            : undefined;
  if (match && typeof match.content === 'string') {
    return match.content;
  }
  return buildDeterministicCustomAbilityGd(spec);
}

function extractGeminiText(json: Record<string, unknown>): string {
  const candidates = Array.isArray(json.candidates) ? json.candidates : [];
  for (const cand of candidates) {
    if (!cand || typeof cand !== 'object') continue;
    const content = (cand as { content?: { parts?: unknown[] } }).content;
    const parts = Array.isArray(content?.parts) ? content.parts : [];
    for (const part of parts) {
      if (
        part &&
        typeof part === 'object' &&
        typeof (part as { text?: unknown }).text === 'string'
      ) {
        const txt = (part as { text: string }).text;
        if (txt.trim().length > 0) return txt;
      }
    }
  }
  return '';
}

function resolveMechanicsModelId(config: ProviderConfig): string {
  const model = config.modelId.trim();
  if (!model || model.includes('-image')) {
    return 'gemini-2.5-flash';
  }
  return model;
}

function buildMechanicsLlmPrompt(opts: {
  readonly ability?: AbilitySpec;
  readonly boss?: BossEncounterSpec;
  readonly attempt: number;
  readonly lastError: string | null;
}): string {
  const targetDesc = opts.boss
    ? `Boss encounter controller "${opts.boss.displayName}" (${opts.boss.phases.length} phases, maxHp=${opts.boss.maxHp})`
    : `Custom player ability "${opts.ability?.name ?? 'Custom Ability'}" (kind=${opts.ability?.kind ?? 'custom'}, archetype=${opts.ability?.recipe?.archetype ?? 'movement-burst'}, strength=${opts.ability?.strength ?? 280}, cooldownSec=${opts.ability?.cooldownSec ?? 0.7}): ${opts.ability?.description ?? 'Custom Godot 4.3+ ability.'}`;
  return [
    'You are Nibgrid Mechanics Coder. Output STRICT Godot 4.3+ GDScript ONLY (no markdown prose).',
    opts.boss
      ? 'Base class: extends CharacterBody2D'
      : 'Base class: extends NibgridAbilityModule (subclass of Node).',
    'Requirements:',
    '- Use Godot 4 syntax ONLY (@export, @onready, move_and_slide(), strict static types).',
    '- Never shadow autoload names: EventBus, SaveManager, MusicManager, CutsceneRunner, InventoryQuestManager, DialogueRunner, WorldTransitionManager.',
    '- Include a headless `func run_self_test() -> Dictionary:` returning `{ "ok": true, "ability": "...", "detail": "..." }` and freeing any temporary nodes.',
    `Target specification: ${targetDesc}`,
    ...(opts.lastError
      ? [
          `Previous attempt (#${opts.attempt - 1}) failed verification with error: ${opts.lastError}`,
          'Fix all reported compile/syntax errors and return the complete corrected GDScript file.',
        ]
      : []),
  ].join('\n');
}

async function invokeRoutedMechanicsLlm(
  config: ProviderConfig,
  promptText: string,
): Promise<string> {
  if (config.kind === 'gemini') {
    const base = resolveGeminiBaseUrl(config.endpointUrl);
    const model = resolveMechanicsModelId(config);
    const url = `${base}/models/${encodeURIComponent(model)}:generateContent`;
    const res = await postRoutedModelJson({
      url,
      apiKey: config.apiKey,
      providerId: config.id,
      providerKind: config.kind,
      payload: {
        contents: [{ role: 'user', parts: [{ text: promptText }] }],
        generationConfig: {
          temperature: 0.2,
        },
      },
    });
    return extractGeminiText(res.json);
  }

  if (config.kind === 'openai-compatible' || config.kind === 'custom-http') {
    const adapter = new OpenAiCompatibleProvider(config);
    const res = await adapter.chatCompletion({
      messages: [
        {
          role: 'system',
          content: 'You output strictly valid Godot 4.3+ GDScript with zero extra markdown prose.',
        },
        { role: 'user', content: promptText },
      ],
      temperature: 0.2,
    });
    return res.content;
  }

  throw new Error(`Provider kind "${config.kind}" does not support GDScript generation.`);
}

/**
 * Wraps an active Milestone 77/78 Live Godot Link client into a `HeadlessCompileVerifier`
 * by pushing the candidate GDScript file, triggering a Godot re-import, and checking for
 * streamed `script_error` diagnostics matching `relativePath`.
 */
export function createLiveLinkCompileVerifier(
  client: LiveGodotLinkClient,
  relativePath: string,
  waitMs = 220,
): HeadlessCompileVerifier {
  const cleanTarget = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  return async (code: string): Promise<MechanicsCompileCheckResult> => {
    const errors: string[] = [];
    const unsub = client.onScriptError((ev) => {
      const normalized = ev.filePath
        .replace(/^res:\/\//i, '')
        .replace(/\\/g, '/')
        .replace(/^\/+/, '');
      if (normalized === cleanTarget || normalized.endsWith(cleanTarget)) {
        errors.push(`${ev.filePath}:${ev.line}: ${ev.message}`);
      }
    });
    try {
      await client.pushFiles(
        [
          {
            relativePath: cleanTarget,
            content: code,
          },
        ],
        { triggerImport: true },
      );
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
      return {
        ok: errors.length === 0,
        stderr: errors.join('\n'),
      };
    } catch (err) {
      return {
        ok: false,
        stderr: redactSecrets(err instanceof Error ? err.message : String(err)),
      };
    } finally {
      unsub();
    }
  };
}

/**
 * Recorded LLM fixture for Milestone 84: returns Godot 3 syntax (`export var` / `yield(`) on
 * Attempt 1, then self-repairs to valid Godot 4.3+ `NibgridGrapplingHookAbility` GDScript on
 * Attempt 2 with a real `run_self_test()` verified by headless Godot CI.
 */
export function createRecordedGrapplingHookCandidateGenerator(): (
  attempt: number,
  lastError: string | null,
) => Promise<string> {
  return async (attempt: number) => {
    if (attempt === 1) {
      return [
        'extends Node',
        'class_name NibgridGrapplingHookAbility',
        'export var max_range = 240.0',
        'func _launch():',
        '\tyield(get_tree(), "idle_frame")',
      ].join('\n');
    }
    return buildDeterministicCustomAbilityGd({
      id: 'grappling_hook',
      name: 'Grappling Hook',
      kind: 'grapple',
      cooldownSec: 0.65,
      strength: 340,
      enabled: true,
      description: 'Tether grapple that latches onto anchor points and reels the hero in.',
      recipe: {
        archetype: 'tether',
        triggerInput: 'dash',
        durationSec: 0.45,
        parameters: { maxRangePx: 240, pullSpeedPx: 340 },
      },
    });
  };
}

/**
 * Bounded 3-attempt GenAI + static + optional Live Link / headless Godot compile-repair loop.
 * Routes non-mock text synthesis via `getProviderForTask('mechanics-coder')`, validates Godot 4.3
 * syntax cleanly (failing broken Godot 3 candidates so repairs are audited in `repairLog`),
 * and falls back to the deterministic typed GDScript module after `maxAttempts` failures.
 */
export async function synthesizeAndRepairMechanicModule(opts: {
  readonly ability?: AbilitySpec;
  readonly boss?: BossEncounterSpec;
  readonly providerId?: string;
  readonly providers?: readonly ProviderConfig[];
  readonly routingTable?: TaskRoutingTable;
  readonly profiles?: readonly ModelProviderProfile[];
  readonly availability?: Readonly<Record<string, boolean>>;
  readonly overrideProviderId?: string;
  readonly forceMock?: boolean;
  readonly maxAttempts?: number;
  readonly generateCandidate?: (attempt: number, lastError: string | null) => Promise<string>;
  readonly verifyHeadless?: HeadlessCompileVerifier;
}): Promise<SynthesizeMechanicResult> {
  const expectedBase: 'Node' | 'CharacterBody2D' = opts.boss ? 'CharacterBody2D' : 'Node';
  const maxAttempts = Math.max(1, Math.min(5, opts.maxAttempts ?? 3));
  const repairLog: string[] = [];
  let lastError: string | null = null;

  const routed = getRoutedMechanicsProvider({
    providers: opts.providers,
    routingTable: opts.routingTable,
    profiles: opts.profiles,
    availability: opts.availability,
    overrideProviderId: opts.overrideProviderId ?? opts.providerId,
    forceMock: opts.forceMock,
  });

  const abilitySpec: AbilitySpec = opts.ability ?? {
    id: 'plasma_dash',
    name: 'Plasma Dash',
    kind: 'dash',
    cooldownSec: 0.75,
    strength: 320,
    enabled: true,
    description: 'Burst horizontal dash.',
  };

  const hasCustomGenerator = typeof opts.generateCandidate === 'function';
  const useRoutedLlm = !hasCustomGenerator && routed.config.kind !== 'mock';
  const effectiveProviderId = hasCustomGenerator
    ? (opts.overrideProviderId ?? opts.providerId ?? routed.config.id)
    : routed.config.id;

  if (!hasCustomGenerator && !useRoutedLlm) {
    const deterministic = opts.boss
      ? exportBossControllerGd(opts.boss)
      : deterministicAbilityScript(abilitySpec);
    if (opts.verifyHeadless) {
      const headless = await opts.verifyHeadless(deterministic);
      if (headless.ok) {
        return {
          ok: true,
          attempts: 1,
          script: deterministic,
          usedFallback: true,
          providerIdUsed: 'offline-mock',
          fallbackNotice: routed.fallbackNotice,
          repairLog: [],
        };
      }
      repairLog.push(`Attempt 1 Godot compile failure: ${headless.stderr}`);
    } else {
      return {
        ok: true,
        attempts: 1,
        script: deterministic,
        usedFallback: true,
        providerIdUsed: 'offline-mock',
        fallbackNotice: routed.fallbackNotice,
        repairLog: [],
      };
    }
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let rawCandidate: string;
    try {
      if (opts.generateCandidate) {
        rawCandidate = await opts.generateCandidate(attempt, lastError);
      } else if (useRoutedLlm) {
        const prompt = buildMechanicsLlmPrompt({
          ability: opts.boss ? undefined : abilitySpec,
          boss: opts.boss,
          attempt,
          lastError,
        });
        rawCandidate = await invokeRoutedMechanicsLlm(routed.config, prompt);
      } else {
        rawCandidate = opts.boss
          ? exportBossControllerGd(opts.boss)
          : deterministicAbilityScript(abilitySpec);
      }
    } catch (err) {
      const msg = redactSecrets(err instanceof Error ? err.message : String(err), [
        routed.config.apiKey,
      ]);
      lastError = msg;
      repairLog.push(`Attempt ${attempt} provider failure: ${msg}`);
      continue;
    }

    const strippedRaw = stripGdScriptFences(rawCandidate);
    const staticCheck = validateMechanicStaticSyntax(strippedRaw, expectedBase);
    if (!staticCheck.valid) {
      lastError = staticCheck.reasons.join(' | ');
      repairLog.push(`Attempt ${attempt} static failure: ${lastError}`);
      continue;
    }

    const candidate = repairCommonGdScriptMistakes(strippedRaw, expectedBase);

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
      usedFallback: !hasCustomGenerator && !useRoutedLlm,
      providerIdUsed: effectiveProviderId,
      fallbackNotice: routed.fallbackNotice,
      repairLog,
    };
  }

  const fallbackScript = opts.boss
    ? exportBossControllerGd(opts.boss)
    : deterministicAbilityScript(abilitySpec);

  repairLog.push(
    `Activated deterministic Godot 4.3+ fallback after ${maxAttempts} failed attempt(s).`,
  );

  return {
    ok: true,
    attempts: maxAttempts,
    script: fallbackScript,
    usedFallback: true,
    providerIdUsed: 'offline-mock',
    fallbackNotice: routed.fallbackNotice,
    repairLog,
  };
}
