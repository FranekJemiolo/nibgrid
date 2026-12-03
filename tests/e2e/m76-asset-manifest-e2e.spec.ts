import { expect, test } from '@playwright/test';

test.describe('M76: Asset Needs Manifest & Batch Fill Coverage E2E', () => {
  test('fresh Director project starts < 100% coverage, fills all missing assets via Generate missing, and validates 0 placeholder_* and 0 broken res:// refs', async ({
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

    // 1. Create fresh project and navigate to Director Studio
    await page.getByTestId('new-project-name').fill('M76 Manifest Coverage Game');
    await page.getByTestId('create-project-btn').click();
    await expect(page.getByTestId('workspace-tab-style-vision')).toBeVisible();
    await page.getByTestId('workspace-tab-style-vision').click();
    await expect(page.getByTestId('director-studio-view')).toBeVisible();

    // 2. Generate GDD Spec (fresh project has missing sprites, tiles, parallax, UI, audio & fonts)
    await page.getByTestId('director-generate-gdd-btn').click();
    await expect(page.getByTestId('asset-manifest-panel')).toBeVisible();

    const coverageEl = page.getByTestId('asset-manifest-coverage');
    await expect(coverageEl).toBeVisible();
    const initialCoverageText = await coverageEl.innerText();
    expect(initialCoverageText).not.toContain('(100%)');
    expect(initialCoverageText).toMatch(/^0\/\d+ assets ready/);

    await expect(page.getByTestId('asset-manifest-cost-estimate')).toContainText(
      'Est. batch fill:',
    );
    const placeholderBadge = page.getByTestId('asset-manifest-placeholder-status');
    await expect(placeholderBadge).not.toContainText(/^0 placeholder_\* refs/);

    // 3. Click "Generate missing" with Offline Mock provider -> reaches 100% coverage
    await page.getByTestId('asset-manifest-generate-missing-btn').click();

    await expect(coverageEl).toContainText('(100%)', { timeout: 25_000 });
    await expect(placeholderBadge).toContainText('0 placeholder_* refs · 0 broken res:// refs');
    await expect(page.getByTestId('asset-manifest-generate-missing-btn')).toBeDisabled();

    // 4. Verify Ship to Godot Integrity Badge reports 0 broken & 0 placeholder refs
    await page.getByTestId('workspace-tab-ship-godot').click();
    await expect(page.getByTestId('ship-graph-integrity-badge')).toContainText(
      '0 broken res:// refs · 0 placeholder_*',
    );

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
