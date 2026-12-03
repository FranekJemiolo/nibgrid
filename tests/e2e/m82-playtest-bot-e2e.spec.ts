import { expect, test } from '@playwright/test';

test.describe('M82: Playtest Bot Heatmap Overlay & Chasm Auto-Fix E2E', () => {
  test('carves chasm, imports failing playtest_report.json, visualizes heatmap + banner, and auto-fixes gap into OneWayPlatforms', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    // 1. Seed Crimson Whisker Demo
    await page.getByTestId('hub-load-demo-btn').click();
    await expect(page.getByTestId('director-studio-view')).toBeVisible({ timeout: 30_000 });

    // 2. Navigate to Sprite Studio -> Inspector -> Room Builder
    await page.getByTestId('workspace-tab-cast-world').click();
    const postprocessBtn = page.getByTestId('open-postprocess-btn');
    if (!(await postprocessBtn.isVisible().catch(() => false))) {
      await page.locator('[data-node-kind]').first().click();
    }
    await expect(postprocessBtn).toBeVisible({ timeout: 10_000 });
    await postprocessBtn.click();

    await expect(page.getByTestId('postprocess-inspector')).toBeVisible();
    await page.getByTestId('inspector-asset-class-select').selectOption('tile');
    await page.getByTestId('inspector-tab-room').click();
    await expect(page.getByTestId('room-workshop-panel')).toBeVisible();

    await expect(page.getByTestId('room-saved-select')).not.toHaveValue('');
    const activeRoomId = await page.getByTestId('room-saved-select').inputValue();
    const activeRoomSlug = await page.evaluate(async (roomId) => {
      return await new Promise<string>((resolve, reject) => {
        const req = indexedDB.open('nibgrid-db');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('rooms', 'readonly');
          const getReq = tx.objectStore('rooms').get(roomId);
          getReq.onerror = () => reject(getReq.error);
          getReq.onsuccess = () => {
            const rec = getReq.result as { slug?: string } | undefined;
            db.close();
            resolve(rec?.slug ?? 'airlock_docking_bay');
          };
        };
      });
    }, activeRoomId);

    // 3. Carve a 6-tile chasm across floor row 13 using the Erase tool
    const statsBefore = await page.getByTestId('room-stats-bar').innerText();
    const solidBeforeMatch = /(\d+)\s+solid/.exec(statsBefore);
    expect(solidBeforeMatch).not.toBeNull();
    const solidBefore = Number(solidBeforeMatch![1]);

    const canvas = page.getByTestId('room-editor-canvas');
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    await page.getByTestId('room-tool-erase').click();
    for (let cx = 8; cx <= 13; cx++) {
      await canvas.click({
        position: {
          x: ((cx + 0.5) / 24) * box!.width,
          y: ((13 + 0.5) / 14) * box!.height,
        },
      });
    }
    await expect(page.getByTestId('room-stats-bar')).toContainText(`${solidBefore - 6} solid`);

    // 4. Import failing playtest_report.json with stuckCoords & heatmap
    const failingReport = {
      ok: false,
      engineVersion: '4.3',
      scriptsVerified: 14,
      roomsChecked: 3,
      entitiesChecked: 3,
      rooms_total: 3,
      rooms_completed: 2,
      saveLoadVerified: true,
      abilitiesVerified: true,
      musicVerified: true,
      cutsceneVerified: true,
      inventoryVerified: true,
      audio_events: ['footstep_sfx', 'jump_sfx'],
      roomRuns: [
        {
          roomSlug: activeRoomSlug,
          completed: false,
          unbeatable: true,
          usedAiFallback: true,
          timeSec: 4.5,
          deaths: 2,
          stuckCoords: [{ cellX: 7, cellY: 12, reason: 'Unreachable chasm lip' }],
          heatmap: [
            { cellX: 6, cellY: 12, visits: 20, deaths: 0, stuckCount: 0 },
            { cellX: 7, cellY: 12, visits: 45, deaths: 2, stuckCount: 3 },
          ],
          failureScreenshotResPath: `res://autotest_fail_${activeRoomSlug}.png`,
        },
      ],
      runtimeErrors: [],
      stuckEvents: [`Room ${activeRoomSlug} unbeatable at (7, 12)`],
      warnings: [],
    };

    await page.getByTestId('room-import-playtest-input').setInputFiles({
      name: 'playtest_report.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(failingReport, null, 2), 'utf-8'),
    });

    // 5. Verify heatmap overlay + unbeatable gap banner appear
    await expect(page.getByTestId('room-heatmap-overlay')).toBeVisible();
    await expect(page.getByTestId('room-heatmap-cell')).toHaveCount(2);
    await expect(page.getByTestId('room-heatmap-banner')).toBeVisible();
    await expect(page.getByTestId('room-heatmap-banner')).toContainText('(7, 12)');
    await expect(page.getByTestId('room-heatmap-fix-btn')).toBeVisible();

    // 6. Auto-fix bridge gap & verify OneWayPlatforms + AutoBridge1 in exported .tscn preview
    await page.getByTestId('room-heatmap-fix-btn').click();
    await expect(page.getByTestId('room-heatmap-fix-status')).toContainText(
      /Inserted [1-9]\d* bridge platform\(s\)/,
    );
    await expect(page.getByTestId('room-heatmap-banner')).toHaveCount(0);
    await expect(page.getByTestId('room-tscn-preview')).toContainText('OneWayPlatforms');
    await expect(page.getByTestId('room-tscn-preview')).toContainText('AutoBridge1');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
