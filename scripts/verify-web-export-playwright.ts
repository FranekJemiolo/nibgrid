import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { computeRgbaFrameDiff, computeRgbaFrameVariance } from '../src/export/godotWebExport.ts';
import { decodePngBytesToRgba } from '../src/processing/png.ts';

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.pck': 'application/octet-stream',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

function startStaticNoCoepServer(rootDir: string): Promise<{ server: Server; url: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer((req, res) => {
      const reqPath = (req.url ?? '/').split('?')[0] ?? '/';
      const rel = normalize(reqPath === '/' ? '/index.html' : reqPath).replace(/^(\.\.[/\\])+/, '');
      const filePath = join(rootDir, rel);
      if (
        !filePath.startsWith(rootDir) ||
        !existsSync(filePath) ||
        statSync(filePath).isDirectory()
      ) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      createReadStream(filePath).pipe(res);
    });
    server.on('error', rejectPromise);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        rejectPromise(new Error('Failed binding static HTTP server.'));
        return;
      }
      resolvePromise({ server, url: `http://127.0.0.1:${addr.port}/index.html` });
    });
  });
}

async function main() {
  const webDirArg = process.argv[2]?.trim();
  if (!webDirArg) {
    console.error(
      'Usage: node --experimental-strip-types scripts/verify-web-export-playwright.ts <webExportDir>',
    );
    process.exit(1);
  }
  const webDir = resolve(webDirArg);
  const { server, url } = await startStaticNoCoepServer(webDir);
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
    ],
  });

  try {
    const context = await browser.newContext({ viewport: { width: 960, height: 540 } });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    const startMs = Date.now();
    const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
    if (!response || response.status() !== 200) {
      throw new Error(`Failed loading ${url}: status=${response?.status()}`);
    }

    const headers = response.headers();
    if (headers['cross-origin-embedder-policy'] || headers['cross-origin-opener-policy']) {
      throw new Error(
        'Unexpected COEP/COOP header present on single-threaded Web export response.',
      );
    }

    const crossOriginIsolated = await page.evaluate(() => window.crossOriginIsolated);
    if (crossOriginIsolated) {
      throw new Error('Expected window.crossOriginIsolated === false without COEP headers.');
    }

    const canvas = page.locator('canvas').first();
    await canvas.waitFor({ state: 'visible', timeout: 10_000 });

    let initialVariance = 0;
    let beforeRgba: Uint8ClampedArray | null = null;
    while (Date.now() - startMs < 10_000) {
      const box = await canvas.boundingBox();
      if (box && box.width > 10 && box.height > 10) {
        const shot = await canvas.screenshot();
        const decoded = await decodePngBytesToRgba(new Uint8Array(shot));
        const variance = computeRgbaFrameVariance(decoded.rgba);
        if (variance > 15) {
          initialVariance = variance;
          beforeRgba = decoded.rgba;
          break;
        }
      }
      await page.waitForTimeout(200);
    }

    const renderTimeMs = Date.now() - startMs;
    if (!beforeRgba || initialVariance <= 15) {
      throw new Error(
        `Web export canvas stayed blank after ${renderTimeMs}ms (variance=${initialVariance}, pageErrors=${pageErrors.join(';')}, consoleErrors=${consoleErrors.join(';')})`,
      );
    }

    // Focus bottom-right quadrant of canvas without hitting StartButton before sampling input response
    const box = await canvas.boundingBox();
    if (!box) {
      throw new Error('Canvas bounding box disappeared.');
    }
    await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.8);
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(450);
    await page.keyboard.up('ArrowRight');
    await page.keyboard.down('Space');
    await page.waitForTimeout(120);
    await page.keyboard.up('Space');
    await page.waitForTimeout(250);

    const afterShot = await canvas.screenshot();
    const afterDecoded = await decodePngBytesToRgba(new Uint8Array(afterShot));
    const diff = computeRgbaFrameDiff(beforeRgba, afterDecoded.rgba);

    if (diff.changedRatio <= 0.002 || diff.meanAbsDiff <= 0.25) {
      throw new Error(
        `Simulated arrow-key input did not visibly change rendered frame: ${JSON.stringify(diff)}`,
      );
    }
    if (pageErrors.length > 0) {
      throw new Error(`Uncaught pageerror during Web export playback: ${pageErrors.join(' | ')}`);
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          crossOriginIsolated,
          renderTimeMs,
          initialVariance,
          diff,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
    await new Promise<void>((r) => server.close(() => r()));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
