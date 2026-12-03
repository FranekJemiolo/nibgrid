import { expect, test } from '@playwright/test';
import {
  LIVE_LINK_PROTOCOL_VERSION,
  parseLiveLinkClientMessage,
} from '../../src/sync/liveLinkProtocol';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test.describe('M78: Two-Way Tweaks, Error Streaming & Viewport Screenshot E2E', () => {
  test('streams property_changed -> re-audits reachability, captures viewport screenshot, and jumps from streamed script_error to entity view', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.routeWebSocket('ws://127.0.0.1:41789', (ws) => {
      let authed = false;
      ws.onMessage((raw) => {
        const msg = parseLiveLinkClientMessage(String(raw));
        if (msg.type === 'hello') {
          if (msg.token !== 'm78-stream-token') {
            ws.send(
              JSON.stringify({
                version: LIVE_LINK_PROTOCOL_VERSION,
                id: msg.id,
                type: 'error',
                code: 'UNAUTHORIZED',
                message: 'Invalid token.',
              }),
            );
            return;
          }
          authed = true;
          ws.send(
            JSON.stringify({
              version: LIVE_LINK_PROTOCOL_VERSION,
              id: msg.id,
              type: 'hello_ack',
              ok: true,
              godotVersion: '4.3-stable',
              headless: false,
              projectName: 'M78StreamProj',
            }),
          );

          // Immediately stream a live Godot inspector tweak + a script error event
          setTimeout(() => {
            ws.send(
              JSON.stringify({
                version: LIVE_LINK_PROTOCOL_VERSION,
                type: 'property_changed',
                resourcePath: 'res://scripts/runtime/PlayerController.gd',
                entitySlug: 'player',
                propertyName: 'jump_velocity',
                value: -195,
              }),
            );
            ws.send(
              JSON.stringify({
                version: LIVE_LINK_PROTOCOL_VERSION,
                type: 'script_error',
                source: 'editor',
                filePath: 'res://entities/hero/hero.gd',
                line: 12,
                column: 0,
                message: 'Parse Error: Unexpected end of statement',
              }),
            );
          }, 50);
          return;
        }
        if (!authed) return;
        if (msg.type === 'capture_screenshot') {
          ws.send(
            JSON.stringify({
              version: LIVE_LINK_PROTOCOL_VERSION,
              id: msg.id,
              type: 'screenshot_ack',
              ok: true,
              target: msg.target,
              width: 160,
              height: 90,
              pngBase64: TINY_PNG_BASE64,
            }),
          );
        }
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1. Seed Crimson Whisker Demo so hero entity + multi-room map exist for auto-audit & click-through
    await page.getByTestId('hub-load-demo-btn').click();
    await expect(page.getByTestId('workspace-tab-ship-godot')).toBeVisible({ timeout: 25_000 });
    await page.getByTestId('workspace-tab-ship-godot').click();
    await expect(page.getByTestId('live-link-panel')).toBeVisible();

    // 2. Connect to Live Link -> receives streamed property_changed & script_error
    await page.getByTestId('live-link-token-input').fill('m78-stream-token');
    await page.getByTestId('live-link-connect-btn').click();
    await expect(page.getByTestId('live-link-status-badge')).toHaveText('connected');

    await expect(page.getByTestId('live-link-tweak-status')).toContainText('jump_velocity = -195');
    await expect(page.getByTestId('live-link-tweak-status')).toContainText(
      'Reachability re-audited',
    );

    // 3. Capture viewport screenshot -> renders valid <img>
    await page.getByTestId('live-link-screenshot-btn').click();
    await expect(page.getByTestId('live-link-screenshot-preview')).toBeVisible();

    // 4. Inspect Error Panel -> click streamed error -> navigates straight to Entity Hub
    const errorItem = page.getByTestId('live-link-error-item').first();
    await expect(errorItem).toBeVisible();
    await expect(errorItem).toContainText('res://entities/hero/hero.gd:12');
    await errorItem.click();

    await expect(page.getByTestId('entity-hub-view')).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
