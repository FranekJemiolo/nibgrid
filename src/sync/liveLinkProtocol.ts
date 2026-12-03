import { z } from 'zod';

export const LIVE_LINK_PROTOCOL_VERSION = 1 as const;
export const LIVE_LINK_DEFAULT_PORT = 41789 as const;
export const LIVE_LINK_DEFAULT_URL = `ws://127.0.0.1:${LIVE_LINK_DEFAULT_PORT}` as const;

export const LIVE_LINK_ERROR_CODES = [
  'VERSION_MISMATCH',
  'UNAUTHORIZED',
  'INVALID_MESSAGE',
  'UNSAFE_PATH',
  'IO_ERROR',
  'SCENE_NOT_FOUND',
  'INTERNAL_ERROR',
] as const;

export const LiveLinkErrorCodeSchema = z.enum(LIVE_LINK_ERROR_CODES);
export type LiveLinkErrorCode = z.infer<typeof LiveLinkErrorCodeSchema>;

export const SafeResRelativePathSchema = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .regex(
    /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))(?!.*\\)(?!.*:)[A-Za-z0-9_./-]+$/,
    'relativePath must be a clean res://-relative path without traversal or backslashes',
  );

export const SafeSceneResPathSchema = z
  .string()
  .trim()
  .min(8)
  .max(240)
  .regex(
    /^res:\/\/(?!.*\.\.)(?!.*\\)[A-Za-z0-9_./-]+\.tscn$/,
    'sceneResPath must be a valid res://.../*.tscn path',
  );

export const LiveLinkFilePayloadSchema = z.object({
  relativePath: SafeResRelativePathSchema,
  encoding: z.enum(['utf8', 'base64']),
  content: z.string(),
});
export type LiveLinkFilePayload = z.infer<typeof LiveLinkFilePayloadSchema>;

export const LiveLinkHelloMessageSchema = z.object({
  version: z.literal(LIVE_LINK_PROTOCOL_VERSION),
  id: z.string().min(1),
  type: z.literal('hello'),
  token: z.string().min(1),
  clientName: z.string().min(1).default('nibgrid-studio'),
});

export const LiveLinkPingMessageSchema = z.object({
  version: z.literal(LIVE_LINK_PROTOCOL_VERSION),
  id: z.string().min(1),
  type: z.literal('ping'),
});

export const LiveLinkPushFilesMessageSchema = z.object({
  version: z.literal(LIVE_LINK_PROTOCOL_VERSION),
  id: z.string().min(1),
  type: z.literal('push_files'),
  files: z.array(LiveLinkFilePayloadSchema).min(1).max(512),
  triggerImport: z.boolean().default(true),
});

export const LiveLinkRunSceneMessageSchema = z.object({
  version: z.literal(LIVE_LINK_PROTOCOL_VERSION),
  id: z.string().min(1),
  type: z.literal('run_scene'),
  sceneResPath: SafeSceneResPathSchema.default('res://main.tscn'),
});

export const LiveLinkStopMessageSchema = z.object({
  version: z.literal(LIVE_LINK_PROTOCOL_VERSION),
  id: z.string().min(1),
  type: z.literal('stop'),
});

export const LiveLinkCaptureScreenshotMessageSchema = z.object({
  version: z.literal(LIVE_LINK_PROTOCOL_VERSION),
  id: z.string().min(1),
  type: z.literal('capture_screenshot'),
  target: z.enum(['editor', 'game']).default('editor'),
});

export const LiveLinkClientMessageSchema = z.discriminatedUnion('type', [
  LiveLinkHelloMessageSchema,
  LiveLinkPingMessageSchema,
  LiveLinkPushFilesMessageSchema,
  LiveLinkRunSceneMessageSchema,
  LiveLinkStopMessageSchema,
  LiveLinkCaptureScreenshotMessageSchema,
]);
export type LiveLinkClientMessage = z.infer<typeof LiveLinkClientMessageSchema>;

export const LiveLinkHelloAckSchema = z.object({
  version: z.literal(LIVE_LINK_PROTOCOL_VERSION),
  id: z.string().min(1),
  type: z.literal('hello_ack'),
  ok: z.literal(true),
  godotVersion: z.string().min(1),
  headless: z.boolean(),
  projectName: z.string(),
});

export const LiveLinkPongSchema = z.object({
  version: z.literal(LIVE_LINK_PROTOCOL_VERSION),
  id: z.string().min(1),
  type: z.literal('pong'),
  tsMs: z.number().nonnegative(),
});

export const LiveLinkPushFilesAckSchema = z.object({
  version: z.literal(LIVE_LINK_PROTOCOL_VERSION),
  id: z.string().min(1),
  type: z.literal('push_files_ack'),
  ok: z.literal(true),
  writtenPaths: z.array(z.string()),
  importedCount: z.number().int().nonnegative(),
  elapsedMs: z.number().nonnegative(),
});

export const LiveLinkRunSceneAckSchema = z.object({
  version: z.literal(LIVE_LINK_PROTOCOL_VERSION),
  id: z.string().min(1),
  type: z.literal('run_scene_ack'),
  ok: z.literal(true),
  status: z.enum(['started', 'already_running']),
  sceneResPath: z.string().min(1),
});

export const LiveLinkStopAckSchema = z.object({
  version: z.literal(LIVE_LINK_PROTOCOL_VERSION),
  id: z.string().min(1),
  type: z.literal('stop_ack'),
  ok: z.literal(true),
  status: z.enum(['stopped', 'idle']),
});

export const LiveLinkScreenshotAckSchema = z.object({
  version: z.literal(LIVE_LINK_PROTOCOL_VERSION),
  id: z.string().min(1),
  type: z.literal('screenshot_ack'),
  ok: z.literal(true),
  target: z.enum(['editor', 'game']),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  pngBase64: z.string().min(1),
});
export type LiveLinkScreenshotAck = z.infer<typeof LiveLinkScreenshotAckSchema>;

export const LiveLinkScriptErrorEventSchema = z.object({
  version: z.literal(LIVE_LINK_PROTOCOL_VERSION),
  id: z.string().optional(),
  type: z.literal('script_error'),
  source: z.enum(['editor', 'runtime']).default('editor'),
  filePath: z.string().min(1),
  line: z.number().int().min(1),
  column: z.number().int().min(0).default(0),
  message: z.string().min(1),
  timestampMs: z.number().nonnegative().optional(),
});
export type LiveLinkScriptErrorEvent = z.infer<typeof LiveLinkScriptErrorEventSchema>;

export const LiveLinkPropertyChangedEventSchema = z.object({
  version: z.literal(LIVE_LINK_PROTOCOL_VERSION),
  id: z.string().optional(),
  type: z.literal('property_changed'),
  resourcePath: z.string().min(1),
  entitySlug: z.string().min(1),
  propertyName: z.string().min(1),
  value: z.union([z.number().finite(), z.string(), z.boolean()]),
  timestampMs: z.number().nonnegative().optional(),
});
export type LiveLinkPropertyChangedEvent = z.infer<typeof LiveLinkPropertyChangedEventSchema>;

export const LiveLinkErrorEnvelopeSchema = z.object({
  version: z.literal(LIVE_LINK_PROTOCOL_VERSION),
  id: z.string().optional(),
  type: z.literal('error'),
  code: LiveLinkErrorCodeSchema,
  message: z.string().min(1),
});

export const LiveLinkServerMessageSchema = z.discriminatedUnion('type', [
  LiveLinkHelloAckSchema,
  LiveLinkPongSchema,
  LiveLinkPushFilesAckSchema,
  LiveLinkRunSceneAckSchema,
  LiveLinkStopAckSchema,
  LiveLinkScreenshotAckSchema,
  LiveLinkScriptErrorEventSchema,
  LiveLinkPropertyChangedEventSchema,
  LiveLinkErrorEnvelopeSchema,
]);
export type LiveLinkServerMessage = z.infer<typeof LiveLinkServerMessageSchema>;

export class LiveLinkProtocolError extends Error {
  readonly code: LiveLinkErrorCode;
  readonly receivedVersion?: unknown;

  constructor(code: LiveLinkErrorCode, message: string, receivedVersion?: unknown) {
    super(message);
    this.name = 'LiveLinkProtocolError';
    this.code = code;
    this.receivedVersion = receivedVersion;
  }
}

function decodeRawJsonObject(raw: string | unknown): Record<string, unknown> {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      throw new LiveLinkProtocolError('INVALID_MESSAGE', 'Malformed JSON payload.');
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new LiveLinkProtocolError('INVALID_MESSAGE', 'Protocol message must be a JSON object.');
  }
  const obj = value as Record<string, unknown>;
  if (obj.version !== LIVE_LINK_PROTOCOL_VERSION) {
    throw new LiveLinkProtocolError(
      'VERSION_MISMATCH',
      `Protocol version mismatch: expected ${LIVE_LINK_PROTOCOL_VERSION}, received ${String(obj.version)}.`,
      obj.version,
    );
  }
  return obj;
}

/**
 * Validates an incoming client -> Godot Live Link JSON message, enforcing version parity first.
 */
export function parseLiveLinkClientMessage(raw: string | unknown): LiveLinkClientMessage {
  const obj = decodeRawJsonObject(raw);
  const parsed = LiveLinkClientMessageSchema.safeParse(obj);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const isUnsafePath = firstIssue?.path.includes('relativePath') ?? false;
    throw new LiveLinkProtocolError(
      isUnsafePath ? 'UNSAFE_PATH' : 'INVALID_MESSAGE',
      firstIssue?.message ?? 'Invalid Live Link client message.',
    );
  }
  return parsed.data;
}

/**
 * Validates an incoming Godot -> studio Live Link JSON message, enforcing version parity first.
 */
export function parseLiveLinkServerMessage(raw: string | unknown): LiveLinkServerMessage {
  const obj = decodeRawJsonObject(raw);
  const parsed = LiveLinkServerMessageSchema.safeParse(obj);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    throw new LiveLinkProtocolError(
      'INVALID_MESSAGE',
      firstIssue?.message ?? 'Invalid Live Link server message.',
    );
  }
  return parsed.data;
}

/**
 * Chunk-safe pure-TS base64 encoder compatible with Chromium, Desktop, VS Code webview, and Node.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 8192;
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.byteLength, i + chunkSize));
    let chunk = '';
    for (let j = 0; j < slice.length; j++) {
      chunk += String.fromCharCode(slice[j]!);
    }
    binary += chunk;
  }
  return globalThis.btoa(binary);
}

/**
 * Pure-TS base64 decoder compatible with Chromium, Desktop, VS Code webview, and Node.
 */
export function base64ToBytes(b64: string): Uint8Array {
  const binary = globalThis.atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Generates `addons/nibgrid_link/protocol_constants.gd` directly from TypeScript protocol contracts
 * so GDScript and Studio TypeScript share identical version, message types, and error codes.
 */
export function generateLiveLinkProtocolGd(): string {
  return [
    'extends RefCounted',
    'class_name NibgridLinkProtocol',
    '',
    '## Auto-generated from src/sync/liveLinkProtocol.ts (Milestone 77)',
    `const PROTOCOL_VERSION: int = ${LIVE_LINK_PROTOCOL_VERSION}`,
    `const DEFAULT_PORT: int = ${LIVE_LINK_DEFAULT_PORT}`,
    'const BIND_HOST: String = "127.0.0.1"',
    '',
    '# Client -> Server message types',
    'const MSG_HELLO: String = "hello"',
    'const MSG_PING: String = "ping"',
    'const MSG_PUSH_FILES: String = "push_files"',
    'const MSG_RUN_SCENE: String = "run_scene"',
    'const MSG_STOP: String = "stop"',
    'const MSG_CAPTURE_SCREENSHOT: String = "capture_screenshot"',
    '',
    '# Server -> Client message types',
    'const MSG_HELLO_ACK: String = "hello_ack"',
    'const MSG_PONG: String = "pong"',
    'const MSG_PUSH_FILES_ACK: String = "push_files_ack"',
    'const MSG_RUN_SCENE_ACK: String = "run_scene_ack"',
    'const MSG_STOP_ACK: String = "stop_ack"',
    'const MSG_SCREENSHOT_ACK: String = "screenshot_ack"',
    'const MSG_SCRIPT_ERROR: String = "script_error"',
    'const MSG_PROPERTY_CHANGED: String = "property_changed"',
    'const MSG_ERROR: String = "error"',
    '',
    '# Error codes',
    ...LIVE_LINK_ERROR_CODES.map((code) => `const ERR_${code}: String = "${code}"`),
    '',
  ].join('\n');
}
