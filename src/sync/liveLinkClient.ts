import type { VirtualSyncFile } from '../export/godotPrefabAssembler';
import { redactSecrets } from '../providers/errors';
import {
  LIVE_LINK_DEFAULT_URL,
  LIVE_LINK_PROTOCOL_VERSION,
  LiveLinkProtocolError,
  bytesToBase64,
  parseLiveLinkServerMessage,
  type LiveLinkFilePayload,
  type LiveLinkHelloAckSchema,
  type LiveLinkPropertyChangedEvent,
  type LiveLinkPushFilesAckSchema,
  type LiveLinkRunSceneAckSchema,
  type LiveLinkScreenshotAck,
  type LiveLinkScriptErrorEvent,
  type LiveLinkServerMessage,
  type LiveLinkStopAckSchema,
} from './liveLinkProtocol';
import type { z } from 'zod';

export type LiveLinkHelloAck = z.infer<typeof LiveLinkHelloAckSchema>;
export type LiveLinkPushFilesAck = z.infer<typeof LiveLinkPushFilesAckSchema>;
export type LiveLinkRunSceneAck = z.infer<typeof LiveLinkRunSceneAckSchema>;
export type LiveLinkStopAck = z.infer<typeof LiveLinkStopAckSchema>;

export interface LiveLinkWebSocketLike {
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { readonly data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: { readonly code?: number; readonly reason?: string }) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type LiveLinkWebSocketFactory = (url: string) => LiveLinkWebSocketLike;

export type LiveLinkConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error';

interface PendingRequest {
  readonly resolve: (msg: LiveLinkServerMessage) => void;
  readonly reject: (err: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

const WS_OPEN_STATE = 1;

function defaultWebSocketFactory(url: string): LiveLinkWebSocketLike {
  if (typeof globalThis.WebSocket !== 'function') {
    throw new LiveLinkProtocolError(
      'INTERNAL_ERROR',
      'WebSocket API is unavailable in this environment.',
    );
  }
  return new globalThis.WebSocket(url) as unknown as LiveLinkWebSocketLike;
}

function toLiveLinkFilePayloads(files: readonly VirtualSyncFile[]): LiveLinkFilePayload[] {
  return files.map((file) => {
    const cleanRel = file.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (typeof file.content === 'string') {
      return {
        relativePath: cleanRel,
        encoding: 'utf8',
        content: file.content,
      };
    }
    return {
      relativePath: cleanRel,
      encoding: 'base64',
      content: bytesToBase64(file.content),
    };
  });
}

/**
 * Browser / Electron / VS Code Webview / Node WebSocket client for Godot's `addons/nibgrid_link`
 * EditorPlugin. Operates without File System Access API permissions and redacts pairing tokens.
 */
export class LiveGodotLinkClient {
  private readonly wsFactory: LiveLinkWebSocketFactory;
  private ws: LiveLinkWebSocketLike | null = null;
  private state: LiveLinkConnectionState = 'disconnected';
  private activeToken = '';
  private seq = 0;
  private helloAck: LiveLinkHelloAck | null = null;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly scriptErrorListeners = new Set<(event: LiveLinkScriptErrorEvent) => void>();
  private readonly propertyChangedListeners = new Set<
    (event: LiveLinkPropertyChangedEvent) => void
  >();

  constructor(wsFactory: LiveLinkWebSocketFactory = defaultWebSocketFactory) {
    this.wsFactory = wsFactory;
  }

  onScriptError(listener: (event: LiveLinkScriptErrorEvent) => void): () => void {
    this.scriptErrorListeners.add(listener);
    return () => {
      this.scriptErrorListeners.delete(listener);
    };
  }

  onPropertyChanged(listener: (event: LiveLinkPropertyChangedEvent) => void): () => void {
    this.propertyChangedListeners.add(listener);
    return () => {
      this.propertyChangedListeners.delete(listener);
    };
  }

  getConnectionState(): LiveLinkConnectionState {
    return this.state;
  }

  getServerInfo(): LiveLinkHelloAck | null {
    return this.helloAck;
  }

  private nextId(): string {
    this.seq += 1;
    return `msg-${this.seq}`;
  }

  private rejectAllPending(reason: Error): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(reason);
      this.pending.delete(id);
    }
  }

  private redact(text: string): string {
    return redactSecrets(text, [this.activeToken]);
  }

  async connect(opts: {
    readonly url?: string;
    readonly token: string;
    readonly clientName?: string;
    readonly timeoutMs?: number;
  }): Promise<LiveLinkHelloAck> {
    const cleanToken = opts.token.trim();
    if (!cleanToken) {
      throw new LiveLinkProtocolError('UNAUTHORIZED', 'Pairing token is required.');
    }

    this.disconnect();
    this.activeToken = cleanToken;
    this.state = 'connecting';
    this.helloAck = null;

    const url = (opts.url?.trim() || LIVE_LINK_DEFAULT_URL).replace(/\/+$/, '');
    const timeoutMs = opts.timeoutMs ?? 5000;

    let socket: LiveLinkWebSocketLike;
    try {
      socket = this.wsFactory(url);
    } catch (err) {
      this.state = 'error';
      throw new LiveLinkProtocolError(
        'INTERNAL_ERROR',
        this.redact(err instanceof Error ? err.message : 'Failed creating WebSocket connection.'),
      );
    }
    this.ws = socket;

    await new Promise<void>((resolveOpen, rejectOpen) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.state = 'error';
        try {
          socket.close(4000, 'Connect timeout');
        } catch {
          // ignore close errors
        }
        rejectOpen(
          new LiveLinkProtocolError(
            'INTERNAL_ERROR',
            `Timed out connecting to Godot Live Link at ${url}.`,
          ),
        );
      }, timeoutMs);

      socket.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolveOpen();
      };

      socket.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.state = 'error';
        rejectOpen(
          new LiveLinkProtocolError(
            'INTERNAL_ERROR',
            `Failed connecting to Godot Live Link at ${url}.`,
          ),
        );
      };

      socket.onclose = (ev) => {
        const msg = `Live Link closed (${ev?.code ?? 1006}${ev?.reason ? `: ${ev.reason}` : ''}).`;
        this.rejectAllPending(new LiveLinkProtocolError('INTERNAL_ERROR', this.redact(msg)));
        if (this.ws === socket) {
          this.ws = null;
          if (this.state !== 'error') {
            this.state = 'disconnected';
          }
        }
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          rejectOpen(new LiveLinkProtocolError('INTERNAL_ERROR', this.redact(msg)));
        }
      };

      socket.onmessage = (ev) => {
        this.handleIncomingRaw(ev.data);
      };
    });

    const ack = await this.sendRequest(
      {
        version: LIVE_LINK_PROTOCOL_VERSION,
        id: this.nextId(),
        type: 'hello',
        token: cleanToken,
        clientName: opts.clientName ?? 'nibgrid-studio',
      },
      timeoutMs,
    );

    if (ack.type !== 'hello_ack') {
      this.state = 'error';
      this.disconnect();
      throw new LiveLinkProtocolError(
        'INVALID_MESSAGE',
        `Unexpected handshake response type "${ack.type}".`,
      );
    }

    this.state = 'connected';
    this.helloAck = ack;
    return ack;
  }

  private handleIncomingRaw(rawData: unknown): void {
    const rawStr = typeof rawData === 'string' ? rawData : String(rawData ?? '');
    let parsed: LiveLinkServerMessage;
    try {
      parsed = parseLiveLinkServerMessage(rawStr);
    } catch (err) {
      const first = this.pending.entries().next();
      if (!first.done) {
        const [reqId, req] = first.value;
        clearTimeout(req.timer);
        this.pending.delete(reqId);
        req.reject(
          err instanceof Error
            ? new LiveLinkProtocolError(
                err instanceof LiveLinkProtocolError ? err.code : 'INVALID_MESSAGE',
                this.redact(err.message),
              )
            : new LiveLinkProtocolError('INVALID_MESSAGE', 'Invalid Live Link response.'),
        );
      }
      return;
    }

    if (parsed.type === 'error') {
      const targetId = parsed.id ?? this.pending.keys().next().value;
      const err = new LiveLinkProtocolError(parsed.code, this.redact(parsed.message));
      if (parsed.code === 'UNAUTHORIZED' || parsed.code === 'VERSION_MISMATCH') {
        this.state = 'error';
      }
      if (targetId && this.pending.has(targetId)) {
        const entry = this.pending.get(targetId)!;
        clearTimeout(entry.timer);
        this.pending.delete(targetId);
        entry.reject(err);
      }
      return;
    }

    if (parsed.type === 'script_error') {
      for (const listener of this.scriptErrorListeners) {
        listener(parsed);
      }
      return;
    }

    if (parsed.type === 'property_changed') {
      for (const listener of this.propertyChangedListeners) {
        listener(parsed);
      }
      return;
    }

    if (!parsed.id) return;
    const entry = this.pending.get(parsed.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(parsed.id);
    entry.resolve(parsed);
  }

  private sendRequest(
    payload: Record<string, unknown> & { readonly id: string },
    timeoutMs = 15_000,
  ): Promise<LiveLinkServerMessage> {
    if (!this.ws || this.ws.readyState !== WS_OPEN_STATE) {
      return Promise.reject(
        new LiveLinkProtocolError('INTERNAL_ERROR', 'Not connected to Godot Live Link.'),
      );
    }

    return new Promise<LiveLinkServerMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(payload.id);
        reject(
          new LiveLinkProtocolError(
            'INTERNAL_ERROR',
            `Godot Live Link request "${String(payload.type)}" timed out after ${timeoutMs}ms.`,
          ),
        );
      }, timeoutMs);

      this.pending.set(payload.id, { resolve, reject, timer });
      try {
        this.ws!.send(JSON.stringify(payload));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(payload.id);
        reject(
          new LiveLinkProtocolError(
            'INTERNAL_ERROR',
            this.redact(err instanceof Error ? err.message : 'Failed sending Live Link message.'),
          ),
        );
      }
    });
  }

  async ping(timeoutMs = 5000): Promise<number> {
    const res = await this.sendRequest(
      {
        version: LIVE_LINK_PROTOCOL_VERSION,
        id: this.nextId(),
        type: 'ping',
      },
      timeoutMs,
    );
    if (res.type !== 'pong') {
      throw new LiveLinkProtocolError('INVALID_MESSAGE', `Expected pong, received ${res.type}`);
    }
    return res.tsMs;
  }

  async pushFiles(
    files: readonly VirtualSyncFile[],
    opts: { readonly triggerImport?: boolean; readonly timeoutMs?: number } = {},
  ): Promise<LiveLinkPushFilesAck> {
    const serialized = toLiveLinkFilePayloads(files);
    const res = await this.sendRequest(
      {
        version: LIVE_LINK_PROTOCOL_VERSION,
        id: this.nextId(),
        type: 'push_files',
        files: serialized,
        triggerImport: opts.triggerImport ?? true,
      },
      opts.timeoutMs ?? 20_000,
    );
    if (res.type !== 'push_files_ack') {
      throw new LiveLinkProtocolError(
        'INVALID_MESSAGE',
        `Expected push_files_ack, received ${res.type}`,
      );
    }
    return res;
  }

  async runScene(
    sceneResPath = 'res://main.tscn',
    timeoutMs = 10_000,
  ): Promise<LiveLinkRunSceneAck> {
    const res = await this.sendRequest(
      {
        version: LIVE_LINK_PROTOCOL_VERSION,
        id: this.nextId(),
        type: 'run_scene',
        sceneResPath,
      },
      timeoutMs,
    );
    if (res.type !== 'run_scene_ack') {
      throw new LiveLinkProtocolError(
        'INVALID_MESSAGE',
        `Expected run_scene_ack, received ${res.type}`,
      );
    }
    return res;
  }

  async stop(timeoutMs = 10_000): Promise<LiveLinkStopAck> {
    const res = await this.sendRequest(
      {
        version: LIVE_LINK_PROTOCOL_VERSION,
        id: this.nextId(),
        type: 'stop',
      },
      timeoutMs,
    );
    if (res.type !== 'stop_ack') {
      throw new LiveLinkProtocolError('INVALID_MESSAGE', `Expected stop_ack, received ${res.type}`);
    }
    return res;
  }

  async captureScreenshot(
    target: 'editor' | 'game' = 'editor',
    timeoutMs = 10_000,
  ): Promise<LiveLinkScreenshotAck> {
    const res = await this.sendRequest(
      {
        version: LIVE_LINK_PROTOCOL_VERSION,
        id: this.nextId(),
        type: 'capture_screenshot',
        target,
      },
      timeoutMs,
    );
    if (res.type !== 'screenshot_ack') {
      throw new LiveLinkProtocolError(
        'INVALID_MESSAGE',
        `Expected screenshot_ack, received ${res.type}`,
      );
    }
    return res;
  }

  disconnect(): void {
    this.rejectAllPending(new LiveLinkProtocolError('INTERNAL_ERROR', 'Disconnected cleanly.'));
    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      try {
        sock.close(1000, 'Client disconnect');
      } catch {
        // ignore close errors
      }
    }
    this.state = 'disconnected';
    this.helloAck = null;
  }
}
