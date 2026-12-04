import { simulateCombatTtk } from '../data/balanceSimulator';
import {
  GameDataRegistrySchema,
  createDefaultGameDataRegistry,
  type GameDataRegistry,
} from '../data/gameDataSchemas';
import { EntityDefinitionSchema, sanitizeEntitySlug } from '../domain/entitySchema';
import {
  AudioAssetSchema,
  SpriteNodeSchema,
  createDefaultAudioPostProcessConfig,
  type SpriteNode,
} from '../domain/schemas';
import { validateAndCompileGdScript } from '../export/gdscriptGenerator';
import {
  ProjectNarrativeBundleSchema,
  createDefaultProjectNarrative,
  type ProjectNarrativeBundle,
} from '../narrative/dialogueSchemas';
import { runZeroTouchAssetPipeline } from '../processing/assetAutoPipeline';
import { sha256Bytes } from '../processing/hash';
import { decodePngBytesToRgba, encodeRgbaToPngBytes } from '../processing/png';
import { synthesizeProceduralSprite } from '../processing/proceduralSprite';
import { computeArtBibleHash } from '../processing/projectAudit';
import {
  RoomLayoutBlueprintSchema,
  StoredRoomRecordSchema,
  sanitizeRoomPlacements,
  sanitizeRoomSlug,
} from '../processing/roomLayoutCore';
import { runSelfHealingPreFlight, type SelfHealSpriteInput } from '../processing/selfHealingQa';
import { generateMockRoomBlueprint } from '../providers/roomPrototyperAdapter';
import { collectProjectGodotSyncFiles } from '../sync/fsaaSyncEngine';
import { computeSyncDiff } from '../sync/syncDiff';
import { applyMissingGlyphFix } from '../ui/audit/fixItEngine';
import {
  WorldGraphSchema,
  createDefaultWorldGraph,
  type WorldGraph,
} from '../world/worldGraphCore';
import { slugifyAssetLabel } from './contextResolver';
import type { StagedAssetChange, StudioToolCall } from './studioToolRegistry';
import type { StudioToolExecutionContext } from './studioToolVisualHandlers';

export type WorldStudioToolCall = Extract<
  StudioToolCall,
  {
    toolName:
      | 'patch_room_layout'
      | 'sync_godot_diff'
      | 'create_entity_from_prompt'
      | 'create_or_connect_room'
      | 'tune_game_balance'
      | 'author_dialogue_node'
      | 'run_preflight_autofix';
  }
>;

export async function executeWorldStudioToolCall(
  call: WorldStudioToolCall,
  ctx: StudioToolExecutionContext,
): Promise<StagedAssetChange[]> {
  const {
    database,
    repo,
    projectId,
    project,
    spriteNodes,
    entities,
    audioAssets,
    rooms,
    providerConfig,
  } = ctx;
  switch (call.toolName) {
    case 'patch_room_layout': {
      const room =
        rooms.find(
          (r) =>
            r.id === call.args.roomSlug ||
            slugifyAssetLabel(r.slug) === slugifyAssetLabel(call.args.roomSlug),
        ) ?? rooms[0];
      if (!room) {
        throw new Error(`Room "${call.args.roomSlug}" not found.`);
      }

      const nextCells = room.blueprint.cells.map((row) => [...row]);
      for (const plat of call.args.addPlatforms ?? []) {
        const r = Math.max(0, Math.min(room.blueprint.rows - 1, plat.row));
        const c0 = Math.max(0, Math.min(room.blueprint.cols - 1, plat.startCol));
        const c1 = Math.max(c0, Math.min(room.blueprint.cols - 1, plat.endCol));
        for (let c = c0; c <= c1; c++) {
          nextCells[r]![c] = 2;
        }
      }

      let nextEntities = [...room.blueprint.entities];
      if (call.args.clearEntitySlug) {
        const rem = slugifyAssetLabel(call.args.clearEntitySlug);
        nextEntities = nextEntities.filter((e) => slugifyAssetLabel(e.entitySlug) !== rem);
      }
      for (const sp of call.args.spawnEntities ?? []) {
        nextEntities.push({
          id: globalThis.crypto.randomUUID(),
          entitySlug: sanitizeEntitySlug(sp.entitySlug),
          cellX: sp.cellX,
          cellY: sp.cellY,
        });
      }

      const nextBlueprint = RoomLayoutBlueprintSchema.parse(
        sanitizeRoomPlacements({
          ...room.blueprint,
          cells: nextCells,
          entities: nextEntities,
        }),
      );
      const nextRoom = StoredRoomRecordSchema.parse({
        ...room,
        blueprint: nextBlueprint,
        updatedAt: Date.now(),
      });

      return [
        {
          changeId: globalThis.crypto.randomUUID(),
          toolName: 'patch_room_layout',
          targetId: room.id,
          targetSlug: room.slug,
          kind: 'room',
          summary: `Patched M35 room "${room.slug}" (${nextBlueprint.entities.length} spawns)`,
          textDiff: {
            before: JSON.stringify(
              { entities: room.blueprint.entities.length, cells: room.blueprint.cells.length },
              null,
              2,
            ),
            after: JSON.stringify(
              { entities: nextBlueprint.entities.length, cells: nextBlueprint.cells.length },
              null,
              2,
            ),
          },
          estimatedUsd: 0,
          status: 'pending',
          patch: { patchKind: 'room-record', room: nextRoom },
        },
      ];
    }

    case 'sync_godot_diff': {
      const syncTarget = await repo.getSyncTarget(projectId);
      const files = await collectProjectGodotSyncFiles(
        database,
        project,
        entities,
        spriteNodes,
        audioAssets,
        rooms,
      );
      const { plan } = await computeSyncDiff(files, syncTarget?.lastSyncedHashes ?? {});
      const changedCount = plan.added.length + plan.modified.length;

      return [
        {
          changeId: globalThis.crypto.randomUUID(),
          toolName: 'sync_godot_diff',
          targetId: projectId,
          targetSlug: 'godot_res_sync',
          kind: 'entity',
          summary: `Ready to sync ${changedCount} changed Godot res:// files (${files.length} total)`,
          textDiff: {
            before: `${Object.keys(syncTarget?.lastSyncedHashes ?? {}).length} previously synced files`,
            after:
              [...plan.added, ...plan.modified].map((f) => f.relativePath).join('\n') ||
              'Up to date',
          },
          requiresExplicitConfirm: true,
          estimatedUsd: 0,
          status: 'pending',
          patch: { patchKind: 'sync-preview', changedPathCount: changedCount },
        },
      ];
    }

    case 'create_entity_from_prompt': {
      const slug = sanitizeEntitySlug(call.args.slug);
      const displayName =
        slug
          .split('_')
          .map((p) => (p ? p.charAt(0).toUpperCase() + p.slice(1) : ''))
          .join(' ') || 'Entity';
      const w = project.artBible.targetWidth;
      const h = project.artBible.targetHeight;
      const seed =
        Math.abs(slug.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 17)) % 99991;
      const whiteSketch = new Uint8ClampedArray(w * h * 4);
      whiteSketch.fill(255);
      const sketchSha = await sha256Bytes(
        new Uint8Array(whiteSketch.buffer, whiteSketch.byteOffset, whiteSketch.byteLength),
      );
      const synthRgba = synthesizeProceduralSprite({
        sketchRgba: whiteSketch,
        width: w,
        height: h,
        palette: project.artBible.palette,
        artMode: project.artBible.artMode,
        lighting: project.artBible.lighting,
        adherence: 'balanced',
        seedKey: `${slug}_${seed}_${call.args.prompt}`,
        variantIndex: 0,
      });
      const synthPng = encodeRgbaToPngBytes(synthRgba, w, h);
      const assetClass = call.args.role === 'prop' ? 'prop' : 'character';
      const bodyType =
        call.args.bodyType ?? (assetClass === 'prop' ? 'StaticBody2D' : 'CharacterBody2D');

      const pipe = runZeroTouchAssetPipeline({
        spriteRgba: { width: w, height: h, data: synthRgba },
        assetClass,
        slug,
        displayName,
        artBible: project.artBible,
        bodyType,
        seed,
      });

      const [rawBlob, procBlob, normBlob, emissBlob, wavBlob] = await Promise.all([
        repo.storeBlobDeduplicated(synthPng, 'image/png'),
        repo.storeBlobDeduplicated(pipe.processedPngBytes, 'image/png'),
        repo.storeBlobDeduplicated(pipe.normalPngBytes, 'image/png'),
        repo.storeBlobDeduplicated(pipe.emissionPngBytes, 'image/png'),
        repo.storeBlobDeduplicated(pipe.sfxWavBytes, 'audio/wav'),
      ]);

      const nowIso = new Date().toISOString();
      const spriteNode = SpriteNodeSchema.parse({
        id: globalThis.crypto.randomUUID(),
        projectId,
        parentId: null,
        kind: 'generation',
        assetClass,
        imageBlobId: rawBlob.id,
        processedBlobId: procBlob.id,
        postProcessConfig: pipe.postProcessConfig,
        lightingBake: {
          normalBlobId: normBlob.id,
          emissionBlobId: emissBlob.id,
          normalConfig: pipe.normalConfig,
          emissionConfig: pipe.emissionConfig,
          emissivePixelCount: pipe.emissivePixelCount,
          occluderVertexCount: pipe.collisionShapes[0]?.vertices.length ?? 0,
          bakedAt: nowIso,
        },
        collisionShapes: [...pipe.collisionShapes],
        sockets: [...pipe.sockets],
        shaderConfig: pipe.shaderConfig,
        recipeArtBibleHash: computeArtBibleHash(project.artBible),
        sketchSha256: sketchSha,
        generationMeta: {
          providerId: providerConfig.id,
          modelId: providerConfig.modelId,
          seed,
          adherence: 'balanced',
          promptDelta: call.args.prompt,
          compiledPrompt: call.args.prompt,
          createdAt: nowIso,
        },
      });

      const audioAsset = AudioAssetSchema.parse({
        id: `sfx_${slug}_${spriteNode.id.slice(0, 8)}`,
        projectId,
        name: `${slug}_cue`,
        presetId: 'agent-director-sfx',
        route: 'local-synth',
        modelId: 'procedural-synth-v1',
        wavBlobId: wavBlob.id,
        variationBlobIds: [wavBlob.id],
        synthParams: pipe.sfxParams,
        postProcess: createDefaultAudioPostProcessConfig(),
        lufs: -14,
        durationSec: pipe.sfxDurationSec,
        createdAt: nowIso,
      });

      const compiledGd = validateAndCompileGdScript(undefined, {
        slug,
        displayName,
        bodyType,
        spritePrompt: call.args.prompt,
        turnaroundLayout: 'single',
        generateNormalMap: true,
        colliderMode: 'convex-hull',
        includeHitbox: assetClass === 'character',
        includeHurtbox: true,
        sockets: pipe.sockets.map((s) => ({
          name: s.name,
          normX: Math.max(0, Math.min(1, s.restPosPx.x / Math.max(1, pipe.width))),
          normY: Math.max(0, Math.min(1, s.restPosPx.y / Math.max(1, pipe.height))),
          baseAngleDeg: s.baseAngleDeg,
        })),
        sfxSpecs: [
          {
            cueName: `${slug}_cue`,
            category: 'sfx',
            prompt: `${displayName} cue`,
            engine: 'procedural',
            proceduralPreset: 'hit',
          },
        ],
        behavior: {
          archetype: call.args.role === 'hero' ? 'player' : 'melee-enemy',
          moveSpeed: 130,
          maxHealth: 75,
          attackDamage: 12,
          states: ['IDLE', 'MOVE', 'ATTACK', 'HURT'],
        },
      });

      const entity = EntityDefinitionSchema.parse({
        id: globalThis.crypto.randomUUID(),
        projectId,
        slug,
        displayName,
        bodyType,
        resSubpath: 'entities',
        primarySpriteNodeId: spriteNode.id,
        clips: [
          {
            name: 'idle',
            spriteNodeId: spriteNode.id,
            fps: 8,
            loop: true,
            frameAudioTriggers: { '0': audioAsset.id },
          },
        ],
        audioAssetIds: [audioAsset.id],
        includeNormalMap: true,
        scriptResPath: `entities/${slug}/${slug}.gd`,
        scriptContent: compiledGd.code,
        shaderConfig: pipe.shaderConfig,
        updatedAt: Date.now(),
      });

      return [
        {
          changeId: globalThis.crypto.randomUUID(),
          toolName: 'create_entity_from_prompt',
          targetId: entity.id,
          targetSlug: slug,
          kind: 'entity',
          summary: `Created zero-touch Entity "${slug}" (sprite, normal, hull, sockets, SFX, .gd)`,
          afterBlobId: procBlob.id,
          estimatedUsd: 0,
          status: 'pending',
          patch: {
            patchKind: 'entity-bundle',
            spriteNode,
            entity,
            audioAsset,
          },
        },
      ];
    }

    case 'create_or_connect_room': {
      const slug = sanitizeRoomSlug(call.args.roomSlug);
      const existingRoom = rooms.find((r) => sanitizeRoomSlug(r.slug) === slug);
      const bp = existingRoom
        ? existingRoom.blueprint
        : {
            ...generateMockRoomBlueprint({
              prompt: call.args.prompt ?? `${slug.replace(/_/g, ' ')} encounter room`,
              cols: call.args.cols ?? 24,
              rows: call.args.rows ?? 14,
              tileSizePx: 32,
              availableEntitySlugs: entities.map((e) => e.slug),
            }),
            slug,
            displayName: slug
              .split('_')
              .map((p) => (p ? p.charAt(0).toUpperCase() + p.slice(1) : ''))
              .join(' '),
          };
      const nextRoom = existingRoom
        ? existingRoom
        : StoredRoomRecordSchema.parse({
            id: globalThis.crypto.randomUUID(),
            projectId,
            slug,
            tileSetNodeId: rooms[0]?.tileSetNodeId ?? null,
            tileSetMode: 'blob47',
            parallaxNodeId: rooms[0]?.parallaxNodeId ?? null,
            blueprint: bp,
            updatedAt: Date.now(),
          });

      const currentGraph: WorldGraph =
        (await repo.getWorldGraph(projectId)) ??
        createDefaultWorldGraph(
          projectId,
          rooms.map((r) => ({
            id: r.id,
            slug: r.slug,
            displayName: r.blueprint.displayName || r.slug,
          })),
        );

      const nextRoomsList = [...currentGraph.rooms];
      if (!nextRoomsList.some((r) => r.roomId === nextRoom.id)) {
        nextRoomsList.push({
          roomId: nextRoom.id,
          label: nextRoom.blueprint.displayName || nextRoom.slug,
          worldGridPos: { x: nextRoomsList.length, y: 0 },
          ...(nextRoomsList.length === 0 ? { isStart: true } : {}),
          grantsFlags: [],
        });
      }

      const nextEdges = [...currentGraph.edges];
      const fromRoom = call.args.connectFromRoomSlug
        ? rooms.find(
            (r) => sanitizeRoomSlug(r.slug) === sanitizeRoomSlug(call.args.connectFromRoomSlug!),
          )
        : rooms[rooms.length - 1];

      if (fromRoom && fromRoom.id !== nextRoom.id) {
        const edgeId = `edge_${fromRoom.slug}_${nextRoom.slug}`;
        if (!nextEdges.some((e) => e.id === edgeId)) {
          nextEdges.push({
            id: edgeId,
            fromRoomId: fromRoom.id,
            fromDoorId: `door_${nextRoom.slug}`,
            toRoomId: nextRoom.id,
            toSpawnId: `spawn_${fromRoom.slug}`,
            bidirectional: true,
            requiredFlags: [],
          });
        }
      }

      const nextGraph = WorldGraphSchema.parse({
        ...currentGraph,
        rooms: nextRoomsList,
        edges: nextEdges,
        updatedAt: Date.now(),
      });

      return [
        {
          changeId: globalThis.crypto.randomUUID(),
          toolName: 'create_or_connect_room',
          targetId: nextRoom.id,
          targetSlug: slug,
          kind: 'room',
          summary: `${existingRoom ? 'Connected' : 'Created & connected'} room "${slug}" (${nextGraph.edges.length} portal edge(s))`,
          textDiff: {
            before: `${currentGraph.rooms.length} room(s), ${currentGraph.edges.length} portal(s)`,
            after: `${nextGraph.rooms.length} room(s), ${nextGraph.edges.length} portal(s)`,
          },
          estimatedUsd: 0,
          status: 'pending',
          patch: {
            patchKind: 'world-graph',
            worldGraph: nextGraph,
            ...(existingRoom ? {} : { room: nextRoom }),
          },
        },
      ];
    }

    case 'tune_game_balance': {
      const existingData: GameDataRegistry =
        (await repo.getGameDataRegistry(projectId)) ?? createDefaultGameDataRegistry(projectId);
      const normSlug = slugifyAssetLabel(call.args.enemySlug);
      const targetIdx = existingData.enemies.findIndex(
        (e) =>
          slugifyAssetLabel(e.id) === normSlug ||
          slugifyAssetLabel(e.displayName ?? '') === normSlug,
      );
      const idx = targetIdx >= 0 ? targetIdx : 0;
      const targetEnemy = existingData.enemies[idx];
      if (!targetEnemy) {
        throw new Error(`No enemies found in GameDataRegistry to tune.`);
      }

      const baselineWeapon = existingData.items[0]!;
      const simBefore = simulateCombatTtk({ maxHp: 100, armor: 2 }, baselineWeapon, targetEnemy, {
        runs: 200,
        seed: 42,
      });

      let tunedMaxHp = call.args.maxHp ?? targetEnemy.maxHp;
      if (call.args.targetTtkSec !== undefined && call.args.maxHp === undefined) {
        tunedMaxHp = Math.max(10, Math.round(simBefore.effectiveDps * call.args.targetTtkSec));
      }

      const updatedEnemy = {
        ...targetEnemy,
        maxHp: tunedMaxHp,
        attackDamage: call.args.attackDamage ?? targetEnemy.attackDamage,
        armor: call.args.armor ?? targetEnemy.armor,
      };
      const simAfter = simulateCombatTtk({ maxHp: 100, armor: 2 }, baselineWeapon, updatedEnemy, {
        runs: 200,
        seed: 42,
      });

      const nextRegistry = GameDataRegistrySchema.parse({
        ...existingData,
        enemies: existingData.enemies.map((e, i) => (i === idx ? updatedEnemy : e)),
        updatedAt: Date.now(),
      });

      return [
        {
          changeId: globalThis.crypto.randomUUID(),
          toolName: 'tune_game_balance',
          targetId: projectId,
          targetSlug: updatedEnemy.id,
          kind: 'entity',
          summary: `Tuned "${updatedEnemy.displayName || updatedEnemy.id}" HP ${targetEnemy.maxHp} -> ${updatedEnemy.maxHp} (TTK ${simBefore.p50TtkSec.toFixed(1)}s -> ${simAfter.p50TtkSec.toFixed(1)}s)`,
          textDiff: {
            before: JSON.stringify(targetEnemy, null, 2),
            after: JSON.stringify(updatedEnemy, null, 2),
          },
          estimatedUsd: 0,
          status: 'pending',
          patch: { patchKind: 'game-data', registry: nextRegistry },
        },
      ];
    }

    case 'author_dialogue_node': {
      const existingBundle: ProjectNarrativeBundle =
        (await repo.getNarrativeBundle(projectId)) ?? createDefaultProjectNarrative(projectId);
      const nodeId = sanitizeEntitySlug(call.args.nodeId);
      const textKey = `DLG_${nodeId.toUpperCase()}`;

      const nextNodes = [...existingBundle.graph.nodes];
      const existingIdx = nextNodes.findIndex((n) => n.id === nodeId);
      const newNode = {
        id: nodeId,
        speakerId: call.args.speaker,
        portraitEmotion: 'neutral' as const,
        textKey,
        choices: [],
      };
      if (existingIdx >= 0) {
        nextNodes[existingIdx] = newNode;
      } else {
        nextNodes.push(newNode);
      }

      const nextBundle = applyMissingGlyphFix(
        ProjectNarrativeBundleSchema.parse({
          ...existingBundle,
          graph: {
            ...existingBundle.graph,
            nodes: nextNodes,
          },
          localization: {
            ...existingBundle.localization,
            strings: {
              ...existingBundle.localization.strings,
              [textKey]: {
                en: call.args.enText,
                pl: call.args.plText ?? call.args.enText,
                de: call.args.deText ?? call.args.enText,
              },
            },
          },
          updatedAt: new Date().toISOString(),
        }),
      );

      return [
        {
          changeId: globalThis.crypto.randomUUID(),
          toolName: 'author_dialogue_node',
          targetId: nodeId,
          targetSlug: nodeId,
          kind: 'entity',
          summary: `Authored localized dialogue "${nodeId}" (${call.args.speaker}) & synced M24 glyphs`,
          textDiff: {
            before: `${existingBundle.graph.nodes.length} node(s), charset ${existingBundle.fontCharset.length} chars`,
            after: `${nextBundle.graph.nodes.length} node(s), charset ${nextBundle.fontCharset.length} chars`,
          },
          estimatedUsd: 0,
          status: 'pending',
          patch: { patchKind: 'narrative-bundle', bundle: nextBundle },
        },
      ];
    }

    case 'run_preflight_autofix': {
      const [worldGraph, gameData, narrativeBundle] = await Promise.all([
        repo.getWorldGraph(projectId),
        repo.getGameDataRegistry(projectId),
        repo.getNarrativeBundle(projectId),
      ]);

      const spriteInputs: SelfHealSpriteInput[] = [];
      const dimsById = new Map<string, { readonly width: number; readonly height: number }>();
      for (const sp of spriteNodes) {
        if (sp.kind === 'sketch') continue;
        const rec = await repo.getBlob(sp.processedBlobId ?? sp.imageBlobId);
        if (!rec) continue;
        try {
          const decoded = await decodePngBytesToRgba(new Uint8Array(await rec.bytes.arrayBuffer()));
          dimsById.set(sp.id, { width: decoded.width, height: decoded.height });
          spriteInputs.push({
            id: sp.id,
            name: sp.generationMeta.promptDelta || sp.id,
            width: decoded.width,
            height: decoded.height,
            data: decoded.rgba,
            hasCollider: (sp.collisionShapes?.length ?? 0) > 0,
          });
        } catch {
          // ignore
        }
      }

      const report = runSelfHealingPreFlight({
        paletteHex: project.artBible.palette,
        sprites: spriteInputs,
        worldGraph,
        gameData,
        narrativeBundle,
      });

      const patchedSprites: SpriteNode[] = [];
      for (const sp of spriteNodes) {
        const healedRgba = report.healedSprites[sp.id];
        const healedHull = report.healedColliders[sp.id];
        if (!healedRgba && !healedHull) continue;
        let nextBlobId = sp.processedBlobId;
        if (healedRgba) {
          const dims = dimsById.get(sp.id);
          if (dims) {
            const png = encodeRgbaToPngBytes(healedRgba, dims.width, dims.height);
            const stored = await repo.storeBlobDeduplicated(png, 'image/png');
            nextBlobId = stored.id;
          }
        }
        const nextShapes = healedHull
          ? [
              ...(sp.collisionShapes ?? []),
              {
                id: `col_heal_${sp.id.slice(0, 8)}`,
                name: 'Auto-Healed Collider',
                layer: 'collider' as const,
                kind: healedHull.kind,
                isSensor: false,
                visible: true,
                vertices: healedHull.vertices.map((v) => ({ x: v.x, y: v.y })),
              },
            ]
          : sp.collisionShapes;
        patchedSprites.push(
          SpriteNodeSchema.parse({
            ...sp,
            ...(nextBlobId ? { processedBlobId: nextBlobId } : {}),
            ...(nextShapes ? { collisionShapes: nextShapes } : {}),
          }),
        );
      }

      return [
        {
          changeId: globalThis.crypto.randomUUID(),
          toolName: 'run_preflight_autofix',
          targetId: projectId,
          targetSlug: 'preflight_qa',
          kind: 'entity',
          summary: `Pre-flight autofix staged ${report.appliedFixes.length} repair(s) (${report.beforeIssueCount} -> ${report.afterIssueCount} remaining)`,
          textDiff: {
            before: `${report.beforeIssueCount} issue(s) detected`,
            after:
              report.appliedFixes.map((f) => `• [${f.kind}] ${f.summary}`).join('\n') ||
              'Project is already clean (0 issues).',
          },
          estimatedUsd: 0,
          status: 'pending',
          patch: {
            patchKind: 'self-heal-batch',
            spriteNodes: patchedSprites,
            ...(report.healedWorldGraph ? { worldGraph: report.healedWorldGraph } : {}),
            ...(report.healedGameData ? { gameData: report.healedGameData } : {}),
            ...(report.healedNarrativeBundle
              ? { narrativeBundle: report.healedNarrativeBundle }
              : {}),
          },
        },
      ];
    }
  }
}
