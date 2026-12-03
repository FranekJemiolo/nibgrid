import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { probeModelProviderHealth } from '../../packages/model-router/src/routerCore';
import { createDefaultArtBible, type ProviderConfig } from '../../src/domain/schemas';
import {
  decodePngBytesToRgba,
  encodeRgbaToPngBytes,
  uint8ToBase64,
} from '../../src/processing/png';
import { planAgentTurn } from '../../src/providers/assetAgentAdapter';
import { ProviderError } from '../../src/providers/errors';
import {
  OPENAI_COMPATIBLE_PRESETS,
  OpenAiCompatibleProvider,
  buildOpenAiVisionMessage,
} from '../../src/providers/openaiCompatibleProvider';
import { resolveProviderAdapter } from '../../src/providers/registry';

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (entry === 'node_modules' || entry === 'dist') continue;
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectTsFiles(full));
    } else if (full.endsWith('.ts') || full.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

function makeOpenAiConfig(overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    id: 'oai-test',
    kind: 'openai-compatible',
    displayName: 'Ollama Local',
    modelId: 'qwen2.5-coder:14b',
    endpointUrl: 'http://127.0.0.1:11434/v1',
    apiKey: '',
    enabled: true,
    capabilities: {
      supportsInpaint: true,
      supportsMultiRef: true,
      supportsSeed: true,
      isLocal: true,
    },
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('M72: Universal OpenAI-Compatible Adapter, Vault Presets & Real Health Probes', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('resolves openai-compatible to OpenAiCompatibleProvider and removes UnconfiguredHttpAdapter completely', () => {
    const adapter = resolveProviderAdapter(makeOpenAiConfig());
    expect(adapter).toBeInstanceOf(OpenAiCompatibleProvider);

    const root = process.cwd();
    const files = [
      ...collectTsFiles(resolve(root, 'src')),
      ...collectTsFiles(resolve(root, 'packages')),
    ];
    const matches = files.filter((f) =>
      readFileSync(f, 'utf8').includes('UnconfiguredHttpAdapter'),
    );
    expect(matches).toEqual([]);
  });

  it('exposes all 6 Vault presets (Ollama, LM Studio, llama.cpp, OpenRouter, Groq, OpenAI)', () => {
    const ids = OPENAI_COMPATIBLE_PRESETS.map((p) => p.id);
    expect(ids).toEqual(['ollama', 'lm-studio', 'llama-cpp', 'openrouter', 'groq', 'openai']);
    for (const preset of OPENAI_COMPATIBLE_PRESETS) {
      expect(preset.defaultModelId.trim().length).toBeGreaterThan(0);
      expect(preset.endpointUrl).toMatch(/^https?:\/\//);
    }
  });

  it('handles chat/completions (text, JSON mode, vision, tool_calls), images/generations, images/edits, abort, and error classification', async () => {
    const tinyRgba = new Uint8ClampedArray(8 * 8 * 4).fill(200);
    tinyRgba[3] = 255;
    const tinyPngBytes = encodeRgbaToPngBytes(tinyRgba, 8, 8);
    const tinyPngB64 = uint8ToBase64(tinyPngBytes);
    const remoteSecret = 'sk-m72-openrouter-secret-12345';

    const requests: Array<{ url: string; method: string; headers: Headers; body: unknown }> = [];
    const fetchMock: typeof fetch = async (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      let parsedBody: unknown = undefined;
      if (typeof init?.body === 'string') {
        parsedBody = JSON.parse(init.body);
      } else if (init?.body instanceof FormData) {
        parsedBody = init.body;
      }
      requests.push({ url, method: init?.method ?? 'GET', headers, body: parsedBody });

      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'custom-model' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.endsWith('/chat/completions')) {
        return new Response(
          JSON.stringify({
            id: 'chatcmpl-1',
            model: 'gpt-4o-mini',
            choices: [
              {
                index: 0,
                finish_reason: 'tool_calls',
                message: {
                  role: 'assistant',
                  content: '{"ok":true}',
                  tool_calls: [
                    {
                      id: 'tc_1',
                      type: 'function',
                      function: {
                        name: 'add_or_move_socket',
                        arguments: JSON.stringify({
                          targetSlug: 'goblin_scout',
                          socketName: 'cape_tip',
                          normX: 0.25,
                          normY: 0.72,
                        }),
                      },
                    },
                  ],
                },
              },
            ],
            usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/images/generations') || url.endsWith('/images/edits')) {
        return new Response(
          JSON.stringify({
            data: [{ b64_json: tinyPngB64 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('Not found', { status: 404 });
    };

    const remoteCfg = makeOpenAiConfig({
      id: 'or-1',
      displayName: 'OpenRouter',
      endpointUrl: 'https://openrouter.ai/api/v1',
      modelId: 'anthropic/claude-3.5-sonnet',
      apiKey: remoteSecret,
      capabilities: {
        supportsInpaint: true,
        supportsMultiRef: true,
        supportsSeed: true,
        isLocal: false,
      },
    });
    const provider = new OpenAiCompatibleProvider(remoteCfg, fetchMock);

    // 1. testConnection -> GET /models with Bearer token
    const conn = await provider.testConnection(remoteCfg);
    expect(conn.ok).toBe(true);
    expect(conn.message).toContain('1 models');
    expect(requests[0]?.headers.get('Authorization')).toBe(`Bearer ${remoteSecret}`);

    // 2. chatCompletion -> JSON mode + vision image_url + tool_calls parsing
    const visionMsg = buildOpenAiVisionMessage('Inspect sprite', [
      { mimeType: 'image/png', bytes: tinyPngBytes },
    ]);
    const chatRes = await provider.chatCompletion({
      messages: [visionMsg],
      jsonMode: true,
      temperature: 0.2,
    });
    expect(chatRes.content).toBe('{"ok":true}');
    expect(chatRes.toolCalls[0]).toEqual({
      id: 'tc_1',
      name: 'add_or_move_socket',
      args: { targetSlug: 'goblin_scout', socketName: 'cape_tip', normX: 0.25, normY: 0.72 },
    });
    const chatReqBody = requests[1]?.body as {
      model: string;
      response_format: { type: string };
      messages: Array<{ content: Array<{ type: string; image_url?: { url: string } }> }>;
    };
    expect(chatReqBody.model).toBe('anthropic/claude-3.5-sonnet');
    expect(chatReqBody.response_format).toEqual({ type: 'json_object' });
    expect(chatReqBody.messages[0]?.content[1]?.image_url?.url).toMatch(/^data:image\/png;base64,/);

    // 3. images/generations
    const artBible = createDefaultArtBible();
    const genOut = await provider.generate({
      config: remoteCfg,
      artBible,
      sketchRgba: tinyRgba,
      sketchWidth: 8,
      sketchHeight: 8,
      sketchSha256: '0'.repeat(64),
      seed: 42,
      adherence: 'strict',
      promptDelta: 'hero',
      compiledPrompt: '16-bit frog knight',
      variantCount: 1,
    });
    expect(genOut).toHaveLength(1);
    expect(genOut[0]?.width).toBe(8);
    expect(requests[2]?.url).toBe('https://openrouter.ai/api/v1/images/generations');

    // 4. images/edits (FormData with alpha=0 mask on editable pixels and NO manual Content-Type header)
    const mask = new Uint8Array(8 * 8);
    mask[0] = 1;
    const inpaintOut = await provider.inpaint({
      config: remoteCfg,
      artBible,
      sketchRgba: tinyRgba,
      sketchWidth: 8,
      sketchHeight: 8,
      sketchSha256: '0'.repeat(64),
      baseImageRgba: tinyRgba,
      mask,
      seed: 43,
      adherence: 'strict',
      promptDelta: 'red scarf',
      compiledPrompt: 'add red scarf',
      variantCount: 1,
    });
    expect(inpaintOut).toHaveLength(1);
    const editReq = requests[3]!;
    expect(editReq.url).toBe('https://openrouter.ai/api/v1/images/edits');
    expect(editReq.headers.has('Content-Type')).toBe(false);
    expect(editReq.body).toBeInstanceOf(FormData);
    const form = editReq.body as FormData;
    expect(form.get('model')).toBe('anthropic/claude-3.5-sonnet');
    const maskBlob = form.get('mask') as Blob;
    const decodedMask = await decodePngBytesToRgba(new Uint8Array(await maskBlob.arrayBuffer()));
    // Pixel 0 was masked (1 -> alpha=0 editable); pixel 1 was unmasked (0 -> alpha=255 locked)
    expect(decodedMask.rgba[3]).toBe(0);
    expect(decodedMask.rgba[7]).toBe(255);

    // 5. Abort handling -> ProviderError('ABORTED')
    const abortProvider = new OpenAiCompatibleProvider(remoteCfg, async (_url, init) => {
      if (init?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      throw new DOMException('Aborted', 'AbortError');
    });
    const controller = new AbortController();
    controller.abort();
    await expect(
      abortProvider.chatCompletion(
        { messages: [{ role: 'user', content: 'hi' }] },
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: 'ProviderError', code: 'ABORTED' });

    // 6. Error classification & secret redaction on 401
    const unauthProvider = new OpenAiCompatibleProvider(remoteCfg, async () => {
      return new Response(`Invalid API key: ${remoteSecret}`, { status: 401 });
    });
    try {
      await unauthProvider.chatCompletion({ messages: [{ role: 'user', content: 'hi' }] });
      throw new Error('Expected 401 failure');
    } catch (err) {
      expect(err).toBeInstanceOf(ProviderError);
      const pe = err as ProviderError;
      expect(pe.code).toBe('UNAUTHORIZED');
      expect(pe.message).not.toContain(remoteSecret);
    }
  });

  it('routes Asset Composer planAgentTurn through OpenAiCompatibleProvider', async () => {
    const ollamaCfg = makeOpenAiConfig();
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          model: ollamaCfg.modelId,
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: {
                      name: 'add_or_move_socket',
                      arguments: JSON.stringify({
                        targetSlug: 'goblin_scout',
                        socketName: 'cape_tip',
                        normX: 0.25,
                        normY: 0.72,
                      }),
                    },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    const plan = await planAgentTurn(
      '@goblin_scout add cape_tip socket',
      { mentions: [], resolved: [], unresolved: [] },
      createDefaultArtBible(),
      ollamaCfg,
    );
    expect(plan.usedMock).toBe(false);
    expect(plan.estimatedUsd).toBe(0);
    expect(plan.toolCalls).toHaveLength(1);
    expect(plan.toolCalls[0]?.toolName).toBe('add_or_move_socket');
  });

  it('performs real authenticated health checks for cloud-byok and openai-compatible profiles', async () => {
    const geminiProfile = {
      id: 'gemini-cloud',
      kind: 'cloud-byok' as const,
      displayName: 'Gemini Cloud BYOK',
      provider: 'gemini' as const,
      model: 'gemini-2.5-flash',
      secretKeyRef: 'nibgrid.secret.gemini',
    };
    const secret = 'AIzaSyHealthProbeSecret456';

    // Stubbed 401 -> ok: false
    const unauthStatus = await probeModelProviderHealth(geminiProfile, {
      secrets: [secret],
      fetchImpl: async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        expect(url).not.toContain('?key=');
        expect(headers.get('x-goog-api-key')).toBe(secret);
        return new Response('Unauthorized', { status: 401 });
      },
    });
    expect(unauthStatus.ok).toBe(false);
    expect(unauthStatus.message).toContain('401');

    // Stubbed 200 -> ok: true
    const okStatus = await probeModelProviderHealth(geminiProfile, {
      secrets: [secret],
      fetchImpl: async () => new Response('{"name":"gemini-2.5-flash"}', { status: 200 }),
    });
    expect(okStatus.ok).toBe(true);

    // OpenAI-compatible remote probe sends Authorization: Bearer
    const oaiProfile = {
      id: 'ollama-local',
      kind: 'openai-compatible' as const,
      displayName: 'Ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5-coder:14b',
    };
    const oaiOk = await probeModelProviderHealth(oaiProfile, {
      secrets: ['sk-local-test'],
      fetchImpl: async (input, init) => {
        expect(String(input)).toBe('http://127.0.0.1:11434/v1/models');
        expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer sk-local-test');
        return new Response('{"data":[]}', { status: 200 });
      },
    });
    expect(oaiOk.ok).toBe(true);
  });
});
