import {
  ModelTaskKindSchema,
  createDefaultModelProfiles,
  createDefaultTaskRoutingTable,
  resolveModelRoute,
  type ModelProviderProfile,
  type ModelTaskKind,
  type ResolvedModelRoute,
  type TaskRoutingTable,
} from '../../packages/model-router/src/routerCore';
import { ProviderConfigSchema, type ProviderConfig, type ProviderKind } from '../domain/schemas';
import { isLocalOpenAiEndpoint } from './openaiCompatibleProvider';
import { resolveProviderAdapter } from './registry';
import type { ProviderAdapter, ProviderTestResult } from './types';

export const AUTO_ROUTE_PROVIDER_ID = 'auto-route';
export const ROUTING_STORAGE_KEY = 'nibgrid.modelRouter.v1';
export const ALL_MODEL_TASKS: readonly ModelTaskKind[] = ModelTaskKindSchema.options;

export function createMockProviderConfig(): ProviderConfig {
  return ProviderConfigSchema.parse({
    id: 'offline-mock',
    kind: 'mock',
    displayName: 'Offline Mock Provider',
    modelId: 'nibgrid-procedural-v1',
    endpointUrl: 'local://offline-mock',
    apiKey: '',
    enabled: true,
    capabilities: {
      supportsInpaint: true,
      supportsMultiRef: true,
      supportsSeed: true,
      isLocal: true,
    },
    updatedAt: new Date().toISOString(),
  });
}

export function createVaultProviderConfig(input: {
  readonly id?: string;
  readonly kind: ProviderKind;
  readonly displayName: string;
  readonly modelId: string;
  readonly endpointUrl: string;
  readonly apiKey: string;
  readonly customWorkflowJson?: string;
  readonly supportsInpaint: boolean;
  readonly supportsMultiRef: boolean;
  readonly supportsSeed: boolean;
  readonly isLocal: boolean;
}): ProviderConfig {
  return ProviderConfigSchema.parse({
    id: input.id ?? globalThis.crypto.randomUUID(),
    kind: input.kind,
    displayName: input.displayName,
    modelId: input.modelId,
    endpointUrl: input.endpointUrl,
    apiKey: input.apiKey,
    enabled: true,
    ...(input.customWorkflowJson ? { customWorkflowJson: input.customWorkflowJson } : {}),
    capabilities: {
      supportsInpaint: input.supportsInpaint,
      supportsMultiRef: input.supportsMultiRef,
      supportsSeed: input.supportsSeed,
      isLocal: input.isLocal,
    },
    updatedAt: new Date().toISOString(),
  });
}

export async function testVaultProviderConnection(
  provider: ProviderConfig,
): Promise<ProviderTestResult> {
  const adapter = resolveProviderAdapter(provider);
  return adapter.testConnection(provider);
}

export function loadPersistedRoutingTable(): TaskRoutingTable {
  if (typeof window === 'undefined') {
    return createDefaultTaskRoutingTable();
  }
  try {
    const raw = window.localStorage.getItem(ROUTING_STORAGE_KEY);
    if (!raw) return createDefaultTaskRoutingTable();
    const parsed = JSON.parse(raw) as unknown;
    const valid = TaskRoutingTableSchemaSafeParse(parsed);
    return valid ?? createDefaultTaskRoutingTable();
  } catch {
    return createDefaultTaskRoutingTable();
  }
}

function TaskRoutingTableSchemaSafeParse(raw: unknown): TaskRoutingTable | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const defaults = createDefaultTaskRoutingTable();
  const out: Record<string, { primaryId: string; fallbacks: string[] }> = {};
  for (const task of ALL_MODEL_TASKS) {
    const entry = obj[task];
    if (
      entry &&
      typeof entry === 'object' &&
      typeof (entry as { primaryId?: unknown }).primaryId === 'string' &&
      (entry as { primaryId: string }).primaryId.trim().length > 0
    ) {
      const fb = Array.isArray((entry as { fallbacks?: unknown }).fallbacks)
        ? ((entry as { fallbacks: unknown[] }).fallbacks.filter(
            (x): x is string => typeof x === 'string' && x.trim().length > 0,
          ) as string[])
        : [...defaults[task].fallbacks];
      out[task] = {
        primaryId: (entry as { primaryId: string }).primaryId.trim(),
        fallbacks: fb.length > 0 ? fb : ['offline-mock'],
      };
    } else {
      out[task] = {
        primaryId: defaults[task].primaryId,
        fallbacks: [...defaults[task].fallbacks],
      };
    }
  }
  return out as unknown as TaskRoutingTable;
}

export function savePersistedRoutingTable(table: TaskRoutingTable): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ROUTING_STORAGE_KEY, JSON.stringify(table));
  } catch {
    // Ignore storage quota restrictions
  }
}

export function deriveProfileAvailability(
  providers: readonly ProviderConfig[],
  pingAvailability: Readonly<Record<string, boolean>> = {},
): Record<string, boolean> {
  const next: Record<string, boolean> = { ...pingAvailability };
  next['offline-mock'] = true;

  const hasGemini = providers.some(
    (p) => p.kind === 'gemini' && p.enabled && p.apiKey.trim().length > 0,
  );
  if (next['gemini-cloud'] === undefined) {
    next['gemini-cloud'] = hasGemini;
  }

  const hasOpenAiCompat = providers.some((p) => p.kind === 'openai-compatible' && p.enabled);
  if (next['ollama-local'] === undefined) {
    next['ollama-local'] = hasOpenAiCompat;
  }

  const hasComfy = providers.some((p) => p.kind === 'comfyui' && p.enabled);
  if (next['comfyui-local'] === undefined) {
    next['comfyui-local'] = hasComfy;
  }

  const hasBridge = providers.some((p) => p.kind === 'antigravity-bridge' && p.enabled);
  if (next['antigravity-acp'] === undefined) {
    next['antigravity-acp'] = hasBridge;
  }

  if (next['litert-local'] === undefined) {
    next['litert-local'] = false;
  }

  for (const p of providers) {
    if (next[p.id] !== undefined) continue;
    if (!p.enabled) {
      next[p.id] = false;
      continue;
    }
    if (p.kind === 'gemini') {
      next[p.id] = p.apiKey.trim().length > 0;
    } else if (p.kind === 'openai-compatible' || p.kind === 'custom-http') {
      const isLocal = p.capabilities.isLocal || isLocalOpenAiEndpoint(p.endpointUrl);
      next[p.id] = isLocal || p.apiKey.trim().length > 0;
    } else {
      next[p.id] = true;
    }
  }

  return next;
}

function mapVaultProviderToProfile(provider: ProviderConfig): ModelProviderProfile | null {
  if (provider.kind === 'mock') {
    return {
      id: provider.id,
      kind: 'offline-mock',
      displayName: provider.displayName,
    };
  }
  if (provider.kind === 'gemini') {
    return {
      id: provider.id,
      kind: 'cloud-byok',
      displayName: provider.displayName,
      provider: 'gemini',
      model: provider.modelId,
      secretKeyRef: provider.id,
    };
  }
  if (provider.kind === 'comfyui') {
    return {
      id: provider.id,
      kind: 'comfyui-local',
      displayName: provider.displayName,
      baseUrl: provider.endpointUrl || 'http://127.0.0.1:8188',
      workflowId: 'custom',
    };
  }
  if (provider.kind === 'openai-compatible' || provider.kind === 'custom-http') {
    return {
      id: provider.id,
      kind: 'openai-compatible',
      displayName: provider.displayName,
      baseUrl: provider.endpointUrl || 'http://127.0.0.1:11434/v1',
      model: provider.modelId,
    };
  }
  return null;
}

function resolveConfigForProfile(
  profile: ModelProviderProfile,
  providers: readonly ProviderConfig[],
): ProviderConfig {
  const direct = providers.find((p) => p.id === profile.id && p.enabled);
  if (direct) {
    return direct;
  }

  if (profile.kind === 'offline-mock') {
    return providers.find((p) => p.kind === 'mock' && p.enabled) ?? createMockProviderConfig();
  }
  if (profile.kind === 'cloud-byok' && profile.provider === 'gemini') {
    const gem = providers.find(
      (p) => p.kind === 'gemini' && p.enabled && p.apiKey.trim().length > 0,
    );
    if (gem) return gem;
  }
  if (profile.kind === 'openai-compatible') {
    const oai = providers.find((p) => p.kind === 'openai-compatible' && p.enabled);
    if (oai) return oai;
    return ProviderConfigSchema.parse({
      id: profile.id,
      kind: 'openai-compatible',
      displayName: profile.displayName,
      modelId: profile.model,
      endpointUrl: profile.baseUrl,
      apiKey: '',
      enabled: true,
      capabilities: {
        supportsInpaint: true,
        supportsMultiRef: true,
        supportsSeed: true,
        isLocal: isLocalOpenAiEndpoint(profile.baseUrl),
      },
      updatedAt: new Date().toISOString(),
    });
  }
  if (profile.kind === 'comfyui-local') {
    const comfy = providers.find((p) => p.kind === 'comfyui' && p.enabled);
    if (comfy) return comfy;
    return ProviderConfigSchema.parse({
      id: profile.id,
      kind: 'comfyui',
      displayName: profile.displayName,
      modelId: profile.workflowId,
      endpointUrl: profile.baseUrl,
      apiKey: '',
      enabled: true,
      capabilities: {
        supportsInpaint: true,
        supportsMultiRef: true,
        supportsSeed: true,
        isLocal: true,
      },
      updatedAt: new Date().toISOString(),
    });
  }
  if (profile.kind === 'antigravity-acp') {
    const bridge = providers.find((p) => p.kind === 'antigravity-bridge' && p.enabled);
    if (bridge) return bridge;
    const handoff = providers.find((p) => p.kind === 'antigravity-agent' && p.enabled);
    if (handoff) return handoff;
  }
  if (profile.kind === 'litert-local') {
    return ProviderConfigSchema.parse({
      id: profile.id,
      kind: 'openai-compatible',
      displayName: profile.displayName,
      modelId: profile.modelPath,
      endpointUrl: `http://127.0.0.1:${profile.port}/v1`,
      apiKey: '',
      enabled: true,
      capabilities: {
        supportsInpaint: false,
        supportsMultiRef: false,
        supportsSeed: true,
        isLocal: true,
      },
      updatedAt: new Date().toISOString(),
    });
  }

  return createMockProviderConfig();
}

export interface GetProviderForTaskOptions {
  readonly providers?: readonly ProviderConfig[];
  readonly routingTable?: TaskRoutingTable;
  readonly profiles?: readonly ModelProviderProfile[];
  readonly availability?: Readonly<Record<string, boolean>>;
  readonly overrideProviderId?: string;
  readonly forceMock?: boolean;
}

export interface ResolvedTaskProvider {
  readonly task: ModelTaskKind;
  readonly config: ProviderConfig;
  readonly adapter: ProviderAdapter;
  readonly route: ResolvedModelRoute;
  readonly usedFallback: boolean;
  readonly fallbackNotice: string | null;
}

/**
 * Single authoritative entry point for resolving a task's provider adapter, backing every
 * generation, planning, audio, shader, room, dialogue, and QA call site in Nibgrid.
 */
export function getProviderForTask(
  task: ModelTaskKind,
  opts: GetProviderForTaskOptions = {},
): ResolvedTaskProvider {
  const providers = opts.providers ?? [];

  if (opts.forceMock) {
    const mockCfg =
      providers.find((p) => p.kind === 'mock' && p.enabled) ?? createMockProviderConfig();
    return {
      task,
      config: mockCfg,
      adapter: resolveProviderAdapter(mockCfg),
      route: {
        task,
        profile: { id: 'offline-mock', kind: 'offline-mock', displayName: mockCfg.displayName },
        usedFallback: false,
        triedIds: ['offline-mock'],
      },
      usedFallback: false,
      fallbackNotice: null,
    };
  }

  const override = opts.overrideProviderId?.trim();
  if (override && override !== AUTO_ROUTE_PROVIDER_ID) {
    const explicit = providers.find((p) => p.id === override && p.enabled);
    if (explicit) {
      const mapped = mapVaultProviderToProfile(explicit) ?? {
        id: explicit.id,
        kind: 'offline-mock' as const,
        displayName: explicit.displayName,
      };
      return {
        task,
        config: explicit,
        adapter: resolveProviderAdapter(explicit),
        route: {
          task,
          profile: mapped,
          usedFallback: false,
          triedIds: [explicit.id],
        },
        usedFallback: false,
        fallbackNotice: null,
      };
    }
  }

  const routingTable = opts.routingTable ?? loadPersistedRoutingTable();
  const baseProfiles = opts.profiles ? [...opts.profiles] : createDefaultModelProfiles();
  const knownIds = new Set(baseProfiles.map((p) => p.id));
  for (const p of providers) {
    if (!knownIds.has(p.id)) {
      const mapped = mapVaultProviderToProfile(p);
      if (mapped) {
        baseProfiles.push(mapped);
        knownIds.add(p.id);
      }
    }
  }

  const availability = deriveProfileAvailability(providers, opts.availability);
  const route = resolveModelRoute(task, routingTable, baseProfiles, availability);
  const resolvedConfig = resolveConfigForProfile(route.profile, providers);
  const adapter = resolveProviderAdapter(resolvedConfig);

  const primaryId = routingTable[task].primaryId;
  const fallbackNotice = route.usedFallback
    ? `Route "${primaryId}" for "${task}" is unavailable — fell back to ${resolvedConfig.displayName} (${route.profile.displayName}).`
    : null;

  return {
    task,
    config: resolvedConfig,
    adapter,
    route,
    usedFallback: route.usedFallback,
    fallbackNotice,
  };
}
