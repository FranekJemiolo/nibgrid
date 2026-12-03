import type {
  ModelProviderProfile,
  TaskRoutingTable,
} from '../../packages/model-router/src/routerCore';
import {
  applyDeterministicChangeRequest,
  computeGameDesignSpecDiff,
  type GddChangeRequestProposal,
} from '../domain/gddDiff';
import {
  GameDesignSpecSchema,
  computeGameDesignSpecHash,
  draftGameDesignSpec,
  type GameDesignSpec,
} from '../domain/gameDesignSpec';
import { CANONICAL_GENRES, type GameGenre } from '../domain/genre';
import type { ProviderConfig } from '../domain/schemas';
import { redactSecrets } from './errors';
import { resolveGeminiBaseUrl } from './geminiProvider';
import { OpenAiCompatibleProvider, isLocalOpenAiEndpoint } from './openaiCompatibleProvider';
import { postRoutedModelJson } from './routedTransport';
import { getProviderForTask } from './taskRouter';

export interface GddArchitectRoutingContext {
  readonly providers?: readonly ProviderConfig[];
  readonly routingTable?: TaskRoutingTable;
  readonly profiles?: readonly ModelProviderProfile[];
  readonly availability?: Readonly<Record<string, boolean>>;
  readonly overrideProviderId?: string;
  readonly forceMock?: boolean;
  readonly signal?: AbortSignal;
}

export interface DraftGddResult {
  readonly spec: GameDesignSpec;
  readonly specHash: string;
  readonly usedFallback: boolean;
  readonly fallbackNotice: string | null;
  readonly providerId: string;
  readonly modelId: string;
  readonly latencyMs: number;
  readonly estimatedUsd: number;
}

function resolveGddTextModelId(config: ProviderConfig): string {
  const model = config.modelId.trim();
  if (!model || model.includes('-image')) {
    return 'gemini-2.5-flash';
  }
  return model;
}

function stripJsonCodeFences(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced?.[1] ? fenced[1].trim() : trimmed;
}

function extractGeminiCandidateText(json: Record<string, unknown>): string {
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
        const t = (part as { text: string }).text;
        if (t.trim().length > 0) return t;
      }
    }
  }
  return '';
}

function parseJsonObjectLoose(rawText: string): unknown {
  const cleaned = stripJsonCodeFences(rawText);
  return JSON.parse(cleaned) as unknown;
}

function buildGddDraftPrompt(params: {
  readonly title: string;
  readonly prompt: string;
  readonly genre?: GameGenre;
}): string {
  return [
    'You are Nibgrid Game Design Architect. Return STRICT JSON ONLY (no markdown fences) matching GameDesignSpec.',
    `Game title: ${params.title}`,
    `User pitch: ${params.prompt}`,
    `Preferred genre (${CANONICAL_GENRES.join(' | ')}): ${params.genre ?? 'auto-detect'}`,
    '',
    'Design creative, domain-specific abilities (slug kinds and composable recipe archetypes: movement-burst | vertical-lift | projectile | melee-arc | defensive-ward | area-control | tether | summon),',
    'themed enemies (id, displayName, archetype, maxHp, moveSpeed, attackDamage, behaviorRecipe), multi-phase bossEncounters (1..5 phases with strictly decreasing hpThresholdRatio), progressionGates, introCutscene beats, and 3 adaptive musicStems (explore, combat, boss).',
    'Required top-level JSON keys:',
    '{ "title": string, "genre": "side-platformer"|"top-down-action"|"cozy-rpg"|"twin-stick", "pitch": string, "coreLoop": string, "abilities": [...], "enemies": [...], "bossEncounters": [...], "progressionGates": [...], "musicStems": [...], "introCutscene": [...], "targetPlaytimeMinutes": number, "maxAcceptableDeathRate": number }',
  ].join('\n');
}

function buildGddChangeRequestPrompt(baseSpec: GameDesignSpec, requestText: string): string {
  return [
    'You are Nibgrid Game Design Architect applying a surgical GDD Change Request.',
    'Return STRICT JSON ONLY representing the updated GameDesignSpec.',
    'Modify ONLY the sections explicitly affected by the Change Request; preserve untouched abilities, enemies, bossEncounters, progressionGates, musicStems, and introCutscene fields byte-for-byte.',
    `Change Request: ${requestText}`,
    '',
    'Current GameDesignSpec JSON:',
    JSON.stringify(baseSpec),
  ].join('\n');
}

async function invokeLlmJsonText(
  config: ProviderConfig,
  promptText: string,
  signal?: AbortSignal,
): Promise<{ readonly rawText: string; readonly latencyMs: number }> {
  const startedAt = performance.now();
  if (config.kind === 'gemini') {
    const base = resolveGeminiBaseUrl(config.endpointUrl);
    const model = resolveGddTextModelId(config);
    const url = `${base}/models/${encodeURIComponent(model)}:generateContent`;
    const res = await postRoutedModelJson({
      url,
      apiKey: config.apiKey,
      providerId: config.id,
      providerKind: config.kind,
      signal,
      payload: {
        contents: [{ role: 'user', parts: [{ text: promptText }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.35,
        },
      },
    });
    return {
      rawText: extractGeminiCandidateText(res.json),
      latencyMs: res.latencyMs,
    };
  }

  if (config.kind === 'openai-compatible' || config.kind === 'custom-http') {
    const adapter = new OpenAiCompatibleProvider(config);
    const res = await adapter.chatCompletion(
      {
        messages: [
          {
            role: 'system',
            content: 'You output strictly valid GameDesignSpec JSON objects with zero extra prose.',
          },
          { role: 'user', content: promptText },
        ],
        jsonMode: true,
        temperature: 0.35,
      },
      signal,
    );
    return {
      rawText: res.content,
      latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
    };
  }

  throw new Error(`Provider kind "${config.kind}" does not support text GDD synthesis.`);
}

function estimateGddRequestUsd(config: ProviderConfig): number {
  if (config.kind === 'mock') return 0;
  if (config.kind === 'gemini') return 0.002;
  if (config.kind === 'openai-compatible' || config.kind === 'custom-http') {
    const isLocal = config.capabilities.isLocal || isLocalOpenAiEndpoint(config.endpointUrl);
    return isLocal ? 0 : 0.002;
  }
  return 0;
}

function validateNormalizedGdd(
  candidate: unknown,
  fallbackDefaults: {
    readonly projectId: string;
    readonly title: string;
    readonly pitch: string;
    readonly genre?: GameGenre;
    readonly updatedAt: number;
  },
): GameDesignSpec {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    throw new Error('LLM GDD response must be a JSON object.');
  }
  const obj = candidate as Record<string, unknown>;
  const hydrated = {
    ...obj,
    version: 1 as const,
    projectId: fallbackDefaults.projectId,
    title:
      typeof obj.title === 'string' && obj.title.trim().length > 0
        ? obj.title.trim()
        : fallbackDefaults.title,
    pitch:
      typeof obj.pitch === 'string' && obj.pitch.trim().length > 0
        ? obj.pitch.trim()
        : fallbackDefaults.pitch,
    ...(fallbackDefaults.genre && !obj.genre ? { genre: fallbackDefaults.genre } : {}),
    updatedAt: fallbackDefaults.updatedAt,
  };
  return GameDesignSpecSchema.parse(hydrated);
}

/**
 * Drafts a `GameDesignSpec` via the routed `game-design-architect` provider when configured and
 * enabled, cleanly falling back to the byte-deterministic `$0` `draftGameDesignSpec()` template
 * on offline mock mode, network failures, or malformed/schema-invalid LLM output.
 */
export async function draftGameDesignSpecWithArchitect(
  params: {
    readonly projectId: string;
    readonly title: string;
    readonly prompt: string;
    readonly genre?: GameGenre;
    readonly updatedAt?: number;
  } & GddArchitectRoutingContext,
): Promise<DraftGddResult> {
  const deterministicSpec = draftGameDesignSpec({
    projectId: params.projectId,
    title: params.title,
    prompt: params.prompt,
    genre: params.genre,
    updatedAt: params.updatedAt ?? 0,
  });

  const resolved = getProviderForTask('game-design-architect', {
    providers: params.providers,
    routingTable: params.routingTable,
    profiles: params.profiles,
    availability: params.availability,
    overrideProviderId: params.overrideProviderId,
    forceMock: params.forceMock,
  });

  const cfg = resolved.config;
  const supportsLlm =
    (cfg.kind === 'gemini' && cfg.apiKey.trim().length > 0) ||
    cfg.kind === 'openai-compatible' ||
    cfg.kind === 'custom-http';

  if (params.forceMock || !supportsLlm) {
    return {
      spec: deterministicSpec,
      specHash: computeGameDesignSpecHash(deterministicSpec),
      usedFallback: true,
      fallbackNotice: resolved.fallbackNotice,
      providerId: cfg.id,
      modelId: cfg.modelId,
      latencyMs: 0,
      estimatedUsd: 0,
    };
  }

  const promptText = buildGddDraftPrompt({
    title: params.title,
    prompt: params.prompt,
    genre: params.genre,
  });
  const secrets = (params.providers ?? []).map((p) => p.apiKey).filter(Boolean);

  try {
    const { rawText, latencyMs } = await invokeLlmJsonText(cfg, promptText, params.signal);
    const parsedJson = parseJsonObjectLoose(rawText);
    const spec = validateNormalizedGdd(parsedJson, {
      projectId: params.projectId,
      title: params.title.trim() || 'Untitled Nibgrid Game',
      pitch: params.prompt.trim() || deterministicSpec.pitch,
      genre: params.genre,
      updatedAt: params.updatedAt ?? 0,
    });
    return {
      spec,
      specHash: computeGameDesignSpecHash(spec),
      usedFallback: false,
      fallbackNotice: resolved.fallbackNotice,
      providerId: cfg.id,
      modelId: cfg.kind === 'gemini' ? resolveGddTextModelId(cfg) : cfg.modelId,
      latencyMs,
      estimatedUsd: estimateGddRequestUsd(cfg),
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Malformed LLM GDD output.';
    const safeMsg = redactSecrets(rawMsg, secrets);
    return {
      spec: deterministicSpec,
      specHash: computeGameDesignSpecHash(deterministicSpec),
      usedFallback: true,
      fallbackNotice: `GDD Architect fell back to deterministic $0 template (${safeMsg}).`,
      providerId: cfg.id,
      modelId: cfg.modelId,
      latencyMs: 0,
      estimatedUsd: 0,
    };
  }
}

/**
 * Applies a user's Change Request via the routed `game-design-architect` (or deterministic
 * local patcher when offline/fallback) and returns a reviewable field-level diff plus the
 * set of affected Director DAG node kinds for selective re-execution.
 */
export async function proposeGddChangeRequest(
  params: {
    readonly baseSpec: GameDesignSpec;
    readonly requestText: string;
  } & GddArchitectRoutingContext,
): Promise<
  GddChangeRequestProposal & {
    readonly providerId: string;
    readonly modelId: string;
    readonly latencyMs: number;
    readonly estimatedUsd: number;
  }
> {
  const deterministicNext = applyDeterministicChangeRequest(params.baseSpec, params.requestText);
  const resolved = getProviderForTask('game-design-architect', {
    providers: params.providers,
    routingTable: params.routingTable,
    profiles: params.profiles,
    availability: params.availability,
    overrideProviderId: params.overrideProviderId,
    forceMock: params.forceMock,
  });
  const cfg = resolved.config;
  const supportsLlm =
    (cfg.kind === 'gemini' && cfg.apiKey.trim().length > 0) ||
    cfg.kind === 'openai-compatible' ||
    cfg.kind === 'custom-http';

  const finalize = (
    proposedSpec: GameDesignSpec,
    usedFallback: boolean,
    fallbackNotice: string | null,
    latencyMs: number,
    estimatedUsd: number,
  ) => {
    const diff = computeGameDesignSpecDiff(params.baseSpec, proposedSpec);
    const affectedNodeKinds = Array.from(new Set(diff.flatMap((entry) => entry.affectedNodeKinds)));
    return {
      requestText: params.requestText,
      baseSpec: params.baseSpec,
      proposedSpec,
      diff,
      affectedNodeKinds,
      usedFallback,
      fallbackNotice,
      providerId: cfg.id,
      modelId: cfg.kind === 'gemini' ? resolveGddTextModelId(cfg) : cfg.modelId,
      latencyMs,
      estimatedUsd,
    };
  };

  if (params.forceMock || !supportsLlm) {
    return finalize(deterministicNext, true, resolved.fallbackNotice, 0, 0);
  }

  const promptText = buildGddChangeRequestPrompt(params.baseSpec, params.requestText);
  const secrets = (params.providers ?? []).map((p) => p.apiKey).filter(Boolean);

  try {
    const { rawText, latencyMs } = await invokeLlmJsonText(cfg, promptText, params.signal);
    const parsedJson = parseJsonObjectLoose(rawText);
    const proposedSpec = validateNormalizedGdd(parsedJson, {
      projectId: params.baseSpec.projectId,
      title: params.baseSpec.title,
      pitch: params.baseSpec.pitch,
      genre: params.baseSpec.genre,
      updatedAt: params.baseSpec.updatedAt,
    });
    return finalize(
      proposedSpec,
      false,
      resolved.fallbackNotice,
      latencyMs,
      estimateGddRequestUsd(cfg),
    );
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Malformed LLM GDD change response.';
    const safeMsg = redactSecrets(rawMsg, secrets);
    return finalize(
      deterministicNext,
      true,
      `GDD Change Request fell back to deterministic patcher (${safeMsg}).`,
      0,
      0,
    );
  }
}
