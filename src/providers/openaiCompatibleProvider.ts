import type { ProviderConfig } from '../domain/schemas';
import { sha256Bytes } from '../processing/hash';
import {
  base64ToUint8,
  decodePngBytesToRgba,
  encodeRgbaToPngBytes,
  uint8ToBase64,
} from '../processing/png';
import { ProviderError, classifyProviderError } from './errors';
import type {
  ProviderAdapter,
  ProviderCapabilities,
  ProviderCostEstimate,
  ProviderGenerateRequest,
  ProviderInpaintRequest,
  ProviderOutput,
  ProviderTestResult,
} from './types';

export const DEFAULT_OPENAI_COMPATIBLE_BASE_URL = 'https://api.openai.com/v1';

export interface OpenAiCompatiblePreset {
  readonly id: 'ollama' | 'lm-studio' | 'llama-cpp' | 'openrouter' | 'groq' | 'openai';
  readonly displayName: string;
  readonly endpointUrl: string;
  readonly defaultModelId: string;
  readonly isLocal: boolean;
  readonly requiresApiKey: boolean;
}

export const OPENAI_COMPATIBLE_PRESETS: readonly OpenAiCompatiblePreset[] = [
  {
    id: 'ollama',
    displayName: 'Ollama (Local)',
    endpointUrl: 'http://127.0.0.1:11434/v1',
    defaultModelId: 'qwen2.5-coder:14b',
    isLocal: true,
    requiresApiKey: false,
  },
  {
    id: 'lm-studio',
    displayName: 'LM Studio (Local)',
    endpointUrl: 'http://127.0.0.1:1234/v1',
    defaultModelId: 'local-model',
    isLocal: true,
    requiresApiKey: false,
  },
  {
    id: 'llama-cpp',
    displayName: 'llama.cpp Server (Local)',
    endpointUrl: 'http://127.0.0.1:8080/v1',
    defaultModelId: 'default',
    isLocal: true,
    requiresApiKey: false,
  },
  {
    id: 'openrouter',
    displayName: 'OpenRouter',
    endpointUrl: 'https://openrouter.ai/api/v1',
    defaultModelId: 'openai/gpt-4o-mini',
    isLocal: false,
    requiresApiKey: true,
  },
  {
    id: 'groq',
    displayName: 'Groq',
    endpointUrl: 'https://api.groq.com/openai/v1',
    defaultModelId: 'llama-3.3-70b-versatile',
    isLocal: false,
    requiresApiKey: true,
  },
  {
    id: 'openai',
    displayName: 'OpenAI',
    endpointUrl: 'https://api.openai.com/v1',
    defaultModelId: 'gpt-4o-mini',
    isLocal: false,
    requiresApiKey: true,
  },
];

export function resolveOpenAiBaseUrl(endpointUrl: string): string {
  const trimmed = endpointUrl.trim().replace(/\/+$/, '');
  return trimmed.length > 0 ? trimmed : DEFAULT_OPENAI_COMPATIBLE_BASE_URL;
}

export function isLocalOpenAiEndpoint(endpointUrl: string): boolean {
  const lower = endpointUrl.trim().toLowerCase();
  if (!lower) return false;
  try {
    const parsed = new URL(lower);
    return (
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '::1' ||
      parsed.hostname === '[::1]'
    );
  } catch {
    return lower.includes('127.0.0.1') || lower.includes('localhost') || lower.includes('[::1]');
  }
}

export function buildOpenAiAuthHeaders(
  apiKey: string,
  includeJsonContentType = true,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  const trimmed = apiKey.trim();
  if (trimmed.length > 0) {
    headers.Authorization = `Bearer ${trimmed}`;
  }
  return headers;
}

export type OpenAiMessageContentPart =
  | { readonly type: 'text'; readonly text: string }
  | {
      readonly type: 'image_url';
      readonly image_url: {
        readonly url: string;
        readonly detail?: 'auto' | 'low' | 'high';
      };
    };

export interface OpenAiChatMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string | readonly OpenAiMessageContentPart[];
}

export interface OpenAiToolDefinition {
  readonly type: 'function';
  readonly function: {
    readonly name: string;
    readonly description: string;
    readonly parameters: Record<string, unknown>;
  };
}

export interface OpenAiJsonSchemaSpec {
  readonly name: string;
  readonly strict?: boolean;
  readonly schema: Record<string, unknown>;
}

export interface OpenAiChatCompletionRequest {
  readonly modelId?: string;
  readonly messages: readonly OpenAiChatMessage[];
  readonly jsonMode?: boolean;
  readonly jsonSchema?: OpenAiJsonSchemaSpec;
  readonly tools?: readonly OpenAiToolDefinition[];
  readonly toolChoice?: 'auto' | 'none' | 'required';
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly seed?: number;
}

export interface OpenAiParsedToolCall {
  readonly id: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
}

export interface OpenAiChatCompletionResult {
  readonly content: string;
  readonly toolCalls: readonly OpenAiParsedToolCall[];
  readonly model: string;
  readonly finishReason: string | null;
  readonly usage?: {
    readonly promptTokens?: number;
    readonly completionTokens?: number;
    readonly totalTokens?: number;
  };
}

export function buildOpenAiVisionMessage(
  text: string,
  images: readonly { readonly mimeType: string; readonly bytes: Uint8Array }[],
  detail: 'auto' | 'low' | 'high' = 'auto',
): OpenAiChatMessage {
  const parts: OpenAiMessageContentPart[] = [{ type: 'text', text }];
  for (const img of images) {
    const mime = img.mimeType || 'image/png';
    const b64 = uint8ToBase64(img.bytes);
    parts.push({
      type: 'image_url',
      image_url: {
        url: `data:${mime};base64,${b64}`,
        detail,
      },
    });
  }
  return {
    role: 'user',
    content: parts,
  };
}

export function buildOpenAiChatPayload(
  config: ProviderConfig,
  request: OpenAiChatCompletionRequest,
): Record<string, unknown> {
  const model = (request.modelId ?? config.modelId).trim();
  const payload: Record<string, unknown> = {
    model,
    messages: request.messages,
  };

  if (request.jsonSchema) {
    payload.response_format = {
      type: 'json_schema',
      json_schema: request.jsonSchema,
    };
  } else if (request.jsonMode) {
    payload.response_format = { type: 'json_object' };
  }

  if (request.tools && request.tools.length > 0) {
    payload.tools = request.tools;
    payload.tool_choice = request.toolChoice ?? 'auto';
  }
  if (typeof request.temperature === 'number') {
    payload.temperature = request.temperature;
  }
  if (typeof request.maxTokens === 'number') {
    payload.max_tokens = request.maxTokens;
  }
  if (typeof request.seed === 'number') {
    payload.seed = request.seed;
  }

  return payload;
}

export function parseOpenAiChatResponse(
  json: unknown,
  providerId = 'openai-compatible',
): OpenAiChatCompletionResult {
  const root = typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : {};
  const choices = Array.isArray(root.choices) ? root.choices : [];
  const first =
    typeof choices[0] === 'object' && choices[0] !== null
      ? (choices[0] as Record<string, unknown>)
      : null;

  if (!first) {
    throw new ProviderError({
      code: 'INVALID_RESPONSE',
      providerId,
      retryable: false,
      message: 'OpenAI-compatible response did not include any choices.',
      remediation: 'Verify the selected model ID and endpoint compatibility.',
    });
  }

  const message =
    typeof first.message === 'object' && first.message !== null
      ? (first.message as Record<string, unknown>)
      : {};

  let content = '';
  if (typeof message.content === 'string') {
    content = message.content;
  } else if (Array.isArray(message.content)) {
    content = message.content
      .map((part) =>
        typeof part === 'object' &&
        part !== null &&
        typeof (part as { text?: unknown }).text === 'string'
          ? (part as { text: string }).text
          : '',
      )
      .join('');
  }

  const rawToolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const toolCalls: OpenAiParsedToolCall[] = [];
  for (let i = 0; i < rawToolCalls.length; i++) {
    const rawTc = rawToolCalls[i];
    if (typeof rawTc !== 'object' || rawTc === null) continue;
    const tcObj = rawTc as Record<string, unknown>;
    const fn =
      typeof tcObj.function === 'object' && tcObj.function !== null
        ? (tcObj.function as Record<string, unknown>)
        : null;
    if (!fn || typeof fn.name !== 'string') continue;

    let parsedArgs: Record<string, unknown> = {};
    if (typeof fn.arguments === 'string' && fn.arguments.trim().length > 0) {
      try {
        const parsed = JSON.parse(fn.arguments) as unknown;
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          parsedArgs = parsed as Record<string, unknown>;
        }
      } catch {
        parsedArgs = {};
      }
    } else if (typeof fn.arguments === 'object' && fn.arguments !== null) {
      parsedArgs = fn.arguments as Record<string, unknown>;
    }

    toolCalls.push({
      id: typeof tcObj.id === 'string' && tcObj.id.length > 0 ? tcObj.id : `call_${i}`,
      name: fn.name,
      args: parsedArgs,
    });
  }

  const usageRaw =
    typeof root.usage === 'object' && root.usage !== null
      ? (root.usage as Record<string, unknown>)
      : null;

  return {
    content,
    toolCalls,
    model: typeof root.model === 'string' ? root.model : '',
    finishReason: typeof first.finish_reason === 'string' ? first.finish_reason : null,
    ...(usageRaw
      ? {
          usage: {
            ...(typeof usageRaw.prompt_tokens === 'number'
              ? { promptTokens: usageRaw.prompt_tokens }
              : {}),
            ...(typeof usageRaw.completion_tokens === 'number'
              ? { completionTokens: usageRaw.completion_tokens }
              : {}),
            ...(typeof usageRaw.total_tokens === 'number'
              ? { totalTokens: usageRaw.total_tokens }
              : {}),
          },
        }
      : {}),
  };
}

function resolveOpenAiImageSize(
  width: number,
  height: number,
): '256x256' | '512x512' | '1024x1024' {
  const maxDim = Math.max(width, height);
  if (maxDim <= 256) return '256x256';
  if (maxDim <= 512) return '512x512';
  return '1024x1024';
}

export function buildOpenAiImageGeneratePayload(
  request: ProviderGenerateRequest,
  modelId: string,
): Record<string, unknown> {
  const n = Math.max(1, Math.min(4, request.variantCount));
  return {
    model: modelId.trim(),
    prompt: request.compiledPrompt,
    n,
    size: resolveOpenAiImageSize(request.artBible.targetWidth, request.artBible.targetHeight),
    response_format: 'b64_json',
  };
}

function buildOpenAiEditMaskPngBytes(mask: Uint8Array, width: number, height: number): Uint8Array {
  // OpenAI images/edits uses transparent pixels (alpha === 0) as the editable mask region.
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const editable = (mask[i] ?? 0) === 1;
    const px = i * 4;
    rgba[px] = 0;
    rgba[px + 1] = 0;
    rgba[px + 2] = 0;
    rgba[px + 3] = editable ? 0 : 255;
  }
  return encodeRgbaToPngBytes(rgba, width, height);
}

export function buildOpenAiImageEditFormData(
  request: ProviderInpaintRequest,
  modelId: string,
): FormData {
  const basePng = encodeRgbaToPngBytes(
    request.baseImageRgba,
    request.sketchWidth,
    request.sketchHeight,
  );
  const maskPng = buildOpenAiEditMaskPngBytes(
    request.mask,
    request.sketchWidth,
    request.sketchHeight,
  );
  const baseCopy = new Uint8Array(basePng.byteLength);
  baseCopy.set(basePng);
  const maskCopy = new Uint8Array(maskPng.byteLength);
  maskCopy.set(maskPng);

  const form = new FormData();
  form.append('model', modelId.trim());
  form.append('prompt', request.compiledPrompt);
  form.append('n', String(Math.max(1, Math.min(4, request.variantCount))));
  form.append(
    'size',
    resolveOpenAiImageSize(request.artBible.targetWidth, request.artBible.targetHeight),
  );
  form.append('response_format', 'b64_json');
  form.append('image', new Blob([baseCopy.buffer], { type: 'image/png' }), 'image.png');
  form.append('mask', new Blob([maskCopy.buffer], { type: 'image/png' }), 'mask.png');
  return form;
}

interface OpenAiImageResponse {
  data?: Array<{
    b64_json?: string;
    url?: string;
  }>;
  error?: { message?: string };
}

async function decodeOpenAiImageOutputs(
  json: OpenAiImageResponse,
  seed: number,
  providerId: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<ProviderOutput[]> {
  const items = Array.isArray(json.data) ? json.data : [];
  if (items.length === 0) {
    throw new ProviderError({
      code: 'INVALID_RESPONSE',
      providerId,
      retryable: false,
      message: json.error?.message || 'OpenAI-compatible image endpoint returned zero images.',
      remediation: 'Verify the endpoint supports /images/generations or /images/edits.',
    });
  }

  const outputs: ProviderOutput[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item) continue;
    let rawBytes: Uint8Array;
    if (typeof item.b64_json === 'string' && item.b64_json.length > 0) {
      rawBytes = base64ToUint8(item.b64_json);
    } else if (typeof item.url === 'string' && item.url.length > 0) {
      const imgRes = await fetchImpl(item.url, { method: 'GET', signal });
      if (!imgRes.ok) {
        throw { status: imgRes.status, responseText: 'Failed to download generated image URL.' };
      }
      rawBytes = new Uint8Array(await imgRes.arrayBuffer());
    } else {
      continue;
    }

    const decoded = await decodePngBytesToRgba(rawBytes);
    const canonicalPng = encodeRgbaToPngBytes(decoded.rgba, decoded.width, decoded.height);
    const sha256 = await sha256Bytes(canonicalPng);
    const blobCopy = new Uint8Array(canonicalPng.byteLength);
    blobCopy.set(canonicalPng);

    outputs.push({
      variantIndex: outputs.length,
      seed: seed + i,
      width: decoded.width,
      height: decoded.height,
      rgba: decoded.rgba,
      pngBytes: canonicalPng,
      blob: new Blob([blobCopy.buffer], { type: 'image/png' }),
      sha256,
    });
  }

  if (outputs.length === 0) {
    throw new ProviderError({
      code: 'INVALID_RESPONSE',
      providerId,
      retryable: false,
      message: 'OpenAI-compatible response contained no decodable image payloads.',
      remediation: 'Ensure the endpoint returns b64_json or downloadable PNG URLs.',
    });
  }
  return outputs;
}

export class OpenAiCompatibleProvider implements ProviderAdapter {
  readonly id: string;
  readonly displayName: string;
  readonly capabilities: ProviderCapabilities;
  private readonly config: ProviderConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(config: ProviderConfig, fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)) {
    this.id = config.id;
    this.displayName = config.displayName;
    this.capabilities = config.capabilities;
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  private assertRemoteKeyIfNeeded(cfg: ProviderConfig): void {
    const isLocal = cfg.capabilities.isLocal || isLocalOpenAiEndpoint(cfg.endpointUrl);
    if (!isLocal && cfg.apiKey.trim().length === 0) {
      throw new ProviderError({
        code: 'UNAUTHORIZED',
        status: 401,
        providerId: cfg.id,
        retryable: false,
        message: `API key is required for "${cfg.displayName}".`,
        remediation: 'Open Provider Vault and enter an API key for this endpoint.',
      });
    }
  }

  async testConnection(config: ProviderConfig): Promise<ProviderTestResult> {
    if (!config.endpointUrl.trim()) {
      return { ok: false, message: 'Missing endpoint URL in Provider Vault.' };
    }

    const baseUrl = resolveOpenAiBaseUrl(config.endpointUrl);
    const isLocal = config.capabilities.isLocal || isLocalOpenAiEndpoint(baseUrl);
    const apiKey = config.apiKey.trim();
    if (!isLocal && !apiKey) {
      return {
        ok: false,
        message: 'API key is required for remote OpenAI-compatible endpoints.',
      };
    }

    const url = `${baseUrl}/models`;
    const start = performance.now();
    try {
      const response = await this.fetchImpl(url, {
        method: 'GET',
        headers: buildOpenAiAuthHeaders(apiKey, false),
      });
      const latencyMs = Math.round(performance.now() - start);
      if (!response.ok) {
        const body = await response.text().catch(() => '');
        const err = classifyProviderError(
          { status: response.status, responseText: body },
          {
            providerId: config.id,
            providerKind: config.kind,
            endpointUrl: baseUrl,
            secrets: [apiKey],
          },
        );
        return { ok: false, latencyMs, message: err.message };
      }

      const json = (await response.json().catch(() => ({}))) as { data?: unknown[] };
      const modelCount = Array.isArray(json.data) ? json.data.length : undefined;
      return {
        ok: true,
        latencyMs,
        message:
          modelCount !== undefined
            ? `Connected to ${config.displayName} (${modelCount} models, ${latencyMs}ms)`
            : `Connected to ${config.displayName} (${latencyMs}ms)`,
      };
    } catch (error) {
      const classified = classifyProviderError(error, {
        providerId: config.id,
        providerKind: config.kind,
        endpointUrl: baseUrl,
        secrets: [apiKey],
      });
      return { ok: false, message: classified.message };
    }
  }

  estimateCost(request: ProviderGenerateRequest): ProviderCostEstimate {
    const cfg = request.config ?? this.config;
    const isLocal = cfg.capabilities.isLocal || isLocalOpenAiEndpoint(cfg.endpointUrl);
    if (isLocal) {
      return { estimatedUsd: 0, label: '$0.00 — Local OpenAI-Compatible' };
    }
    const total = 0.04 * Math.max(1, request.variantCount);
    return {
      estimatedUsd: total,
      label: `~$${total.toFixed(2)} — OpenAI-Compatible API`,
    };
  }

  async chatCompletion(
    request: OpenAiChatCompletionRequest,
    signal?: AbortSignal,
  ): Promise<OpenAiChatCompletionResult> {
    const cfg = this.config;
    this.assertRemoteKeyIfNeeded(cfg);

    const baseUrl = resolveOpenAiBaseUrl(cfg.endpointUrl);
    const url = `${baseUrl}/chat/completions`;
    const payload = buildOpenAiChatPayload(cfg, request);

    try {
      const res = await this.fetchImpl(url, {
        method: 'POST',
        headers: buildOpenAiAuthHeaders(cfg.apiKey, true),
        body: JSON.stringify(payload),
        signal,
      });

      if (!res.ok) {
        const responseText = await res.text().catch(() => '');
        throw { status: res.status, responseText };
      }

      const json = (await res.json()) as unknown;
      return parseOpenAiChatResponse(json, cfg.id);
    } catch (error) {
      throw classifyProviderError(error, {
        providerId: cfg.id,
        providerKind: cfg.kind,
        endpointUrl: baseUrl,
        secrets: [cfg.apiKey],
      });
    }
  }

  async generate(
    request: ProviderGenerateRequest,
    signal?: AbortSignal,
  ): Promise<ProviderOutput[]> {
    const cfg = request.config ?? this.config;
    this.assertRemoteKeyIfNeeded(cfg);

    const baseUrl = resolveOpenAiBaseUrl(cfg.endpointUrl);
    const url = `${baseUrl}/images/generations`;
    const payload = buildOpenAiImageGeneratePayload(request, cfg.modelId);

    try {
      const res = await this.fetchImpl(url, {
        method: 'POST',
        headers: buildOpenAiAuthHeaders(cfg.apiKey, true),
        body: JSON.stringify(payload),
        signal,
      });

      if (!res.ok) {
        const responseText = await res.text().catch(() => '');
        throw { status: res.status, responseText };
      }

      const json = (await res.json()) as OpenAiImageResponse;
      return await decodeOpenAiImageOutputs(json, request.seed, cfg.id, this.fetchImpl, signal);
    } catch (error) {
      throw classifyProviderError(error, {
        providerId: cfg.id,
        providerKind: cfg.kind,
        endpointUrl: baseUrl,
        secrets: [cfg.apiKey],
      });
    }
  }

  async inpaint(request: ProviderInpaintRequest, signal?: AbortSignal): Promise<ProviderOutput[]> {
    const cfg = request.config ?? this.config;
    this.assertRemoteKeyIfNeeded(cfg);

    const baseUrl = resolveOpenAiBaseUrl(cfg.endpointUrl);
    const url = `${baseUrl}/images/edits`;
    const formData = buildOpenAiImageEditFormData(request, cfg.modelId);

    try {
      const res = await this.fetchImpl(url, {
        method: 'POST',
        headers: buildOpenAiAuthHeaders(cfg.apiKey, false),
        body: formData,
        signal,
      });

      if (!res.ok) {
        const responseText = await res.text().catch(() => '');
        throw { status: res.status, responseText };
      }

      const json = (await res.json()) as OpenAiImageResponse;
      return await decodeOpenAiImageOutputs(json, request.seed, cfg.id, this.fetchImpl, signal);
    } catch (error) {
      throw classifyProviderError(error, {
        providerId: cfg.id,
        providerKind: cfg.kind,
        endpointUrl: baseUrl,
        secrets: [cfg.apiKey],
      });
    }
  }
}
