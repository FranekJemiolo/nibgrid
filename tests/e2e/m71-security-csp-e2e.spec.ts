import { expect, test } from '@playwright/test';

declare global {
  interface Window {
    __cspViolations?: Array<{
      violatedDirective: string;
      effectiveDirective: string;
      blockedURI: string;
    }>;
  }
}

test.describe('M71: Strict CSP, Vault Passphrase Encryption & Unified GenreSchema E2E', () => {
  test('boots with strict CSP and 0 violations, encrypts Vault keys in IndexedDB, and exposes all 4 genres in Director', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (ev) => {
        window.__cspViolations?.push({
          violatedDirective: ev.violatedDirective,
          effectiveDirective: ev.effectiveDirective,
          blockedURI: ev.blockedURI,
        });
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1. Verify CSP <meta> tag is present, strict, and triggers 0 violations
    const cspContent = await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute('content');
    expect(cspContent).toBeTruthy();
    expect(cspContent).toContain("default-src 'self'");
    expect(cspContent).toContain("object-src 'none'");
    expect(cspContent).not.toContain("'unsafe-eval'");

    const violations = await page.evaluate(() => window.__cspViolations ?? []);
    expect(violations).toEqual([]);

    // 2. Open Provider Vault, add a Gemini key, and enable AES-GCM passphrase encryption
    await page.getByTestId('nav-provider-vault').click();
    await expect(page.getByTestId('provider-vault-modal')).toBeVisible();

    const secretKey = 'AIzaSyM71E2ESecretKey999';
    await page.getByTestId('vault-kind-select').selectOption('gemini');
    await page.getByTestId('vault-display-name-input').fill('M71 Encrypted Gemini');
    await page.getByTestId('vault-api-key-input').fill(secretKey);
    await page.getByTestId('vault-save-provider-btn').click();
    await expect(page.getByText('M71 Encrypted Gemini')).toBeVisible();

    await page.getByTestId('vault-passphrase-input').fill('m71-passphrase-42');
    await page.getByTestId('vault-enable-encryption-btn').click();
    await expect(page.getByTestId('vault-unlocked-badge')).toBeVisible();

    // Verify raw IndexedDB record holds encryptedApiKey and zero plaintext secret
    const rawDump = await page.evaluate(async () => {
      return new Promise<string>((resolve, reject) => {
        const req = indexedDB.open('nibgrid-db');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('providerConfigs', 'readonly');
          const getAll = tx.objectStore('providerConfigs').getAll();
          getAll.onerror = () => reject(getAll.error);
          getAll.onsuccess = () => resolve(JSON.stringify(getAll.result));
        };
      });
    });
    expect(rawDump).toContain('AES-GCM');
    expect(rawDump).not.toContain(secretKey);

    // 3. Reload page -> Vault is locked -> wrong passphrase fails -> correct passphrase unlocks
    await page.reload();
    await page.getByTestId('nav-provider-vault').click();
    await expect(page.getByTestId('vault-locked-banner')).toBeVisible();

    await page.getByTestId('vault-unlock-passphrase-input').fill('wrong-pass');
    await page.getByTestId('vault-unlock-btn').click();
    await expect(page.getByTestId('vault-crypto-error')).toBeVisible();

    await page.getByTestId('vault-unlock-passphrase-input').fill('m71-passphrase-42');
    await page.getByTestId('vault-unlock-btn').click();
    await expect(page.getByTestId('vault-unlocked-badge')).toBeVisible();
    await page.getByTestId('close-vault-btn').click();

    // 4. Create project -> Director Studio -> verify all 4 unified genres are selectable
    await page.getByTestId('new-project-name').fill('M71 Genre Parity Project');
    await page.getByTestId('create-project-btn').click();
    await expect(page.getByTestId('art-bible-editor')).toBeVisible();
    await page.getByTestId('nav-director-studio').click();
    await expect(page.getByTestId('director-studio-view')).toBeVisible();

    const genreValues = await page
      .getByTestId('director-genre-select')
      .locator('option')
      .evaluateAll((opts) => opts.map((o) => (o as HTMLOptionElement).value));
    expect(genreValues).toEqual([
      'side-platformer',
      'top-down-action',
      'cozy-rpg',
      'metroidvania',
      'twin-stick',
      'roguelite',
      'shmup',
    ]);

    const postViolations = await page.evaluate(() => window.__cspViolations ?? []);
    expect(postViolations).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
