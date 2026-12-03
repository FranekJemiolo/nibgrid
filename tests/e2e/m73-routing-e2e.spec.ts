import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { encodeRgbaToPngBytes, uint8ToBase64 } from '../../src/processing/png';

const RAW_SKETCH_FIXTURE = resolve(process.cwd(), 'tests/e2e/fixtures/raw-sketch.png');

function buildSolidPngBase64(r: number, g: number, b: number): string {
  const rgba = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = 255;
  }
  return uint8ToBase64(encodeRgbaToPngBytes(rgba, 64, 64));
}

test.describe('M73: Enforced Task Routing + Budget Cap E2E', () => {
  test('routes planning-composer to Ollama and sprite-inpaint to Gemini with zero cross-hits', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    let ollamaChatHits = 0;
    let geminiImageHits = 0;
    let geminiOtherHits = 0;
    const observedUrls: string[] = [];

    const generatedPngB64 = buildSolidPngBase64(240, 120, 40);

    await page.route('http://127.0.0.1:11434/v1/**', async (routeReq) => {
      const corsHeaders = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      };

      if (routeReq.request().method() === 'OPTIONS') {
        await routeReq.fulfill({ status: 204, headers: corsHeaders });
        return;
      }

      const url = routeReq.request().url();
      observedUrls.push(url);
      if (url.endsWith('/models')) {
        await routeReq.fulfill({
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: [{ id: 'llama3.2:latest' }] }),
        });
        return;
      }

      if (url.endsWith('/chat/completions')) {
        ollamaChatHits++;
        await routeReq.fulfill({
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: 'm73-ollama-1',
            model: 'llama3.2:latest',
            choices: [
              {
                index: 0,
                finish_reason: 'tool_calls',
                message: {
                  role: 'assistant',
                  content: '',
                  tool_calls: [
                    {
                      id: 'call_m73_1',
                      type: 'function',
                      function: {
                        name: 'add_or_move_socket',
                        arguments: JSON.stringify({
                          targetSlug: 'goblin_scout',
                          socketName: 'shield_mount',
                          normX: 0.35,
                          normY: 0.55,
                          baseAngleDeg: 0,
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
        });
        return;
      }

      await routeReq.abort();
    });

    await page.route('https://generativelanguage.googleapis.com/**', async (routeReq) => {
      const url = routeReq.request().url();
      observedUrls.push(url);
      const payload = (routeReq.request().postDataJSON() ?? {}) as {
        tools?: unknown[];
      };

      // Distinguish Composer function calling from Sprite image generation
      if (Array.isArray(payload.tools) && payload.tools.length > 0) {
        geminiOtherHits++;
      } else {
        geminiImageHits++;
      }

      await routeReq.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'image/png',
                      data: generatedPngB64,
                    },
                  },
                ],
              },
            },
          ],
        }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1. Add Gemini and Ollama providers in Provider Vault
    await page.getByTestId('nav-provider-vault').click();
    await expect(page.getByTestId('provider-vault-modal')).toBeVisible();

    await page.getByTestId('vault-preset-ollama').click();
    await page.getByTestId('vault-model-input').fill('llama3.2:latest');
    await page.getByTestId('vault-save-provider-btn').click();
    await expect(
      page.locator('[data-testid^="provider-card-"]', { hasText: 'Ollama (Local)' }),
    ).toBeVisible();

    await page.getByTestId('vault-kind-select').selectOption('gemini');
    await page.getByTestId('vault-display-name-input').fill('Gemini Cloud M73');
    await page.getByTestId('vault-api-key-input').fill('AIzaSyM73RoutingTestKey');
    await page.getByTestId('vault-save-provider-btn').click();
    await expect(
      page.locator('[data-testid^="provider-card-"]', { hasText: 'Gemini Cloud M73' }),
    ).toBeVisible();
    await page.getByTestId('close-vault-btn').click();

    // 2. Create project, initial entity + sprite (under offline mock first)
    await page.getByTestId('new-project-name').fill('M73 Routing Matrix');
    await page.getByTestId('create-project-btn').click();
    await page.getByTestId('go-to-studio-btn').click();
    await page.getByTestId('sketch-upload-input').setInputFiles(RAW_SKETCH_FIXTURE);
    await page.getByTestId('variant-count-select').selectOption('1');
    await page.getByTestId('generate-btn').click();
    await expect(page.locator('[data-node-kind="generation"]')).toHaveCount(1);

    await page.getByTestId('nav-entities').click();
    await page.getByTestId('entity-create-btn').click();
    await page.getByTestId('entity-name-input').fill('Goblin Scout');
    await expect(page.getByTestId('entity-slug-input')).toHaveValue('goblin_scout');
    await page.getByTestId('entity-save-btn').click();
    await expect(page.getByTestId('entity-card-goblin_scout')).toBeVisible();

    // 3. Configure per-task routes in Models panel (automatically enables Auto-Route)
    await page.getByTestId('nav-models-btn').click();
    await expect(page.getByTestId('model-providers-panel')).toBeVisible();
    await page.getByTestId('route-select-planning-composer').selectOption('ollama-local');
    await page.getByTestId('route-select-sprite-inpaint').selectOption('gemini-cloud');
    await expect(page.getByTestId('resolved-route-planning-composer')).toContainText('Ollama');
    await expect(page.getByTestId('resolved-route-sprite-inpaint')).toContainText('Gemini');
    await page.getByTestId('close-models-btn').click();

    // 4. Execute Composer turn -> hits ONLY Ollama, zero Gemini calls
    await page.keyboard.press('Control+l');
    await expect(page.getByTestId('asset-composer-rail')).toBeVisible();
    await expect(page.getByTestId('composer-provider-select')).toHaveValue('auto-route');
    await page.getByTestId('composer-prompt-input').fill('@goblin_scout add shield_mount socket');
    await page.getByTestId('composer-submit-btn').click();

    await expect(page.getByTestId('staged-change-card')).toHaveCount(1);
    expect(ollamaChatHits).toBe(1);
    expect(geminiImageHits).toBe(0);
    expect(geminiOtherHits).toBe(0);

    await page.getByTestId('composer-accept-all-btn').click();
    await expect(page.getByTestId('composer-status-notice')).toContainText('Committed 1 change(s)');
    await page.keyboard.press('Control+l');

    // 5. Switch to Sprite Studio and generate -> hits ONLY Gemini, Ollama count unchanged
    await page.getByTestId('nav-sprite-studio').click();
    await expect(page.getByTestId('provider-select')).toHaveValue('auto-route');
    await page.getByTestId('generate-btn').click();
    await expect(page.locator('[data-node-kind="generation"]')).toHaveCount(2);

    expect(geminiImageHits).toBe(1);
    expect(geminiOtherHits).toBe(0);
    expect(ollamaChatHits).toBe(1);

    for (const u of observedUrls) {
      expect(u).not.toContain('?key=');
      expect(u).not.toContain('AIzaSyM73');
    }
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('enforces $0.10 project budget cap after 2 generations and leaves 0 orphan blobs', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    let geminiHits = 0;
    const generatedPngB64 = buildSolidPngBase64(70, 200, 140);

    await page.route('https://generativelanguage.googleapis.com/**', async (routeReq) => {
      geminiHits++;
      await routeReq.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'image/png',
                      data: generatedPngB64,
                    },
                  },
                ],
              },
            },
          ],
        }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1. Add Gemini provider
    await page.getByTestId('nav-provider-vault').click();
    await page.getByTestId('vault-kind-select').selectOption('gemini');
    await page.getByTestId('vault-display-name-input').fill('Gemini Budget Test');
    await page.getByTestId('vault-api-key-input').fill('AIzaSyM73BudgetCapKey');
    await page.getByTestId('vault-save-provider-btn').click();
    await page.getByTestId('close-vault-btn').click();

    // 2. Create project & navigate to Sprite Studio
    await page.getByTestId('new-project-name').fill('M73 Budget Cap E2E');
    await page.getByTestId('create-project-btn').click();
    await page.getByTestId('go-to-studio-btn').click();

    // 3. Configure sprite-inpaint route -> gemini-cloud & set $0.10 budget cap
    await page.getByTestId('nav-models-btn').click();
    await expect(page.getByTestId('cost-ledger-panel')).toBeVisible();
    await page.getByTestId('route-select-sprite-inpaint').selectOption('gemini-cloud');
    await page.getByTestId('budget-cap-input').fill('0.10');
    await page.getByTestId('close-models-btn').click();

    // 4. Upload sketch and run 3 generations (~$0.039 each): 2 succeed, 3rd halts at budget cap
    await page.getByTestId('sketch-upload-input').setInputFiles(RAW_SKETCH_FIXTURE);
    await page.getByTestId('variant-count-select').selectOption('1');

    await page.getByTestId('generate-btn').click();
    await expect(page.locator('[data-node-kind="generation"]')).toHaveCount(1);
    expect(geminiHits).toBe(1);

    await page.getByTestId('generate-btn').click();
    await expect(page.locator('[data-node-kind="generation"]')).toHaveCount(2);
    expect(geminiHits).toBe(2);

    // 3rd attempt: 0.078 + 0.039 = 0.117 > 0.10 -> halted before fetch
    await page.getByTestId('generate-btn').click();
    await expect(page.getByTestId('budget-cap-banner')).toBeVisible();
    await expect(page.getByTestId('budget-cap-banner')).toContainText('Budget cap reached');
    expect(geminiHits).toBe(2);
    await expect(page.locator('[data-node-kind="generation"]')).toHaveCount(2);

    // 5. Verify ledger UI shows recorded spend & count
    await page.getByTestId('nav-models-btn').click();
    await expect(page.getByTestId('cost-ledger-total')).toContainText('$0.078 / $0.10');
    await page.getByTestId('close-models-btn').click();

    // 6. Verify 0 orphan blobs in IndexedDB
    const orphanCount = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolveDb, rejectDb) => {
        const req = indexedDB.open('nibgrid-db');
        req.onsuccess = () => resolveDb(req.result);
        req.onerror = () => rejectDb(req.error);
      });
      const tx = db.transaction(['blobs', 'spriteNodes', 'projects'], 'readonly');
      const readAll = <T>(storeName: string) =>
        new Promise<T[]>((res, rej) => {
          const r = tx.objectStore(storeName).getAll();
          r.onsuccess = () => res(r.result as T[]);
          r.onerror = () => rej(r.error);
        });
      const [blobs, nodes, projects] = await Promise.all([
        readAll<{ id: string }>('blobs'),
        readAll<{ imageBlobId?: string; processedBlobId?: string; maskBlobId?: string }>(
          'spriteNodes',
        ),
        readAll<{ artBible?: { goldenReferenceBlobIds?: string[] } }>('projects'),
      ]);
      db.close();
      const referenced = new Set<string>();
      for (const n of nodes) {
        if (n.imageBlobId) referenced.add(n.imageBlobId);
        if (n.processedBlobId) referenced.add(n.processedBlobId);
        if (n.maskBlobId) referenced.add(n.maskBlobId);
      }
      for (const p of projects) {
        for (const bid of p.artBible?.goldenReferenceBlobIds ?? []) {
          referenced.add(bid);
        }
      }
      return blobs.filter((b) => !referenced.has(b.id)).length;
    });

    expect(orphanCount).toBe(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
