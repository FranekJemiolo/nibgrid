import { describe, expect, it } from 'vitest';
import { exportProjectGodot } from '../../src/export/godotGameKitExporter';
import { exportNibgridLinkPlugin } from '../../src/export/godotLiveLinkExporter';
import { assembleGodotGameKitFiles } from '../../src/export/godotPluginExporter';
import { LiveGodotLinkClient, type LiveLinkWebSocketLike } from '../../src/sync/liveLinkClient';
import {
  LIVE_LINK_DEFAULT_PORT,
  LIVE_LINK_PROTOCOL_VERSION,
  LiveLinkProtocolError,
  base64ToBytes,
  bytesToBase64,
  generateLiveLinkProtocolGd,
  parseLiveLinkClientMessage,
  parseLiveLinkServerMessage,
} from '../../src/sync/liveLinkProtocol';

function createStatefulMockWsFactory(validToken: string, writtenFiles: Map<string, string>) {
  return (_url: string): LiveLinkWebSocketLike => {
    let authenticated = false;
    let closed = false;
    const sock: LiveLinkWebSocketLike = {
      get readyState() {
        return closed ? 3 : 1;
      },
      onopen: null,
      onmessage: null,
      onerror: null,
      onclose: null,
      send(raw: string) {
        if (closed) return;
        let response: Record<string, unknown>;
        try {
          const msg = parseLiveLinkClientMessage(raw);
          if (msg.type === 'hello') {
            if (msg.token !== validToken) {
              response = {
                version: LIVE_LINK_PROTOCOL_VERSION,
                id: msg.id,
                type: 'error',
                code: 'UNAUTHORIZED',
                message: `Invalid pairing token: ${msg.token}`,
              };
            } else {
              authenticated = true;
              response = {
                version: LIVE_LINK_PROTOCOL_VERSION,
                id: msg.id,
                type: 'hello_ack',
                ok: true,
                godotVersion: '4.3-stable',
                headless: true,
                projectName: 'MockGodotProject',
              };
            }
          } else if (!authenticated) {
            response = {
              version: LIVE_LINK_PROTOCOL_VERSION,
              id: msg.id,
              type: 'error',
              code: 'UNAUTHORIZED',
              message: 'Authentication required.',
            };
          } else if (msg.type === 'ping') {
            response = {
              version: LIVE_LINK_PROTOCOL_VERSION,
              id: msg.id,
              type: 'pong',
              tsMs: 42,
            };
          } else if (msg.type === 'push_files') {
            for (const f of msg.files) {
              writtenFiles.set(f.relativePath, f.content);
            }
            response = {
              version: LIVE_LINK_PROTOCOL_VERSION,
              id: msg.id,
              type: 'push_files_ack',
              ok: true,
              writtenPaths: msg.files.map((f) => `res://${f.relativePath}`),
              importedCount: msg.triggerImport ? msg.files.length : 0,
              elapsedMs: 12,
            };
          } else if (msg.type === 'run_scene') {
            response = {
              version: LIVE_LINK_PROTOCOL_VERSION,
              id: msg.id,
              type: 'run_scene_ack',
              ok: true,
              status: 'started',
              sceneResPath: msg.sceneResPath,
            };
          } else {
            response = {
              version: LIVE_LINK_PROTOCOL_VERSION,
              id: msg.id,
              type: 'stop_ack',
              ok: true,
              status: 'stopped',
            };
          }
        } catch (err) {
          response = {
            version: LIVE_LINK_PROTOCOL_VERSION,
            type: 'error',
            code: err instanceof LiveLinkProtocolError ? err.code : 'INVALID_MESSAGE',
            message: err instanceof Error ? err.message : 'Invalid packet',
          };
        }
        queueMicrotask(() => {
          sock.onmessage?.({ data: JSON.stringify(response) });
        });
      },
      close() {
        closed = true;
      },
    };
    queueMicrotask(() => {
      sock.onopen?.({});
    });
    return sock;
  };
}

describe('M77: Live Godot Link Protocol, EditorPlugin & Client', () => {
  it('validates all client and server message schemas cleanly', () => {
    const clientPayloads = [
      { version: 1, id: 'c1', type: 'hello', token: 'tok_123', clientName: 'studio' },
      { version: 1, id: 'c2', type: 'ping' },
      {
        version: 1,
        id: 'c3',
        type: 'push_files',
        files: [{ relativePath: 'sprites/hero.png', encoding: 'base64', content: 'AQID' }],
        triggerImport: true,
      },
      { version: 1, id: 'c4', type: 'run_scene', sceneResPath: 'res://main.tscn' },
      { version: 1, id: 'c5', type: 'stop' },
    ];
    for (const payload of clientPayloads) {
      const parsed = parseLiveLinkClientMessage(JSON.stringify(payload));
      expect(parsed.version).toBe(LIVE_LINK_PROTOCOL_VERSION);
    }

    const serverPayloads = [
      {
        version: 1,
        id: 's1',
        type: 'hello_ack',
        ok: true,
        godotVersion: '4.3-stable',
        headless: true,
        projectName: 'Demo',
      },
      { version: 1, id: 's2', type: 'pong', tsMs: 120 },
      {
        version: 1,
        id: 's3',
        type: 'push_files_ack',
        ok: true,
        writtenPaths: ['res://sprites/hero.png'],
        importedCount: 1,
        elapsedMs: 18,
      },
      {
        version: 1,
        id: 's4',
        type: 'run_scene_ack',
        ok: true,
        status: 'started',
        sceneResPath: 'res://main.tscn',
      },
      { version: 1, id: 's5', type: 'stop_ack', ok: true, status: 'stopped' },
      {
        version: 1,
        id: 's6',
        type: 'error',
        code: 'UNAUTHORIZED',
        message: 'Invalid token',
      },
    ];
    for (const payload of serverPayloads) {
      const parsed = parseLiveLinkServerMessage(JSON.stringify(payload));
      expect(parsed.version).toBe(LIVE_LINK_PROTOCOL_VERSION);
    }
  });

  it('rejects version mismatches and path traversal payloads with typed LiveLinkProtocolError', () => {
    expect(() => parseLiveLinkClientMessage({ version: 2, id: 'v2', type: 'ping' })).toThrowError(
      LiveLinkProtocolError,
    );

    try {
      parseLiveLinkClientMessage({ version: 0, id: 'v0', type: 'ping' });
    } catch (err) {
      expect(err).toBeInstanceOf(LiveLinkProtocolError);
      expect((err as LiveLinkProtocolError).code).toBe('VERSION_MISMATCH');
    }

    try {
      parseLiveLinkServerMessage({ version: 99, id: 's99', type: 'pong', tsMs: 1 });
    } catch (err) {
      expect(err).toBeInstanceOf(LiveLinkProtocolError);
      expect((err as LiveLinkProtocolError).code).toBe('VERSION_MISMATCH');
    }

    for (const badPath of ['../secret.png', '/etc/passwd', 'assets\\hero.png', 'C:/evil.tscn']) {
      try {
        parseLiveLinkClientMessage({
          version: 1,
          id: 'bad-path',
          type: 'push_files',
          files: [{ relativePath: badPath, encoding: 'utf8', content: 'x' }],
        });
        expect.unreachable(`Expected unsafe path rejection for ${badPath}`);
      } catch (err) {
        expect(err).toBeInstanceOf(LiveLinkProtocolError);
        expect((err as LiveLinkProtocolError).code).toBe('UNSAFE_PATH');
      }
    }
  });

  it('generates GDScript constants, 16MB WS buffers, and bundles addons/nibgrid_link cleanly', () => {
    const gd = generateLiveLinkProtocolGd();
    expect(gd).toContain(`const PROTOCOL_VERSION: int = ${LIVE_LINK_PROTOCOL_VERSION}`);
    expect(gd).toContain(`const DEFAULT_PORT: int = ${LIVE_LINK_DEFAULT_PORT}`);
    expect(gd).toContain('const ERR_VERSION_MISMATCH: String = "VERSION_MISMATCH"');
    expect(gd).toContain('const ERR_UNAUTHORIZED: String = "UNAUTHORIZED"');

    const pluginFiles = exportNibgridLinkPlugin();
    expect(pluginFiles.map((f) => f.relativePath)).toEqual([
      'addons/nibgrid_link/plugin.cfg',
      'addons/nibgrid_link/protocol_constants.gd',
      'addons/nibgrid_link/link_server.gd',
      'addons/nibgrid_link/nibgrid_link.gd',
      'addons/nibgrid_link/headless_server.gd',
    ]);
    const serverGd = String(
      pluginFiles.find((f) => f.relativePath === 'addons/nibgrid_link/link_server.gd')?.content,
    );
    expect(serverGd).toContain('const MAX_WS_BUFFER_BYTES: int = 16 * 1024 * 1024');
    expect(serverGd).toContain('ws.inbound_buffer_size = MAX_WS_BUFFER_BYTES');

    const projGodot = exportProjectGodot({ projectName: 'Test', templateId: 'side-platformer' });
    expect(projGodot).toContain('res://addons/nibgrid_link/plugin.cfg');

    const gameKit = assembleGodotGameKitFiles({
      projectName: 'Test',
      templateId: 'side-platformer',
      entities: [],
    });
    expect(gameKit.some((f) => f.relativePath === 'addons/nibgrid_link/nibgrid_link.gd')).toBe(
      true,
    );
  });

  it('rejects invalid tokens with redacted error messages and completes push/run/stop when paired', async () => {
    const written = new Map<string, string>();
    const badClient = new LiveGodotLinkClient(
      createStatefulMockWsFactory('secret-pair-token-xyz', written),
    );
    await expect(
      badClient.connect({ url: 'ws://127.0.0.1:41789', token: 'wrong-secret-token-123' }),
    ).rejects.toSatisfy((err: unknown) => {
      const e = err as LiveLinkProtocolError;
      return (
        e instanceof LiveLinkProtocolError &&
        e.code === 'UNAUTHORIZED' &&
        !e.message.includes('wrong-secret-token-123')
      );
    });
    expect(written.size).toBe(0);

    const client = new LiveGodotLinkClient(
      createStatefulMockWsFactory('secret-pair-token-xyz', written),
    );
    const ack = await client.connect({
      url: 'ws://127.0.0.1:41789',
      token: 'secret-pair-token-xyz',
    });
    expect(ack.ok).toBe(true);
    expect(client.getConnectionState()).toBe('connected');

    const binarySample = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(base64ToBytes(bytesToBase64(binarySample))).toEqual(binarySample);

    const pushAck = await client.pushFiles([
      { relativePath: 'sprites/test.png', content: binarySample },
      { relativePath: 'smoke/test.tscn', content: '[gd_scene format=3]\n' },
    ]);
    expect(pushAck.ok).toBe(true);
    expect(pushAck.importedCount).toBe(2);
    expect(written.get('sprites/test.png')).toBe(bytesToBase64(binarySample));
    expect(written.get('smoke/test.tscn')).toBe('[gd_scene format=3]\n');

    const runAck = await client.runScene('res://smoke/test.tscn');
    expect(runAck.status).toBe('started');
    const stopAck = await client.stop();
    expect(stopAck.status).toBe('stopped');
    client.disconnect();
  });
});
