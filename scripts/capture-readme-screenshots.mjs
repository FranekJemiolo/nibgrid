import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium } from 'playwright';

const OUT_DIR = resolve(process.cwd(), 'docs/screenshots');
const BASE_URL = 'http://127.0.0.1:4177';
const RAW_SKETCH_FIXTURE = resolve(process.cwd(), 'tests/e2e/fixtures/raw-sketch.png');

async function startPreviewServer() {
  const child = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['vite', 'preview', '--port', '4177', '--strictPort', '--host', '127.0.0.1'],
    {
      cwd: process.cwd(),
      stdio: 'ignore',
    },
  );
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(BASE_URL);
      if (res.ok) return child;
    } catch {
      // Wait for Vite preview to bind
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill();
  throw new Error(`Vite preview failed to start on ${BASE_URL}`);
}

async function capture(page, filename, delayMs = 450) {
  await page.waitForTimeout(delayMs);
  const fullPath = resolve(OUT_DIR, filename);
  mkdirSync(dirname(fullPath), { recursive: true });
  await page.screenshot({ path: fullPath, fullPage: false });
  const size = existsSync(fullPath) ? statSync(fullPath).size : 0;
  console.log(`Captured ${filename} (${Math.round(size / 1024)} KB)`);
}

async function main() {
  const server = await startPreviewServer();
  const browser = await chromium.launch({ headless: true });

  try {
    // 1. Fresh first-run Hub + Guided Game Wizard capture
    const freshCtx = await browser.newContext({
      viewport: { width: 1440, height: 960 },
      deviceScaleFactor: 2,
    });
    const freshPage = await freshCtx.newPage();
    await freshPage.goto(BASE_URL, { waitUntil: 'networkidle' });
    await freshPage.getByTestId('project-hub').waitFor({ state: 'visible' });
    await capture(freshPage, 'feature-01-project-hub.png', 500);

    await freshPage.getByTestId('hub-empty-guided-wizard-btn').click();
    await freshPage.getByTestId('guided-game-wizard').waitFor({ state: 'visible' });
    await capture(freshPage, 'feature-02-guided-wizard.png', 500);
    await freshCtx.close();

    // 2. Seeded Crimson Whisker Demo + M90/M91 Pro Mode full feature tour
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 960 },
      deviceScaleFactor: 2,
    });
    const page = await ctx.newPage();
    await page.addInitScript(() => window.localStorage.setItem('nibgrid.uxMode', 'pro'));
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });

    await page.getByTestId('hub-load-demo-btn').click();
    await page.getByTestId('director-studio-view').waitFor({ state: 'visible', timeout: 30_000 });
    await page.getByTestId('director-gdd-panel').waitFor({ state: 'visible', timeout: 15_000 });
    await capture(page, 'feature-03-director-studio.png', 600);

    // Art Bible
    await page.getByTestId('nav-art-bible').click();
    await capture(page, 'feature-04-art-bible.png', 450);

    // Sprite Studio
    await page.getByTestId('nav-sprite-studio').click();
    await page.getByTestId('sprite-studio').waitFor({ state: 'visible' });
    if (!(await page.getByTestId('open-postprocess-btn').isVisible().catch(() => false))) {
      await page.getByTestId('sketch-upload-input').setInputFiles(RAW_SKETCH_FIXTURE);
      await page.getByTestId('generate-btn').click();
      await page.getByTestId('open-postprocess-btn').waitFor({ state: 'visible', timeout: 15_000 });
    }
    await capture(page, 'feature-05-sprite-studio.png', 550);

    // Post-Process Inspector + Specialist Workshops
    await page.getByTestId('open-postprocess-btn').click();
    await page.getByTestId('postprocess-inspector').waitFor({ state: 'visible' });
    await capture(page, 'feature-06-postprocess-inspector.png', 500);

    await page.getByTestId('inspector-tab-normal').click();
    await capture(page, 'feature-07-lighting-baker.png', 550);

    await page.getByTestId('inspector-tab-pose').click();
    await capture(page, 'feature-08-pose-animation.png', 550);

    // Room Prototyper (room & parallax workshops appear under asset class 'tile')
    await page.getByTestId('inspector-asset-class-select').selectOption('tile');
    await page.getByTestId('inspector-tab-room').click();
    await page.getByTestId('room-workshop-panel').waitFor({ state: 'visible' });
    await page.getByTestId('room-editor-canvas').scrollIntoViewIfNeeded();
    await capture(page, 'feature-09-room-prototyper.png', 550);

    // World Map + M90 3-Biome 6-Room Campaign Expansion (isolated fresh project for clean 6-room layout & clean audit)
    const worldCtx = await page.context().browser().newContext({
      viewport: { width: 1440, height: 960 },
      deviceScaleFactor: 2,
    });
    const worldPage = await worldCtx.newPage();
    await worldPage.goto(new URL('/', page.url()).toString(), { waitUntil: 'networkidle' });
    await worldPage.getByTestId('new-project-name').fill('Flooded Citadel');
    await worldPage.getByTestId('create-project-btn').click();
    await worldPage.getByTestId('nav-world-map').click();
    await worldPage.getByTestId('world-map-panel').waitFor({ state: 'visible' });
    await worldPage.getByTestId('expand-multibiome-btn').click();
    await worldPage.getByTestId('biome-campaign-summary').waitFor({ state: 'visible' });
    await worldPage.getByTestId('world-run-audit-btn').click();
    await capture(worldPage, 'feature-10-world-map-biomes.png', 700);
    await worldCtx.close();

    // Return to Post-Process Workshops for Parallax + Shader (ensure asset class 'tile')
    await page.getByTestId('nav-sprite-studio').click();
    await page.getByTestId('open-postprocess-btn').click();
    await page.getByTestId('postprocess-inspector').waitFor({ state: 'visible' });
    await page.getByTestId('inspector-asset-class-select').selectOption('tile');
    await page.getByTestId('inspector-tab-parallax').click();
    await capture(page, 'feature-11-parallax-workshop.png', 550);

    await page.getByTestId('inspector-asset-class-select').selectOption('character');
    await page.getByTestId('inspector-tab-shader').click();
    await capture(page, 'feature-12-shader-studio.png', 550);

    // Entities & Data Foundry
    await page.getByTestId('nav-entities').click();
    await capture(page, 'feature-13-entities-hub.png', 500);

    await page.getByTestId('nav-data-foundry').click();
    await capture(page, 'feature-14-data-foundry.png', 500);

    // Audio Foundry
    await page.getByTestId('nav-audio-foundry').click();
    await capture(page, 'feature-15-audio-foundry.png', 550);

    // Dialogue, Localization, Quests & Boss Telegraphs
    await page.getByTestId('nav-dialogue-l10n').click();
    await page.getByTestId('quest-telegraph-panel').waitFor({ state: 'visible' });
    await page.getByTestId('quest-telegraph-panel').scrollIntoViewIfNeeded();
    await capture(page, 'feature-16-dialogue-quests.png', 550);

    // Audit Matrix & Style Health Dashboard
    await page.getByTestId('nav-audit-matrix').click();
    await page.getByTestId('style-health-dashboard').waitFor({ state: 'visible' });
    await capture(page, 'feature-17-audit-style-health.png', 550);

    // Asset Vault & 5 Versioned Preset Packs
    await page.getByTestId('nav-asset-vault').click();
    await page.getByTestId('vault-tab-feeds').click();
    await page.getByTestId('pack-feed-browser').waitFor({ state: 'visible' });
    await capture(page, 'feature-18-vault-preset-packs.png', 550);

    // Provider Vault (Passphrase Encryption + Presets)
    await page.getByTestId('nav-provider-vault').click();
    await page.getByTestId('provider-vault-modal').waitFor({ state: 'visible' });
    await capture(page, 'feature-19-provider-vault.png', 500);
    await page.getByTestId('close-vault-btn').click();

    // 10-Task Model Router & Cost Ledger
    await page.getByTestId('nav-models-btn').click();
    await page.getByTestId('model-providers-panel').waitFor({ state: 'visible' });
    await capture(page, 'feature-20-models-cost-ledger.png', 500);
    await page.getByTestId('close-models-btn').click();

    // Agentic Composer Drawer
    await page.getByTestId('nav-composer-btn').click();
    await capture(page, 'feature-21-agent-composer.png', 500);
    const closeComposerBtn = page.getByTestId('composer-close-btn');
    if (await closeComposerBtn.isVisible().catch(() => false)) {
      await closeComposerBtn.click();
    } else {
      await page.keyboard.press('Escape');
    }

    // Ship to Godot (Readiness, Feel Presets, Web Preview, 4-Platform Release Pipeline)
    await page.getByTestId('nav-ship-godot').click();
    await page.getByTestId('game-readiness-card').waitFor({ state: 'visible' });
    await capture(page, 'feature-22-ship-release-readiness.png', 550);

    await ctx.close();
  } finally {
    await browser.close();
    server.kill();
  }
}

void main();
