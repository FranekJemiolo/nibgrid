import { expect, test } from '@playwright/test';

test.describe('M88: One-Click Release Pipeline & itch.io E2E', () => {
  test('saves GitHub PAT into Vault, dispatches export-game.yml with verified inputs, and redacts token on errors', async ({
    page,
  }) => {
    const consoleLogs: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      consoleLogs.push(`[${msg.type()}] ${msg.text()}`);
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const secretToken = 'ghp_e2e_secret_release_token_12345';
    const capturedRequests: Array<{
      url: string;
      method: string;
      authHeader: string | undefined;
      body: {
        ref?: string;
        inputs?: Record<string, string>;
      };
    }> = [];
    let force401Response = false;

    await page.route(
      'https://api.github.com/repos/acme/frog-knight/actions/workflows/export-game.yml/dispatches',
      async (route) => {
        const req = route.request();
        const headers = req.headers();
        const body = req.postDataJSON() as {
          ref?: string;
          inputs?: Record<string, string>;
        };
        capturedRequests.push({
          url: req.url(),
          method: req.method(),
          authHeader: headers.authorization,
          body,
        });

        if (force401Response) {
          await route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: JSON.stringify({
              message: `Unauthorized token echo: ${secretToken}`,
            }),
          });
          return;
        }
        await route.fulfill({ status: 204, body: '' });
      },
    );

    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto('/');

    // 1. Create project & navigate to Ship to Godot
    await page.getByTestId('new-project-name').fill('Frog Knight Release');
    await page.getByTestId('create-project-btn').click();
    await expect(page.getByTestId('workspace-tab-ship-godot')).toBeVisible();
    await page.getByTestId('workspace-tab-ship-godot').click();
    await expect(page.getByTestId('ship-release-panel')).toBeVisible();

    // Verify all 4 target platform badges & auto-generated changelog preview
    await expect(page.getByTestId('release-platform-badge-web')).toBeVisible();
    await expect(page.getByTestId('release-platform-badge-windows')).toBeVisible();
    await expect(page.getByTestId('release-platform-badge-macos')).toBeVisible();
    await expect(page.getByTestId('release-platform-badge-linux')).toBeVisible();

    // 2. Save GitHub Release PAT into local Provider Vault & fill dispatch fields
    await page.getByTestId('release-vault-token-input').fill(secretToken);
    await page.getByTestId('release-save-vault-token-btn').click();
    await expect(page.getByTestId('ship-release-status')).toContainText(
      'Saved GitHub Release token securely into local Provider Vault.',
    );

    await page.getByTestId('release-github-repo-input').fill('acme/frog-knight');
    await page.getByTestId('release-version-input').fill('1.2.0');
    await page.getByTestId('release-itch-target-input').fill('acme/frog-knight');

    // 3. Click Release -> assert intercepted workflow_dispatch request inputs & auth header
    await page.getByTestId('ship-release-dispatch-btn').click();
    await expect(page.getByTestId('ship-release-status')).toContainText(
      'Dispatched export-game.yml',
    );

    expect(capturedRequests).toHaveLength(1);
    const first = capturedRequests[0]!;
    expect(first.method).toBe('POST');
    expect(first.url).not.toContain(secretToken);
    expect(first.authHeader).toBe(`Bearer ${secretToken}`);
    expect(first.body).toEqual({
      ref: 'main',
      inputs: {
        project_label: 'frog-knight-release',
        template: 'side-platformer',
        release_version: '1.2.0',
        itch_target: 'acme/frog-knight',
        itch_dry_run: 'true',
      },
    });

    // 4. Trigger mocked 401 echoing secretToken -> assert UI & logs never leak the PAT
    force401Response = true;
    await page.getByTestId('ship-release-dispatch-btn').click();
    await expect(page.getByTestId('ship-release-status')).toContainText('HTTP 401');
    const errText = await page.getByTestId('ship-release-status').innerText();
    expect(errText).not.toContain(secretToken);
    expect(errText).toContain('[REDACTED_KEY]');

    for (const line of consoleLogs) {
      expect(line).not.toContain(secretToken);
    }
    expect(pageErrors).toEqual([]);
  });
});
