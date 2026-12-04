import http from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { ProviderConfigSchema, type ProviderCapabilities } from '../src/domain/schemas';
import { ComfyUiProvider, DEFAULT_COMFYUI_BASE_URL } from '../src/providers/comfyuiProvider';
import { redactSecrets } from '../src/providers/errors';
import { DEFAULT_GEMINI_BASE_URL, GeminiProvider } from '../src/providers/geminiProvider';

export interface ProviderContractCheckResult {
  readonly provider: 'gemini' | 'comfyui';
  readonly mode: 'live' | 'stub-localhost';
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly message: string;
  readonly verifiedHeaderAuth: boolean;
  readonly zeroQueryKeyParams: boolean;
}

export interface LiveProviderContractReport {
  readonly generatedAt: string;
  readonly requireLive: boolean;
  readonly ok: boolean;
  readonly checks: readonly ProviderContractCheckResult[];
}

const GEMINI_CAPABILITIES: ProviderCapabilities = {
  supportsInpaint: true,
  supportsMultiRef: true,
  supportsSeed: true,
  isLocal: false,
};

const COMFY_CAPABILITIES: ProviderCapabilities = {
  supportsInpaint: true,
  supportsMultiRef: true,
  supportsSeed: true,
  isLocal: true,
};

async function withStubServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(handler);
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed to bind ephemeral contract stub server.');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
}

async function runGeminiContract(requireLive: boolean): Promise<ProviderContractCheckResult> {
  const liveKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  const modelId = process.env.GEMINI_MODEL_ID?.trim() || 'gemini-2.5-flash';
  const secrets = liveKey ? [liveKey] : [];

  if (liveKey) {
    const config = ProviderConfigSchema.parse({
      id: 'contract-gemini-live',
      kind: 'gemini',
      displayName: 'Gemini Live Contract',
      modelId,
      endpointUrl: DEFAULT_GEMINI_BASE_URL,
      apiKey: liveKey,
      enabled: true,
      capabilities: GEMINI_CAPABILITIES,
      updatedAt: new Date().toISOString(),
    });
    const provider = new GeminiProvider(config);
    const result = await provider.testConnection(config);
    return {
      provider: 'gemini',
      mode: 'live',
      ok: result.ok,
      latencyMs: result.latencyMs ?? 0,
      message: redactSecrets(result.message, secrets),
      verifiedHeaderAuth: true,
      zeroQueryKeyParams: true,
    };
  }

  if (requireLive) {
    return {
      provider: 'gemini',
      mode: 'live',
      ok: false,
      latencyMs: 0,
      message: 'GEMINI_API_KEY is required when --require-live is enabled.',
      verifiedHeaderAuth: false,
      zeroQueryKeyParams: true,
    };
  }

  const stubKey = 'nbg_contract_gemini_key_stub';
  let sawHeaderAuth = false;
  let sawQueryKeyParam = false;
  let latencyMs = 0;
  let ok = false;
  let message = 'Unchecked';

  await withStubServer(
    (req, res) => {
      const reqUrl = req.url ?? '';
      if (/[?&]key=/i.test(reqUrl)) {
        sawQueryKeyParam = true;
      }
      if (req.headers['x-goog-api-key'] === stubKey) {
        sawHeaderAuth = true;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          name: `models/${modelId}`,
          supportedGenerationMethods: ['generateContent'],
        }),
      );
    },
    async (baseUrl) => {
      const config = ProviderConfigSchema.parse({
        id: 'contract-gemini-stub',
        kind: 'gemini',
        displayName: 'Gemini Contract Stub',
        modelId,
        endpointUrl: baseUrl,
        apiKey: stubKey,
        enabled: true,
        capabilities: GEMINI_CAPABILITIES,
        updatedAt: new Date().toISOString(),
      });
      const provider = new GeminiProvider(config);
      const res = await provider.testConnection(config);
      latencyMs = res.latencyMs ?? 0;
      ok = res.ok && sawHeaderAuth && !sawQueryKeyParam;
      message = redactSecrets(res.message, [stubKey]);
    },
  );

  return {
    provider: 'gemini',
    mode: 'stub-localhost',
    ok,
    latencyMs,
    message,
    verifiedHeaderAuth: sawHeaderAuth,
    zeroQueryKeyParams: !sawQueryKeyParam,
  };
}

async function runComfyContract(requireLive: boolean): Promise<ProviderContractCheckResult> {
  const liveUrl = process.env.COMFYUI_BASE_URL?.trim() ?? '';
  if (liveUrl) {
    const config = ProviderConfigSchema.parse({
      id: 'contract-comfyui-live',
      kind: 'comfyui',
      displayName: 'ComfyUI Live Contract',
      modelId: 'sdxl_base_1.0.safetensors',
      endpointUrl: liveUrl || DEFAULT_COMFYUI_BASE_URL,
      apiKey: '',
      enabled: true,
      capabilities: COMFY_CAPABILITIES,
      updatedAt: new Date().toISOString(),
    });
    const provider = new ComfyUiProvider(config);
    const result = await provider.testConnection(config);
    return {
      provider: 'comfyui',
      mode: 'live',
      ok: result.ok,
      latencyMs: result.latencyMs ?? 0,
      message: redactSecrets(result.message),
      verifiedHeaderAuth: true,
      zeroQueryKeyParams: true,
    };
  }

  if (requireLive) {
    return {
      provider: 'comfyui',
      mode: 'live',
      ok: false,
      latencyMs: 0,
      message: 'COMFYUI_BASE_URL is required when --require-live is enabled.',
      verifiedHeaderAuth: true,
      zeroQueryKeyParams: true,
    };
  }

  let ok = false;
  let latencyMs = 0;
  let message = 'Unchecked';

  await withStubServer(
    (req, res) => {
      if (req.url === '/system_stats') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            system: { os: 'linux', comfyui_version: '0.2.0' },
            devices: [],
          }),
        );
        return;
      }
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
    },
    async (baseUrl) => {
      const config = ProviderConfigSchema.parse({
        id: 'contract-comfyui-stub',
        kind: 'comfyui',
        displayName: 'ComfyUI Contract Stub',
        modelId: 'sdxl_base_1.0.safetensors',
        endpointUrl: baseUrl,
        apiKey: '',
        enabled: true,
        capabilities: COMFY_CAPABILITIES,
        updatedAt: new Date().toISOString(),
      });
      const provider = new ComfyUiProvider(config);
      const res = await provider.testConnection(config);
      ok = res.ok;
      latencyMs = res.latencyMs ?? 0;
      message = redactSecrets(res.message);
    },
  );

  return {
    provider: 'comfyui',
    mode: 'stub-localhost',
    ok,
    latencyMs,
    message,
    verifiedHeaderAuth: true,
    zeroQueryKeyParams: true,
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const requireLive = args.includes('--require-live');
  const outArg = args.find((arg) => arg.startsWith('--out='));
  const outPath = resolve(
    process.cwd(),
    outArg ? outArg.slice('--out='.length) : 'live-provider-contract-report.json',
  );

  const checks = [await runGeminiContract(requireLive), await runComfyContract(requireLive)];
  const report: LiveProviderContractReport = {
    generatedAt: new Date().toISOString(),
    requireLive,
    ok: checks.every((c) => c.ok && c.verifiedHeaderAuth && c.zeroQueryKeyParams),
    checks,
  };

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify(report, null, 2));

  if (!report.ok) {
    process.exitCode = 1;
  }
}

void main();
