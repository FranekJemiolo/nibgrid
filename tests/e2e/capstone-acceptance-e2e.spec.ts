import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { unzipSync } from 'fflate';
import { computeRgbaFrameDiff, computeRgbaFrameVariance } from '../../src/export/godotWebExport';
import { decodePngBytesToRgba, encodeRgbaToPngBytes } from '../../src/processing/png';
import {
  LIVE_LINK_PROTOCOL_VERSION,
  parseLiveLinkClientMessage,
} from '../../src/sync/liveLinkProtocol';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

const FROG_KNIGHT_GDD_SPEC_JSON = {
  title: 'Frog Knight: Flooded Castle',
  genre: 'metroidvania',
  pitch: 'An amphibious knight grapples across flooded parapets to depose the Crab King.',
  coreLoop:
    'Leap and Tongue Grapple across drowned ramparts -> slash crustacean guards -> drain floodgates -> defeat the Crab King.',
  abilities: [
    {
      id: 'tongue_grapple',
      name: 'Tongue Grapple',
      kind: 'grapple',
      cooldownSec: 0.6,
      strength: 350,
      enabled: true,
      description: 'Extends an elastic frog tongue onto chandelier hooks across chasms.',
      recipe: {
        archetype: 'tether',
        triggerInput: 'dash',
        durationSec: 0.4,
        parameters: { maxRangePx: 240, pullSpeedPx: 350 },
      },
    },
  ],
  enemies: [
    {
      id: 'barnacle_halberdier',
      displayName: 'Barnacle Halberdier',
      archetype: 'shield-patrol',
      maxHp: 70,
      moveSpeed: 90,
      attackDamage: 14,
      behaviorRecipe: 'patrol-and-lunge',
    },
  ],
  bossEncounters: [
    {
      id: 'crab_king',
      displayName: 'Crab King',
      archetype: 'armored-golem',
      roomSlug: 'flooded_throne',
      maxHp: 460,
      arenaMusicStem: 'boss',
      phases: [
        {
          phaseIndex: 1,
          hpThresholdRatio: 1.0,
          moveSpeedMultiplier: 1.0,
          attackPattern: 'pincer-slam',
          telegraphSec: 0.65,
          damage: 20,
        },
        {
          phaseIndex: 2,
          hpThresholdRatio: 0.5,
          moveSpeedMultiplier: 1.3,
          attackPattern: 'tidal-surge',
          telegraphSec: 0.45,
          damage: 28,
        },
      ],
    },
  ],
  progressionGates: [
    {
      id: 'gate_flooded_throne',
      fromRoomSlug: 'drowned_courtyard',
      toRoomSlug: 'flooded_throne',
      gateMechanism: 'ability-check',
      requiredAbilityId: 'tongue_grapple',
      hintText: 'Grapple across the flooded drawbridge to reach the Crab King.',
    },
  ],
  musicStems: [
    { id: 'explore', bpm: 98, rootMidi: 50, scale: 'dorian', energy: 0.45 },
    { id: 'combat', bpm: 132, rootMidi: 50, scale: 'minor', energy: 0.8 },
    { id: 'boss', bpm: 152, rootMidi: 45, scale: 'minor', energy: 0.95 },
  ],
  introCutscene: [
    {
      id: 'beat_flooded_castle',
      kind: 'camera_pan',
      durationSec: 1.0,
      targetOffsetPx: { x: 0, y: 40 },
    },
  ],
  targetPlaytimeMinutes: 18,
  maxAcceptableDeathRate: 0.35,
};

const TONGUE_GRAPPLE_GODOT4_GDSCRIPT = [
  'extends NibgridAbilityModule',
  'class_name NibgridTongueGrappleAbility',
  '',
  '@export var cooldown_sec: float = 0.6',
  '@export var max_range_px: float = 240.0',
  '@export var pull_speed_px: float = 350.0',
  'var _latched: bool = false',
  '',
  'func fire_tongue(origin: Vector2, target_dir: Vector2) -> Vector2:',
  '\tvar dir: Vector2 = target_dir.normalized() if target_dir.length() > 0.01 else Vector2.RIGHT',
  '\t_latched = true',
  '\treturn origin + dir * minf(max_range_px, 180.0)',
  '',
  'func run_self_test() -> Dictionary:',
  '\tvar pt: Vector2 = fire_tongue(Vector2.ZERO, Vector2.RIGHT)',
  '\treturn { "ok": _latched and pt.x > 0.0, "ability": "tongue_grapple" }',
].join('\n');

const CAPSTONE_WEB_PREVIEW_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Frog Knight Web Preview</title></head>
<body style="margin:0;background:#09111d;overflow:hidden;">
<canvas id="canvas" width="320" height="180" tabindex="0" style="width:100vw;height:100vh;display:block;"></canvas>
<script>
  const canvas = document.getElementById('canvas');
  const ctx = canvas.getContext('2d');
  let frogX = 48;
  function draw() {
    ctx.fillStyle = '#0b172a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#1e3a5f';
    ctx.fillRect(0, 140, canvas.width, 40);
    ctx.fillStyle = '#4ade80';
    ctx.fillRect(frogX, 108, 28, 32);
    ctx.fillStyle = '#f97316';
    ctx.fillRect(236, 92, 48, 48);
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') {
      frogX = Math.min(200, frogX + 44);
      draw();
    }
  });
  draw();
</script>
</body>
</html>`;

function buildTinySpritePngBytes(w = 32, h = 32): Buffer {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 6; y < h - 4; y++) {
    for (let x = 8; x < w - 8; x++) {
      const idx = (y * w + x) * 4;
      const isOutline = x === 8 || x === w - 9 || y === 6 || y === h - 5;
      rgba[idx] = isOutline ? 26 : 120;
      rgba[idx + 1] = isOutline ? 28 : 205;
      rgba[idx + 2] = isOutline ? 44 : 112;
      rgba[idx + 3] = 255;
    }
  }
  return Buffer.from(encodeRgbaToPngBytes(rgba, w, h));
}

test.describe('Capstone End-to-End Acceptance (Local Ollama + ComfyUI -> $0.00 -> Ready 100%)', () => {
  test('completes full Frog Knight vs Crab King workflow end-to-end with 100% readiness and $0.00 cost', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const outPng = buildTinySpritePngBytes(32, 32);
    let ollamaHits = 0;
    const comfyPrompts: string[] = [];
    const pushedFiles: Record<string, string> = {};
    const releaseDispatches: Array<{ authHeader?: string; body: unknown }> = [];

    // 1. Intercept local Ollama (127.0.0.1:11434)
    await page.route('http://127.0.0.1:11434/v1/**', async (routeReq) => {
      const req = routeReq.request();
      if (req.method() === 'OPTIONS') {
        await routeReq.fulfill({ status: 204, headers: CORS_HEADERS });
        return;
      }
      if (req.url().endsWith('/models')) {
        await routeReq.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: [{ id: 'llama3.2:latest' }] }),
        });
        return;
      }
      if (req.url().endsWith('/chat/completions')) {
        ollamaHits += 1;
        const bodyText = req.postData() ?? '';
        const isMechanics =
          bodyText.includes('run_self_test') ||
          bodyText.includes('GDScript') ||
          bodyText.includes('extends') ||
          bodyText.includes('mechanics-coder');
        const content = isMechanics
          ? TONGUE_GRAPPLE_GODOT4_GDSCRIPT
          : JSON.stringify(FROG_KNIGHT_GDD_SPEC_JSON);
        await routeReq.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: `capstone-ollama-${ollamaHits}`,
            model: 'llama3.2:latest',
            choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
          }),
        });
        return;
      }
      await routeReq.abort();
    });

    // 2. Intercept local ComfyUI (127.0.0.1:8188 HTTP & optional /ws telemetry socket)
    await page.routeWebSocket(/ws:\/\/127\.0\.0\.1:8188\/ws/, (ws) => {
      ws.onMessage(() => {});
    });
    await page.route('http://127.0.0.1:8188/**', async (routeReq) => {
      const req = routeReq.request();
      const url = req.url();
      if (req.method() === 'OPTIONS') {
        await routeReq.fulfill({ status: 204, headers: CORS_HEADERS });
        return;
      }
      if (url.endsWith('/system_stats') || url.endsWith('/object_info')) {
        await routeReq.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({ system: { os: 'posix', comfyui_version: '0.2.0' } }),
        });
        return;
      }
      if (url.endsWith('/upload/image')) {
        await routeReq.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: `capstone_upload_${comfyPrompts.length}.png`,
            subfolder: '',
            type: 'input',
          }),
        });
        return;
      }
      if (url.endsWith('/prompt')) {
        const pid = `capstone_prompt_${comfyPrompts.length + 1}`;
        comfyPrompts.push(pid);
        await routeReq.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt_id: pid }),
        });
        return;
      }
      if (url.includes('/history/')) {
        const pid = url.split('/history/').pop()!;
        await routeReq.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            [pid]: {
              outputs: {
                '7': { images: [{ filename: `${pid}.png`, subfolder: '', type: 'output' }] },
              },
            },
          }),
        });
        return;
      }
      if (url.includes('/view')) {
        await routeReq.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'image/png' },
          body: outPng,
        });
        return;
      }
      await routeReq.fulfill({ status: 200, headers: CORS_HEADERS, body: '{}' });
    });

    // 3. Intercept Live Godot Link WebSocket (127.0.0.1:41789)
    await page.routeWebSocket('ws://127.0.0.1:41789', (ws) => {
      let authed = false;
      ws.onMessage((raw) => {
        const msg = parseLiveLinkClientMessage(String(raw));
        if (msg.type === 'hello') {
          authed = msg.token === 'capstone-link-token';
          ws.send(
            JSON.stringify({
              version: LIVE_LINK_PROTOCOL_VERSION,
              id: msg.id,
              type: 'hello_ack',
              ok: authed,
              godotVersion: '4.3-stable',
              headless: false,
              projectName: 'FrogKnightFloodedCastle',
            }),
          );
          return;
        }
        if (!authed) return;
        if (msg.type === 'push_files') {
          for (const f of msg.files) {
            if (f.encoding === 'utf8') {
              pushedFiles[f.relativePath] = f.content;
            } else {
              pushedFiles[f.relativePath] = `[binary:${f.content.length}]`;
            }
          }
          ws.send(
            JSON.stringify({
              version: LIVE_LINK_PROTOCOL_VERSION,
              id: msg.id,
              type: 'push_files_ack',
              ok: true,
              writtenPaths: msg.files.map((f) => `res://${f.relativePath}`),
              importedCount: msg.files.length,
              elapsedMs: 18,
            }),
          );
        }
      });
    });

    // 4. Intercept Web Play Preview HTTP server & GitHub release dispatch
    await page.route('http://127.0.0.1:41799/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: CAPSTONE_WEB_PREVIEW_HTML,
      });
    });
    await page.route(
      'https://api.github.com/repos/acme/frog-knight/actions/workflows/export-game.yml/dispatches',
      async (route) => {
        const req = route.request();
        releaseDispatches.push({
          authHeader: req.headers().authorization,
          body: req.postDataJSON(),
        });
        await route.fulfill({ status: 204, body: '' });
      },
    );

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => window.localStorage.setItem('nibgrid.uxMode', 'pro'));
    await page.goto('/');

    // Step 1: Configure Ollama + ComfyUI in Vault & route tasks ($0.00 local execution)
    await page.getByTestId('nav-provider-vault').click();
    await page.getByTestId('vault-preset-ollama').click();
    await page.getByTestId('vault-model-input').fill('llama3.2:latest');
    await page.getByTestId('vault-save-provider-btn').click();
    await page.getByTestId('vault-kind-select').selectOption('comfyui');
    await page.getByTestId('vault-display-name-input').fill('ComfyUI Local Capstone');
    await page.getByTestId('vault-endpoint-input').fill('http://127.0.0.1:8188');
    await page.getByTestId('vault-save-provider-btn').click();
    await page.getByTestId('close-vault-btn').click();

    await page.getByTestId('nav-models-btn').click();
    await page.getByTestId('route-select-game-design-architect').selectOption('ollama-local');
    await page.getByTestId('route-select-mechanics-coder').selectOption('ollama-local');
    await page.getByTestId('route-select-planning-composer').selectOption('ollama-local');
    await page.getByTestId('route-select-sprite-inpaint').selectOption('comfyui-local');
    await expect(page.getByTestId('cost-ledger-total')).toContainText('$0.00');
    await page.getByTestId('close-models-btn').click();

    // Step 2: Create project & run Director GDD + DAG build
    await page.getByTestId('new-project-name').fill('Frog Knight: Flooded Castle');
    await page.getByTestId('create-project-btn').click();
    await expect(page.getByTestId('workspace-tab-style-vision')).toBeVisible();
    await page.getByTestId('workspace-tab-style-vision').click();

    await page.getByTestId('director-tier-select').selectOption('full-genai');
    await page
      .getByTestId('director-prompt-input')
      .fill('A frog knight fighting a giant crab king in a flooded castle');
    await page.getByTestId('director-generate-gdd-btn').click();
    await expect(page.getByTestId('director-gdd-panel')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('gdd-boss-summary')).toContainText('Crab King');

    await page.getByTestId('director-start-btn').click();
    await expect(page.getByTestId('director-anchor-gate')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('director-approve-build-btn').click();
    await expect(page.getByTestId('director-completion-bar')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('director-integrity-badge')).toContainText(
      '0 broken res:// refs',
    );

    // Step 3: Fill M76 Asset Needs to 100% (0 placeholders, 0 broken refs)
    await page.getByTestId('asset-manifest-generate-missing-btn').click();
    await expect(page.getByTestId('asset-manifest-coverage')).toContainText('(100%)', {
      timeout: 30_000,
    });
    await expect(page.getByTestId('asset-manifest-placeholder-status')).toContainText(
      '0 placeholder_* refs · 0 broken res:// refs',
    );

    // Step 4: Lock Hero Sheet & generate full 7-clip animation set via ComfyUI ControlNet
    await page.getByTestId('workspace-tab-cast-world').click();
    await expect(page.getByTestId('sprite-studio')).toBeVisible();
    await page.getByTestId('lock-hero-sheet-btn').click();
    await expect(page.getByTestId('hero-sheet-locked-badge')).toBeVisible({ timeout: 15_000 });

    await page.getByTestId('nav-entities').click();
    const firstAnimBtn = page.locator('[data-testid^="entity-animset-"]').first();
    await expect(firstAnimBtn).toBeVisible();
    await firstAnimBtn.click();
    await expect(page.getByTestId('entity-animset-report')).toContainText(
      'idle(4f), run(6f), jump(4f), fall(3f), attack(5f), hurt(3f), death(4f)',
      { timeout: 30_000 },
    );

    // Step 5: Ship to Godot -> Live Link push (< 1s), Feel tuning (< 2s), Web Preview (< 10s), Release Kit & Readiness 100%
    await page.getByTestId('workspace-tab-ship-godot').click();
    await page.getByTestId('live-link-token-input').fill('capstone-link-token');
    await page.getByTestId('live-link-connect-btn').click();
    await expect(page.getByTestId('live-link-status-badge')).toHaveText('connected');

    const pushStartMs = Date.now();
    await page.getByTestId('live-link-push-btn').click();
    await expect(page.getByTestId('live-link-activity-status')).toContainText('Pushed');
    await expect(page.getByTestId('live-link-activity-status')).toContainText('in 18ms)');
    expect(Date.now() - pushStartMs).toBeLessThan(5000);
    expect(pushedFiles['project.godot']).toBeDefined();
    expect(pushedFiles['main.tscn']).toBeDefined();
    expect(pushedFiles['export_presets.cfg']).toBeDefined();

    // Feel preset + live tweak (< 2s protocol sync, generous Playwright UI headroom for 2-vCPU CI)
    const feelStartMs = Date.now();
    await page.getByTestId('ship-feel-preset-heavy').click();
    await expect(page.getByTestId('ship-feel-apex-readout')).toContainText('Apex: 40.0 px');
    await page.getByTestId('ship-feel-input-gravity_up').fill('920');
    await expect(page.getByTestId('ship-feel-active-preset-badge')).toHaveText('Custom');
    expect(Date.now() - feelStartMs).toBeLessThan(5000);
    expect(pushedFiles['scripts/runtime/PlayerController.gd']).toContain('@export var gravity_up');

    // Web Play Preview (< 10s, zero COEP)
    await page.getByTestId('web-play-url-input').fill('http://127.0.0.1:41799/index.html');
    await page.getByTestId('web-play-launch-btn').click();
    const iframeEl = page.getByTestId('web-play-iframe');
    await expect(iframeEl).toBeVisible();
    const previewCanvas = page.frameLocator('[data-testid="web-play-iframe"]').locator('#canvas');
    await expect(previewCanvas).toBeVisible({ timeout: 10_000 });
    expect(await previewCanvas.evaluate(() => window.crossOriginIsolated)).toBe(false);
    const frame0 = await decodePngBytesToRgba(new Uint8Array(await iframeEl.screenshot()));
    expect(computeRgbaFrameVariance(frame0.rgba)).toBeGreaterThan(10);
    await previewCanvas.click({ force: true });
    await page.keyboard.press('ArrowRight');
    const frame1 = await decodePngBytesToRgba(new Uint8Array(await iframeEl.screenshot()));
    expect(computeRgbaFrameDiff(frame0.rgba, frame1.rgba).changedRatio).toBeGreaterThan(0.005);

    // 4-platform Release Pipeline + Storefront Kit + workflow_dispatch
    await expect(page.getByTestId('release-platform-badge-web')).toBeVisible();
    await expect(page.getByTestId('release-platform-badge-windows')).toBeVisible();
    await expect(page.getByTestId('release-platform-badge-macos')).toBeVisible();
    await expect(page.getByTestId('release-platform-badge-linux')).toBeVisible();

    const storefrontDownload = page.waitForEvent('download');
    await page.getByTestId('ship-storefront-kit-btn').click();
    const kitZipPath = await (await storefrontDownload).path();
    const kitFiles = unzipSync(new Uint8Array(await readFile(kitZipPath!)));
    expect(Object.keys(kitFiles).some((f) => f.endsWith('.png'))).toBe(true);

    await page.getByTestId('release-vault-token-input').fill('ghp_capstone_secret_token');
    await page.getByTestId('release-save-vault-token-btn').click();
    await page.getByTestId('release-github-repo-input').fill('acme/frog-knight');
    await page.getByTestId('release-version-input').fill('1.0.0');
    await page.getByTestId('release-itch-target-input').fill('acme/frog-knight');
    await page.getByTestId('ship-release-dispatch-btn').click();
    await expect(page.getByTestId('ship-release-status')).toContainText(
      'Dispatched export-game.yml',
    );
    expect(releaseDispatches).toHaveLength(1);
    expect(releaseDispatches[0]?.authHeader).toBe('Bearer ghp_capstone_secret_token');

    // Import passing headless playtest_report.json -> assert Readiness reaches 100%
    await page.getByTestId('ship-import-playtest-input').setInputFiles({
      name: 'playtest_report.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify(
          {
            ok: true,
            engineVersion: '4.3',
            scriptsVerified: 16,
            roomsChecked: 3,
            entitiesChecked: 3,
            rooms_total: 3,
            rooms_completed: 3,
            saveLoadVerified: true,
            abilitiesVerified: true,
            musicVerified: true,
            cutsceneVerified: true,
            inventoryVerified: true,
            playerAnimationsVerified: true,
            playerAnimationCount: 7,
            componentSelfTests: { passed: 12, total: 12 },
            customAbilitySelfTests: { passed: 1, total: 1 },
            audio_events: ['jump', 'hit', 'pickup'],
            music_transitions: ['explore', 'combat', 'boss'],
            jumpApexDeltaPx: 0.4,
            roomRuns: [],
            runtimeErrors: [],
            stuckEvents: [],
            warnings: [],
          },
          null,
          2,
        ),
        'utf-8',
      ),
    });

    await expect(page.getByTestId('game-readiness-score')).toHaveText('100%');
    await expect(page.getByTestId('header-readiness-badge')).toContainText('100%');

    // Confirm $0.00 spend & 0 errors
    await page.getByTestId('nav-models-btn').click();
    await expect(page.getByTestId('cost-ledger-total')).toContainText('$0.00');
    expect(ollamaHits).toBeGreaterThanOrEqual(1);
    expect(comfyPrompts.length).toBeGreaterThanOrEqual(29);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
