import { expect, test } from '@playwright/test';

test.describe('M65–M70: Pluggable 10-Task ModelRouter, GDD-as-Code, Playtest Triage & Storefront Kit E2E', () => {
  test('renders 10-task router matrix, edits GDD-as-Code in Director Studio, audits jump reachability & exports Storefront Kit', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1. Open Models drawer & verify all 6 new M65 task routing slots
    await page.getByTestId('nav-models-btn').click();
    await expect(page.getByTestId('task-routing-table')).toBeVisible();
    await expect(page.getByTestId('route-select-game-design-architect')).toBeVisible();
    await expect(page.getByTestId('route-select-mechanics-coder')).toBeVisible();
    await expect(page.getByTestId('route-select-level-architect')).toBeVisible();
    await expect(page.getByTestId('route-select-narrative-writer')).toBeVisible();
    await expect(page.getByTestId('route-select-music-composer')).toBeVisible();
    await expect(page.getByTestId('route-select-playtest-agent')).toBeVisible();
    await page.getByTestId('close-models-btn').click();

    // 2. Load 1-Click Crimson Whisker Demo & inspect GDD-as-Code panel in Director Studio
    await page.getByTestId('hub-load-demo-btn').click();
    await expect(page.getByTestId('director-studio-view')).toBeVisible({ timeout: 30000 });
    await expect(page.getByTestId('director-gdd-panel')).toBeVisible();
    await expect(page.getByTestId('director-gdd-panel')).toContainText('Overseer Mech-9');
    await expect(page.getByTestId('gdd-ability-toggle-plasma_dash')).toBeVisible();
    await page.getByTestId('director-generate-gdd-btn').click();
    await expect(page.getByTestId('director-gdd-panel')).toContainText('Coherent');

    // 3. Navigate to Ship to Godot -> run In-Browser Playtest & Reachability Audit
    await page.getByTestId('workspace-tab-ship-godot').click();
    await expect(page.getByTestId('ship-autotest-panel')).toBeVisible();
    await page.getByTestId('ship-run-autotest-btn').click();
    await expect(page.getByTestId('ship-triage-results')).toContainText(
      'Jump-Arc Reachability & Scene Graph Verified',
    );

    // 4. Import sample playtest_report.json
    await page.getByTestId('ship-import-playtest-input').setInputFiles({
      name: 'playtest_report.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          ok: true,
          engineVersion: '4.3-stable',
          scriptsVerified: 16,
          roomsChecked: 3,
          entitiesChecked: 6,
          saveLoadVerified: true,
          abilitiesVerified: true,
          musicVerified: true,
          cutsceneVerified: true,
          inventoryVerified: true,
          runtimeErrors: [],
          stuckEvents: [],
          warnings: [],
        }),
      ),
    });
    await expect(page.getByTestId('ship-triage-results')).toContainText('Headless Bot Verified');

    // 5. Export Storefront Capsule Kit (.zip)
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('ship-storefront-kit-btn').click();
    const dl = await downloadPromise;
    expect(dl.suggestedFilename()).toContain('storefront_kit.zip');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
