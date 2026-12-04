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
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import {
  decodePngBytesToRgba,
  encodeRgbaToPngBytes,
  uint8ToBase64,
} from '../src/processing/png.ts';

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
const ANTIGRAVITY_ASSETS_DIR = resolve(PUBLIC_DEMO_DIR, 'antigravity-assets');
const DOCS_MEDIA_DIR = resolve(process.cwd(), 'docs/media');
const MP4_FPS = 12;
const VIEWPORT = { width: 1280, height: 720 };
const BRIDGE_PORT = 4188;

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
    // Ignore PATH fallback miss
  }
  throw new Error('Could not locate Playwright ffmpeg binary or system ffmpeg in PATH');
}

function removeOuterBackgroundByFloodFill(rgba, width, height, tolerance = 34) {
  const out = new Uint8ClampedArray(rgba);
  const visited = new Uint8Array(width * height);
  const bgR = rgba[0] ?? 20;
  const bgG = rgba[1] ?? 16;
  const bgB = rgba[2] ?? 32;

  const isBg = (idx) => {
    const p = idx * 4;
    return (
      Math.abs((rgba[p] ?? 0) - bgR) +
        Math.abs((rgba[p + 1] ?? 0) - bgG) +
        Math.abs((rgba[p + 2] ?? 0) - bgB) <=
      tolerance * 3
    );
  };

  const queue = [];
  for (let x = 0; x < width; x += 1) {
    queue.push(x, (height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    queue.push(y * width, y * width + (width - 1));
  }

  let head = 0;
  while (head < queue.length) {
    const idx = queue[head++];
    if (idx === undefined || visited[idx]) continue;
    visited[idx] = 1;
    if (!isBg(idx)) continue;
    out[idx * 4 + 3] = 0;
    const x = idx % width;
    const y = Math.floor(idx / width);
    if (x > 0) queue.push(idx - 1);
    if (x + 1 < width) queue.push(idx + 1);
    if (y > 0) queue.push(idx - width);
    if (y + 1 < height) queue.push(idx + width);
  }
  return out;
}

function buildScaledCellRgba(srcRgba, srcW, srcH, targetW, targetH, bgRgba = null, dx = 0, dy = 0) {
  const out = new Uint8ClampedArray(targetW * targetH * 4);
  if (bgRgba) {
    for (let i = 0; i < targetW * targetH; i += 1) {
      out[i * 4] = bgRgba[0];
      out[i * 4 + 1] = bgRgba[1];
      out[i * 4 + 2] = bgRgba[2];
      out[i * 4 + 3] = bgRgba[3];
    }
  }
  for (let y = 0; y < targetH; y += 1) {
    const sy = Math.min(srcH - 1, Math.max(0, Math.floor(((y - dy) / targetH) * srcH)));
    for (let x = 0; x < targetW; x += 1) {
      const sx = Math.min(srcW - 1, Math.max(0, Math.floor(((x - dx) / targetW) * srcW)));
      const sp = (sy * srcW + sx) * 4;
      const alpha = srcRgba[sp + 3] ?? 0;
      if (alpha < 128) continue;
      const dp = (y * targetW + x) * 4;
      out[dp] = srcRgba[sp] ?? 0;
      out[dp + 1] = srcRgba[sp + 1] ?? 0;
      out[dp + 2] = srcRgba[sp + 2] ?? 0;
      out[dp + 3] = 255;
    }
  }
  return out;
}

function buildPoseStripBase64(spriteRgba, slashRgba, srcW, srcH, frameCount, isAttack) {
  const cellW = 64;
  const cellH = 64;
  const stripW = cellW * frameCount;
  const strip = new Uint8ClampedArray(stripW * cellH * 4);
  for (let i = 0; i < stripW * cellH; i += 1) {
    strip[i * 4] = 255;
    strip[i * 4 + 1] = 0;
    strip[i * 4 + 2] = 255;
    strip[i * 4 + 3] = 255;
  }

  for (let f = 0; f < frameCount; f += 1) {
    const useSlash = isAttack && slashRgba && f >= Math.floor(frameCount / 2);
    const activeSrc = useSlash ? slashRgba : spriteRgba;
    const dy = f % 2 === 1 ? -1 : 0;
    const dx = isAttack && useSlash ? 2 : 0;
    const cell = buildScaledCellRgba(activeSrc, srcW, srcH, cellW, cellH, null, dx, dy);
    for (let y = 0; y < cellH; y += 1) {
      for (let x = 0; x < cellW; x += 1) {
        const sp = (y * cellW + x) * 4;
        if ((cell[sp + 3] ?? 0) < 128) continue;
        const dp = (y * stripW + f * cellW + x) * 4;
        strip[dp] = cell[sp] ?? 0;
        strip[dp + 1] = cell[sp + 1] ?? 0;
        strip[dp + 2] = cell[sp + 2] ?? 0;
        strip[dp + 3] = 255;
      }
    }
  }

  const png = encodeRgbaToPngBytes(strip, stripW, cellH);
  return { pngBase64: uint8ToBase64(png), width: stripW, height: cellH };
}

async function startAntigravityBridgeServer() {
  const loadKeyedSprite = async (fileName) => {
    const bytes = new Uint8Array(readFileSync(resolve(ANTIGRAVITY_ASSETS_DIR, fileName)));
    const decoded = await decodePngBytesToRgba(bytes);
    const transparent = removeOuterBackgroundByFloodFill(decoded.rgba, decoded.width, decoded.height);
    const cleanPng = encodeRgbaToPngBytes(transparent, decoded.width, decoded.height);
    return {
      rgba: transparent,
      width: decoded.width,
      height: decoded.height,
      pngBase64: uint8ToBase64(cleanPng),
    };
  };

  const loadOpaqueBg = async (fileName) => {
    const bytes = new Uint8Array(readFileSync(resolve(ANTIGRAVITY_ASSETS_DIR, fileName)));
    const decoded = await decodePngBytesToRgba(bytes);
    return {
      rgba: decoded.rgba,
      width: decoded.width,
      height: decoded.height,
      pngBase64: uint8ToBase64(bytes),
    };
  };

  const hero = await loadKeyedSprite('cat-lightsaber-hero.png');
  const slash = await loadKeyedSprite('cat-lightsaber-slash.png');
  const robot = await loadKeyedSprite('bad-lunar-robot.png');
  const boss = await loadKeyedSprite('overseer-mech-boss.png');
  const moonBg = await loadOpaqueBg('lunar-moonbase-bg.png');

  let seq = 1;

  const server = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && req.url === '/v1/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          version: '1.0.0',
          models: ['google-antigravity-image-v2', 'gemini-2.5-flash-image'],
          supportsStatefulInteractions: true,
        }),
      );
      return;
    }

    if (req.method === 'POST' && (req.url === '/v1/generate' || req.url === '/v1/inpaint')) {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const delta = String(body.promptDelta ?? '').toLowerCase();
        const compiled = String(body.compiledPrompt ?? '').toLowerCase();
        const combined = `${delta} ${compiled}`;
        const isFollowUp = Boolean(body.previousInteractionId);
        const idNum = seq++;

        let chosen = {
          pngBase64: isFollowUp ? slash.pngBase64 : hero.pngBase64,
          width: hero.width,
          height: hero.height,
        };

        const stripMatch = delta.match(/pose sprite strip \((\d+)\s+frames?\)/i);
        if (stripMatch) {
          const frameCount = Math.max(1, Number(stripMatch[1]));
          const isBoss = /overseer|boss|mech/.test(combined);
          const isBot = /robot|droid|drone|security/.test(combined);
          const isAttack = /slash|attack/.test(combined);
          const srcSprite = isBoss ? boss : isBot ? robot : hero;
          chosen = buildPoseStripBase64(
            srcSprite.rgba,
            isBoss || isBot ? srcSprite.rgba : slash.rgba,
            srcSprite.width,
            srcSprite.height,
            frameCount,
            isAttack,
          );
        } else if (/parallax|horizon|midground|foreground|band/.test(combined)) {
          chosen = { pngBase64: moonBg.pngBase64, width: moonBg.width, height: moonBg.height };
        } else if (/overseer|boss|mech/.test(delta)) {
          chosen = { pngBase64: boss.pngBase64, width: boss.width, height: boss.height };
        } else if (/robot|droid|drone|enemy|bad|security/.test(delta)) {
          chosen = { pngBase64: robot.pngBase64, width: robot.width, height: robot.height };
        } else if (isFollowUp || /slash|attack|lunge/.test(delta)) {
          chosen = { pngBase64: slash.pngBase64, width: slash.width, height: slash.height };
        } else if (/cat|crimson|hero|lightsaber|warrior/.test(delta)) {
          chosen = { pngBase64: hero.pngBase64, width: hero.width, height: hero.height };
        }

        const variantCount = body.variants === 2 ? 2 : 1;
        const variants = Array.from({ length: variantCount }, (_, idx) => ({
          pngBase64: chosen.pngBase64,
          width: chosen.width,
          height: chosen.height,
          interactionId: `int_antigravity_${idNum}_${idx}`,
          interactionExpiresAt: '2099-01-01T00:00:00.000Z',
          modelId: body.modelId || 'google-antigravity-image-v2',
        }));

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            requestId: body.requestId || `req_${idNum}`,
            variants,
            usedStatefulChain: isFollowUp,
            latencyMs: 115,
          }),
        );
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/v1/critique') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          passed: true,
          score: 96,
          driftFlags: [],
          suggestedPromptDelta:
            'boost neon cyan lightsaber bloom and sharpen cyberpunk armor rim light',
          rationale:
            '16-bit silhouette readability, cyberpunk moon-base palette lock, and top-left neon rim lighting verified.',
        }),
      );
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('{}');
  });

  await new Promise((resolvePromise) => {
    server.listen(BRIDGE_PORT, '127.0.0.1', resolvePromise);
  });
  return server;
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
        background: radial-gradient(circle, rgba(255,255,255,0.96) 0%, rgba(34,211,238,0.88) 45%, rgba(99,102,241,0.2) 100%);
        border: 2px solid #ecfeff;
        box-shadow: 0 0 18px rgba(34,211,238,0.85), 0 4px 12px rgba(2,6,23,0.75);
        pointer-events: none;
        z-index: 2147483647;
        transform: translate3d(-100px, -100px, 0);
        transition: transform 36ms linear;
      }
      .__nibgrid-demo-ripple {
        position: fixed;
        width: 34px; height: 34px;
        margin-left: -17px; margin-top: -17px;
        border-radius: 9999px;
        border: 2.5px solid #22d3ee;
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
        max-width: 600px;
        padding: 10px 16px;
        border-radius: 12px;
        background: rgba(15, 23, 42, 0.91);
        border: 1px solid rgba(34, 211, 238, 0.55);
        box-shadow: 0 12px 32px rgba(2, 6, 23, 0.76);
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
        color: #22d3ee;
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
      <div id="__nibgrid-demo-banner-kicker">GOOGLE ANTIGRAVITY × NIBGRID</div>
      <div id="__nibgrid-demo-banner-title">Connecting Google Antigravity Bridge...</div>
      <div id="__nibgrid-demo-banner-sub">Cyberpunk Lightsaber Cat vs. Bad Robots on a Space Moon Base</div>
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

async function moveAndClick(page, locator, pauseBeforeMs = 200, pauseAfterMs = 400) {
  await locator.scrollIntoViewIfNeeded();
  await locator.waitFor({ state: 'visible', timeout: 20_000 });
  const box = await locator.boundingBox();
  if (box) {
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy, { steps: 14 });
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

  const bridgeServer = await startAntigravityBridgeServer();
  const previewServer = await startPreviewServer();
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
      { k: `CHAPTER 0${index} / 08 · GOOGLE ANTIGRAVITY`, t: title, s: subtitle },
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

    // Chapter 1: Connect Google Antigravity Loopback Bridge
    await beginChapter(
      'antigravity-vault',
      1,
      'Connect Google Antigravity Bridge',
      'Configure stateful Google Antigravity Loopback Bridge (127.0.0.1:4188) in Provider Vault',
      page,
    );
    await moveAndClick(page, page.getByTestId('nav-provider-vault'), 200, 350);
    await page.getByTestId('provider-vault-modal').waitFor({ state: 'visible' });
    await page.getByTestId('vault-kind-select').selectOption('antigravity-bridge');
    await page.getByTestId('vault-model-input').fill('google-antigravity-image-v2');
    await page.getByTestId('vault-api-key-input').fill('nbg_antigravity_demo');
    await moveAndClick(page, page.getByTestId('vault-save-provider-btn'), 200, 350);
    const bridgeCard = page
      .locator('[data-testid^="provider-card-"]', {
        hasText: 'Google Antigravity Loopback Bridge',
      })
      .first();
    await bridgeCard.waitFor({ state: 'visible' });
    await moveAndClick(page, bridgeCard.locator('[data-testid^="test-provider-"]'), 200, 500);
    await bridgeCard
      .locator('[data-testid^="provider-test-status-"]')
      .waitFor({ state: 'visible' });
    await moveAndClick(page, page.getByTestId('close-vault-btn'), 200, 350);
    endChapter();

    // Chapter 2: Prompt Cyberpunk Lightsaber Cat on Space Moon Base
    await beginChapter(
      'director-anchor',
      2,
      'Antigravity Style Anchor: Lightsaber Cat',
      'Prompt red cat with glowing cyan lightsaber vs. bad robots on a cyberpunk moon base',
      page,
    );
    await page.getByTestId('new-project-name').fill('Cyber Cat: Moon Base');
    await moveAndClick(page, page.getByTestId('hub-director-studio-btn'), 180, 400);
    await page.getByTestId('director-studio-view').waitFor({ state: 'visible', timeout: 15_000 });
    await page
      .getByTestId('director-prompt-input')
      .fill(
        '16-bit cyberpunk sci-fi platformer: red cat with glowing cyan lightsaber fighting bad robots on a space moon base',
      );
    await page.getByTestId('director-tier-select').selectOption('full-genai');
    await moveAndClick(page, page.getByTestId('director-start-btn'), 250, 500);
    await page.getByTestId('director-anchor-gate').waitFor({ state: 'visible', timeout: 25_000 });
    await page.getByTestId('director-anchor-gate').scrollIntoViewIfNeeded();
    await page.waitForTimeout(1300);
    await page.screenshot({ path: resolve(PUBLIC_DEMO_DIR, 'demo-poster.png'), fullPage: false });
    endChapter();

    // Chapter 3: Approve Anchor & Build Full Cyberpunk Moon Base DAG
    await beginChapter(
      'director-dag',
      3,
      'Build Cyberpunk Moon Base Cast & World',
      'Antigravity synthesizes Crimson Cyber Cat, Rogue Lunar Droid, Overseer Mech-9 & Moon Base',
      page,
    );
    await moveAndClick(page, page.getByTestId('director-approve-build-btn'), 220, 400);
    await page.getByTestId('director-completion-bar').waitFor({ state: 'visible', timeout: 45_000 });
    await page.getByTestId('director-dag-board').scrollIntoViewIfNeeded();
    await page.waitForTimeout(1400);
    endChapter();

    // Chapter 4: Stateful Antigravity Fork & Critique in Sprite Studio
    await beginChapter(
      'antigravity-fork',
      4,
      'Stateful Antigravity Fork & Critique',
      'Fork previousInteractionId into a glowing cyan lightsaber slash + 96/100 vision critique',
      page,
    );
    await moveAndClick(page, page.getByTestId('nav-sprite-studio'), 180, 400);
    await page.getByTestId('sprite-studio').waitFor({ state: 'visible' });
    await page
      .getByTestId('sketch-upload-input')
      .setInputFiles(resolve(ANTIGRAVITY_ASSETS_DIR, 'cat-lightsaber-hero.png'));
    const bridgeOptVal = await page
      .getByTestId('provider-select')
      .locator('option', { hasText: 'Google Antigravity Loopback Bridge' })
      .first()
      .getAttribute('value');
    if (bridgeOptVal) {
      await page.getByTestId('provider-select').selectOption(bridgeOptVal);
    }
    await page.getByTestId('variant-count-select').selectOption('1');
    const beforeGenCount = await page.locator('[data-node-kind="generation"]').count();
    await page.getByTestId('prompt-delta-input').fill('crimson cat hero idle stance');
    await moveAndClick(page, page.getByTestId('generate-btn'), 180, 450);
    await page.waitForFunction(
      (minCount) => document.querySelectorAll('[data-node-kind="generation"]').length > minCount,
      beforeGenCount,
    );
    await page
      .getByTestId('prompt-delta-input')
      .fill('cyberpunk glowing cyan lightsaber energy slash lunge');
    await moveAndClick(page, page.getByTestId('generate-btn'), 200, 450);
    await page.waitForFunction(
      (minCount) => document.querySelectorAll('[data-node-kind="generation"]').length > minCount + 1,
      beforeGenCount,
    );
    await page.getByTestId('bridge-critique-score').waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(1100);
    endChapter();

    // Chapter 5: Live 2D Neon Point Lighting on Lightsaber Cat
    await beginChapter(
      'lighting-baker',
      5,
      'Live 2D Neon Lighting Baker',
      'Real-time PointLight2D tangent-normal relighting on the Antigravity lightsaber cat sprite',
      page,
    );
    await moveAndClick(page, page.getByTestId('open-postprocess-btn'), 180, 400);
    await page.getByTestId('postprocess-inspector').waitFor({ state: 'visible' });
    const lightingBtn = page.getByTestId('open-lighting-baker-btn');
    if (await lightingBtn.isVisible().catch(() => false)) {
      await moveAndClick(page, lightingBtn, 200, 400);
      await page.getByTestId('lighting-baker-panel').waitFor({ state: 'visible', timeout: 10_000 });
      const stageBox = await page.getByTestId('lighting-baker-stage').boundingBox();
      if (stageBox) {
        await page.mouse.move(stageBox.x + stageBox.width * 0.25, stageBox.y + stageBox.height * 0.3, {
          steps: 10,
        });
        await page.mouse.down();
        await page.mouse.move(stageBox.x + stageBox.width * 0.78, stageBox.y + stageBox.height * 0.35, {
          steps: 16,
        });
        await page.mouse.move(stageBox.x + stageBox.width * 0.52, stageBox.y + stageBox.height * 0.74, {
          steps: 16,
        });
        await page.mouse.up();
      }
      await page.waitForTimeout(450);
      await moveAndClick(page, page.getByTestId('lighting-baker-close-btn'), 180, 350);
    } else {
      await moveAndClick(page, page.getByTestId('inspector-tab-normal'), 200, 1100);
    }
    endChapter();

    // Chapter 6: Interactive Combat Playtest (Cat vs. Bad Robots!)
    await beginChapter(
      'entities-playtest',
      6,
      'Entities & Live Lightsaber Playtest',
      'Inspect Crimson Cyber Cat, Rogue Lunar Droid & Overseer Mech-9 — slash live in browser',
      page,
    );
    await moveAndClick(page, page.getByTestId('nav-entities'), 200, 650);
    const playtestBtn = page.getByTestId('entity-playtest-crimson_cyber_cat');
    await playtestBtn.waitFor({ state: 'visible', timeout: 15_000 });
    await page.waitForTimeout(900);
    await moveAndClick(page, playtestBtn, 220, 450);
    await page.getByTestId('playtest-stage-modal').waitFor({ state: 'visible', timeout: 10_000 });
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(650);
    await page.keyboard.press('Space');
    await page.waitForTimeout(450);
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(300);
    await page.keyboard.press('Space');
    await page.keyboard.up('ArrowRight');
    await page.waitForTimeout(750);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
    endChapter();

    // Chapter 7: 10-Task ModelRouter & Agentic Composer
    await beginChapter(
      'model-router',
      7,
      '10-Task ModelRouter & Agentic Composer',
      'Inspect Google Antigravity ACP routing, latency/cost ledger & Cmd+L Studio tools',
      page,
    );
    await moveAndClick(page, page.getByTestId('nav-models-btn'), 180, 1200);
    await page.getByTestId('model-providers-panel').waitFor({ state: 'visible' });
    await moveAndClick(page, page.getByTestId('close-models-btn'), 180, 350);
    await moveAndClick(page, page.getByTestId('nav-composer-btn'), 180, 1100);
    const closeComposerBtn = page.getByTestId('composer-close-btn');
    if (await closeComposerBtn.isVisible().catch(() => false)) {
      await moveAndClick(page, closeComposerBtn, 180, 350);
    } else {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(350);
    }
    endChapter();

    // Chapter 8: Ship Cyber Cat: Moon Base to Godot 4
    await beginChapter(
      'ship-godot',
      8,
      'Ship Cyber Cat: Moon Base to Godot 4',
      '100% Release Readiness, Feel Presets, Playtest Audit & turnkey F5 Godot 4.3+ export',
      page,
    );
    await moveAndClick(page, page.getByTestId('nav-ship-godot'), 200, 750);
    await page.getByTestId('game-readiness-card').waitFor({ state: 'visible' });
    await page.mouse.move(680, 360, { steps: 14 });
    await page.waitForTimeout(850);
    await page.mouse.wheel(0, 340);
    await page.waitForTimeout(1150);
    endChapter();

    const videoHandle = page.video();
    await ctx.close();
    recordedVideoPath = (await videoHandle?.path()) ?? '';
  } finally {
    await browser.close();
    previewServer.kill();
    bridgeServer.close();
  }

  if (!recordedVideoPath || !existsSync(recordedVideoPath)) {
    throw new Error('Playwright failed to flush recorded WebM video');
  }

  const webmDest = resolve(PUBLIC_DEMO_DIR, 'nibgrid-demo.webm');
  const mp4Dest = resolve(PUBLIC_DEMO_DIR, 'nibgrid-demo.mp4');
  const gifDest = resolve(DOCS_MEDIA_DIR, 'nibgrid-demo.gif');

  copyFileSync(recordedVideoPath, webmDest);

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
    title: 'Google Antigravity × Nibgrid: Cyber Cat Moon Base Walkthrough',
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
