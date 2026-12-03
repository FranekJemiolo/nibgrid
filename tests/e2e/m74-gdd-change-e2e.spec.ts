import { expect, test } from '@playwright/test';

test.describe('M74: Diff-Based GDD Change Requests & Selective GameKit Regeneration E2E', () => {
  test('generates GDD + full GameKit, previews boss change diff, accepts it, and regenerates with 0 broken res:// refs', async ({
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

    // 1. Create project & navigate to Director Studio
    await page.getByTestId('new-project-name').fill('M74 Worm Boss Game');
    await page.getByTestId('create-project-btn').click();
    await expect(page.getByTestId('workspace-tab-style-vision')).toBeVisible();
    await page.getByTestId('workspace-tab-style-vision').click();
    await expect(page.getByTestId('director-studio-view')).toBeVisible();

    // 2. Draft initial GDD Spec (3 phases) & execute full Director DAG build
    await page.getByTestId('director-generate-gdd-btn').click();
    await expect(page.getByTestId('gdd-boss-summary')).toContainText('3 phases');
    await expect(page.getByTestId('gdd-mode-badge')).toContainText('$0 Deterministic');

    await page.getByTestId('director-start-btn').click();
    await expect(page.getByTestId('director-anchor-gate')).toBeVisible();
    await page.getByTestId('director-approve-build-btn').click();

    await expect(page.getByTestId('director-completion-bar')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('director-integrity-badge')).toContainText(
      '0 broken res:// refs',
    );
    await expect(page.getByTestId('director-node-boss_encounter')).toContainText('done');

    // 3. Submit a diff-based Change Request: giant worm with 2 phases
    await page
      .getByTestId('gdd-change-request-input')
      .fill('make the boss a giant worm with 2 phases');
    await page.getByTestId('gdd-change-request-submit-btn').click();

    await expect(page.getByTestId('gdd-change-diff-panel')).toBeVisible();
    await expect(page.getByTestId('gdd-diff-affected-nodes')).toContainText('boss-encounter');
    await expect(page.getByTestId('gdd-diff-affected-nodes')).toContainText('gamekit-bundle');

    const diffTexts = await page.getByTestId('gdd-diff-entry').allTextContents();
    expect(diffTexts.length).toBeGreaterThanOrEqual(2);
    expect(diffTexts.every((line) => line.includes('boss.'))).toBe(true);

    // 4. Accept Change Request -> selectively re-runs boss & GameKit with 0 broken res:// refs
    await page.getByTestId('gdd-change-accept-btn').click();

    await expect(page.getByTestId('gdd-change-diff-panel')).toBeHidden();
    await expect(page.getByTestId('gdd-boss-summary')).toContainText('Giant Worm');
    await expect(page.getByTestId('gdd-boss-summary')).toContainText('2 phases');
    await expect(page.getByTestId('director-completion-bar')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('director-integrity-badge')).toContainText(
      '0 broken res:// refs',
    );
    await expect(page.getByTestId('director-node-boss_encounter')).toContainText('done');
    await expect(page.getByTestId('director-node-gamekit_bundle')).toContainText('done');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
