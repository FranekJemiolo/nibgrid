import { expect, test } from '@playwright/test';

test.describe('M90: Multi-Biome 6-Room Campaign Expansion & Loot Table E2E', () => {
  test('expands a 3-biome 6-room reachable campaign from World Map and passes softlock audit', async ({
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

    // 1. Create a fresh project and open World Map
    await page.getByTestId('new-project-name').fill('M90 Flooded Citadel');
    await page.getByTestId('create-project-btn').click();
    await page.getByTestId('nav-world-map').click();
    await expect(page.getByTestId('world-map-panel')).toBeVisible();

    // 2. Click "Expand 3-Biome Campaign (6 Rooms)"
    await page.getByTestId('expand-multibiome-btn').click();
    await expect(page.getByTestId('biome-campaign-summary')).toContainText('3 biomes');
    await expect(page.getByTestId('biome-campaign-summary')).toContainText('6 reachable rooms');
    await expect(page.getByTestId('biome-campaign-summary')).toContainText('rain/spores/embers');
    await expect(page.getByTestId('biome-campaign-summary')).toContainText('loot_table.json');

    // 3. Confirm all 6 interconnected rooms appear and Softlock Audit passes cleanly
    await expect(page.locator('[data-testid^="world-room-node-"]')).toHaveCount(6);
    await expect(page.getByTestId('world-audit-status')).toHaveText('OK');
    await page.getByTestId('world-run-audit-btn').click();
    await expect(page.getByTestId('world-audit-status')).toHaveText('OK');
    await expect(page.getByTestId('world-status-notice')).toContainText('6/6 rooms reachable');

    // 4. Confirm Ship to Godot shows 0 broken res:// refs
    await page.getByTestId('workspace-tab-ship-godot').click();
    await expect(page.getByTestId('ship-graph-integrity-badge')).toContainText(
      '0 broken res:// refs',
    );

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
