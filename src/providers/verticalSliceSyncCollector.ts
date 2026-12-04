import { NibgridRepository, type NibgridDatabase } from '../db/database';
import { normalizeResSubpath, sanitizeEntitySlug } from '../domain/entitySchema';
import type { Project, SpriteNode } from '../domain/schemas';
import { exportGodotTileSetTres } from '../export/autoTileExporters';
import {
  assembleVerticalSliceSyncFiles,
  exportGodotMainSceneTscn,
} from '../export/godotMainSceneExporter';
import { generateGodotPngImport, type VirtualSyncFile } from '../export/godotPrefabAssembler';
import { assembleGodotRoomFiles } from '../export/godotRoomExporter';
import { assembleGodotUiKitFiles, bakeBitmapFontFromConfig } from '../export/godotThemeExporter';
import { exportGodotParallaxTscn, safeParallaxLayerSlug } from '../export/parallaxExporters';
import { composeAutoTileSheet } from '../processing/autoTile';
import { decodePngBytesToRgba, encodeRgbaToPngBytes } from '../processing/png';
import type { SliceJobRecord } from '../processing/sliceDagRunner';
import { sanitizeSliceSlug } from '../processing/verticalSliceSchema';
import { bakeProceduralUiKit } from '../processing/uiKitCore';
import {
  collectAndValidateProjectGodotSyncFiles,
  collectEntitySyncFiles,
  collectProjectGodotSyncFiles,
} from '../sync/fsaaSyncEngine';
import {
  bakeWorldMinimapRgba,
  deriveMinimapPaletteFromArtBible,
  type RoomCellGrid,
} from '../world/minimapBaker';
import { WorldGraphSchema } from '../world/worldGraphCore';
import { synthesizeCustomMechanicsForSpec } from './directorMechanicsPipeline';
import { isCustomAbilityNeedingSynthesis } from './mechanicsCoderAdapter';
import { generateMockRoomBlueprint } from './roomPrototyperAdapter';

/**
 * Builds multi-room WorldGraph + baked minimap artifact for full-game slice builds.
 */
export async function executeVerticalSliceWorldGraphNode(input: {
  readonly repo: NibgridRepository;
  readonly projectId: string;
  readonly project: Project;
  readonly job: SliceJobRecord;
}): Promise<{ readonly artifactId: string }> {
  const { repo, projectId, project, job } = input;
  const bp = job.blueprint;
  const existingRooms = await repo.listRooms(projectId);
  const tileSetNodeId = job.nodes.find((n) => n.id === 'terrain_tileset')?.artifactId ?? null;
  const parallaxNodeId = job.nodes.find((n) => n.id === 'parallax_stack')?.artifactId ?? null;
  const baseRooms = [...existingRooms];
  const extraDefs: readonly {
    readonly slug: string;
    readonly label: string;
    readonly prompt: string;
  }[] =
    bp.scope === 'town-and-boss'
      ? [
          {
            slug: sanitizeSliceSlug(`${bp.projectSlug}_town`),
            label: 'Town Hub',
            prompt: `Peaceful town courtyard for ${bp.artBiblePrompt}`,
          },
          {
            slug: sanitizeSliceSlug(`${bp.projectSlug}_sanctum`),
            label: 'Boss Sanctum',
            prompt: `Boss sanctum chamber for ${bp.roomPrompt}`,
          },
        ]
      : [
          {
            slug: sanitizeSliceSlug(`${bp.projectSlug}_entry`),
            label: 'Dungeon Entry',
            prompt: `Entry corridor leading into ${bp.roomPrompt}`,
          },
          {
            slug: sanitizeSliceSlug(`${bp.projectSlug}_boss_hall`),
            label: 'Boss Hall',
            prompt: `Boss vault arena for ${bp.roomPrompt}`,
          },
        ];

  for (const extra of extraDefs) {
    if (baseRooms.some((r) => r.slug === extra.slug)) continue;
    const bpRoom = generateMockRoomBlueprint({
      prompt: extra.prompt,
      cols: bp.roomCols,
      rows: bp.roomRows,
      tileSizePx: bp.tileSizePx,
      availableEntitySlugs: bp.cast.map((c) => c.slug),
    });
    const savedExtra = await repo.saveRoom({
      id: globalThis.crypto.randomUUID(),
      projectId,
      slug: extra.slug,
      tileSetNodeId,
      tileSetMode: 'blob47',
      parallaxNodeId,
      blueprint: {
        ...bpRoom,
        slug: extra.slug,
        displayName: extra.label,
      },
      updatedAt: Date.now(),
    });
    baseRooms.push(savedExtra);
  }

  const roomNodes = baseRooms.map((r, idx) => ({
    roomId: r.id,
    label: r.blueprint.displayName || r.slug,
    worldGridPos: { x: idx, y: 0 },
    ...(idx === 0 ? { isStart: true } : {}),
    ...(idx === baseRooms.length - 1 && baseRooms.length > 1 ? { isGoal: true } : {}),
    grantsFlags: [],
  }));
  const edges = [];
  for (let idx = 0; idx < baseRooms.length - 1; idx++) {
    const fromR = baseRooms[idx]!;
    const toR = baseRooms[idx + 1]!;
    edges.push({
      id: `edge_${idx}_${fromR.slug}_${toR.slug}`,
      fromRoomId: fromR.id,
      fromDoorId: `door_east_${idx}`,
      toRoomId: toR.id,
      toSpawnId: `spawn_west_${idx + 1}`,
      bidirectional: true,
      requiredFlags: [],
    });
  }

  const worldGraph = WorldGraphSchema.parse({
    id: `world-${projectId}`,
    projectId,
    name: `${bp.projectSlug} World Map`,
    rooms: roomNodes,
    edges,
    updatedAt: Date.now(),
  });
  const grids = new Map<string, RoomCellGrid>(baseRooms.map((r) => [r.id, r.blueprint]));
  const minimapPalette = deriveMinimapPaletteFromArtBible(project.artBible.palette);
  const baked = bakeWorldMinimapRgba(worldGraph, grids, {
    pxPerTile: 2,
    palette: minimapPalette,
  });
  const minimapPng = encodeRgbaToPngBytes(baked.rgba, baked.width, baked.height);
  const copy = new Uint8Array(minimapPng.byteLength);
  copy.set(minimapPng);
  const savedWorld = await repo.commitWorldGraphWithMinimap(
    worldGraph,
    new Blob([copy.buffer], { type: 'image/png' }),
    JSON.stringify(baked.atlas),
  );
  return { artifactId: savedWorld.id };
}

/**
 * Validates the complete generated GameKit scene graph (`0` broken `res://` refs).
 */
export async function executeVerticalSliceGameKitBundleNode(input: {
  readonly database: NibgridDatabase;
  readonly repo: NibgridRepository;
  readonly projectId: string;
  readonly project: Project;
  readonly job: SliceJobRecord;
}): Promise<{ readonly artifactId: string }> {
  const { database, repo, projectId, project, job } = input;
  const [entities, spriteNodes, audioAssets, rooms] = await Promise.all([
    repo.listEntities(projectId),
    repo.listSpriteNodes(projectId),
    repo.listAudioAssets(projectId),
    repo.listRooms(projectId),
  ]);
  const templateId = job.blueprint.genre;
  const validated = await collectAndValidateProjectGodotSyncFiles(
    database,
    project,
    entities,
    spriteNodes,
    audioAssets,
    rooms,
    { gameKitTemplate: templateId },
  );
  if (!validated.validation.ok) {
    throw new Error(
      `Godot scene graph validation failed (${validated.validation.brokenReferences.length} broken refs).`,
    );
  }
  return {
    artifactId: `gamekit_${validated.files.length}_files`,
  };
}

/**
 * Collects the complete deduplicated `VirtualSyncFile[]` tree for a completed or active
 * `SliceJobRecord`.
 */
export async function collectVerticalSliceGodotSyncFiles(
  database: NibgridDatabase,
  project: Project,
  job: SliceJobRecord,
): Promise<readonly VirtualSyncFile[]> {
  const repo = new NibgridRepository(database);
  const [entities, spriteNodes, audioAssets, rooms, qaReport] = await Promise.all([
    repo.listEntities(project.id),
    repo.listSpriteNodes(project.id),
    repo.listAudioAssets(project.id),
    repo.listRooms(project.id),
    repo.getQaReport(project.id),
  ]);

  const isFullGame =
    Boolean(job.blueprint.includeFullGameKit) ||
    (job.blueprint.scope !== undefined && job.blueprint.scope !== 'single-arena');

  if (isFullGame) {
    const templateId = job.blueprint.genre;
    const gddSpec = await repo.getGameDesignSpec(project.id);
    if (gddSpec) {
      const existingIds = new Set((gddSpec.customMechanics ?? []).map((m) => m.abilityId));
      const missingCustom = gddSpec.abilities.some(
        (ab) => isCustomAbilityNeedingSynthesis(ab) && !existingIds.has(ab.id),
      );
      if (missingCustom) {
        const providers = await repo.listProviderConfigs();
        const synth = await synthesizeCustomMechanicsForSpec({
          spec: gddSpec,
          providers,
        });
        await repo.saveGameDesignSpec(synth.spec);
      }
    }
    const fullFiles = await collectProjectGodotSyncFiles(
      database,
      project,
      entities,
      spriteNodes,
      audioAssets,
      rooms,
      { gameKitTemplate: templateId },
    );
    if (!qaReport) {
      return fullFiles;
    }
    return [
      ...fullFiles,
      {
        relativePath: 'qa_report.json',
        content: `${JSON.stringify(qaReport, null, 2)}\n`,
      },
    ].sort((a, b) =>
      a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0,
    );
  }

  const isPixelArt = project.artBible.artMode === 'pixel-art';
  const nodeById = new Map(spriteNodes.map((n) => [n.id, n]));
  const baseSlug = sanitizeSliceSlug(job.blueprint.projectSlug);

  const entityFiles: VirtualSyncFile[] = [];
  const entityResPaths: Record<string, string> = {};
  for (const ent of entities) {
    const slug = sanitizeEntitySlug(ent.slug || ent.displayName);
    const subpath = normalizeResSubpath(ent.resSubpath);
    entityResPaths[slug] = `res://${subpath}/${slug}/${slug}.tscn`;
    const files = await collectEntitySyncFiles(database, project, ent, spriteNodes, audioAssets);
    entityFiles.push(...files);
  }

  const tileFiles: VirtualSyncFile[] = [];
  const tileNodeId = job.nodes.find((n) => n.id === 'terrain_tileset')?.artifactId;
  const tileNode = tileNodeId ? nodeById.get(tileNodeId) : undefined;
  let tileSetResPath: string | undefined;
  if (tileNode?.autoTile) {
    const blobRec = await repo.getBlob(tileNode.processedBlobId ?? tileNode.imageBlobId);
    if (blobRec) {
      const bytes = new Uint8Array(await blobRec.bytes.arrayBuffer());
      const decoded = await decodePngBytesToRgba(bytes);
      const sheetRes = composeAutoTileSheet(
        { width: decoded.width, height: decoded.height, data: decoded.rgba },
        null,
        {
          mode: 'blob-47',
          edgeStyle: tileNode.autoTile.edgeStyle,
          borderWidthPx: tileNode.autoTile.borderWidthPx,
          cornerRadiusPx: tileNode.autoTile.cornerRadiusPx,
          jitterPx: tileNode.autoTile.jitterPx,
          edgeTintHex: tileNode.autoTile.edgeTintHex,
          seed: tileNode.autoTile.seed,
        },
      );
      const sheetPng = encodeRgbaToPngBytes(
        sheetRes.sheet.data,
        sheetRes.sheet.width,
        sheetRes.sheet.height,
      );
      const texRel = `tiles/${baseSlug}_autotile_blob-47.png`;
      const tresRel = `tiles/${baseSlug}_tileset.tres`;
      tileSetResPath = `res://${tresRel}`;
      tileFiles.push(
        { relativePath: texRel, content: sheetPng },
        {
          relativePath: `${texRel}.import`,
          content: generateGodotPngImport(`res://${texRel}`, isPixelArt),
        },
        {
          relativePath: tresRel,
          content: exportGodotTileSetTres({
            assetName: `${baseSlug}_tiles`,
            textureFilename: texRel,
            tileSize: sheetRes.tileSize,
            mode: 'blob-47',
            cells: sheetRes.cells,
          }),
        },
      );
    }
  }

  const parallaxFiles: VirtualSyncFile[] = [];
  const parallaxNodeId = job.nodes.find((n) => n.id === 'parallax_stack')?.artifactId;
  const parallaxNode: SpriteNode | undefined = parallaxNodeId
    ? nodeById.get(parallaxNodeId)
    : undefined;
  let parallaxResPath: string | undefined;
  if (parallaxNode?.parallaxScene) {
    const exportLayers = [];
    for (let i = 0; i < parallaxNode.parallaxScene.layers.length; i++) {
      const layer = parallaxNode.parallaxScene.layers[i]!;
      if (!layer.blobId) continue;
      const bRec = await repo.getBlob(layer.blobId);
      if (!bRec) continue;
      const pngBytes = new Uint8Array(await bRec.bytes.arrayBuffer());
      const decoded = await decodePngBytesToRgba(pngBytes);
      const rel = `parallax/${baseSlug}_layer_${i}_${safeParallaxLayerSlug(layer.name, i)}.png`;
      parallaxFiles.push(
        { relativePath: rel, content: pngBytes },
        {
          relativePath: `${rel}.import`,
          content: generateGodotPngImport(`res://${rel}`, isPixelArt),
        },
      );
      exportLayers.push({
        id: layer.id,
        name: layer.name,
        role: layer.role,
        scrollRatioX: layer.scrollRatioX,
        yOffsetPx: layer.yOffsetPx,
        seamBlendPx: layer.seamBlendPx,
        depthHaze: layer.depthHaze,
        buffer: { width: decoded.width, height: decoded.height, data: decoded.rgba },
      });
    }
    const pRel = `parallax/${baseSlug}_parallax.tscn`;
    parallaxResPath = `res://${pRel}`;
    parallaxFiles.push({
      relativePath: pRel,
      content: exportGodotParallaxTscn(`parallax/${baseSlug}`, exportLayers, {
        viewportWidth: 320,
        viewportHeight: 180,
        skyTopHex: parallaxNode.parallaxScene.skyTopHex,
        horizonHex: parallaxNode.parallaxScene.horizonHex,
        contrastDampening: parallaxNode.parallaxScene.contrastDampening,
        cameraSpeedPxPerSec: parallaxNode.parallaxScene.cameraSpeedPxPerSec,
        artMode: project.artBible.artMode,
      }),
    });
  }

  const uiFiles: VirtualSyncFile[] = [];
  const uiNodeId = job.nodes.find((n) => n.id === 'ui_theme')?.artifactId;
  const uiNode = uiNodeId
    ? nodeById.get(uiNodeId)
    : spriteNodes.find((n) => Boolean(n.uiKitConfig));
  let themeResPath: string | undefined;
  if (uiNode?.uiKitConfig) {
    const kit = bakeProceduralUiKit(uiNode.uiKitConfig);
    const fontNode = uiNode.uiKitConfig.linkedBmFontId
      ? nodeById.get(uiNode.uiKitConfig.linkedBmFontId)
      : undefined;
    const bakedFont = fontNode?.bitmapFont
      ? bakeBitmapFontFromConfig(fontNode.bitmapFont, project.artBible.palette)
      : undefined;
    const assembledUi = assembleGodotUiKitFiles(kit, {
      resSubpath: 'ui',
      isPixelArt,
      ...(bakedFont
        ? { linkedFont: { filenameBase: bakedFont.fontName || `${baseSlug}_hud`, font: bakedFont } }
        : {}),
    });
    uiFiles.push(...assembledUi);
    themeResPath = `res://ui/${sanitizeEntitySlug(kit.slug)}_theme.tres`;
  }

  const roomFiles: VirtualSyncFile[] = [];
  const roomId = job.nodes.find((n) => n.id === 'room_level')?.artifactId;
  const room = (roomId ? rooms.find((r) => r.id === roomId) : undefined) ?? rooms[0];
  let levelResPath = `res://levels/${baseSlug}_arena.tscn`;
  if (room) {
    levelResPath = `res://levels/${sanitizeSliceSlug(room.slug)}.tscn`;
    roomFiles.push(
      ...assembleGodotRoomFiles({
        blueprint: room.blueprint,
        tileSetMode: room.tileSetMode,
        ...(tileSetResPath ? { tileSetResPath } : {}),
        ...(parallaxResPath ? { parallaxResPath } : {}),
        entityResPaths,
        isPixelArt,
      }),
    );
  }

  const mainSceneTscn = exportGodotMainSceneTscn({
    levelResPath,
    ...(themeResPath ? { themeResPath } : {}),
    rootName: 'Main',
  });

  return assembleVerticalSliceSyncFiles({
    mainSceneTscn,
    roomFiles,
    entityFiles,
    uiFiles,
    tileFiles,
    parallaxFiles,
    ...(qaReport ? { qaReportJson: `${JSON.stringify(qaReport, null, 2)}\n` } : {}),
  });
}
