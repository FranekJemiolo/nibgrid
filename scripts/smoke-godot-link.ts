import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { encodeRgbaToPngBytes } from '../src/processing/png.ts';
import {
  LIVE_LINK_PROTOCOL_VERSION,
  base64ToBytes,
  bytesToBase64,
  parseLiveLinkServerMessage,
  type LiveLinkServerMessage,
} from '../src/sync/liveLinkProtocol.ts';

function buildHighEntropyPngAtLeast512Kb(): Uint8Array {
  const width = 512;
  const height = 512;
  const rgba = new Uint8ClampedArray(width * height * 4);
  let x = 0x9e3779b9;
  for (let i = 0; i < rgba.length; i += 4) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    rgba[i] = x & 0xff;
    rgba[i + 1] = (x >>> 8) & 0xff;
    rgba[i + 2] = (x >>> 16) & 0xff;
    rgba[i + 3] = 255;
  }
  const pngBytes = encodeRgbaToPngBytes(rgba, width, height);
  if (pngBytes.byteLength < 512 * 1024) {
    throw new Error(`Expected >= 512 KB PNG payload, generated ${pngBytes.byteLength} bytes.`);
  }
  return pngBytes;
}

class WsRpcClient {
  private readonly ws: WebSocket;
  private readonly rpcQueue: LiveLinkServerMessage[] = [];
  private readonly eventQueue: LiveLinkServerMessage[] = [];
  private readonly rpcWaiters: {
    readonly resolve: (msg: LiveLinkServerMessage) => void;
    readonly reject: (err: Error) => void;
  }[] = [];
  private readonly eventWaiters: {
    readonly predicate: (msg: LiveLinkServerMessage) => boolean;
    readonly resolve: (msg: LiveLinkServerMessage) => void;
    readonly reject: (err: Error) => void;
  }[] = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.onmessage = (ev) => {
      const parsed = parseLiveLinkServerMessage(String(ev.data ?? ''));
      if (parsed.type === 'script_error' || parsed.type === 'property_changed') {
        const idx = this.eventWaiters.findIndex((w) => w.predicate(parsed));
        if (idx !== -1) {
          const waiter = this.eventWaiters.splice(idx, 1)[0]!;
          waiter.resolve(parsed);
        } else {
          this.eventQueue.push(parsed);
        }
        return;
      }
      const waiter = this.rpcWaiters.shift();
      if (waiter) {
        waiter.resolve(parsed);
      } else {
        this.rpcQueue.push(parsed);
      }
    };
  }

  static connect(url: string, timeoutMs = 5000): Promise<WsRpcClient> {
    return new Promise((resolveConn, rejectConn) => {
      const ws = new globalThis.WebSocket(url);
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          ws.close();
        } catch {
          // ignore
        }
        rejectConn(new Error(`WebSocket connect timed out after ${timeoutMs}ms (${url})`));
      }, timeoutMs);

      ws.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolveConn(new WsRpcClient(ws));
      };
      ws.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        rejectConn(new Error(`WebSocket connect error (${url})`));
      };
    });
  }

  async sendAndWait(
    payload: Record<string, unknown>,
    timeoutMs = 5000,
  ): Promise<LiveLinkServerMessage> {
    this.ws.send(JSON.stringify(payload));
    const queued = this.rpcQueue.shift();
    if (queued) return queued;
    return new Promise((resolveMsg, rejectMsg) => {
      const timer = setTimeout(() => {
        rejectMsg(new Error(`Timed out waiting for response to ${String(payload.type)}`));
      }, timeoutMs);
      this.rpcWaiters.push({
        resolve: (msg) => {
          clearTimeout(timer);
          resolveMsg(msg);
        },
        reject: (err) => {
          clearTimeout(timer);
          rejectMsg(err);
        },
      });
    });
  }

  async waitForEvent(
    predicate: (msg: LiveLinkServerMessage) => boolean,
    timeoutMs = 5000,
  ): Promise<LiveLinkServerMessage> {
    const idx = this.eventQueue.findIndex(predicate);
    if (idx !== -1) {
      return this.eventQueue.splice(idx, 1)[0]!;
    }
    return new Promise((resolveEv, rejectEv) => {
      const timer = setTimeout(() => {
        rejectEv(new Error(`Timed out waiting for streamed event after ${timeoutMs}ms`));
      }, timeoutMs);
      this.eventWaiters.push({
        predicate,
        resolve: (msg) => {
          clearTimeout(timer);
          resolveEv(msg);
        },
        reject: (err) => {
          clearTimeout(timer);
          rejectEv(err);
        },
      });
    });
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.length < 2) {
    console.log(
      'Usage: node --experimental-strip-types scripts/smoke-godot-link.ts <godot-bin> <project-dir>',
    );
    if (args.includes('--help')) process.exit(0);
    process.exit(1);
  }

  const godotBin = resolve(args[0]!);
  const projectDir = resolve(args[1]!);
  const port = 41791;
  const token = randomBytes(16).toString('hex');
  const wsUrl = `ws://127.0.0.1:${port}`;
  const smokeDir = join(projectDir, 'smoke');

  const proc = spawn(
    godotBin,
    [
      '--headless',
      '--path',
      projectDir,
      '--script',
      'res://addons/nibgrid_link/headless_server.gd',
    ],
    {
      env: {
        ...process.env,
        NIBGRID_LINK_PORT: String(port),
        NIBGRID_LINK_TOKEN: token,
        NIBGRID_LINK_TIMEOUT_SEC: '25',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  let stderrBuf = '';
  const playerScriptPath = join(projectDir, 'scripts/runtime/PlayerController.gd');
  const origPlayerScript = existsSync(playerScriptPath)
    ? readFileSync(playerScriptPath, 'utf8')
    : null;
  try {
    await new Promise<void>((resolveReady, rejectReady) => {
      let stdoutBuf = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          rejectReady(new Error(`Timed out waiting for NIBGRID_LINK_READY. stderr=${stderrBuf}`));
        }
      }, 15_000);

      proc.stdout.on('data', (chunk: Buffer) => {
        stdoutBuf += chunk.toString('utf8');
        if (!settled && stdoutBuf.includes('NIBGRID_LINK_READY')) {
          settled = true;
          clearTimeout(timer);
          resolveReady();
        }
      });
      proc.stderr.on('data', (chunk: Buffer) => {
        stderrBuf += chunk.toString('utf8');
      });
      proc.on('exit', (code) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          rejectReady(
            new Error(
              `Godot exited prematurely (${code}). stdout=${stdoutBuf} stderr=${stderrBuf}`,
            ),
          );
        }
      });
    });

    // 1. Invalid token rejection + zero files written
    const badClient = await WsRpcClient.connect(wsUrl);
    const badHello = await badClient.sendAndWait({
      version: LIVE_LINK_PROTOCOL_VERSION,
      id: 'bad-hello',
      type: 'hello',
      token: 'wrong-token-value',
    });
    badClient.close();
    if (badHello.type !== 'error' || badHello.code !== 'UNAUTHORIZED') {
      throw new Error(`Expected UNAUTHORIZED on invalid token, got ${JSON.stringify(badHello)}`);
    }

    const unauthClient = await WsRpcClient.connect(wsUrl);
    const unauthPush = await unauthClient.sendAndWait({
      version: LIVE_LINK_PROTOCOL_VERSION,
      id: 'unauth-push',
      type: 'push_files',
      files: [{ relativePath: 'smoke/unauth_probe.txt', encoding: 'utf8', content: 'blocked' }],
    });
    unauthClient.close();
    if (unauthPush.type !== 'error' || unauthPush.code !== 'UNAUTHORIZED') {
      throw new Error(`Expected UNAUTHORIZED on unauth push, got ${JSON.stringify(unauthPush)}`);
    }
    if (existsSync(join(projectDir, 'smoke/unauth_probe.txt'))) {
      throw new Error('Security failure: unauthorized client wrote smoke/unauth_probe.txt');
    }

    // 2. Authenticated 512 KB PNG + .tscn push in < 1s and run_scene -> started
    const client = await WsRpcClient.connect(wsUrl);
    const helloAck = await client.sendAndWait({
      version: LIVE_LINK_PROTOCOL_VERSION,
      id: 'hello-1',
      type: 'hello',
      token,
      clientName: 'smoke-godot-link',
    });
    if (helloAck.type !== 'hello_ack' || !helloAck.ok) {
      throw new Error(`Handshake failed: ${JSON.stringify(helloAck)}`);
    }

    const pngBytes = buildHighEntropyPngAtLeast512Kb();
    const tscnContent = '[gd_scene format=3]\n\n[node name="LinkSmokeScene" type="Node2D"]\n';
    const pushStartMs = performance.now();
    const pushAck = await client.sendAndWait({
      version: LIVE_LINK_PROTOCOL_VERSION,
      id: 'push-1',
      type: 'push_files',
      triggerImport: true,
      files: [
        {
          relativePath: 'smoke/link_512kb.png',
          encoding: 'base64',
          content: bytesToBase64(pngBytes),
        },
        {
          relativePath: 'smoke/link_test.tscn',
          encoding: 'utf8',
          content: tscnContent,
        },
      ],
    });
    const roundTripMs = Math.round(performance.now() - pushStartMs);

    if (pushAck.type !== 'push_files_ack' || !pushAck.ok || pushAck.importedCount < 2) {
      throw new Error(`push_files failed: ${JSON.stringify(pushAck)}`);
    }
    if (roundTripMs >= 1000) {
      throw new Error(`512 KB PNG + .tscn round-trip took ${roundTripMs}ms (limit < 1000ms).`);
    }

    const diskPng = readFileSync(join(projectDir, 'smoke/link_512kb.png'));
    if (diskPng.byteLength !== pngBytes.byteLength) {
      throw new Error(`Disk PNG size mismatch: ${diskPng.byteLength} != ${pngBytes.byteLength}`);
    }

    const runAck = await client.sendAndWait({
      version: LIVE_LINK_PROTOCOL_VERSION,
      id: 'run-1',
      type: 'run_scene',
      sceneResPath: 'res://smoke/link_test.tscn',
    });
    if (runAck.type !== 'run_scene_ack' || runAck.status !== 'started') {
      throw new Error(`Expected run_scene started, got ${JSON.stringify(runAck)}`);
    }

    const stopAck = await client.sendAndWait({
      version: LIVE_LINK_PROTOCOL_VERSION,
      id: 'stop-1',
      type: 'stop',
    });
    if (stopAck.type !== 'stop_ack' || stopAck.status !== 'stopped') {
      throw new Error(`Expected stop stopped, got ${JSON.stringify(stopAck)}`);
    }

    // 3. M78: Broken GDScript push emits script_error with exact filePath & line 4
    const brokenGd = 'extends Node2D\n\nfunc _ready() -> void:\n\tvar bad := 1 +\n';
    const brokenPushAck = await client.sendAndWait({
      version: LIVE_LINK_PROTOCOL_VERSION,
      id: 'push-broken-1',
      type: 'push_files',
      triggerImport: true,
      files: [
        {
          relativePath: 'smoke/broken_m78.gd',
          encoding: 'utf8',
          content: brokenGd,
        },
      ],
    });
    if (brokenPushAck.type !== 'push_files_ack' || !brokenPushAck.ok) {
      throw new Error(`Broken GDScript push ack failed: ${JSON.stringify(brokenPushAck)}`);
    }
    const errEvent = await client.waitForEvent(
      (msg) => msg.type === 'script_error' && msg.filePath === 'res://smoke/broken_m78.gd',
      8000,
    );
    if (errEvent.type !== 'script_error' || errEvent.line !== 4) {
      throw new Error(
        `Expected streamed script_error at line 4 for smoke/broken_m78.gd, got ${JSON.stringify(errEvent)}`,
      );
    }

    // 4. M78: Live jump_velocity mutation streams property_changed within < 2s
    let propLatencyMs = 0;
    if (origPlayerScript !== null) {
      const mutated = origPlayerScript.replace(
        /@export var jump_velocity:\s*float\s*=\s*-?\d+(?:\.\d+)?/,
        '@export var jump_velocity: float = -180.0',
      );
      if (mutated === origPlayerScript) {
        throw new Error('Could not locate jump_velocity declaration inside PlayerController.gd');
      }
      const tweakStartMs = performance.now();
      writeFileSync(playerScriptPath, mutated, 'utf8');
      const propEvent = await client.waitForEvent(
        (msg) =>
          msg.type === 'property_changed' &&
          msg.propertyName === 'jump_velocity' &&
          msg.value === -180,
        2000,
      );
      propLatencyMs = Math.round(performance.now() - tweakStartMs);
      if (propEvent.type !== 'property_changed' || propLatencyMs >= 2000) {
        throw new Error(`property_changed exceeded 2s budget (${propLatencyMs}ms)`);
      }
    }

    // 5. M78: On-demand screenshot capture returns valid PNG bytes
    const shotAck = await client.sendAndWait({
      version: LIVE_LINK_PROTOCOL_VERSION,
      id: 'shot-1',
      type: 'capture_screenshot',
      target: 'editor',
    });
    if (shotAck.type !== 'screenshot_ack' || !shotAck.ok || shotAck.width <= 0) {
      throw new Error(`Expected screenshot_ack, got ${JSON.stringify(shotAck)}`);
    }
    const shotBytes = base64ToBytes(shotAck.pngBase64);
    if (shotBytes[0] !== 137 || shotBytes[1] !== 80 || shotBytes[2] !== 78 || shotBytes[3] !== 71) {
      throw new Error('Captured screenshot does not start with valid PNG magic header');
    }

    client.close();

    console.log(
      JSON.stringify(
        {
          ok: true,
          godotVersion: helloAck.godotVersion,
          pngBytes: pngBytes.byteLength,
          pushRoundTripMs: roundTripMs,
          importedCount: pushAck.importedCount,
          runSceneStatus: runAck.status,
          stopStatus: stopAck.status,
          unauthorizedBlocked: true,
          brokenScriptLine: errEvent.line,
          propertySyncLatencyMs: propLatencyMs,
          screenshotBytes: shotBytes.byteLength,
        },
        null,
        2,
      ),
    );
  } finally {
    proc.kill('SIGTERM');
    if (origPlayerScript !== null && existsSync(playerScriptPath)) {
      writeFileSync(playerScriptPath, origPlayerScript, 'utf8');
    }
    if (existsSync(smokeDir)) {
      rmSync(smokeDir, { recursive: true, force: true });
    }
  }
}

void main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
