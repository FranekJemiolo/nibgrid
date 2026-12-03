import 'fake-indexeddb/auto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  NIBGRID_MCP_TOOLS,
  RunVerticalSliceArgsSchema,
} from '../../packages/vscode-extension/src/mcpToolServer';
import {
  collectRepoParityInput,
  evaluateParityReport,
  runRepoParityCheck,
} from '../../scripts/verify-parity';
import { NibgridDatabase, NibgridRepository } from '../../src/db/database';
import { GameDesignSpecSchema } from '../../src/domain/gameDesignSpec';
import { GenreSchema } from '../../src/domain/genre';
import {
  createDefaultArtBible,
  createDefaultPoseClip,
  createDefaultUiKitConfig,
  type ProviderConfig,
} from '../../src/domain/schemas';
import { GAMEKIT_TEMPLATES, exportProjectGodot } from '../../src/export/godotGameKitExporter';
import { exportGameKitRuntimeScripts } from '../../src/export/godotRuntimeScripts';
import { encodeRgbaToPngBytes, uint8ToBase64 } from '../../src/processing/png';
import { SliceGenreSchema } from '../../src/processing/verticalSliceSchema';
import { runArtDirectorQaPass } from '../../src/providers/artDirectorQa';
import { GeminiProvider } from '../../src/providers/geminiProvider';
import { runRegionInpaint } from '../../src/providers/inpaintAdapter';
import { generateParallaxBlueprint } from '../../src/providers/parallaxGenerator';
import { generatePoseSpriteCycle } from '../../src/providers/poseAnimationAdapter';
import { generateUiKitViaAi } from '../../src/providers/uiKitAdapter';
import { VaultCryptoError } from '../../src/providers/vaultCrypto';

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

function makeGeminiConfig(apiKey = 'AIzaSyM71HeaderOnlyTestSecret'): ProviderConfig {
  return {
    id: 'gem-m71',
    kind: 'gemini',
    displayName: 'Gemini BYOK M71',
    modelId: 'gemini-2.5-flash-image',
    endpointUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey,
    enabled: true,
    capabilities: {
      supportsInpaint: true,
      supportsMultiRef: true,
      supportsSeed: false,
      isLocal: false,
    },
    updatedAt: new Date().toISOString(),
  };
}

describe('M71: Security Hardening, Vault Encryption & Unified GenreSchema', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('contains zero ?key= or &key= query parameter usage across src/ and packages/', () => {
    const root = process.cwd();
    const files = [
      ...collectTsFiles(resolve(root, 'src')),
      ...collectTsFiles(resolve(root, 'packages')),
    ];
    const offending: string[] = [];
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      if (/[?&]key=/.test(content)) {
        offending.push(file);
      }
    }
    expect(offending).toEqual([]);
  });

  it('sends Gemini API keys exclusively in x-goog-api-key header across every Gemini fetch path', async () => {
    const secretKey = 'AIzaSyM71SuperSecretHeaderKey987';
    const config = makeGeminiConfig(secretKey);
    const artBible = createDefaultArtBible();

    const tinyRgba = new Uint8ClampedArray(8 * 8 * 4).fill(255);
    const tinyPngB64 = uint8ToBase64(encodeRgbaToPngBytes(tinyRgba, 8, 8));
    const stripRgba = new Uint8ClampedArray(192 * 64 * 4).fill(255);
    const stripPngB64 = uint8ToBase64(encodeRgbaToPngBytes(stripRgba, 192, 64));

    const capturedCalls: Array<{ url: string; headers: Headers }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      capturedCalls.push({ url, headers });

      if (
        url.endsWith(`/models/${encodeURIComponent(config.modelId)}`) &&
        (!init?.method || init.method === 'GET')
      ) {
        return new Response(JSON.stringify({ name: config.modelId }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (
        url.includes('gemini-2.5-flash:generateContent') &&
        init?.body?.toString().includes('bandCount')
      ) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        theme: 'dusk',
                        bands: [
                          { role: 'sky', prompt: 'dusk sky', scrollFactorX: 0.05, yOffsetPx: 0 },
                          {
                            role: 'far-horizon',
                            prompt: 'distant ridges',
                            scrollFactorX: 0.25,
                            yOffsetPx: 32,
                          },
                          {
                            role: 'midground',
                            prompt: 'ruins',
                            scrollFactorX: 0.55,
                            yOffsetPx: 64,
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('gemini-2.5-flash:generateContent')) {
        // Vision QA JSON
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        overallScore: 95,
                        globalNotes: 'All good',
                        findings: [],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      // Image generation responses
      const imgB64 =
        init?.body?.toString().includes('pose') || init?.body?.toString().includes('UI')
          ? stripPngB64
          : tinyPngB64;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ inlineData: { mimeType: 'image/png', data: imgB64 } }],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const provider = new GeminiProvider(config);
    const conn = await provider.testConnection(config);
    expect(conn.ok).toBe(true);

    await provider.generate({
      config,
      artBible,
      compiledPrompt: 'pixel hero',
      sketchRgba: tinyRgba,
      sketchWidth: 8,
      sketchHeight: 8,
      sketchSha256: '0'.repeat(64),
      adherence: 'strict',
      promptDelta: '',
      seed: 1,
      variantCount: 1,
    });

    const mask = new Uint8Array(8 * 8);
    mask[0] = 1;
    await provider.inpaint({
      config,
      artBible,
      compiledPrompt: 'fix cape',
      sketchRgba: tinyRgba,
      sketchWidth: 8,
      sketchHeight: 8,
      sketchSha256: '0'.repeat(64),
      baseImageRgba: tinyRgba,
      mask,
      adherence: 'strict',
      promptDelta: '',
      seed: 2,
      variantCount: 1,
    });

    await runRegionInpaint(
      { width: 8, height: 8, data: tinyRgba },
      mask,
      'brighten edge',
      artBible,
      config,
    );

    await generateParallaxBlueprint({
      providerConfig: config,
      themePrompt: 'twilight valley',
      bandCount: 3,
      artBible,
    });

    const clip = createDefaultPoseClip(64, 64);
    await generatePoseSpriteCycle({ width: 8, height: 8, data: tinyRgba }, clip, artBible, config);

    await generateUiKitViaAi('gothic stone hud', createDefaultUiKitConfig(), artBible, config);

    const qaDb = new NibgridDatabase(`m71-qa-${Date.now()}`);
    await runArtDirectorQaPass(
      qaDb,
      'proj-qa',
      [{ spriteId: 'sp1', slug: 'hero', buffer: { width: 8, height: 8, data: tinyRgba } }],
      artBible,
      config,
      { forceRefresh: true },
    );
    await qaDb.delete();

    expect(capturedCalls.length).toBeGreaterThanOrEqual(8);
    for (const call of capturedCalls) {
      expect(call.url).not.toContain('?key=');
      expect(call.url).not.toContain('&key=');
      expect(call.url).not.toContain(secretKey);
      expect(call.headers.get('x-goog-api-key')).toBe(secretKey);
    }
  });

  it('encrypts Vault keys with AES-GCM + PBKDF2, hides plaintext in IndexedDB, and rejects wrong passphrases', async () => {
    const dbName = `m71-vault-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const testDb = new NibgridDatabase(dbName);
    const repo1 = new NibgridRepository(testDb);
    const secretA = 'AIzaSyVaultEncryptSecretAlpha111';
    const secretB = 'AIzaSyVaultEncryptSecretBeta222';
    const cfgA = makeGeminiConfig(secretA);

    await repo1.saveProviderConfig(cfgA);
    expect(await repo1.getVaultStatus()).toEqual({ encrypted: false, unlocked: false });

    const encryptedList = await repo1.enableVaultEncryption('correct-horse-battery');
    expect(encryptedList.find((p) => p.id === cfgA.id)?.apiKey).toBe(secretA);
    expect(await repo1.getVaultStatus()).toEqual({ encrypted: true, unlocked: true });

    // Inspect raw IndexedDB row: zero plaintext key stored
    const rawRow = await testDb.providerConfigs.get(cfgA.id);
    expect(rawRow).toBeDefined();
    expect(rawRow?.apiKey).toBe('');
    expect(rawRow?.encryptedApiKey?.alg).toBe('AES-GCM');
    expect(rawRow?.encryptedApiKey?.kdf).toBe('PBKDF2-SHA256');
    expect(JSON.stringify(rawRow)).not.toContain(secretA);

    // Simulate reload with a fresh repository instance (empty in-memory key)
    const repoAfterReload = new NibgridRepository(testDb);
    expect(await repoAfterReload.getVaultStatus()).toEqual({ encrypted: true, unlocked: false });

    const lockedList = await repoAfterReload.listProviderConfigs();
    expect(lockedList.find((p) => p.id === cfgA.id)?.apiKey).toBe('');

    // Wrong passphrase fails with typed VaultCryptoError
    await expect(repoAfterReload.unlockVault('wrong-passphrase')).rejects.toMatchObject({
      name: 'VaultCryptoError',
      code: 'WRONG_PASSPHRASE',
    });

    // Saving a new secret while locked must fail with VAULT_LOCKED
    await expect(
      repoAfterReload.saveProviderConfig({ ...makeGeminiConfig(secretB), id: 'gem-b' }),
    ).rejects.toBeInstanceOf(VaultCryptoError);

    // Unlocking with correct passphrase restores exact plaintext key
    const unlockedList = await repoAfterReload.unlockVault('correct-horse-battery');
    expect(unlockedList.find((p) => p.id === cfgA.id)?.apiKey).toBe(secretA);
    expect(await repoAfterReload.getVaultStatus()).toEqual({ encrypted: true, unlocked: true });

    // Saving another provider while unlocked encrypts it in IndexedDB too
    const cfgB = { ...makeGeminiConfig(secretB), id: 'gem-b' };
    await repoAfterReload.saveProviderConfig(cfgB);
    const rawRowB = await testDb.providerConfigs.get('gem-b');
    expect(rawRowB?.apiKey).toBe('');
    expect(JSON.stringify(rawRowB)).not.toContain(secretB);

    // Disable encryption verifies passphrase, clears vaultMeta, and restores plaintext rows
    await repoAfterReload.disableVaultEncryption('correct-horse-battery');
    expect(await repoAfterReload.getVaultStatus()).toEqual({ encrypted: false, unlocked: false });
    expect((await testDb.providerConfigs.get(cfgA.id))?.apiKey).toBe(secretA);
    expect((await testDb.providerConfigs.get('gem-b'))?.encryptedApiKey).toBeUndefined();

    await testDb.delete();
  });

  it('unifies GenreSchema across Director, MCP run_vertical_slice, GDD, and GAMEKIT_TEMPLATES and fails parity on drift', async () => {
    const gameKitIds = GAMEKIT_TEMPLATES.map((t) => t.id);
    const mcpRunSlice = NIBGRID_MCP_TOOLS.find((t) => t.name === 'run_vertical_slice');
    expect(mcpRunSlice).toBeDefined();
    const mcpEnum = (mcpRunSlice!.inputSchema as { properties: { genre: { enum: string[] } } })
      .properties.genre.enum;

    expect(mcpEnum).toEqual(gameKitIds);
    expect([...GenreSchema.options]).toEqual(gameKitIds);
    expect([...SliceGenreSchema.options]).toEqual(gameKitIds);
    expect([...RunVerticalSliceArgsSchema.shape.genre.unwrap().options]).toEqual(gameKitIds);
    expect([...GameDesignSpecSchema.shape.genre.removeDefault().options]).toEqual(gameKitIds);

    // All 4 templates export cleanly
    for (const id of gameKitIds) {
      const godotCfg = exportProjectGodot({ projectName: `Test ${id}`, templateId: id });
      expect(godotCfg).toContain('config_version=5');
      const scripts = exportGameKitRuntimeScripts(id);
      expect(scripts.length).toBeGreaterThanOrEqual(4);
    }

    const report = await runRepoParityCheck(process.cwd());
    expect(report.ok).toBe(true);

    const base = await collectRepoParityInput(process.cwd());
    const drifted = evaluateParityReport({
      ...base,
      mcpVerticalSliceGenres: ['side-platformer', 'top-down'],
    });
    expect(drifted.ok).toBe(false);
    expect(drifted.errors.some((e) => e.includes('run_vertical_slice'))).toBe(true);
  });
});
