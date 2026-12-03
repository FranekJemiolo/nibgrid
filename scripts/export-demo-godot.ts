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
import {
  inferEventSignalForSfxCue,
  synthesizeManifestSfxWav,
} from '../src/domain/audioGameplay.ts';
import { GenreSchema, type GameGenre } from '../src/domain/genre.ts';
import { AudioAssetSchema, createDefaultAudioPostProcessConfig } from '../src/domain/schemas.ts';
import { breakBridgeInRoomBlueprint } from '../src/processing/playtestBotPlan.ts';
import { generateSeededRogueliteRooms } from '../src/processing/rogueliteRoomGenerator.ts';
import { computePlayerJumpEnvelope } from '../src/processing/sceneReachability.ts';
import { synthesizeCustomMechanicsForSpec } from '../src/providers/directorMechanicsPipeline.ts';
import { createRecordedGrapplingHookCandidateGenerator } from '../src/providers/mechanicsCoderAdapter.ts';
import { seedCrimsonWhiskerDemoProject } from '../src/sync/demoProjectSeeder.ts';
import { collectAndValidateProjectGodotSyncFiles } from '../src/sync/fsaaSyncEngine.ts';
import { virtualFileToBytes } from '../src/sync/syncDiff.ts';

const breakBridgeFlag = process.argv.includes('--break-bridge');
const withGrapplingHookFlag = process.argv.includes('--with-grappling-hook');
const templateArg = process.argv.find((a) => a.startsWith('--template='))?.split('=')[1];
const template: GameGenre = templateArg ? GenreSchema.parse(templateArg) : 'side-platformer';
const seedArg = process.argv.find((a) => a.startsWith('--seed='))?.split('=')[1];
const seedRaw = seedArg ? Number(seedArg) : 42;
const seed = Number.isFinite(seedRaw) ? Math.trunc(seedRaw) : 42;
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
  const spec = await repo.getGameDesignSpec(project.id);
  let customMechanicsReport: unknown = null;
  if (spec) {
    let workingSpec = spec.genre !== template ? { ...spec, genre: template } : spec;
    if (withGrapplingHookFlag) {
      const hasGrapple = workingSpec.abilities.some((a) => a.id === 'grappling_hook');
      const abilities = hasGrapple
        ? workingSpec.abilities
        : [
            ...workingSpec.abilities,
            {
              id: 'grappling_hook',
              name: 'Grappling Hook',
              kind: 'grapple',
              cooldownSec: 0.65,
              strength: 340,
              enabled: true,
              description: 'Tether grapple that latches onto anchor points and reels the hero in.',
              recipe: {
                archetype: 'tether' as const,
                triggerInput: 'dash',
                durationSec: 0.45,
                parameters: { maxRangePx: 240, pullSpeedPx: 340 },
              },
            },
          ];
      const synth = await synthesizeCustomMechanicsForSpec({
        spec: { ...workingSpec, abilities, updatedAt: Date.now() },
        forceResynthesize: true,
        generateCandidateForAbility: (abilityId) =>
          abilityId === 'grappling_hook'
            ? createRecordedGrapplingHookCandidateGenerator()
            : undefined,
      });
      workingSpec = synth.spec;
      customMechanicsReport = {
        synthesizedCount: synth.synthesizedModules.length,
        modules: synth.synthesizedModules.map((m) => ({
          abilityId: m.abilityId,
          scriptRelativePath: m.scriptRelativePath,
          selfTestSceneRelativePath: m.selfTestSceneRelativePath,
          attempts: m.attempts,
          usedFallback: m.usedFallback,
          repairLog: m.repairLog,
        })),
      };
    }
    if (workingSpec !== spec) {
      await repo.saveGameDesignSpec({
        ...workingSpec,
        updatedAt: Date.now(),
      });
    }
  }

  if (template === 'roguelite') {
    const firstMeta = initialRooms[0];
    const generatedRooms = generateSeededRogueliteRooms({
      projectId: project.id,
      seed,
      roomCount: 3,
      tileSizePx: firstMeta?.blueprint.tileSizePx ?? 32,
      availableEntitySlugs: entities.map((e) => e.slug),
      tileSetNodeId: firstMeta?.tileSetNodeId ?? null,
      tileSetMode: firstMeta?.tileSetMode ?? 'blob47',
      parallaxNodeId: firstMeta?.parallaxNodeId ?? null,
    });
    for (const oldRoom of initialRooms) {
      await repo.deleteRoom(oldRoom.id);
    }
    for (const r of generatedRooms) {
      await repo.saveRoom(r);
    }
    rooms = generatedRooms;
  }

  let brokenBridgeMeta: Record<string, unknown> | null = null;
  if (breakBridgeFlag && rooms[0]) {
    const firstRoom = rooms[0];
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
    rooms = [updatedRoom, ...rooms.slice(1)];
    brokenBridgeMeta = {
      roomSlug: updatedRoom.slug,
      gapStartX: broken.gapStartX,
      gapEndX: broken.gapEndX,
      gapY: broken.gapY,
    };
  }

  if (withGrapplingHookFlag) {
    const grappleWav = synthesizeManifestSfxWav('sfx:ability_grapple');
    const grappleBlob = await repo.storeBlobDeduplicated(grappleWav.wavBytes, 'audio/wav');
    const grappleAudio = AudioAssetSchema.parse({
      id: globalThis.crypto.randomUUID(),
      projectId: project.id,
      name: 'sfx:ability_grapple',
      presetId: 'sfx_manifest',
      route: 'local-synth',
      modelId: 'offline-mock-local',
      wavBlobId: grappleBlob.id,
      variationBlobIds: [],
      eventSignal: inferEventSignalForSfxCue('sfx:ability_grapple') ?? 'ability',
      postProcess: createDefaultAudioPostProcessConfig(),
      lufs: grappleWav.lufs,
      durationSec: grappleWav.durationSec,
      createdAt: new Date().toISOString(),
    });
    await repo.saveAudioAsset(grappleAudio);
    audioAssets.push(grappleAudio);
  }

  const { files, validation } = await collectAndValidateProjectGodotSyncFiles(
    db,
    project,
    entities,
    spriteNodes,
    audioAssets,
    rooms,
    { gameKitTemplate: template, enforceSfxBindings: true },
  );

  if (!validation.ok) {
    console.error(
      JSON.stringify(
        {
          ok: false,
          brokenReferences: validation.brokenReferences,
          unboundSfxIssues: validation.unboundSfxIssues,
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
    if (customMechanicsReport) {
      writeFileSync(
        resolve(outDir, 'custom_mechanics_report.json'),
        `${JSON.stringify(customMechanicsReport, null, 2)}\n`,
      );
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          template,
          seed,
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
