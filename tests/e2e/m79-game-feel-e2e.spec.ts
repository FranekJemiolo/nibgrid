import { expect, test } from '@playwright/test';
import {
  LIVE_LINK_PROTOCOL_VERSION,
  parseLiveLinkClientMessage,
} from '../../src/sync/liveLinkProtocol';

test.describe('M79: Game-Feel Tuning Panel & Godot Preset Sync E2E', () => {
  test('switches FeelPresets in Ship to Godot, updates apex readout & reachability, and pushes PlayerController.gd over Live Link', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const pushedScripts: Record<string, string> = {};

    await page.routeWebSocket('ws://127.0.0.1:41789', (ws) => {
      let authed = false;
      ws.onMessage((raw) => {
        const msg = parseLiveLinkClientMessage(String(raw));
        if (msg.type === 'hello') {
          authed = msg.token === 'm79-feel-token';
          ws.send(
            JSON.stringify({
              version: LIVE_LINK_PROTOCOL_VERSION,
              id: msg.id,
              type: 'hello_ack',
              ok: authed,
              godotVersion: '4.3-stable',
              headless: false,
              projectName: 'M79FeelProj',
            }),
          );
          return;
        }
        if (!authed) return;
        if (msg.type === 'push_files') {
          for (const f of msg.files) {
            if (f.encoding === 'utf8') {
              pushedScripts[f.relativePath] = f.content;
            }
          }
          ws.send(
            JSON.stringify({
              version: LIVE_LINK_PROTOCOL_VERSION,
              id: msg.id,
              type: 'push_files_ack',
              ok: true,
              writtenPaths: msg.files.map((f) => f.relativePath),
              importedCount: msg.files.length,
              elapsedMs: 12,
            }),
          );
        }
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1. Seed Crimson Whisker Demo and open Ship to Godot
    await page.getByTestId('hub-load-demo-btn').click();
    await expect(page.getByTestId('workspace-tab-ship-godot')).toBeVisible({ timeout: 25_000 });
    await page.getByTestId('workspace-tab-ship-godot').click();
    await expect(page.getByTestId('ship-feel-panel')).toBeVisible();

    // 2. Connect Live Link so FeelProfile pushes PlayerController.gd live
    await page.getByTestId('live-link-token-input').fill('m79-feel-token');
    await page.getByTestId('live-link-connect-btn').click();
    await expect(page.getByTestId('live-link-status-badge')).toHaveText('connected');

    // 3. Switch to Floaty preset -> verify apex 110.0 px + pushed GDScript
    await page.getByTestId('ship-feel-preset-floaty').click();
    await expect(page.getByTestId('ship-feel-apex-readout')).toContainText('Apex: 110.0 px');
    await expect(page.getByTestId('ship-feel-status')).toContainText('Floaty (Airy)');
    await expect(page.getByTestId('ship-feel-status')).toContainText('Pushed to Live Link');

    // 4. Switch to Heavy preset -> verify apex 40.0 px + reachability audit + pushed GDScript
    await page.getByTestId('ship-feel-preset-heavy').click();
    await expect(page.getByTestId('ship-feel-apex-readout')).toContainText('Apex: 40.0 px');
    await expect(page.getByTestId('ship-feel-status')).toContainText('Heavy (Tanky)');

    const playerGd = pushedScripts['scripts/runtime/PlayerController.gd'] ?? '';
    expect(playerGd).toContain('@export var feel_preset: String = "heavy"');
    expect(playerGd).toContain('@export var gravity_up: float = 845.0');
    expect(playerGd).toContain('func measure_jump_apex_px');

    // 5. Switch to Mario preset -> verify apex 90.0 px + custom tweak switches badge to Custom
    await page.getByTestId('ship-feel-preset-mario').click();
    await expect(page.getByTestId('ship-feel-apex-readout')).toContainText('Apex: 90.0 px');
    await page.getByTestId('ship-feel-input-gravity_up').fill('1000');
    await expect(page.getByTestId('ship-feel-active-preset-badge')).toHaveText('Custom');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
