#!/usr/bin/env node
/**
 * Seeds the sample "Crimson Whisker: Lunar Starbase" game in an ephemeral IndexedDB database,
 * compiles the full Godot 4.3+ GameKit virtual filesystem, verifies 0 broken `res://` refs,
 * and writes every file to disk for headless Godot CI verification or instant F5 launch.
 *
 * Usage:
 *   npm run export:demo-godot -- /tmp/crimson-whisker-godot
 */
import 'fake-indexeddb/auto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { NibgridDatabase, NibgridRepository } from '../src/db/database.ts';
import { breakBridgeInRoomBlueprint } from '../src/processing/playtestBotPlan.ts';
import { computePlayerJumpEnvelope } from '../src/processing/sceneReachability.ts';
import { seedCrimsonWhiskerDemoProject } from '../src/sync/demoProjectSeeder.ts';
import { collectAndValidateProjectGodotSyncFiles } from '../src/sync/fsaaSyncEngine.ts';
import { virtualFileToBytes } from '../src/sync/syncDiff.ts';

const breakBridgeFlag = process.argv.includes('--break-bridge');
const positionalArgs = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const outArg = positionalArgs[0] ?? '/tmp/crimson-whisker-godot';
const outDir = resolve(process.cwd(), outArg);
const redCatSpritePath = resolve(process.cwd(), 'docs/demo/red-cat-warrior-final-64x64.png');
const redCatBytes = existsSync(redCatSpritePath)
  ? new Uint8Array(readFileSync(redCatSpritePath))
  : undefined;

const db = new NibgridDatabase(`nibgrid-cli-export-${Date.now()}`);

try {
  const { project } = await seedCrimsonWhiskerDemoProject(db, redCatBytes);
  const repo = new NibgridRepository(db);
  const [entities, spriteNodes, audioAssets, initialRooms] = await Promise.all([
    repo.listEntities(project.id),
    repo.listSpriteNodes(project.id),
    repo.listAudioAssets(project.id),
    repo.listRooms(project.id),
  ]);

  let rooms = initialRooms;
  let brokenBridgeMeta: Record<string, unknown> | null = null;
  if (breakBridgeFlag && initialRooms[0]) {
    const firstRoom = initialRooms[0];
    const env = computePlayerJumpEnvelope({
      moveSpeedPx: 140,
      jumpVelocityPx: -310,
      gravityPx: 980,
      tileSizePx: firstRoom.blueprint.tileSizePx,
      hasDoubleJump: true,
      hasDash: true,
    });
    const broken = breakBridgeInRoomBlueprint(firstRoom.blueprint, env);
    const updatedRoom = {
      ...firstRoom,
      blueprint: broken.blueprint,
      updatedAt: Date.now(),
    };
    await repo.saveRoom(updatedRoom);
    rooms = [updatedRoom, ...initialRooms.slice(1)];
    brokenBridgeMeta = {
      roomSlug: updatedRoom.slug,
      gapStartX: broken.gapStartX,
      gapEndX: broken.gapEndX,
      gapY: broken.gapY,
    };
  }

  const { files, validation } = await collectAndValidateProjectGodotSyncFiles(
    db,
    project,
    entities,
    spriteNodes,
    audioAssets,
    rooms,
    { gameKitTemplate: 'side-platformer' },
  );

  if (!validation.ok) {
    console.error(
      JSON.stringify(
        {
          ok: false,
          brokenReferences: validation.brokenReferences,
        },
        null,
        2,
      ),
    );
    process.exitCode = 1;
  } else {
    for (const file of files) {
      const targetPath = resolve(outDir, file.relativePath);
      if (!targetPath.startsWith(outDir)) {
        throw new Error(`Unsafe export path: ${file.relativePath}`);
      }
      mkdirSync(dirname(targetPath), { recursive: true });
      writeFileSync(targetPath, virtualFileToBytes(file));
    }
    if (brokenBridgeMeta) {
      writeFileSync(
        resolve(outDir, 'broken_bridge_meta.json'),
        `${JSON.stringify(brokenBridgeMeta, null, 2)}\n`,
      );
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          outDir,
          fileCount: files.length,
          checkedReferences: validation.checkedReferences,
          brokenReferences: validation.brokenReferences.length,
          ...(brokenBridgeMeta ? { brokenBridgeMeta } : {}),
        },
        null,
        2,
      ),
    );
  }
} finally {
  await db.delete();
}
