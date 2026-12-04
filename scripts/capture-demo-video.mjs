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
import { join, resolve } from 'node:path';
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
const ORIGIN_URL = 'http://127.0.0.1:4178';
const BRIDGE_SCRIPT = resolve(process.cwd(), '.agents/skills/nibgrid/scripts/nibgrid_bridge.py');
const PUBLIC_DEMO_DIR = resolve(process.cwd(), 'public/demo');
const DOCS_MEDIA_DIR = resolve(process.cwd(), 'docs/media');
const MP4_FPS = 12;
const VIEWPORT = { width: 1280, height: 720 };
const BRIDGE_PORT = 4188;
const BRIDGE_TOKEN = 'nbg_live_demo_session_token_v3';

function findFfmpegBinary() {
  // Prefer a full system ffmpeg (has PNG decoder); Playwright's bundled build is minimal.
  try {
    const sys = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['ffmpeg'], {
      encoding: 'utf8',
    })
      .trim()
      .split('\n')[0];
    if (sys) return sys;
  } catch {
    // fall through to Playwright's bundled ffmpeg
  }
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

// Playwright's bundled ffmpeg is a minimal VP8/VP9 build: it can ENCODE png but has no PNG
// DECODER, so `-i frame-%05d.png` fails. Probe the binary instead of assuming.
function ffmpegCanDecodePng(bin) {
  try {
    const out = execFileSync(bin, ['-hide_banner', '-decoders'], { encoding: 'utf8' });
    return /\bpng\b/.test(out);
  } catch {
    return false;
  }
}

function encodeWebmFromPngFrames(ffmpegBin, framesDir, workDir, fps, webmDest) {
  if (ffmpegCanDecodePng(ffmpegBin)) {
    execFileSync(
      ffmpegBin,
      ['-y', '-r', String(fps), '-i', join(framesDir, 'frame-%05d.png'), '-c:v', 'libvpx-vp9', '-b:v', '1600k', webmDest],
      { stdio: 'inherit' },
    );
    return 'png-direct';
  }
  if (process.platform !== 'darwin') {
    throw new Error(
      'Selected ffmpeg cannot decode PNG. Install a full ffmpeg (brew/apt install ffmpeg) and put it on PATH.',
    );
  }
  // macOS fallback: convert frames to JPEG with sips, then feed concatenated MJPEG
  // (the mjpeg decoder + image2pipe demuxer ARE present in Playwright's ffmpeg).
  const jpgDir = join(workDir, 'jpg-frames');
  mkdirSync(jpgDir, { recursive: true });
  const pngPaths = readdirSync(framesDir)
    .filter((f) => f.endsWith('.png'))
    .sort()
    .map((f) => join(framesDir, f));
  // Batch to stay under ARG_MAX for long recordings.
  for (let i = 0; i < pngPaths.length; i += 200) {
    execFileSync(
      'sips',
      ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', ...pngPaths.slice(i, i + 200), '--out', jpgDir],
      { stdio: 'ignore' },
    );
  }
  const mjpegPath = join(workDir, 'all.mjpeg');
  writeFileSync(
    mjpegPath,
    Buffer.concat(
      readdirSync(jpgDir)
        .filter((f) => f.endsWith('.jpg'))
        .sort()
        .map((f) => readFileSync(join(jpgDir, f))),
    ),
  );
  execFileSync(
    ffmpegBin,
    ['-y', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-r', String(fps), '-i', mjpegPath, '-c:v', 'libvpx-vp9', '-b:v', '1600k', webmDest],
    { stdio: 'inherit' },
  );
  return 'sips-mjpeg';
}

async function startPythonAntigravityBridge(queueDir) {
  const args = [
    BRIDGE_SCRIPT,
    '--port',
    String(BRIDGE_PORT),
    '--token',
    BRIDGE_TOKEN,
    '--allow-origin',
    ORIGIN_URL,
  ];
  if (queueDir) {
    mkdirSync(join(queueDir, 'pending'), { recursive: true });
    mkdirSync(join(queueDir, 'completed'), { recursive: true });
    args.push('--agent-queue', queueDir, '--queue-timeout', '300');
  } else if (!process.env.GEMINI_API_KEY) {
    throw new Error(
      'Set LIVE_AGENT_QUEUE_DIR (live Google Antigravity queue) or GEMINI_API_KEY for live model invocation.',
    );
  }

  const child = spawn('python3', args, {
    cwd: process.cwd(),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (chunk) => process.stdout.write(chunk));
  child.stderr?.on('data', (chunk) => process.stderr.write(chunk));

  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${BRIDGE_PORT}/v1/health`);
      if (res.ok) return child;
    } catch {
      // Wait for nibgrid_bridge.py to bind
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill();
  throw new Error(`nibgrid_bridge.py failed to start on 127.0.0.1:${BRIDGE_PORT}`);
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
  let activeTimer = null;
  let reqStartedAt = 0;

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
        transition: transform 32ms linear;
      }
      .__nibgrid-demo-ripple {
        position: fixed;
        width: 34px; height: 34px;
        margin-left: -17px; margin-top: -17px;
        border-radius: 9999px;
        border: 2.5px solid #22d3ee;
        pointer-events: none;
        z-index: 2147483646;
        animation: __nibgridRipple 460ms cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
      }
      @keyframes __nibgridRipple {
        0% { transform: scale(0.5); opacity: 0.95; }
        100% { transform: scale(2.1); opacity: 0; }
      }
      #__nibgrid-demo-banner {
        position: fixed;
        left: 20px; bottom: 16px;
        max-width: 580px;
        padding: 10px 15px;
        border-radius: 12px;
        background: rgba(15, 23, 42, 0.92);
        border: 1px solid rgba(34, 211, 238, 0.55);
        box-shadow: 0 12px 32px rgba(2, 6, 23, 0.78);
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
        font-size: 14px;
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
      #__nibgrid-wire-hud {
        position: fixed;
        right: 18px; bottom: 16px;
        width: 440px;
        padding: 9px 13px;
        border-radius: 12px;
        background: rgba(2, 6, 23, 0.92);
        border: 1px solid rgba(99, 102, 241, 0.55);
        box-shadow: 0 12px 30px rgba(2, 6, 23, 0.78);
        backdrop-filter: blur(8px);
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        color: #e2e8f0;
        pointer-events: none;
        z-index: 2147483645;
      }
      #__nibgrid-wire-head {
        display: flex;
        justify-content: space-between;
        font-size: 10px;
        font-weight: 700;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: #a5b4fc;
        margin-bottom: 4px;
      }
      #__nibgrid-wire-line {
        font-size: 11px;
        color: #f8fafc;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      #__nibgrid-wire-meta {
        font-size: 10px;
        color: #94a3b8;
        margin-top: 2px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
    `;
    document.head.appendChild(style);

    const cursor = document.createElement('div');
    cursor.id = '__nibgrid-demo-cursor';
    document.body.appendChild(cursor);

    const banner = document.createElement('div');
    banner.id = '__nibgrid-demo-banner';
    banner.innerHTML = `
      <div id="__nibgrid-demo-banner-kicker">GOOGLE ANTIGRAVITY × NIBGRID (LIVE)</div>
      <div id="__nibgrid-demo-banner-title">Booting Live Nibgrid Studio...</div>
      <div id="__nibgrid-demo-banner-sub">Hand-drawn sketch + real 127.0.0.1:4188 Antigravity model invocation</div>
    `;
    document.body.appendChild(banner);

    const wire = document.createElement('div');
    wire.id = '__nibgrid-wire-hud';
    wire.innerHTML = `
      <div id="__nibgrid-wire-head">
        <span>ANTIGRAVITY BRIDGE · 127.0.0.1:4188</span>
        <span id="__nibgrid-wire-badge">IDLE</span>
      </div>
      <div id="__nibgrid-wire-line">Waiting for Studio invocation...</div>
      <div id="__nibgrid-wire-meta">nibgrid_bridge.py v0.3.0 (--agent-queue live)</div>
    `;
    document.body.appendChild(wire);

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
        setTimeout(() => ripple.remove(), 500);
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

  window.__nibgridWireStatus = (state, line, meta) => {
    ensureOverlay();
    if (activeTimer) {
      clearInterval(activeTimer);
      activeTimer = null;
    }
    const badgeEl = document.getElementById('__nibgrid-wire-badge');
    const lineEl = document.getElementById('__nibgrid-wire-line');
    const metaEl = document.getElementById('__nibgrid-wire-meta');
    if (lineEl) lineEl.textContent = line;
    if (metaEl) metaEl.textContent = meta;
    if (!badgeEl) return;

    if (state === 'pending') {
      reqStartedAt = performance.now();
      badgeEl.style.color = '#fbbf24';
      badgeEl.textContent = 'LIVE 0.0s';
      activeTimer = setInterval(() => {
        const sec = ((performance.now() - reqStartedAt) / 1000).toFixed(1);
        badgeEl.textContent = `LIVE ${sec}s`;
      }, 150);
    } else if (state === 'ok') {
      badgeEl.style.color = '#34d399';
      badgeEl.textContent = '200 OK';
    } else {
      badgeEl.style.color = '#a5b4fc';
      badgeEl.textContent = 'READY';
    }
  };

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', ensureOverlay);
  } else {
    ensureOverlay();
  }
};

async function moveAndClick(page, locator, pauseBeforeMs = 180, pauseAfterMs = 350) {
  await locator.scrollIntoViewIfNeeded();
  await locator.waitFor({ state: 'visible', timeout: 20_000 });
  const box = await locator.boundingBox();
  if (box) {
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy, { steps: 12 });
    await page.waitForTimeout(pauseBeforeMs);
    await page.mouse.click(cx, cy);
  } else {
    await locator.click();
  }
  await page.waitForTimeout(pauseAfterMs);
}

async function drawStroke(page, box, normPoints, stepsPerSegment = 7) {
  if (!normPoints.length) return;
  const toAbs = ([nx, ny]) => [box.x + nx * box.width, box.y + ny * box.height];
  const [sx, sy] = toAbs(normPoints[0]);
  await page.mouse.move(sx, sy, { steps: 6 });
  await page.mouse.down();
  for (let i = 1; i < normPoints.length; i += 1) {
    const [tx, ty] = toAbs(normPoints[i]);
    await page.mouse.move(tx, ty, { steps: stepsPerSegment });
  }
  await page.mouse.up();
  await page.waitForTimeout(70);
}

async function drawCatLightsaberRoughSketch(page) {
  await moveAndClick(page, page.getByTestId('tool-sketch-pen'), 140, 150);
  const canvas = page.getByTestId('sketch-canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (!box) throw new Error('sketch-canvas boundingBox unavailable');

  // 1. Cat head silhouette + pointy cat ears
  await drawStroke(page, box, [
    [0.37, 0.25],
    [0.39, 0.12],
    [0.44, 0.2],
    [0.49, 0.2],
    [0.54, 0.12],
    [0.56, 0.25],
    [0.54, 0.36],
    [0.46, 0.39],
    [0.39, 0.36],
    [0.37, 0.25],
  ]);
  // 2. Cat eyes & whiskers
  await drawStroke(page, box, [
    [0.42, 0.27],
    [0.45, 0.27],
  ]);
  await drawStroke(page, box, [
    [0.49, 0.27],
    [0.52, 0.27],
  ]);
  await drawStroke(page, box, [
    [0.31, 0.31],
    [0.38, 0.32],
  ]);
  await drawStroke(page, box, [
    [0.55, 0.32],
    [0.62, 0.3],
  ]);
  // 3. Armored torso & pauldrons
  await drawStroke(page, box, [
    [0.35, 0.41],
    [0.58, 0.41],
    [0.55, 0.62],
    [0.39, 0.62],
    [0.35, 0.41],
  ]);
  // 4. Curved feline tail
  await drawStroke(page, box, [
    [0.38, 0.59],
    [0.25, 0.56],
    [0.19, 0.45],
    [0.23, 0.35],
  ]);
  // 5. Action stance legs
  await drawStroke(page, box, [
    [0.41, 0.62],
    [0.33, 0.84],
  ]);
  await drawStroke(page, box, [
    [0.52, 0.62],
    [0.61, 0.84],
  ]);
  // 6. Extended arm + Lightsaber hilt + glowing diagonal blade
  await drawStroke(page, box, [
    [0.57, 0.46],
    [0.68, 0.52],
  ]);
  await drawStroke(page, box, [
    [0.65, 0.55],
    [0.71, 0.49],
  ]);
  await drawStroke(
    page,
    box,
    [
      [0.69, 0.5],
      [0.88, 0.16],
    ],
    12,
  );
}

function buildTimeLapsedFramePlan(totalFrames, waitSpans, fps) {
  const keptIndices = [];
  for (let idx = 0; idx < totalFrames; idx += 1) {
    const t = idx / fps;
    const span = waitSpans.find((s) => t >= s.startSec && t <= s.endSec);
    if (!span) {
      keptIndices.push(idx);
      continue;
    }
    const spanDur = span.endSec - span.startSec;
    if (spanDur <= 2.4) {
      keptIndices.push(idx);
      continue;
    }
    // Keep opening 0.9s, accelerate middle to ~1.0s, and keep closing 0.7s
    const headEnd = span.startSec + 0.9;
    const tailStart = span.endSec - 0.7;
    if (t <= headEnd || t >= tailStart) {
      keptIndices.push(idx);
      continue;
    }
    const midDuration = Math.max(0.1, tailStart - headEnd);
    const midFrames = Math.max(1, Math.round(midDuration * fps));
    const stride = Math.max(2, Math.floor(midFrames / 10));
    const midIdx = Math.round((t - headEnd) * fps);
    if (midIdx % stride === 0) {
      keptIndices.push(idx);
    }
  }
  return keptIndices;
}

function mapOrigSecToCompressedSec(origSec, keptIndices, fps) {
  let countBefore = 0;
  for (const frameIdx of keptIndices) {
    if (frameIdx / fps <= origSec) countBefore += 1;
    else break;
  }
  return Number((countBefore / fps).toFixed(2));
}

async function main() {
  const queueDir = process.env.LIVE_AGENT_QUEUE_DIR?.trim() || '';
  const ffmpegBin = findFfmpegBinary();
  mkdirSync(PUBLIC_DEMO_DIR, { recursive: true });
  mkdirSync(DOCS_MEDIA_DIR, { recursive: true });

  const workDir = mkdtempSync(join(tmpdir(), 'nibgrid-live-demo-'));
  const rawFramesDir = join(workDir, 'raw-frames');
  const lapsedFramesDir = join(workDir, 'lapsed-frames');
  mkdirSync(rawFramesDir, { recursive: true });
  mkdirSync(lapsedFramesDir, { recursive: true });

  const bridgeProc = await startPythonAntigravityBridge(queueDir);
  const previewServer = await startPreviewServer();
  const browser = await chromium.launch({ headless: true });

  const chapters = [];
  const waitSpans = [];
  let activeWaitSpan = null;
  let recordedVideoPath = '';
  let videoStartMs = Date.now();

  const beginChapter = async (id, index, title, subtitle, page) => {
    const startSec = Number(((Date.now() - videoStartMs) / 1000).toFixed(2));
    await page.evaluate(
      ({ k, t, s }) => {
        window.__nibgridDemoCaption?.(k, t, s);
      },
      { k: `CHAPTER 0${index} / 08 · LIVE GOOGLE ANTIGRAVITY`, t: title, s: subtitle },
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

    page.on('request', (req) => {
      if (!req.url().startsWith(`http://127.0.0.1:${BRIDGE_PORT}/v1/`)) return;
      const path = new URL(req.url()).pathname;
      if (path === '/v1/generate' || path === '/v1/inpaint' || path === '/v1/critique') {
        activeWaitSpan = {
          path,
          startSec: Number(((Date.now() - videoStartMs) / 1000).toFixed(2)),
          endSec: Number(((Date.now() - videoStartMs) / 1000).toFixed(2)),
        };
        void page
          .evaluate((p) => {
            window.__nibgridWireStatus?.(
              'pending',
              `POST ${p} -> Invoking Google Antigravity...`,
              'Sending sketch + Art Bible constraints over 127.0.0.1:4188',
            );
          }, path)
          .catch(() => { });
      }
    });

    page.on('response', (res) => {
      if (!res.url().startsWith(`http://127.0.0.1:${BRIDGE_PORT}/v1/`)) return;
      const path = new URL(res.url()).pathname;
      if (path === '/v1/generate' || path === '/v1/inpaint' || path === '/v1/critique') {
        if (activeWaitSpan) {
          activeWaitSpan.endSec = Number(((Date.now() - videoStartMs) / 1000).toFixed(2));
          waitSpans.push(activeWaitSpan);
          activeWaitSpan = null;
        }
        void page
          .evaluate(
            ({ p, status }) => {
              window.__nibgridWireStatus?.(
                'ok',
                `POST ${p} <- Google Antigravity (${status})`,
                'Live PNG + stateful interactionId committed to DAG',
              );
            },
            { p: path, status: res.status() },
          )
          .catch(() => { });
      }
    });

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.getByTestId('project-hub').waitFor({ state: 'visible', timeout: 15_000 });

    // Chapter 1: Connect Live nibgrid_bridge.py in Provider Vault & verify 10-Task ModelRouter
    await beginChapter(
      'antigravity-vault',
      1,
      'Pair Live Antigravity Bridge & ModelRouter',
      'Connect nibgrid_bridge.py (127.0.0.1:4188) in Provider Vault and verify live ACP routing',
      page,
    );
    await moveAndClick(page, page.getByTestId('nav-provider-vault'), 160, 300);
    await page.getByTestId('provider-vault-modal').waitFor({ state: 'visible' });
    await page.getByTestId('vault-kind-select').selectOption('antigravity-bridge');
    await page.getByTestId('vault-model-input').fill('google-antigravity-image-v2');
    await page.getByTestId('vault-api-key-input').fill(BRIDGE_TOKEN);
    await moveAndClick(page, page.getByTestId('vault-save-provider-btn'), 160, 280);
    const bridgeCard = page
      .locator('[data-testid^="provider-card-"]', {
        hasText: 'Google Antigravity Loopback Bridge',
      })
      .first();
    await bridgeCard.waitFor({ state: 'visible' });
    await moveAndClick(page, bridgeCard.locator('[data-testid^="test-provider-"]'), 160, 420);
    await bridgeCard
      .locator('[data-testid^="provider-test-status-"]')
      .waitFor({ state: 'visible' });
    await moveAndClick(page, page.getByTestId('close-vault-btn'), 150, 240);
    await moveAndClick(page, page.getByTestId('nav-models-btn'), 150, 750);
    await page.getByTestId('model-providers-panel').waitFor({ state: 'visible' });
    await moveAndClick(page, page.getByTestId('close-models-btn'), 150, 240);
    endChapter();

    // Chapter 2: Create Project & Lock Cyberpunk Art Bible (Tutorial 1.1)
    await beginChapter(
      'art-bible',
      2,
      'Create Project & Lock Cyberpunk Art Bible',
      'Tutorial 1.1: Side-scroller top-left lighting, pixel-art grid & sci-fi moon base style prompt',
      page,
    );
    await page.getByTestId('new-project-name').fill('Cyber Cat: Moon Base');
    await moveAndClick(page, page.getByTestId('create-project-btn'), 160, 350);
    await page.getByTestId('art-bible-editor').waitFor({ state: 'visible' });
    await page
      .getByTestId('style-prompt-input')
      .fill(
        '16-bit cyberpunk sci-fi pixel art on a space moon base, deep indigo shadows, neon cyan & magenta rim lighting, crisp 1px dark outlines',
      );
    await page.waitForTimeout(450);
    await moveAndClick(page, page.getByTestId('go-to-studio-btn'), 180, 350);
    await page.getByTestId('sprite-studio').waitFor({ state: 'visible' });
    endChapter();

    // Chapter 3: Predraw Rough Lightsaber Cat Sketch + Web Worker Extraction (Tutorial 1.2)
    await beginChapter(
      'predraw-sketch',
      3,
      'Predraw Rough Cat + Lightsaber & Extract Lines',
      'Tutorial 1.2: Draw rough cat warrior + lightsaber strokes on canvas -> Web Worker center/norm',
      page,
    );
    await drawCatLightsaberRoughSketch(page);
    await moveAndClick(page, page.getByTestId('normalize-sketch-btn'), 200, 650);
    endChapter();

    // Chapter 4: Invoke Google Antigravity LIVE From Sketch + Stateful Slash Fork (Tutorial 1.3)
    await beginChapter(
      'live-antigravity-gen',
      4,
      'Invoke Google Antigravity From Sketch & Fork',
      'Live POST /v1/generate with drawn sketchPNG -> cyberpunk lightsaber cat -> stateful slash fork',
      page,
    );
    const bridgeOptVal = await page
      .getByTestId('provider-select')
      .locator('option', { hasText: 'Google Antigravity Loopback Bridge' })
      .first()
      .getAttribute('value');
    if (bridgeOptVal) {
      await page.getByTestId('provider-select').selectOption(bridgeOptVal);
    }
    await page.getByTestId('variant-count-select').selectOption('1');
    await page
      .getByTestId('prompt-delta-input')
      .fill(
        'red tabby cat cyber warrior in dark cyber-armor wielding glowing neon cyan lightsaber',
      );
    await moveAndClick(page, page.getByTestId('generate-btn'), 180, 200);
    await page.locator('[data-node-kind="generation"]').first().waitFor({
      state: 'visible',
      timeout: 240_000,
    });
    await page.waitForTimeout(950);
    await page.screenshot({ path: resolve(PUBLIC_DEMO_DIR, 'demo-poster.png'), fullPage: false });

    const beforeForkCount = await page.locator('[data-node-kind="generation"]').count();
    await page
      .getByTestId('prompt-delta-input')
      .fill('dynamic forward glowing cyan lightsaber energy slash lunge with sparks');
    await moveAndClick(page, page.getByTestId('generate-btn'), 180, 200);
    await page.waitForFunction(
      (minCount) => document.querySelectorAll('[data-node-kind="generation"]').length > minCount,
      beforeForkCount,
      { timeout: 240_000 },
    );
    await page.getByTestId('bridge-critique-score').waitFor({ state: 'visible', timeout: 120_000 });
    await page.waitForTimeout(950);
    endChapter();

    // Chapter 5: Director Studio Full Cyberpunk Moon Base & Bad Robots Build
    await beginChapter(
      'director-moonbase',
      5,
      'Director Studio: Moon Base & Bad Robots Live',
      'Plan Style Anchor + Full GenAI DAG invoking Antigravity for bad lunar robots, mech boss & moon base',
      page,
    );
    await moveAndClick(page, page.getByTestId('workspace-tab-style-vision'), 180, 350);
    await page.getByTestId('director-studio-view').waitFor({ state: 'visible', timeout: 15_000 });
    await page
      .getByTestId('director-prompt-input')
      .fill(
        '16-bit cyberpunk sci-fi platformer: red cat with glowing cyan lightsaber fighting bad robots on a space moon base',
      );
    await page.getByTestId('director-tier-select').selectOption('full-genai');
    await moveAndClick(page, page.getByTestId('director-start-btn'), 200, 200);
    await page.getByTestId('director-anchor-gate').waitFor({ state: 'visible', timeout: 240_000 });
    await page.waitForTimeout(650);
    await moveAndClick(page, page.getByTestId('director-approve-build-btn'), 180, 200);
    await page.getByTestId('director-completion-bar').waitFor({
      state: 'visible',
      timeout: 300_000,
    });
    await page.getByTestId('director-dag-board').scrollIntoViewIfNeeded();
    await page.waitForTimeout(950);
    endChapter();

    // Chapter 6: Live 2D Neon Point Lighting on Antigravity Cat
    await beginChapter(
      'lighting-baker',
      6,
      'Live 2D Neon Point Lighting Baker',
      'Real-time PointLight2D tangent-normal specular lighting across the generated sprite',
      page,
    );
    await moveAndClick(page, page.getByTestId('nav-sprite-studio'), 160, 350);
    await page.getByTestId('open-postprocess-btn').waitFor({ state: 'visible', timeout: 15_000 });
    await moveAndClick(page, page.getByTestId('open-postprocess-btn'), 160, 350);
    await page.getByTestId('postprocess-inspector').waitFor({ state: 'visible' });
    const lightingBtn = page.getByTestId('open-lighting-baker-btn');
    if (await lightingBtn.isVisible().catch(() => false)) {
      await moveAndClick(page, lightingBtn, 160, 350);
      await page.getByTestId('lighting-baker-panel').waitFor({ state: 'visible', timeout: 10_000 });
      const stageBox = await page.getByTestId('lighting-baker-stage').boundingBox();
      if (stageBox) {
        await page.mouse.move(stageBox.x + stageBox.width * 0.25, stageBox.y + stageBox.height * 0.3, {
          steps: 8,
        });
        await page.mouse.down();
        await page.mouse.move(stageBox.x + stageBox.width * 0.78, stageBox.y + stageBox.height * 0.35, {
          steps: 14,
        });
        await page.mouse.move(stageBox.x + stageBox.width * 0.52, stageBox.y + stageBox.height * 0.72, {
          steps: 14,
        });
        await page.mouse.up();
      }
      await page.waitForTimeout(400);
      await moveAndClick(page, page.getByTestId('lighting-baker-close-btn'), 160, 300);
    } else {
      await moveAndClick(page, page.getByTestId('inspector-tab-normal'), 160, 900);
    }
    endChapter();

    // Chapter 7: Entities & Live Lightsaber Combat Playtest (Tutorial Step 4)
    await beginChapter(
      'entities-playtest',
      7,
      'Entities & Live Lightsaber Combat Playtest',
      'Inspect generated Crimson Cyber Cat, Rogue Lunar Droid & Overseer Mech-9 -> slash live',
      page,
    );
    await moveAndClick(page, page.getByTestId('nav-entities'), 180, 550);
    const playtestBtn = page.getByTestId('entity-playtest-crimson_cyber_cat');
    await playtestBtn.waitFor({ state: 'visible', timeout: 15_000 });
    await page.waitForTimeout(750);
    await moveAndClick(page, playtestBtn, 180, 400);
    await page.getByTestId('playtest-stage-modal').waitFor({ state: 'visible', timeout: 10_000 });
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(550);
    await page.keyboard.press('Space');
    await page.waitForTimeout(400);
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(300);
    await page.keyboard.press('Space');
    await page.keyboard.up('ArrowRight');
    await page.waitForTimeout(650);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    endChapter();

    // Chapter 8: Ship Cyber Cat: Moon Base to Godot 4
    await beginChapter(
      'ship-godot',
      8,
      'Ship Cyber Cat: Moon Base to Godot 4',
      'Verified 0 broken res:// refs, Game-Feel presets, Storefront Kit .zip & F5 Godot export',
      page,
    );
    await moveAndClick(page, page.getByTestId('nav-ship-godot'), 180, 650);
    await page.getByTestId('game-readiness-card').waitFor({ state: 'visible' });
    await page.mouse.move(680, 360, { steps: 12 });
    await page.waitForTimeout(750);
    await page.mouse.wheel(0, 340);
    await page.waitForTimeout(950);
    endChapter();

    const videoHandle = page.video();
    await ctx.close();
    recordedVideoPath = (await videoHandle?.path()) ?? '';
  } finally {
    await browser.close();
    previewServer.kill();
    bridgeProc.kill();
  }

  if (!recordedVideoPath || !existsSync(recordedVideoPath)) {
    throw new Error('Playwright failed to flush recorded WebM video');
  }

  // Extract raw 12fps frames from full live session WebM
  execFileSync(
    ffmpegBin,
    [
      '-y',
      '-i',
      recordedVideoPath,
      '-r',
      String(MP4_FPS),
      '-vf',
      `scale=${VIEWPORT.width}:${VIEWPORT.height}`,
      join(rawFramesDir, 'frame-%05d.png'),
    ],
    { stdio: 'inherit' },
  );

  const rawFrames = readdirSync(rawFramesDir)
    .filter((f) => f.endsWith('.png'))
    .sort();
  const keptIndices = buildTimeLapsedFramePlan(rawFrames.length, waitSpans, MP4_FPS);

  for (let i = 0; i < keptIndices.length; i += 1) {
    const srcName = rawFrames[keptIndices[i]];
    const dstName = `frame-${String(i + 1).padStart(5, '0')}.png`;
    copyFileSync(join(rawFramesDir, srcName), join(lapsedFramesDir, dstName));
  }

  const exactDurationSec = Number((keptIndices.length / MP4_FPS).toFixed(2));
  for (let i = 0; i < chapters.length; i += 1) {
    const ch = chapters[i];
    ch.startSec = mapOrigSecToCompressedSec(ch.startSec, keptIndices, MP4_FPS);
    ch.endSec =
      i === chapters.length - 1
        ? exactDurationSec
        : mapOrigSecToCompressedSec(ch.endSec, keptIndices, MP4_FPS);
    ch.durationSec = Number(Math.max(0.5, ch.endSec - ch.startSec).toFixed(2));
  }

  const webmDest = resolve(PUBLIC_DEMO_DIR, 'nibgrid-demo.webm');
  const mp4Dest = resolve(PUBLIC_DEMO_DIR, 'nibgrid-demo.mp4');
  const gifDest = resolve(DOCS_MEDIA_DIR, 'nibgrid-demo.gif');

  // Playwright's bundled ffmpeg only enables image2pipe + mjpeg decoding (not image2/png),
  // so convert time-lapsed frames to MJPEG before muxing the VP9 WebM.
  const jpgDir = join(workDir, 'jpg-frames');
  mkdirSync(jpgDir, { recursive: true });
  const lapsedPaths = readdirSync(lapsedFramesDir)
    .filter((f) => f.endsWith('.png'))
    .sort()
    .map((f) => join(lapsedFramesDir, f));
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', ...lapsedPaths, '--out', jpgDir], {
    stdio: 'ignore',
  });
  const mjpegPath = join(workDir, 'all.mjpeg');
  const jpgPaths = readdirSync(jpgDir)
    .filter((f) => f.endsWith('.jpg'))
    .sort()
    .map((f) => readFileSync(join(jpgDir, f)));
  writeFileSync(mjpegPath, Buffer.concat(jpgPaths));

  // Re-encode WebM directly from time-lapsed frames so MP4, WebM, and GIF share identical chapters
  execFileSync(
    ffmpegBin,
    [
      '-y',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      '-r',
      String(MP4_FPS),
      '-i',
      mjpegPath,
      '-c:v',
      'libvpx-vp9',
      '-b:v',
      '1600k',
      webmDest,
    ],
    { stdio: 'inherit' },
  );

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
        lapsedFramesDir,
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
    title: 'Google Antigravity × Nibgrid (Live Invocation + Predrawing Walkthrough)',
    durationSec: exactDurationSec,
    rawRecordingDurationSec: Number((rawFrames.length / MP4_FPS).toFixed(2)),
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

  // Persist sanitized live bridge invocation log from nibgrid_bridge.py session-log.jsonl
  let bridgeCalls = [];
  if (queueDir && existsSync(join(queueDir, 'session-log.jsonl'))) {
    bridgeCalls = readFileSync(join(queueDir, 'session-log.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }
  writeFileSync(
    resolve(PUBLIC_DEMO_DIR, 'live-bridge-log.json'),
    `${JSON.stringify(
      {
        bridgeScript: '.agents/skills/nibgrid/scripts/nibgrid_bridge.py',
        bridgeVersion: '0.3.0',
        mode: queueDir ? 'live-agent-queue' : 'live-gemini-api',
        totalInvocations: bridgeCalls.length,
        waitSpans,
        invocations: bridgeCalls,
      },
      null,
      2,
    )}\n`,
    'utf8',
  );

  rmSync(workDir, { recursive: true, force: true });

  console.log(
    JSON.stringify(
      {
        ok: true,
        durationSec: exactDurationSec,
        rawFrames: rawFrames.length,
        keptFrames: keptIndices.length,
        bridgeInvocations: bridgeCalls.length,
        webmBytes: statSync(webmDest).size,
        mp4Bytes: encodeMeta?.mp4Bytes ?? statSync(mp4Dest).size,
        gifBytes: encodeMeta?.gifBytes ?? statSync(gifDest).size,
        gifFrames: encodeMeta?.gifFrames ?? 0,
        chaptersCount: chapters.length,
      },
      null,
      2,
    ),
  );
}

void main();
