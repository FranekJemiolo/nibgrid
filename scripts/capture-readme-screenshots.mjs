#!/usr/bin/env node
/**
 * Captures high-DPI README screenshots of the Nibgrid PWA (GitHub Pages build)
 * showcasing M51–M70 features (1-Click Crimson Whisker Demo, Director Studio GDD-as-Code,
 * 17-node DAG, Ship to Godot Playtest & Reachability Triage + Storefront Kit, 10-Task ModelRouter,
 * Director Composer, Dialogue L10n, and Project Hub).
 *
 * Usage:
 *   npm run build && npx vite preview --port 4173 --strictPort
 *   SHOT_URL=http://127.0.0.1:4173/nibgrid/ node scripts/capture-readme-screenshots.mjs
 */
import { chromium } from '@playwright/test';

const url = process.env.SHOT_URL ?? 'http://127.0.0.1:4173/nibgrid/';
const out = process.env.SHOT_OUT ?? 'docs/screenshots';

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (msg) => {
  if (msg.type() === 'error') {
    errors.push(msg.text());
  }
});

// 1. Project Hub -> Load Crimson Whisker Demo (M63) -> Director Studio + GDD-as-Code (M53/M65)
await page.goto(url);
await page.getByTestId('hub-load-demo-btn').waitFor({ timeout: 15000 });
await page.getByTestId('hub-load-demo-btn').click();
await page.getByTestId('director-studio-view').waitFor({ timeout: 30000 });
await page.getByTestId('director-gdd-panel').waitFor({ timeout: 15000 });
await page.getByTestId('director-integrity-badge').waitFor({ timeout: 15000 });
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: `${out}/pwa-director-studio.png` });

// 2. Ship to Godot: Closed-Loop Compiler, Automated Playtest & Reachability Triage, Storefront Kit (M51/M52/M69/M70)
await page.getByTestId('nav-ship-godot').click();
await page.getByTestId('ship-graph-integrity-badge').waitFor({ timeout: 15000 });
await page.getByTestId('ship-autoheal-btn').click();
await page.getByTestId('ship-autoheal-report').waitFor({ timeout: 15000 });
await page.getByTestId('ship-run-autotest-btn').click();
await page.getByTestId('ship-triage-results').waitFor({ timeout: 15000 });
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: `${out}/pwa-ship-godot-compiler.png` });

// 3. Pluggable 10-Task ModelRouter & Google Antigravity Auto-Linker (M40/M65)
await page.getByTestId('nav-models-btn').click();
await page.getByTestId('task-routing-table').waitFor({ timeout: 10000 });
await page.getByTestId('route-select-playtest-agent').waitFor({ timeout: 10000 });
await page.getByTestId('task-routing-table').scrollIntoViewIfNeeded();
await page.screenshot({ path: `${out}/pwa-model-router-10task.png` });
await page.getByTestId('close-models-btn').click();

// 4. Director Asset Composer & Staged Diff (M54)
await page.getByTestId('nav-composer-btn').click();
await page.getByTestId('asset-composer-rail').waitFor({ timeout: 10000 });
await page
  .getByTestId('composer-prompt-input')
  .fill('create enemy frost_bat and autofix preflight');
await page.getByTestId('composer-submit-btn').click();
await page.getByTestId('staged-change-card').first().waitFor({ timeout: 15000 });
await page.screenshot({ path: `${out}/pwa-director-composer.png` });
await page.getByTestId('nav-composer-btn').click();

// 5. Dialogue & Localization Studio (M47/M60)
await page.getByTestId('nav-dialogue-l10n').click();
await page.getByTestId('dialogue-l10n-panel').waitFor({ timeout: 10000 });
await page.screenshot({ path: `${out}/pwa-dialogue-l10n.png` });

// 6. Project Hub (with seeded Crimson Whisker: Lunar Starbase + 1-Click Demo Loader)
await page.goto(url);
await page.getByTestId('hub-load-demo-btn').waitFor({ timeout: 15000 });
await page.getByText('Crimson Whisker: Lunar Starbase').first().waitFor({ timeout: 10000 });
await page.screenshot({ path: `${out}/pwa-project-hub.png` });

await browser.close();
if (errors.length) {
  console.error('errors:', errors);
  process.exit(1);
}
console.log('Captured PWA screenshots cleanly to', out);
