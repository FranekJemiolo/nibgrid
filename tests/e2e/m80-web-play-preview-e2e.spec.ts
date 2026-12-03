import { expect, test } from '@playwright/test';
import { computeRgbaFrameDiff, computeRgbaFrameVariance } from '../../src/export/godotWebExport';
import { decodePngBytesToRgba } from '../../src/processing/png';

const MOCK_SINGLE_THREAD_WEB_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Crimson Whisker Web</title></head>
<body style="margin:0;background:#090d16;overflow:hidden;">
<canvas id="canvas" width="320" height="180" tabindex="0" style="width:100vw;height:100vh;display:block;"></canvas>
<script>
  const canvas = document.getElementById('canvas');
  const ctx = canvas.getContext('2d');
  let playerX = 40;
  function draw() {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#334155';
    ctx.fillRect(0, 144, canvas.width, 36);
    ctx.fillStyle = '#f5b82e';
    ctx.fillRect(20, 16, 200, 10);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(playerX, 112, 32, 32);
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') {
      playerX = Math.min(260, playerX + 48);
      draw();
    }
  });
  draw();
</script>
</body>
</html>`;

test.describe('M80: In-Studio Single-Threaded Web Play Preview E2E', () => {
  test('launches single-threaded Web preview inside "Play here" iframe without COEP/SharedArrayBuffer and responds to arrow input', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('http://127.0.0.1:41799/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: MOCK_SINGLE_THREAD_WEB_HTML,
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    const mainResp = await page.goto('/');
    expect(mainResp?.headers()['cross-origin-embedder-policy']).toBeUndefined();
    expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(false);

    // 1. Load Crimson Whisker Demo and open Ship to Godot
    await page.getByTestId('hub-load-demo-btn').click();
    await expect(page.getByTestId('workspace-tab-ship-godot')).toBeVisible({ timeout: 25_000 });
    await page.getByTestId('workspace-tab-ship-godot').click();
    await expect(page.getByTestId('web-play-preview-panel')).toBeVisible();

    // 2. Reject invalid javascript: URL scheme cleanly
    await page.getByTestId('web-play-url-input').fill('javascript:alert(1)');
    await page.getByTestId('web-play-launch-btn').click();
    await expect(page.getByTestId('web-play-error')).toBeVisible();

    // 3. Launch single-threaded Web preview inside iframe
    await page.getByTestId('web-play-url-input').fill('http://127.0.0.1:41799/index.html');
    await page.getByTestId('web-play-launch-btn').click();
    const iframeEl = page.getByTestId('web-play-iframe');
    await expect(iframeEl).toBeVisible();
    await iframeEl.scrollIntoViewIfNeeded();

    const previewFrame = page.frameLocator('[data-testid="web-play-iframe"]');
    const canvas = previewFrame.locator('#canvas');
    await expect(canvas).toBeVisible({ timeout: 10_000 });
    expect(await canvas.evaluate(() => window.crossOriginIsolated)).toBe(false);

    // 4. Verify initial frame is non-blank
    const beforePng = await iframeEl.screenshot();
    const beforeRgba = await decodePngBytesToRgba(new Uint8Array(beforePng));
    expect(computeRgbaFrameVariance(beforeRgba.rgba)).toBeGreaterThan(15);

    // 5. Focus canvas inside iframe and send ArrowRight -> frame changes visibly
    await canvas.click({ force: true });
    await page.keyboard.press('ArrowRight');
    const afterPng = await iframeEl.screenshot();
    const afterRgba = await decodePngBytesToRgba(new Uint8Array(afterPng));
    const diff = computeRgbaFrameDiff(beforeRgba.rgba, afterRgba.rgba);
    expect(diff.changedRatio).toBeGreaterThan(0.005);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
