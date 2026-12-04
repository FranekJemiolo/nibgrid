import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const RAW_SKETCH_FIXTURE = resolve(process.cwd(), 'tests/e2e/fixtures/raw-sketch.png');

test.describe('M89: Style Health Dashboard, Batch Auto-Fixes & Preset Pack Library', () => {
  test('displays 5 versioned preset packs, applies preset via #share=, and runs Style Health auto-fix in Audit Matrix', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => window.localStorage.setItem('nibgrid.uxMode', 'pro'));
    await page.goto('/');

    // 1. Create a project and generate a sprite so Style Health has live project sprites to inspect
    await page.getByTestId('new-project-name').fill('M89 Style Health Project');
    await page.getByTestId('create-project-btn').click();
    await page.getByTestId('go-to-studio-btn').click();
    await page.getByTestId('sketch-upload-input').setInputFiles(RAW_SKETCH_FIXTURE);
    await page.getByTestId('variant-count-select').selectOption('1');
    await page.getByTestId('generate-btn').click();
    await expect(page.locator('[data-node-kind="generation"]')).toHaveCount(1);

    // 2. Open Asset Vault -> Pack Feeds -> verify 5 versioned preset packs exist
    await page.getByTestId('nav-asset-vault').click();
    await expect(page.getByTestId('vault-browser-view')).toBeVisible();
    await page.getByTestId('vault-tab-feeds').click();
    await expect(page.getByTestId('pack-feed-browser')).toBeVisible();

    const presetIds = [
      'preset-16bit-metroidvania',
      'preset-cozy-pastel-farm',
      'preset-1bit-dungeon',
      'preset-neon-cyber-shmup',
      'preset-hd-storybook-platformer',
    ];
    for (const id of presetIds) {
      await expect(page.getByTestId(`pack-card-${id}`)).toBeVisible();
      await expect(page.getByTestId(`pack-version-${id}`)).toHaveText('v1.0.0');
    }

    // 3. Apply a preset via its #share= link directly from Pack Feed
    await page.getByTestId('pack-share-btn-preset-cozy-pastel-farm').click();
    await expect(page.getByTestId('share-incoming-panel')).toBeVisible();
    await expect(page.getByTestId('share-incoming-panel')).toContainText('Cozy Pastel Farm');
    await page.getByTestId('share-import-project-btn').click();

    // Also verify direct ZIP pack import works cleanly
    await page.getByTestId('nav-asset-vault').click();
    await page.getByTestId('vault-tab-feeds').click();
    await page.getByTestId('pack-import-btn-preset-1bit-dungeon').click();
    await expect(page.getByTestId('pack-import-notice')).toContainText('1-Bit Dungeon');

    // 4. Open Audit Matrix and verify Style Health Dashboard + batch Palette Snap auto-fix
    await page.getByTestId('nav-audit-matrix').click();
    await expect(page.getByTestId('audit-matrix-view')).toBeVisible();
    await expect(page.getByTestId('style-health-dashboard')).toBeVisible();
    await expect(page.getByTestId('style-health-score')).toBeVisible();
    await expect(page.getByTestId('style-metric-palette')).toBeVisible();
    await expect(page.getByTestId('style-metric-outline')).toBeVisible();
    await expect(page.getByTestId('style-metric-lighting')).toBeVisible();
    await expect(page.getByTestId('style-metric-grid')).toBeVisible();

    await page.getByTestId('style-fix-palette-snap').click();
    await expect(page.getByTestId('style-health-fix-notice')).toContainText('Palette Snap');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
