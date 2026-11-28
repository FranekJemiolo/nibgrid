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
import { seedCrimsonWhiskerDemoProject } from '../src/sync/demoProjectSeeder.ts';
import { collectAndValidateProjectGodotSyncFiles } from '../src/sync/fsaaSyncEngine.ts';
import { virtualFileToBytes } from '../src/sync/syncDiff.ts';

const outArg = process.argv[2] ?? '/tmp/crimson-whisker-godot';
const outDir = resolve(process.cwd(), outArg);
const redCatSpritePath = resolve(process.cwd(), 'docs/demo/red-cat-warrior-final-64x64.png');
const redCatBytes = existsSync(redCatSpritePath)
  ? new Uint8Array(readFileSync(redCatSpritePath))
  : undefined;

const db = new NibgridDatabase(`nibgrid-cli-export-${Date.now()}`);

try {
  const { project } = await seedCrimsonWhiskerDemoProject(db, redCatBytes);
  const repo = new NibgridRepository(db);
  const [entities, spriteNodes, audioAssets, rooms] = await Promise.all([
    repo.listEntities(project.id),
    repo.listSpriteNodes(project.id),
    repo.listAudioAssets(project.id),
    repo.listRooms(project.id),
  ]);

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

    console.log(
      JSON.stringify(
        {
          ok: true,
          outDir,
          fileCount: files.length,
          checkedReferences: validation.checkedReferences,
          brokenReferences: validation.brokenReferences.length,
        },
        null,
        2,
      ),
    );
  }
} finally {
  await db.delete();
}
