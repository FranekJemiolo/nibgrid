import { expect, test } from '@playwright/test';
import {
  LIVE_LINK_PROTOCOL_VERSION,
  parseLiveLinkClientMessage,
} from '../../src/sync/liveLinkProtocol';

test.describe('M77: Live Godot Link WebSocket Sync (No FSAA Permission Needed) E2E', () => {
  test('rejects bad token with 0 files written, then pushes GameKit, runs scene, and stops with FSAA denied', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // Deny File System Access API so ShipToGodot must succeed via Live Link without disk folder permission
    await page.addInitScript(() => {
      Object.defineProperty(window, 'showDirectoryPicker', {
        configurable: true,
        writable: true,
        value: async () => {
          throw new DOMException('Directory picker denied by test policy', 'NotAllowedError');
        },
      });
    });

    const receivedPaths: string[] = [];
    let validTokenUsed = false;
    let sceneStarted = false;
    let sceneStopped = false;

    await page.routeWebSocket('ws://127.0.0.1:41789', (ws) => {
      let authed = false;
      ws.onMessage((raw) => {
        const msg = parseLiveLinkClientMessage(String(raw));
        if (msg.type === 'hello') {
          if (msg.token !== 'm77-valid-token') {
            ws.send(
              JSON.stringify({
                version: LIVE_LINK_PROTOCOL_VERSION,
                id: msg.id,
                type: 'error',
                code: 'UNAUTHORIZED',
                message: 'Invalid pairing token.',
              }),
            );
            return;
          }
          authed = true;
          validTokenUsed = true;
          ws.send(
            JSON.stringify({
              version: LIVE_LINK_PROTOCOL_VERSION,
              id: msg.id,
              type: 'hello_ack',
              ok: true,
              godotVersion: '4.3-stable',
              headless: false,
              projectName: 'LiveLinkE2E',
            }),
          );
          return;
        }
        if (!authed) {
          ws.send(
            JSON.stringify({
              version: LIVE_LINK_PROTOCOL_VERSION,
              id: msg.id,
              type: 'error',
              code: 'UNAUTHORIZED',
              message: 'Unauthorized',
            }),
          );
          return;
        }
        if (msg.type === 'push_files') {
          for (const f of msg.files) {
            receivedPaths.push(f.relativePath);
          }
          ws.send(
            JSON.stringify({
              version: LIVE_LINK_PROTOCOL_VERSION,
              id: msg.id,
              type: 'push_files_ack',
              ok: true,
              writtenPaths: msg.files.map((f) => `res://${f.relativePath}`),
              importedCount: msg.files.length,
              elapsedMs: 24,
            }),
          );
        } else if (msg.type === 'run_scene') {
          sceneStarted = true;
          ws.send(
            JSON.stringify({
              version: LIVE_LINK_PROTOCOL_VERSION,
              id: msg.id,
              type: 'run_scene_ack',
              ok: true,
              status: 'started',
              sceneResPath: msg.sceneResPath,
            }),
          );
        } else if (msg.type === 'stop') {
          sceneStopped = true;
          ws.send(
            JSON.stringify({
              version: LIVE_LINK_PROTOCOL_VERSION,
              id: msg.id,
              type: 'stop_ack',
              ok: true,
              status: 'stopped',
            }),
          );
        }
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1. Create project & open Ship to Godot
    await page.getByTestId('new-project-name').fill('M77 Live Link Game');
    await page.getByTestId('create-project-btn').click();
    await expect(page.getByTestId('workspace-tab-ship-godot')).toBeVisible();
    await page.getByTestId('workspace-tab-ship-godot').click();
    await expect(page.getByTestId('live-link-panel')).toBeVisible();

    // 2. Attempt invalid pairing token -> rejected with 0 files written
    await page.getByTestId('live-link-token-input').fill('wrong-token');
    await page.getByTestId('live-link-connect-btn').click();
    await expect(page.getByTestId('live-link-status-badge')).toHaveText('error');
    await expect(page.getByTestId('live-link-activity-status')).toContainText(
      'Invalid pairing token',
    );
    expect(receivedPaths).toEqual([]);

    // 3. Pair with valid token, push GameKit without FSAA, run scene, and stop
    await page.getByTestId('live-link-token-input').fill('m77-valid-token');
    await page.getByTestId('live-link-connect-btn').click();
    await expect(page.getByTestId('live-link-status-badge')).toHaveText('connected');
    expect(validTokenUsed).toBe(true);

    await page.getByTestId('live-link-push-btn').click();
    await expect(page.getByTestId('live-link-activity-status')).toContainText('imported');
    expect(receivedPaths).toContain('project.godot');
    expect(receivedPaths).toContain('main.tscn');
    expect(receivedPaths).toContain('addons/nibgrid_link/nibgrid_link.gd');

    await page.getByTestId('live-link-run-btn').click();
    await expect(page.getByTestId('live-link-activity-status')).toContainText('started');
    expect(sceneStarted).toBe(true);

    await page.getByTestId('live-link-stop-btn').click();
    await expect(page.getByTestId('live-link-activity-status')).toContainText('stopped');
    expect(sceneStopped).toBe(true);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
