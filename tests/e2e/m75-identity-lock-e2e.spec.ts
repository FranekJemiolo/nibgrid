import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { encodeRgbaToPngBytes, uint8ToBase64 } from '../../src/processing/png';

const RAW_SKETCH_FIXTURE = resolve(process.cwd(), 'tests/e2e/fixtures/raw-sketch.png');

function buildSolidBlockPngBase64(w: number, h: number, r: number, g: number, b: number): string {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = 255;
  }
  return uint8ToBase64(encodeRgbaToPngBytes(rgba, w, h));
}

test.describe('M75: Hero Sheet Identity Lock, Auto-Reroll & DAG Flagging E2E', () => {
  test('attaches Hero Sheet refs, rejects off-model attempt 1, auto-rerolls attempt 2, and flags DAG nodes', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const offModelPngB64 = buildSolidBlockPngBase64(128, 128, 0, 255, 45);
    let onModelFrontPngB64 = '';
    let geminiHits = 0;
    const observedInlineCounts: number[] = [];
    const observedPromptTexts: string[] = [];
    const observedContainsHeroFront: boolean[] = [];
    const observedUrls: string[] = [];

    await page.route('https://generativelanguage.googleapis.com/**', async (routeReq) => {
      geminiHits++;
      observedUrls.push(routeReq.request().url());
      const body = (routeReq.request().postDataJSON() ?? {}) as {
        contents?: Array<{ parts?: Array<{ text?: string; inlineData?: { data?: string } }> }>;
      };
      const parts = body.contents?.[0]?.parts ?? [];
      observedPromptTexts.push(parts[0]?.text ?? '');
      const inlineDatas = parts
        .map((p) => p.inlineData?.data)
        .filter((d): d is string => Boolean(d));
      observedInlineCounts.push(inlineDatas.length);
      observedContainsHeroFront.push(
        Boolean(onModelFrontPngB64 && inlineDatas.includes(onModelFrontPngB64)),
      );

      // Attempt 1 returns off-model neon-green block; Attempt 2 returns exact locked Hero Sheet image
      const chosenB64 = geminiHits === 1 ? offModelPngB64 : onModelFrontPngB64;

      await routeReq.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ inlineData: { mimeType: 'image/png', data: chosenB64 } }],
              },
            },
          ],
        }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1. Add Gemini provider in Provider Vault
    await page.getByTestId('nav-provider-vault').click();
    await page.getByTestId('vault-kind-select').selectOption('gemini');
    await page.getByTestId('vault-display-name-input').fill('Gemini M75 Identity');
    await page.getByTestId('vault-api-key-input').fill('AIzaSyM75IdentityTestKey');
    await page.getByTestId('vault-save-provider-btn').click();
    await page.getByTestId('close-vault-btn').click();

    // 2. Create project, upload sketch, generate base hero sprite via Offline Mock
    await page.getByTestId('new-project-name').fill('M75 Hero Lock E2E');
    await page.getByTestId('create-project-btn').click();
    await page.getByTestId('go-to-studio-btn').click();
    await page.getByTestId('sketch-upload-input').setInputFiles(RAW_SKETCH_FIXTURE);
    await page.getByTestId('variant-count-select').selectOption('1');
    await page.getByTestId('generate-btn').click();
    await expect(page.locator('[data-node-kind="generation"]')).toHaveCount(1);

    // 3. Lock active sprite as Hero Sheet (creates front/side/back turnaround + palette + silhouette + embedding)
    await expect(page.getByTestId('hero-sheet-lock-panel')).toBeVisible();
    await page.getByTestId('lock-hero-sheet-btn').click();
    await expect(page.getByTestId('hero-sheet-locked-badge')).toBeVisible();
    await expect(page.getByTestId('hero-sheet-locked-badge')).toContainText('3 views');

    // Read the locked Hero Sheet front blob bytes so Attempt 2 can return the on-model PNG
    onModelFrontPngB64 = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const req = indexedDB.open('nibgrid-db');
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
      const tx = db.transaction(['heroSheets', 'blobs'], 'readonly');
      const sheets = await new Promise<Array<{ turnaround: { frontBlobId: string } }>>(
        (res, rej) => {
          const r = tx.objectStore('heroSheets').getAll();
          r.onsuccess = () => res(r.result as Array<{ turnaround: { frontBlobId: string } }>);
          r.onerror = () => rej(r.error);
        },
      );
      const blobId = sheets[0]!.turnaround.frontBlobId;
      const blobRec = await new Promise<{ bytes: Blob }>((res, rej) => {
        const r = tx.objectStore('blobs').get(blobId);
        r.onsuccess = () => res(r.result as { bytes: Blob });
        r.onerror = () => rej(r.error);
      });
      db.close();
      const bytes = new Uint8Array(await blobRec.bytes.arrayBuffer());
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      return btoa(bin);
    });
    expect(onModelFrontPngB64.length).toBeGreaterThan(20);

    // 4. Switch to Gemini provider and generate: attempt 1 rejected -> auto-rerolls -> attempt 2 accepted
    const gemOptVal = await page
      .getByTestId('provider-select')
      .locator('option', { hasText: 'Gemini M75 Identity' })
      .getAttribute('value');
    expect(gemOptVal).toBeTruthy();
    await page.getByTestId('provider-select').selectOption(gemOptVal!);

    await page.getByTestId('generate-btn').click();

    // Base hero generation (1) + rejected attempt 1 (1) + accepted attempt 2 (1) = 3 generation nodes
    await expect(page.locator('[data-node-kind="generation"]')).toHaveCount(3, {
      timeout: 15_000,
    });
    expect(geminiHits).toBe(2);
    expect(observedInlineCounts[0]).toBeGreaterThanOrEqual(4);
    expect(observedInlineCounts[1]).toBeGreaterThanOrEqual(4);
    expect(observedContainsHeroFront).toEqual([true, true]);
    expect(observedPromptTexts[0]).toContain('HERO IDENTITY LOCK');

    const rejectedNodes = page.locator('[data-consistency-status="rejected"]');
    const passedNodes = page.locator('[data-consistency-status="passed"]');
    await expect(rejectedNodes).toHaveCount(1);
    await expect(passedNodes).toHaveCount(1);
    await expect(rejectedNodes.first()).toContainText('Rejected');
    await expect(passedNodes.first()).toContainText('On-Model');

    for (const u of observedUrls) {
      expect(u).not.toContain('?key=');
    }
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
