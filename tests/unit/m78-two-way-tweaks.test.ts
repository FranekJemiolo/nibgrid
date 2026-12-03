import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { NibgridDatabase, NibgridRepository } from '../../src/db/database';
import { EntityDefinitionSchema } from '../../src/domain/entitySchema';
import { draftGameDesignSpec } from '../../src/domain/gameDesignSpec';
import { createDefaultPostProcessConfig, SpriteNodeSchema } from '../../src/domain/schemas';
import {
  RoomLayoutBlueprintSchema,
  StoredRoomRecordSchema,
} from '../../src/processing/roomLayoutCore';
import { LiveGodotLinkClient, type LiveLinkWebSocketLike } from '../../src/sync/liveLinkClient';
import {
  LIVE_LINK_PROTOCOL_VERSION,
  generateLiveLinkProtocolGd,
  parseLiveLinkClientMessage,
  parseLiveLinkServerMessage,
  type LiveLinkPropertyChangedEvent,
  type LiveLinkScriptErrorEvent,
} from '../../src/sync/liveLinkProtocol';
import {
  reconcileLivePropertyTweakAndAudit,
  resolveErrorNavigationTarget,
} from '../../src/sync/liveLinkTweaks';

const databasesToClean: NibgridDatabase[] = [];

async function makeTempDb(): Promise<{
  readonly db: NibgridDatabase;
  readonly repo: NibgridRepository;
}> {
  const database = new NibgridDatabase(`nibgrid-m78-${globalThis.crypto.randomUUID()}`);
  databasesToClean.push(database);
  return { db: database, repo: new NibgridRepository(database) };
}

afterEach(async () => {
  while (databasesToClean.length > 0) {
    const db = databasesToClean.pop();
    if (db) {
      await db.delete();
    }
  }
});

describe('M78: Two-Way Tweaks, Script Error Streaming & Viewport Screenshots', () => {
  it('validates M78 protocol schemas and GDScript constants parity', () => {
    const captureReq = parseLiveLinkClientMessage(
      JSON.stringify({
        version: 1,
        id: 'cap-1',
        type: 'capture_screenshot',
        target: 'editor',
      }),
    );
    expect(captureReq.type).toBe('capture_screenshot');

    const shotAck = parseLiveLinkServerMessage(
      JSON.stringify({
        version: 1,
        id: 'cap-1',
        type: 'screenshot_ack',
        ok: true,
        target: 'editor',
        width: 160,
        height: 90,
        pngBase64: 'iVBORw0KGgo=',
      }),
    );
    expect(shotAck.type).toBe('screenshot_ack');

    const errEv = parseLiveLinkServerMessage(
      JSON.stringify({
        version: 1,
        type: 'script_error',
        source: 'editor',
        filePath: 'res://entities/hero/hero.gd',
        line: 14,
        column: 2,
        message: 'Parse Error: Unexpected token',
      }),
    );
    expect(errEv.type).toBe('script_error');

    const propEv = parseLiveLinkServerMessage(
      JSON.stringify({
        version: 1,
        type: 'property_changed',
        resourcePath: 'res://scripts/runtime/PlayerController.gd',
        entitySlug: 'player',
        propertyName: 'jump_velocity',
        value: -195,
      }),
    );
    expect(propEv.type).toBe('property_changed');

    const gd = generateLiveLinkProtocolGd();
    expect(gd).toContain('const MSG_CAPTURE_SCREENSHOT: String = "capture_screenshot"');
    expect(gd).toContain('const MSG_SCREENSHOT_ACK: String = "screenshot_ack"');
    expect(gd).toContain('const MSG_SCRIPT_ERROR: String = "script_error"');
    expect(gd).toContain('const MSG_PROPERTY_CHANGED: String = "property_changed"');
  });

  it('streams script_error, property_changed, and screenshot_ack cleanly through LiveGodotLinkClient', async () => {
    let emittedSocket: LiveLinkWebSocketLike | null = null;
    const client = new LiveGodotLinkClient((_url) => {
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
          const msg = parseLiveLinkClientMessage(raw);
          queueMicrotask(() => {
            if (msg.type === 'hello') {
              sock.onmessage?.({
                data: JSON.stringify({
                  version: LIVE_LINK_PROTOCOL_VERSION,
                  id: msg.id,
                  type: 'hello_ack',
                  ok: true,
                  godotVersion: '4.3-stable',
                  headless: true,
                  projectName: 'M78Test',
                }),
              });
            } else if (msg.type === 'capture_screenshot') {
              sock.onmessage?.({
                data: JSON.stringify({
                  version: LIVE_LINK_PROTOCOL_VERSION,
                  id: msg.id,
                  type: 'screenshot_ack',
                  ok: true,
                  target: msg.target,
                  width: 160,
                  height: 90,
                  pngBase64: 'iVBORw0KGgo=',
                }),
              });
            }
          });
        },
        close() {
          closed = true;
        },
      };
      emittedSocket = sock;
      queueMicrotask(() => sock.onopen?.({}));
      return sock;
    });

    const receivedErrors: LiveLinkScriptErrorEvent[] = [];
    const receivedProps: LiveLinkPropertyChangedEvent[] = [];
    const unsubErr = client.onScriptError((ev) => receivedErrors.push(ev));
    const unsubProp = client.onPropertyChanged((ev) => receivedProps.push(ev));

    await client.connect({ url: 'ws://127.0.0.1:41789', token: 'm78-token' });

    const shot = await client.captureScreenshot('editor');
    expect(shot.width).toBe(160);
    expect(shot.pngBase64).toBe('iVBORw0KGgo=');

    emittedSocket!.onmessage?.({
      data: JSON.stringify({
        version: 1,
        type: 'script_error',
        source: 'editor',
        filePath: 'res://smoke/broken.gd',
        line: 7,
        column: 0,
        message: 'Identifier not found',
      }),
    });
    emittedSocket!.onmessage?.({
      data: JSON.stringify({
        version: 1,
        type: 'property_changed',
        resourcePath: 'res://scripts/runtime/PlayerController.gd',
        entitySlug: 'player',
        propertyName: 'jump_velocity',
        value: -215,
      }),
    });

    expect(receivedErrors).toHaveLength(1);
    expect(receivedErrors[0]!.line).toBe(7);
    expect(receivedProps).toHaveLength(1);
    expect(receivedProps[0]!.value).toBe(-215);

    unsubErr();
    unsubProp();
    client.disconnect();
  });

  it('reconciles jump_velocity tweaks into Dexie and automatically detects newly unreachable rooms', async () => {
    const { db, repo } = await makeTempDb();
    const project = await repo.createProject('M78 Reachability Auto-Reaudit');
    const heroBlob = await repo.storeBlobDeduplicated(new Uint8Array([1, 2, 3]), 'image/png');
    const sprite = SpriteNodeSchema.parse({
      id: 'hero-sprite-1',
      projectId: project.id,
      parentId: null,
      kind: 'generation',
      assetClass: 'character',
      imageBlobId: heroBlob.id,
      processedBlobId: heroBlob.id,
      postProcessConfig: createDefaultPostProcessConfig(32, 32),
      sketchSha256: heroBlob.sha256,
      generationMeta: {
        providerId: 'offline-mock',
        modelId: 'mock',
        seed: 1,
        adherence: 'strict',
        promptDelta: 'hero',
        compiledPrompt: 'hero',
        createdAt: new Date().toISOString(),
      },
    });
    await repo.saveSpriteNode(sprite);

    const hero = EntityDefinitionSchema.parse({
      id: 'ent-hero-1',
      projectId: project.id,
      slug: 'red_cat_hero',
      displayName: 'Red Cat Hero',
      bodyType: 'CharacterBody2D',
      resSubpath: 'entities',
      primarySpriteNodeId: sprite.id,
      clips: [],
      audioAssetIds: [],
      includeNormalMap: false,
      scriptContent:
        '@export var move_speed: float = 140.0\n@export var jump_velocity: float = -310.0\n',
      playtestConfig: {
        mode: 'side-platformer',
        moveSpeedPx: 140,
        jumpVelocityPx: -310,
        gravityPx: 980,
        hitstopMs: 45,
        screenShakePx: 4,
        knockbackPx: 18,
        flashDurationMs: 120,
        attackDamage: 20,
      },
      updatedAt: Date.now(),
    });
    await repo.saveEntity(hero);

    // Room with goal switch on an elevated one-way platform (3 tiles = 48px above floor):
    // reachable at jump_velocity = -310 (apex ~49px -> 3.5 tiles), unreachable once weakened to -140 (apex ~10px -> 1.5 tiles).
    const cols = 20;
    const rows = 14;
    const cells = Array.from({ length: rows }, (_, y) =>
      Array.from({ length: cols }, (__, x) =>
        y === 12 && x >= 1 && x <= 18 ? (1 as const) : (0 as const),
      ),
    );
    const bp = RoomLayoutBlueprintSchema.parse({
      slug: 'test_shaft',
      displayName: 'Test Shaft',
      prompt: 'Vertical shaft test',
      cols,
      rows,
      tileSizePx: 16,
      cells,
      playerSpawn: { cellX: 4, cellY: 11 },
      entities: [],
      extras: {
        oneWayPlatforms: [{ id: 'high_ledge', cellX: 11, cellY: 9, widthCells: 5 }],
        hazards: [],
        movingPlatforms: [],
        mechanisms: [{ id: 'goal_switch', kind: 'switch', cellX: 14, cellY: 8, label: 'Airlock' }],
        lightingZones: [],
      },
    });
    const room = StoredRoomRecordSchema.parse({
      id: 'room-shaft-1',
      projectId: project.id,
      slug: 'test_shaft',
      blueprint: bp,
      updatedAt: Date.now(),
    });
    await repo.saveRoom(room);

    const spec = draftGameDesignSpec({
      projectId: project.id,
      title: project.name,
      prompt: 'Simple 2D platformer',
      genre: 'side-platformer',
    });
    spec.abilities = spec.abilities.map((a) => ({ ...a, enabled: false }));
    spec.abilities[0]!.enabled = true; // dash only, no double-jump

    const cleanValidation = {
      ok: true,
      totalFiles: 10,
      checkedReferences: 5,
      brokenReferences: [],
      placeholderReferences: [],
    };

    const res = await reconcileLivePropertyTweakAndAudit({
      database: db,
      entities: [hero],
      rooms: [room],
      gameDesignSpec: spec,
      graphValidation: cleanValidation,
      event: {
        version: 1,
        type: 'property_changed',
        resourcePath: 'res://scripts/runtime/PlayerController.gd',
        entitySlug: 'player',
        propertyName: 'jump_velocity',
        value: -140,
      },
    });

    expect(res.isPhysicsTweak).toBe(true);
    expect(res.updatedEntity?.playtestConfig?.jumpVelocityPx).toBe(-140);
    const saved = await repo.listEntities(project.id);
    expect(saved[0]!.playtestConfig?.jumpVelocityPx).toBe(-140);
    expect(res.auditSummary?.ok).toBe(false);
    expect(res.auditSummary?.unreachableTargetCount).toBeGreaterThan(0);

    const route = resolveErrorNavigationTarget(
      { filePath: 'res://entities/red_cat_hero/red_cat_hero.gd' },
      project.id,
      saved,
      [sprite],
      [room],
    );
    expect(route).toEqual({
      screen: 'entities',
      projectId: project.id,
      playtestEntityId: hero.id,
    });
  });
});
