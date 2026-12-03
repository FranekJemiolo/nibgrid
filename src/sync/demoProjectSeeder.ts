import { createDefaultGameDataRegistry, GameDataRegistrySchema } from '../data/gameDataSchemas';
import { NibgridRepository, type NibgridDatabase } from '../db/database';
import { getProviderForTask } from '../providers/taskRouter';
import {
  AudioAssetSchema,
  SpriteNodeSchema,
  createDefaultAudioPostProcessConfig,
  createDefaultPostProcessConfig,
  type Project,
  type SpriteNode,
} from '../domain/schemas';
import {
  inferEventSignalForSfxCue,
  synthesizeManifestSfxWav,
  synthesizeMusicStemWav,
} from '../domain/audioGameplay';
import { sanitizeEntitySlug } from '../domain/entitySchema';
import { decodePngBytesToRgba, encodeRgbaToPngBytes } from '../processing/png';
import {
  commitFullAnimationSetToDb,
  generateFullAnimationSetFromSprite,
} from '../providers/animationSetGenerator';
import { synthesizeProceduralSprite } from '../processing/proceduralSprite';
import {
  createSliceJobRecord,
  runSliceDag,
  type SliceJobRecord,
} from '../processing/sliceDagRunner';
import {
  buildMockVerticalSliceBlueprint,
  createSliceNodeExecutor,
} from '../providers/verticalSliceDirector';
import { applyMissingGlyphFix } from '../ui/audit/fixItEngine';
import { draftGameDesignSpec } from '../domain/gameDesignSpec';
import {
  autoRepairRoomReachability,
  computePlayerJumpEnvelope,
  draftSceneExtrasForRoom,
} from '../processing/sceneReachability';
import { commitZeroTouchAssetToDb } from './autoPipelineCommit';

export interface SeedDemoProjectResult {
  readonly project: Project;
  readonly sliceJob: SliceJobRecord;
}

/**
 * Seeds a complete, playable "Crimson Whisker: Lunar Starbase" 2D platformer project
 * into IndexedDB in one click: Red Cat with glowing cyan lightsaber hero, rogue robot enemies,
 * 3-room Lunar Starbase WorldGraph, balanced `plasma_lightsaber` weapon + enemy stats,
 * localized briefings with healed M24 glyphs, SFX, and 4-clip animations.
 */
export async function seedCrimsonWhiskerDemoProject(
  database: NibgridDatabase,
  redCatPngBytes?: Uint8Array,
): Promise<SeedDemoProjectResult> {
  const repo = new NibgridRepository(database);
  const created = await repo.createProject('Crimson Whisker: Lunar Starbase');
  const project = await repo.updateProjectArtBible(created.id, {
    ...created.artBible,
    projection: 'side-scroller',
    lighting: 'top-left',
    artMode: 'pixel-art',
    targetWidth: 64,
    targetHeight: 64,
    palette: ['#0F1021', '#1F244B', '#3B6EA5', '#4CC9F0', '#F72585', '#FFE066'],
    stylePrompt:
      '16-bit sci-fi 2D platformer: red cat hero with glowing cyan plasma lightsaber defeating bad robots in a star base on a remote moon',
    negativePrompt: 'drop shadow, floor plane, busy background, text, watermark',
  });

  const prompt =
    '16-bit sci-fi 2D platformer: red cat hero with glowing cyan lightsaber defeating bad robots in a star base on a remote moon';
  const baseBlueprint = buildMockVerticalSliceBlueprint(prompt, 'side-platformer');
  const demoBlueprint = {
    ...baseBlueprint,
    projectSlug: 'crimson_whisker_starbase',
    scope: 'multi-room-dungeon' as const,
    includeFullGameKit: true,
    cast: [
      {
        slug: 'red_cat_hero',
        role: 'hero' as const,
        prompt: 'Red cat hero wielding glowing cyan plasma lightsaber in lunar starbase',
        bodyType: 'CharacterBody2D' as const,
        posePreset: 'run_6f' as const,
      },
      {
        slug: 'security_drone',
        role: 'enemy' as const,
        prompt: 'Hovering rogue security laser drone enemy',
        bodyType: 'CharacterBody2D' as const,
        posePreset: 'idle_4f' as const,
      },
      {
        slug: 'riot_bot',
        role: 'enemy' as const,
        prompt: 'Armored rogue riot robot sentry enemy',
        bodyType: 'CharacterBody2D' as const,
        posePreset: 'melee_slash_5f' as const,
      },
    ],
    terrainPrompt: 'Steel lunar starbase bulkhead auto-tile floor & walls',
    parallaxPrompt: 'Remote moon craters & distant orbital starbase skyline',
    uiThemePrompt: 'Cyan sci-fi lunar command HUD',
    roomPrompt: 'Lunar starbase airlock & robot hangar sectors',
  };

  let heroBytes = redCatPngBytes;
  if (!heroBytes) {
    const sketchRgba = new Uint8ClampedArray(64 * 64 * 4).fill(255);
    for (let y = 14; y < 54; y++) {
      for (let x = 20; x < 44; x++) {
        const idx = (y * 64 + x) * 4;
        sketchRgba[idx] = 24;
        sketchRgba[idx + 1] = 24;
        sketchRgba[idx + 2] = 24;
      }
    }
    const mockRgba = synthesizeProceduralSprite({
      sketchRgba,
      width: 64,
      height: 64,
      palette: project.artBible.palette,
      lighting: project.artBible.lighting,
      artMode: project.artBible.artMode,
      adherence: 'strict',
      seedKey: 'red_cat_hero_777',
      variantIndex: 0,
    });
    heroBytes = encodeRgbaToPngBytes(mockRgba, 64, 64);
  }

  const refBlob = await repo.storeBlobDeduplicated(heroBytes, 'image/png');
  const latestWithRef = await repo.updateProjectArtBible(project.id, {
    ...project.artBible,
    goldenReferenceBlobIds: [refBlob.id],
  });

  const job = createSliceJobRecord(latestWithRef.id, demoBlueprint, 'instant-draft');
  await repo.saveSliceJob(job);

  const mockProvider = getProviderForTask('planning-composer', { forceMock: true }).config;
  const executor = createSliceNodeExecutor({
    database,
    projectId: latestWithRef.id,
    tier: 'instant-draft',
    providerConfig: mockProvider,
  });

  const finishedJob = await runSliceDag(job, executor, {
    approvedAnchor: true,
    maxConcurrency: 2,
    onJobUpdate: async (next: SliceJobRecord) => {
      await repo.saveSliceJob(next);
    },
  });

  // Store/re-pin the bundled/seeded Red Cat sprite AFTER runSliceDag so orphan GC during DAG stages never prunes it
  const heroBlob = await repo.storeBlobDeduplicated(heroBytes, 'image/png');
  const refreshedProject = await repo.updateProjectArtBible(latestWithRef.id, {
    ...((await repo.getProject(latestWithRef.id)) ?? latestWithRef).artBible,
    goldenReferenceBlobIds: [heroBlob.id],
  });

  // Replace/upgrade red_cat_hero primary sprite with the bundled/seeded Red Cat sprite & full assembly
  const redCatNode: SpriteNode = SpriteNodeSchema.parse({
    id: globalThis.crypto.randomUUID(),
    projectId: refreshedProject.id,
    parentId: null,
    kind: 'generation',
    assetClass: 'character',
    imageBlobId: heroBlob.id,
    processedBlobId: heroBlob.id,
    postProcessConfig: createDefaultPostProcessConfig(64, 64),
    sketchSha256: heroBlob.sha256,
    generationMeta: {
      providerId: mockProvider.id,
      modelId: mockProvider.modelId,
      seed: 777,
      adherence: 'strict',
      promptDelta: 'red_cat_hero',
      compiledPrompt: 'red cat hero wielding glowing cyan plasma lightsaber',
      createdAt: new Date().toISOString(),
    },
  });
  await repo.saveSpriteNode(redCatNode);
  const committedHero = await commitZeroTouchAssetToDb(database, refreshedProject, redCatNode, {
    slug: 'red_cat_hero',
    displayName: 'Red Cat Hero',
    assetClass: 'character',
    bodyType: 'CharacterBody2D',
  });

  // Milestone 81: Synthesize all 7 standard animation clips (idle, run, jump, fall, attack, hurt, death)
  const decodedHero = await decodePngBytesToRgba(heroBytes);
  const animSet = await generateFullAnimationSetFromSprite({
    sourceSprite: {
      width: decodedHero.width,
      height: decodedHero.height,
      data: decodedHero.rgba,
    },
    artBible: refreshedProject.artBible,
    providerConfig: mockProvider,
  });
  await commitFullAnimationSetToDb(
    database,
    refreshedProject,
    committedHero.entity,
    committedHero.spriteNode,
    animSet,
  );

  // Enrich GameDataRegistry with Plasma Lightsaber & lunar bots
  const baseData =
    (await repo.getGameDataRegistry(latestWithRef.id)) ??
    createDefaultGameDataRegistry(latestWithRef.id);
  const enrichedData = GameDataRegistrySchema.parse({
    ...baseData,
    items: [
      {
        id: 'plasma_lightsaber',
        displayName: 'Plasma Lightsaber',
        baseDamage: 38,
        attacksPerSecond: 1.8,
        critChance: 0.22,
        critMultiplier: 1.75,
        goldValue: 120,
      },
      ...baseData.items.filter((i) => i.id !== 'plasma_lightsaber'),
    ],
    enemies: [
      {
        id: 'security_drone',
        displayName: 'Security Drone',
        maxHp: 55,
        armor: 2,
        attackDamage: 12,
        attacksPerSecond: 0.85,
        xpReward: 25,
        lootTableId: baseData.lootTables[0]?.id ?? 'common_drops',
      },
      {
        id: 'riot_bot',
        displayName: 'Riot Bot',
        maxHp: 90,
        armor: 6,
        attackDamage: 18,
        attacksPerSecond: 0.65,
        xpReward: 45,
        lootTableId: baseData.lootTables[0]?.id ?? 'common_drops',
      },
    ],
    updatedAt: Date.now(),
  });
  await repo.saveGameDataRegistry(enrichedData);

  // Enrich NarrativeBundle with Lunar Starbase Comms Briefing + heal glyphs cleanly
  const baseNarrative = await repo.getNarrativeBundle(latestWithRef.id);
  if (baseNarrative) {
    const withLunarBriefing = {
      ...baseNarrative,
      graph: {
        ...baseNarrative.graph,
        entryNodeId: 'moon_base_briefing',
        nodes: [
          {
            id: 'moon_base_briefing',
            speakerId: 'comms_officer',
            portraitEmotion: 'angry' as const,
            textKey: 'DLG_LUNAR_BRIEF_01',
            nextNodeId: baseNarrative.graph.entryNodeId,
            choices: [],
          },
          ...baseNarrative.graph.nodes,
        ],
      },
      localization: {
        ...baseNarrative.localization,
        strings: {
          ...baseNarrative.localization.strings,
          DLG_LUNAR_BRIEF_01: {
            en: 'Commander Whisker, rogue droids seized Lunar Sector 7!',
            pl: 'Komandorze, zbuntowane roboty przejęły Sektor 7!',
            de: 'Kommandant, abtrünnige Roboter haben Sektor 7 besetzt!',
          },
        },
      },
      updatedAt: new Date().toISOString(),
    };
    await repo.saveNarrativeBundle(applyMissingGlyphFix(withLunarBriefing));
  }

  // Milestone 65: Save GDD-as-Code specification (abilities, 3-phase Overseer Mech-9 boss, 3 music stems, cutscene)
  const gameDesignSpec = draftGameDesignSpec({
    projectId: refreshedProject.id,
    title: refreshedProject.name,
    prompt,
    genre: 'side-platformer',
  });
  await repo.saveGameDesignSpec(gameDesignSpec);

  // Milestone 87: Seed auto-bound gameplay SFX & adaptive music stems
  const seedSfxCues = [
    'sfx:jump',
    'sfx:hit',
    'sfx:pickup',
    'sfx:death',
    'sfx:boss_phase',
    'sfx:ui_confirm',
    ...gameDesignSpec.abilities
      .filter((a) => a.enabled)
      .map((a) => `sfx:ability_${sanitizeEntitySlug(a.kind || a.id)}`),
  ];
  const seenSeedCues = new Set<string>();
  for (const cueName of seedSfxCues) {
    if (seenSeedCues.has(cueName)) continue;
    seenSeedCues.add(cueName);
    const wav = synthesizeManifestSfxWav(cueName);
    const wavBlob = await repo.storeBlobDeduplicated(wav.wavBytes, 'audio/wav');
    const autoSignal = inferEventSignalForSfxCue(cueName);
    await repo.saveAudioAsset(
      AudioAssetSchema.parse({
        id: globalThis.crypto.randomUUID(),
        projectId: refreshedProject.id,
        name: cueName,
        presetId: 'sfx_manifest',
        route: 'local-synth',
        modelId: mockProvider.modelId,
        wavBlobId: wavBlob.id,
        variationBlobIds: [],
        ...(autoSignal ? { eventSignal: autoSignal } : {}),
        postProcess: createDefaultAudioPostProcessConfig(),
        lufs: wav.lufs,
        durationSec: wav.durationSec,
        createdAt: new Date().toISOString(),
      }),
    );
  }
  for (const stemId of ['explore', 'combat', 'boss'] as const) {
    const stemWav = synthesizeMusicStemWav(stemId, `music-stem:${stemId}`);
    const wavBlob = await repo.storeBlobDeduplicated(stemWav.wavBytes, 'audio/wav');
    await repo.saveAudioAsset(
      AudioAssetSchema.parse({
        id: globalThis.crypto.randomUUID(),
        projectId: refreshedProject.id,
        name: `music_${stemId}`,
        presetId: `stem_${stemId}`,
        route: 'local-synth',
        modelId: mockProvider.modelId,
        wavBlobId: wavBlob.id,
        variationBlobIds: [],
        postProcess: { ...createDefaultAudioPostProcessConfig(), seamlessLoop: true },
        lufs: stemWav.lufs,
        durationSec: stemWav.durationSec,
        createdAt: new Date().toISOString(),
      }),
    );
  }

  // Milestone 67: Enrich seeded Lunar Starbase rooms with multi-layer platforms/mechanisms + verified jump-arc reachability
  const seededRooms = await repo.listRooms(refreshedProject.id);
  const envelope = computePlayerJumpEnvelope({
    moveSpeedPx: 140,
    jumpVelocityPx: -310,
    gravityPx: 980,
    tileSizePx: seededRooms[0]?.blueprint.tileSizePx ?? 16,
    hasDoubleJump: true,
    hasDash: true,
  });
  for (let i = 0; i < seededRooms.length; i++) {
    const room = seededRooms[i]!;
    const extras = draftSceneExtrasForRoom(room.blueprint, {
      isStartRoom: i === 0,
      isBossRoom: i === seededRooms.length - 1,
    });
    const repaired = autoRepairRoomReachability({ ...room.blueprint, extras }, envelope);
    await repo.saveRoom({
      ...room,
      blueprint: repaired.blueprint,
      updatedAt: Date.now(),
    });
  }

  return {
    project: refreshedProject,
    sliceJob: finishedJob,
  };
}
