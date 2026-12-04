import { expect, test } from '@playwright/test';

test.describe('M91: NPC Quest Chains & Boss Telegraph Patterns E2E', () => {
  test('renders quest chains & boss telegraphs in Dialogue Studio and syncs cleanly', async ({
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

    await page.getByTestId('new-project-name').fill('M91 Quests & Bosses');
    await page.getByTestId('create-project-btn').click();
    await page.getByTestId('nav-dialogue-l10n').click();

    await expect(page.getByTestId('quest-telegraph-panel')).toBeVisible();
    await expect(page.getByTestId('quest-chains-panel')).toContainText('Unseal the Flooded Gates');
    await expect(page.getByTestId('boss-telegraphs-panel')).toContainText('Overseer Guardian');

    await page.getByTestId('generate-quests-telegraphs-btn').click();
    await expect(page.getByTestId('quest-chains-panel')).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
