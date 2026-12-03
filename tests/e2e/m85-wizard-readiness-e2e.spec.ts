import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { unzipSync } from 'fflate';

const SPECIALIST_TABS = [
  'normal',
  'puppet',
  'pose',
  'sockets',
  'vfx-baker',
  'tile-slice',
  'autotile',
  'parallax',
  'world-map',
  'data-foundry',
  'dialogue-l10n',
  'bmfont',
  'uikit',
  'palette-lut',
  'collider',
  'sandbox',
  'shader',
  'turnaround',
] as const;

test.describe('M85: Guided Game Wizard, Game Readiness Score & Creator/Pro Workshop Hiding E2E', () => {
  test('reaches a downloaded playable GameKit ZIP from empty IndexedDB in <= 15 clicks and persists Game Readiness across reload', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.addInitScript(() => {
      const w = window as unknown as { __m85ClickCount?: number };
      w.__m85ClickCount = 0;
      document.addEventListener(
        'click',
        () => {
          w.__m85ClickCount = (w.__m85ClickCount ?? 0) + 1;
        },
        true,
      );
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // Empty IndexedDB first-run state offers Guided Game Wizard launch
    await expect(page.getByTestId('empty-projects-state')).toBeVisible();
    await page.getByTestId('hub-empty-guided-wizard-btn').click();
    await expect(page.getByTestId('guided-game-wizard')).toBeVisible();

    // 1. Pitch
    await expect(page.getByTestId('wizard-panel-pitch')).toBeVisible();
    await page.getByTestId('wizard-next-btn').click();

    // 2. Style
    await expect(page.getByTestId('wizard-panel-style')).toBeVisible();
    await page.getByTestId('wizard-style-crisp-16bit').click();
    await page.getByTestId('wizard-next-btn').click();

    // 3. Hero & 7 Clips
    await expect(page.getByTestId('wizard-panel-hero')).toBeVisible();
    await page.getByTestId('wizard-generate-hero-btn').click();
    await expect(page.getByTestId('wizard-hero-ready')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('wizard-next-btn').click();

    // 4. World & Asset Fill
    await expect(page.getByTestId('wizard-panel-world')).toBeVisible();
    await page.getByTestId('wizard-build-world-btn').click();
    await expect(page.getByTestId('wizard-world-ready')).toContainText('100%', {
      timeout: 20_000,
    });
    await page.getByTestId('wizard-next-btn').click();

    // 5. Playtest Reachability & res:// Integrity
    await expect(page.getByTestId('wizard-panel-playtest')).toBeVisible();
    await page.getByTestId('wizard-run-playtest-btn').click();
    await expect(page.getByTestId('wizard-playtest-ready')).toContainText('0 broken res:// refs', {
      timeout: 20_000,
    });
    await page.getByTestId('wizard-next-btn').click();

    // 6. Ship & Download Playable GameKit ZIP
    await expect(page.getByTestId('wizard-panel-ship')).toBeVisible();
    await expect(page.getByTestId('game-readiness-score')).toHaveText('85%');

    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('wizard-download-zip-btn').click();
    const download = await downloadPromise;
    await expect(page.getByTestId('wizard-ship-status')).toContainText('playable Godot 4 GameKit');

    const totalClicks = await page.evaluate(
      () => (window as unknown as { __m85ClickCount?: number }).__m85ClickCount ?? 999,
    );
    expect(totalClicks).toBeLessThanOrEqual(15);

    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const zipBytes = new Uint8Array(await readFile(downloadPath!));
    const unzipped = unzipSync(zipBytes);
    expect(Object.keys(unzipped)).toContain('project.godot');
    expect(Object.keys(unzipped)).toContain('main.tscn');

    // Persists Game Readiness score across reload
    await page.getByTestId('wizard-open-ship-btn').click();
    await expect(page.getByTestId('header-readiness-badge')).toContainText('Readiness: 85%');
    await page.reload();
    await expect(page.getByTestId('header-readiness-badge')).toContainText('Readiness: 85%');
    await expect(page.getByTestId('game-readiness-score')).toHaveText('85%');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('hides >= 15 specialist workshops in Creator Mode while contextual Fix-It links open every single one', async ({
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

    // Load Crimson Whisker demo (defaults to Creator Mode)
    await page.getByTestId('hub-load-demo-btn').click();
    await expect(page.getByTestId('director-studio-view')).toBeVisible({ timeout: 30_000 });

    // Open Sprite Studio -> Post-Process Inspector in Creator Mode
    await page.getByTestId('workspace-tab-cast-world').click();
    const postprocessBtn = page.getByTestId('open-postprocess-btn');
    if (!(await postprocessBtn.isVisible().catch(() => false))) {
      await page.locator('[data-node-kind]').first().click();
    }
    await expect(postprocessBtn).toBeVisible();
    await postprocessBtn.click();
    await expect(page.getByTestId('postprocess-inspector')).toBeVisible();
    await expect(page.getByTestId('postprocess-inspector')).toHaveAttribute(
      'data-ux-mode',
      'creator',
    );

    // Assert Creator Mode hides all 18 specialist workshops (>= 15) and overflow menu
    expect(SPECIALIST_TABS.length).toBeGreaterThanOrEqual(15);
    await expect(page.getByTestId('creator-hidden-workshops-badge')).toContainText(
      `${SPECIALIST_TABS.length} specialist workshops hidden in Creator Mode`,
    );
    await expect(page.getByTestId('inspector-more-tools-btn')).toBeHidden();
    for (const tab of SPECIALIST_TABS) {
      await expect(page.getByTestId(`inspector-tab-${tab}`)).toHaveCount(0);
    }

    // Navigate to Ship to Godot -> Contextual Inspector Fix-It Workshop Links open every hidden workshop
    await page.getByTestId('workspace-tab-ship-godot').click();
    await expect(page.getByTestId('contextual-fixit-workshops')).toBeVisible();
    await expect(page.locator('[data-testid^="fixit-workshop-link-"]')).toHaveCount(
      SPECIALIST_TABS.length,
    );

    for (const tab of SPECIALIST_TABS) {
      await page.getByTestId(`fixit-workshop-link-${tab}`).click();
      await expect(page.getByTestId('postprocess-inspector')).toHaveAttribute(
        'data-active-inspector-tab',
        tab,
      );
      await expect(page.getByTestId('postprocess-inspector')).toHaveAttribute(
        'data-ux-mode',
        'creator',
      );
      await expect(page.getByTestId('creator-deeplink-workshop-banner')).toBeVisible();
      await page.getByTestId('workspace-tab-ship-godot').click();
    }

    // Switching to Pro Mode restores the full 21-tab inspector bar
    await page.getByTestId('fixit-workshop-link-shader').click();
    await page.getByTestId('ux-mode-pro').click();
    await expect(page.getByTestId('postprocess-inspector')).toHaveAttribute('data-ux-mode', 'pro');
    await expect(page.getByTestId('inspector-more-tools-btn')).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
