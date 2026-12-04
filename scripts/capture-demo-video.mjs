import { execFileSync, spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { chromium } from 'playwright';

function resolveBaseUrl() {
  const indexHtmlPath = resolve(process.cwd(), 'dist/index.html');
  if (existsSync(indexHtmlPath)) {
    const html = readFileSync(indexHtmlPath, 'utf8');
    if (html.includes('/nibgrid/assets/')) {
      return 'http://127.0.0.1:4178/nibgrid/';
    }
  }
  return 'http://127.0.0.1:4178/';
}

const BASE_URL = resolveBaseUrl();
const PUBLIC_DEMO_DIR = resolve(process.cwd(), 'public/demo');
const DOCS_MEDIA_DIR = resolve(process.cwd(), 'docs/media');
const RAW_SKETCH_FIXTURE = resolve(process.cwd(), 'tests/e2e/fixtures/raw-sketch.png');
const MP4_FPS = 12;
const VIEWPORT = { width: 1280, height: 720 };

function findFfmpegBinary() {
  const candidates = [];
  const cacheRoots = [
    join(homedir(), 'Library/Caches/ms-playwright'),
    join(homedir(), '.cache/ms-playwright'),
  ];
  for (const root of cacheRoots) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root)) {
      if (!entry.startsWith('ffmpeg-')) continue;
      candidates.push(join(root, entry, 'ffmpeg-mac'));
      candidates.push(join(root, entry, 'ffmpeg-linux'));
      candidates.push(join(root, entry, 'ffmpeg.exe'));
    }
  }
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  try {
    const resolved = execFileSync('which', ['ffmpeg'], { encoding: 'utf8' }).trim();
    if (resolved) return resolved;
  } catch {
    // Fallback check failed
  }
  throw new Error('Could not locate Playwright ffmpeg binary or system ffmpeg in PATH');
}

async function startPreviewServer() {
  const basePath = BASE_URL.endsWith('/nibgrid/') ? '/nibgrid/' : '/';
  const child = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['vite', 'preview', '--port', '4178', '--strictPort', '--host', '127.0.0.1'],
    {
      cwd: process.cwd(),
      stdio: 'ignore',
      env: { ...process.env, VITE_BASE_PATH: basePath },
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

const DEMO_OVERLAY_INIT = () => {
  if (typeof window === 'undefined') return;
  const ensureOverlay = () => {
    if (!document.body || document.getElementById('__nibgrid-demo-cursor')) return;
    const style = document.createElement('style');
    style.textContent = `
      #__nibgrid-demo-cursor {
        position: fixed;
        top: 0; left: 0;
        width: 22px; height: 22px;
        margin-left: -11px; margin-top: -11px;
        border-radius: 9999px;
        background: radial-gradient(circle, rgba(255,255,255,0.96) 0%, rgba(129,140,248,0.88) 45%, rgba(99,102,241,0.18) 100%);
        border: 2px solid #eef2ff;
        box-shadow: 0 0 18px rgba(99,102,241,0.85), 0 4px 12px rgba(2,6,23,0.75);
        pointer-events: none;
        z-index: 2147483647;
        transform: translate3d(-100px, -100px, 0);
        transition: transform 40ms linear;
      }
      .__nibgrid-demo-ripple {
        position: fixed;
        width: 34px; height: 34px;
        margin-left: -17px; margin-top: -17px;
        border-radius: 9999px;
        border: 2.5px solid #a5b4fc;
        pointer-events: none;
        z-index: 2147483646;
        animation: __nibgridRipple 480ms cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
      }
      @keyframes __nibgridRipple {
        0% { transform: scale(0.5); opacity: 0.95; }
        100% { transform: scale(2.1); opacity: 0; }
      }
      #__nibgrid-demo-banner {
        position: fixed;
        left: 20px; bottom: 18px;
        max-width: 560px;
        padding: 10px 16px;
        border-radius: 12px;
        background: rgba(15, 23, 42, 0.90);
        border: 1px solid rgba(129, 140, 248, 0.55);
        box-shadow: 0 12px 32px rgba(2, 6, 23, 0.72);
        backdrop-filter: blur(8px);
        color: #f8fafc;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        pointer-events: none;
        z-index: 2147483645;
      }
      #__nibgrid-demo-banner-kicker {
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: #a5b4fc;
        margin-bottom: 2px;
      }
      #__nibgrid-demo-banner-title {
        font-size: 15px;
        font-weight: 600;
        line-height: 1.25;
        color: #ffffff;
      }
      #__nibgrid-demo-banner-sub {
        font-size: 12px;
        line-height: 1.35;
        color: #cbd5e1;
        margin-top: 2px;
      }
    `;
    document.head.appendChild(style);

    const cursor = document.createElement('div');
    cursor.id = '__nibgrid-demo-cursor';
    document.body.appendChild(cursor);

    const banner = document.createElement('div');
    banner.id = '__nibgrid-demo-banner';
    banner.innerHTML = `
      <div id="__nibgrid-demo-banner-kicker">NIBGRID STUDIO WALKTHROUGH</div>
      <div id="__nibgrid-demo-banner-title">Loading Nibgrid Studio...</div>
      <div id="__nibgrid-demo-banner-sub">Local-first 2D Asset Foundry & Godot 4.3+ GameKit</div>
    `;
    document.body.appendChild(banner);

    window.addEventListener(
      'mousemove',
      (e) => {
        cursor.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0)`;
      },
      { passive: true },
    );
    window.addEventListener(
      'mousedown',
      (e) => {
        const ripple = document.createElement('div');
        ripple.className = '__nibgrid-demo-ripple';
        ripple.style.left = `${e.clientX}px`;
        ripple.style.top = `${e.clientY}px`;
        document.body.appendChild(ripple);
        setTimeout(() => ripple.remove(), 520);
      },
      { passive: true },
    );
  };

  window.__nibgridDemoCaption = (kicker, title, subtitle) => {
    ensureOverlay();
    const kEl = document.getElementById('__nibgrid-demo-banner-kicker');
    const tEl = document.getElementById('__nibgrid-demo-banner-title');
    const sEl = document.getElementById('__nibgrid-demo-banner-sub');
    if (kEl) kEl.textContent = kicker;
    if (tEl) tEl.textContent = title;
    if (sEl) sEl.textContent = subtitle;
  };

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', ensureOverlay);
  } else {
    ensureOverlay();
  }
};

async function moveAndClick(page, locator, pauseBeforeMs = 240, pauseAfterMs = 450) {
  await locator.scrollIntoViewIfNeeded();
  await locator.waitFor({ state: 'visible', timeout: 15_000 });
  const box = await locator.boundingBox();
  if (box) {
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy, { steps: 16 });
    await page.waitForTimeout(pauseBeforeMs);
    await page.mouse.click(cx, cy);
  } else {
    await locator.click();
  }
  await page.waitForTimeout(pauseAfterMs);
}

async function main() {
  const ffmpegBin = findFfmpegBinary();
  mkdirSync(PUBLIC_DEMO_DIR, { recursive: true });
  mkdirSync(DOCS_MEDIA_DIR, { recursive: true });

  const workDir = mkdtempSync(join(tmpdir(), 'nibgrid-demo-'));
  const framesDir = join(workDir, 'frames');
  mkdirSync(framesDir, { recursive: true });

  const server = await startPreviewServer();
  const browser = await chromium.launch({ headless: true });

  const chapters = [];
  let recordedVideoPath = '';
  let videoStartMs = Date.now();

  const beginChapter = async (id, index, title, subtitle, page) => {
    const startSec = Number(((Date.now() - videoStartMs) / 1000).toFixed(2));
    await page.evaluate(
      ({ k, t, s }) => {
        window.__nibgridDemoCaption?.(k, t, s);
      },
      { k: `CHAPTER 0${index} / 08`, t: title, s: subtitle },
    );
    chapters.push({ id, index, title, subtitle, startSec, endSec: startSec });
  };

  const endChapter = () => {
    const last = chapters[chapters.length - 1];
    if (last) {
      last.endSec = Number(((Date.now() - videoStartMs) / 1000).toFixed(2));
      last.durationSec = Number((last.endSec - last.startSec).toFixed(2));
    }
  };

  try {
    const ctx = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 1,
      recordVideo: {
        dir: workDir,
        size: VIEWPORT,
      },
    });
    const page = await ctx.newPage();
    videoStartMs = Date.now();
    await page.addInitScript(() => window.localStorage.setItem('nibgrid.uxMode', 'pro'));
    await page.addInitScript(DEMO_OVERLAY_INIT);

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.getByTestId('project-hub').waitFor({ state: 'visible', timeout: 15_000 });

    // Chapter 1: Project Hub & 1-Click Demo
    await beginChapter(
      'project-hub',
      1,
      'Project Hub & 1-Click Demo Boot',
      'Zero-server local IndexedDB workspace + instant Crimson Whisker project seed',
      page,
    );
    await page.mouse.move(320, 260, { steps: 12 });
    await page.waitForTimeout(700);
    await moveAndClick(page, page.getByTestId('hub-load-demo-btn'), 350, 900);
    await page.getByTestId('director-studio-view').waitFor({ state: 'visible', timeout: 30_000 });
    await page.getByTestId('director-gdd-panel').waitFor({ state: 'visible', timeout: 15_000 });
    endChapter();

    // Chapter 2: Director Studio & GDD-as-Code
    await beginChapter(
      'director-studio',
      2,
      'Director Studio & GDD-as-Code',
      'Composable ability recipes, 3-phase boss encounter & 17-node reactive DAG (0 broken res:// refs)',
      page,
    );
    await page.mouse.move(640, 340, { steps: 14 });
    await page.waitForTimeout(900);
    await page.screenshot({ path: resolve(PUBLIC_DEMO_DIR, 'demo-poster.png'), fullPage: false });
    await page.mouse.wheel(0, 260);
    await page.waitForTimeout(950);
    await page.mouse.wheel(0, -260);
    await page.waitForTimeout(400);
    endChapter();

    // Chapter 3: Sprite Studio & Live 2D Lighting Baker
    await beginChapter(
      'lighting-baker',
      3,
      'Sprite Studio & Live 2D Lighting Baker',
      'Palette-locked sprite foundry -> real-time PointLight2D tangent-normal relighting',
      page,
    );
    await moveAndClick(page, page.getByTestId('nav-sprite-studio'), 220, 550);
    await page.getByTestId('sprite-studio').waitFor({ state: 'visible' });
    if (!(await page.getByTestId('open-postprocess-btn').isVisible().catch(() => false))) {
      await page.getByTestId('sketch-upload-input').setInputFiles(RAW_SKETCH_FIXTURE);
      await moveAndClick(page, page.getByTestId('generate-btn'), 180, 400);
      await page.getByTestId('open-postprocess-btn').waitFor({ state: 'visible', timeout: 15_000 });
    }
    await moveAndClick(page, page.getByTestId('open-postprocess-btn'), 200, 450);
    await page.getByTestId('postprocess-inspector').waitFor({ state: 'visible' });

    const lightingBtn = page.getByTestId('open-lighting-baker-btn');
    if (await lightingBtn.isVisible().catch(() => false)) {
      await moveAndClick(page, lightingBtn, 200, 450);
      await page.getByTestId('lighting-baker-panel').waitFor({ state: 'visible', timeout: 10_000 });
      const stageBox = await page.getByTestId('lighting-baker-stage').boundingBox();
      if (stageBox) {
        await page.mouse.move(stageBox.x + stageBox.width * 0.25, stageBox.y + stageBox.height * 0.3, {
          steps: 10,
        });
        await page.mouse.down();
        await page.mouse.move(stageBox.x + stageBox.width * 0.78, stageBox.y + stageBox.height * 0.35, {
          steps: 18,
        });
        await page.mouse.move(stageBox.x + stageBox.width * 0.55, stageBox.y + stageBox.height * 0.75, {
          steps: 18,
        });
        await page.mouse.up();
      }
      await page.waitForTimeout(550);
      await moveAndClick(page, page.getByTestId('lighting-baker-close-btn'), 180, 350);
    } else {
      await moveAndClick(page, page.getByTestId('inspector-tab-normal'), 200, 1200);
    }
    endChapter();

    // Chapter 4: Pose Keyframer & 7-Clip MLS Animation
    await beginChapter(
      'pose-animation',
      4,
      '7-Clip MLS Pose & Animation Studio',
      'Inverse 9x9 MLS puppet warp + 2-bone IK rigging with coherent loop seams',
      page,
    );
    await moveAndClick(page, page.getByTestId('inspector-tab-pose'), 200, 1800);
    await page.mouse.move(760, 420, { steps: 16 });
    await page.waitForTimeout(900);
    endChapter();

    // Chapter 5: 3-Biome 6-Room World Map & Softlock Audit
    await beginChapter(
      'world-map',
      5,
      '3-Biome 6-Room Campaign & Softlock Audit',
      'Instant Courtyard / Grotto / Spire biome generation verified via kinematic jump-arc BFS',
      page,
    );
    await moveAndClick(page, page.getByTestId('nav-projects'), 180, 450);
    await page.getByTestId('new-project-name').fill('Flooded Citadel');
    await moveAndClick(page, page.getByTestId('create-project-btn'), 180, 450);
    await moveAndClick(page, page.getByTestId('nav-world-map'), 180, 450);
    await page.getByTestId('world-map-panel').waitFor({ state: 'visible' });
    await moveAndClick(page, page.getByTestId('expand-multibiome-btn'), 220, 650);
    await page.getByTestId('biome-campaign-summary').waitFor({ state: 'visible' });
    await moveAndClick(page, page.getByTestId('world-run-audit-btn'), 220, 1300);
    endChapter();

    // Chapter 6: Dialogue, NPC Quests & Boss Telegraphs
    await beginChapter(
      'dialogue-quests',
      6,
      'Dialogue, Quest Chains & Boss Telegraphs',
      'Auto-generated quest arcs, localization audits & multi-phase boss telegraphs for Godot 4',
      page,
    );
    await moveAndClick(page, page.getByTestId('nav-dialogue-l10n'), 200, 500);
    await page.getByTestId('quest-telegraph-panel').waitFor({ state: 'visible' });
    await page.getByTestId('quest-telegraph-panel').scrollIntoViewIfNeeded();
    await page.waitForTimeout(450);
    await moveAndClick(page, page.getByTestId('generate-quests-telegraphs-btn'), 240, 1500);
    endChapter();

    // Chapter 7: 10-Task ModelRouter & Agentic Composer
    await beginChapter(
      'model-router-composer',
      7,
      '10-Task ModelRouter & Agentic Composer',
      'Route planning, sprites, vision QA & audio across Ollama, ComfyUI, Gemini BYOK, or $0 Mock',
      page,
    );
    await moveAndClick(page, page.getByTestId('nav-models-btn'), 200, 1400);
    await page.getByTestId('model-providers-panel').waitFor({ state: 'visible' });
    await page.mouse.move(620, 380, { steps: 14 });
    await page.waitForTimeout(600);
    await moveAndClick(page, page.getByTestId('close-models-btn'), 180, 400);
    await moveAndClick(page, page.getByTestId('nav-composer-btn'), 200, 1400);
    const closeComposerBtn = page.getByTestId('composer-close-btn');
    if (await closeComposerBtn.isVisible().catch(() => false)) {
      await moveAndClick(page, closeComposerBtn, 180, 350);
    } else {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(350);
    }
    endChapter();

    // Chapter 8: Ship to Godot 4 & Release Readiness
    await beginChapter(
      'ship-godot',
      8,
      'Ship to Godot 4 & 100% Release Readiness',
      'Turnkey F5 compiler, Game-Feel presets, Storefront Kit .zip & headless run_bot.gd verification',
      page,
    );
    await moveAndClick(page, page.getByTestId('nav-projects'), 180, 450);
    const crimsonCard = page
      .locator('[data-testid^="project-card-"]', { hasText: 'Crimson Whisker' })
      .first();
    await moveAndClick(page, crimsonCard.locator('[data-testid^="open-studio-"]'), 180, 500);
    await moveAndClick(page, page.getByTestId('nav-ship-godot'), 200, 750);
    await page.getByTestId('game-readiness-card').waitFor({ state: 'visible' });
    await page.mouse.move(680, 360, { steps: 14 });
    await page.waitForTimeout(900);
    await page.mouse.wheel(0, 340);
    await page.waitForTimeout(1300);
    endChapter();

    const videoHandle = page.video();
    await ctx.close();
    recordedVideoPath = (await videoHandle?.path()) ?? '';
  } finally {
    await browser.close();
    server.kill();
  }

  if (!recordedVideoPath || !existsSync(recordedVideoPath)) {
    throw new Error('Playwright failed to flush recorded WebM video');
  }

  const webmDest = resolve(PUBLIC_DEMO_DIR, 'nibgrid-demo.webm');
  const mp4Dest = resolve(PUBLIC_DEMO_DIR, 'nibgrid-demo.mp4');
  const gifDest = resolve(DOCS_MEDIA_DIR, 'nibgrid-demo.gif');

  copyFileSync(recordedVideoPath, webmDest);

  // Extract normalized 12fps PNG frames via Playwright's bundled ffmpeg
  execFileSync(
    ffmpegBin,
    [
      '-y',
      '-i',
      webmDest,
      '-r',
      String(MP4_FPS),
      '-vf',
      `scale=${VIEWPORT.width}:${VIEWPORT.height}`,
      join(framesDir, 'frame-%05d.png'),
    ],
    { stdio: 'inherit' },
  );

  const extractedFrames = readdirSync(framesDir).filter((f) => f.endsWith('.png'));
  const exactDurationSec = Number((extractedFrames.length / MP4_FPS).toFixed(2));

  // Normalize chapter bounds against exact encoded frame timeline
  for (let i = 0; i < chapters.length; i += 1) {
    const ch = chapters[i];
    if (ch.startSec > exactDurationSec) {
      ch.startSec = Math.max(0, Number((exactDurationSec - 2).toFixed(2)));
    }
    if (i === chapters.length - 1 || ch.endSec > exactDurationSec) {
      ch.endSec = exactDurationSec;
    }
    ch.durationSec = Number(Math.max(0.5, ch.endSec - ch.startSec).toFixed(2));
  }

  // Encode H.264 MP4 + Adaptive GIF with macOS native AVFoundation & ImageIO
  // Start with gifStep=3 (4 fps, 768x432); downscale or thin automatically if > 8 MB
  const attempts = [
    { step: 3, delay: '0.25', w: 768, h: 432 },
    { step: 4, delay: '0.33', w: 720, h: 405 },
    { step: 5, delay: '0.42', w: 640, h: 360 },
  ];

  let encodeMeta = null;
  for (const cfg of attempts) {
    const raw = execFileSync(
      'swift',
      [
        resolve(process.cwd(), 'scripts/encode-demo-media.swift'),
        framesDir,
        mp4Dest,
        gifDest,
        String(MP4_FPS),
        String(cfg.step),
        cfg.delay,
        String(cfg.w),
        String(cfg.h),
      ],
      { encoding: 'utf8' },
    );
    encodeMeta = JSON.parse(raw.trim());
    if (encodeMeta.gifBytes <= 8_000_000) break;
  }

  const chaptersPayload = {
    title: 'Nibgrid Studio Interactive Walkthrough',
    durationSec: exactDurationSec,
    mp4Url: './nibgrid-demo.mp4',
    webmUrl: './nibgrid-demo.webm',
    gifUrl: '../../docs/media/nibgrid-demo.gif',
    chapters,
  };
  writeFileSync(
    resolve(PUBLIC_DEMO_DIR, 'chapters.json'),
    `${JSON.stringify(chaptersPayload, null, 2)}\n`,
    'utf8',
  );

  rmSync(workDir, { recursive: true, force: true });

  console.log(
    JSON.stringify(
      {
        ok: true,
        durationSec: exactDurationSec,
        frameCount: extractedFrames.length,
        webmBytes: statSync(webmDest).size,
        mp4Bytes: encodeMeta?.mp4Bytes ?? statSync(mp4Dest).size,
        gifBytes: encodeMeta?.gifBytes ?? statSync(gifDest).size,
        gifFrames: encodeMeta?.gifFrames ?? 0,
        chaptersCount: chapters.length,
        chaptersPath: 'public/demo/chapters.json',
        playerPath: 'public/demo/index.html',
      },
      null,
      2,
    ),
  );
}

void main();
