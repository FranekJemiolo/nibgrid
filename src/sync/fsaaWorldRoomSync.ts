import type { NibgridRepository } from '../db/database';
import { generateMultiBiomeCampaign } from '../domain/biomeExpansion';
import { buildQuestAndBossTelegraphPack } from '../domain/questBossExpansion';
import type { Project, SpriteNode } from '../domain/schemas';
import { exportGodotTileSetTres } from '../export/autoTileExporters';
import { exportBiomeCampaignFiles } from '../export/godotBiomeContentExporter';
import type { GameKitTemplateId } from '../export/godotGameKitExporter';
import { exportQuestBossFiles } from '../export/godotQuestBossExporter';
import { generateGodotPngImport, type VirtualSyncFile } from '../export/godotPrefabAssembler';
import { assembleGodotRoomFiles } from '../export/godotRoomExporter';
import { assembleGodotUiKitFiles, bakeBitmapFontFromConfig } from '../export/godotThemeExporter';
import { assembleGodotWorldFiles, exportRoomPortalNodes } from '../export/godotWorldExporter';
import { exportGodotParallaxTscn, safeParallaxLayerSlug } from '../export/parallaxExporters';
import type { ProjectNarrativeBundle } from '../narrative/dialogueSchemas';
import { composeAutoTileSheet } from '../processing/autoTile';
import { decodePngBytesToRgba, encodeRgbaToPngBytes } from '../processing/png';
import { sanitizeRoomSlug, type StoredRoomRecord } from '../processing/roomLayoutCore';
import { bakeProceduralUiKit } from '../processing/uiKitCore';
import {
  bakeWorldMinimapRgba,
  deriveMinimapPaletteFromArtBible,
  type MinimapAtlas,
  type RoomCellGrid,
} from '../world/minimapBaker';
import type { WorldGraph } from '../world/worldGraphCore';

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  const buf = await blob.arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Emits saved M33 UI Kit Theme resources across `spriteNodes` into `deduped`.
 */
export function appendUiKitSyncFiles(
  deduped: Map<string, VirtualSyncFile>,
  project: Project,
  spriteNodes: readonly SpriteNode[],
  nodeById: ReadonlyMap<string, SpriteNode>,
): void {
  const isPixelArt = project.artBible.artMode === 'pixel-art';
  for (const node of spriteNodes) {
    if (!node.uiKitConfig) continue;
    const kit = bakeProceduralUiKit(node.uiKitConfig);
    const linkedFontNode = node.uiKitConfig.linkedBmFontId
      ? nodeById.get(node.uiKitConfig.linkedBmFontId)
      : undefined;
    const linkedBmFont = linkedFontNode?.bitmapFont
      ? bakeBitmapFontFromConfig(linkedFontNode.bitmapFont, project.artBible.palette)
      : node.uiKitConfig.linkedBmFontId === 'builtin-hud-font'
        ? bakeBitmapFontFromConfig(
            {
              fontName: 'hud_font',
              sourceKind: 'builtin-5x7',
              customFontFamily: 'monospace',
              rasterSizePx: 16,
              charsetPreset: 'hud-upper',
              customCharset: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ+-!%x.,:/ ',
              scale: 2,
              topHex: '#FFCD75',
              bottomHex: '#EF7D57',
              snapToPalette: true,
              outlineMode: 1,
              selOutDarken: 0.55,
              useCustomOutline: false,
              outlineHex: '#1A1C2C',
              shadowOffsetX: 0,
              shadowOffsetY: 1,
              shadowHex: '#1A1C2C',
              shadowAlpha: 180,
              letterSpacingPx: 1,
              paddingPx: 2,
              previewText: 'HP 100/100',
            },
            project.artBible.palette,
          )
        : undefined;

    const uiFiles = assembleGodotUiKitFiles(kit, {
      isPixelArt,
      ...(linkedBmFont
        ? {
            linkedFont: {
              filenameBase: linkedBmFont.fontName || 'hud_font',
              font: linkedBmFont,
            },
          }
        : {}),
    });
    for (const file of uiFiles) {
      deduped.set(file.relativePath, file);
    }
  }
}

/**
 * Emits room `.tscn` levels (with TileSets, Parallax layers, and Portals) and baked world minimap files.
 */
export async function appendRoomsAndWorldSyncFiles(input: {
  readonly repo: NibgridRepository;
  readonly deduped: Map<string, VirtualSyncFile>;
  readonly project: Project;
  readonly nodeById: ReadonlyMap<string, SpriteNode>;
  readonly effectiveRooms: readonly StoredRoomRecord[];
  readonly worldGraph: WorldGraph | null;
  readonly narrativeBundle: ProjectNarrativeBundle | null;
  readonly entityResPaths: Record<string, string>;
  readonly entityStatResPaths: Record<string, string>;
  readonly startRoomId: string | undefined;
  readonly gameKitTemplate?: GameKitTemplateId;
}): Promise<{ readonly roomSlugById: Map<string, string> }> {
  const {
    repo,
    deduped,
    project,
    nodeById,
    effectiveRooms,
    worldGraph,
    narrativeBundle,
    entityResPaths,
    entityStatResPaths,
    startRoomId,
    gameKitTemplate,
  } = input;
  const isPixelArt = project.artBible.artMode === 'pixel-art';

  const roomSlugById = new Map<string, string>();
  for (const room of effectiveRooms) {
    roomSlugById.set(room.id, sanitizeRoomSlug(room.slug || room.blueprint.slug));
  }

  const emittedTileSetByNodeId = new Map<string, string>();
  const emittedParallaxByNodeId = new Map<string, string>();

  for (const room of effectiveRooms) {
    const tileNode = room.tileSetNodeId ? nodeById.get(room.tileSetNodeId) : undefined;
    let tileSetResPath: string | undefined;
    if (tileNode) {
      if (emittedTileSetByNodeId.has(tileNode.id)) {
        tileSetResPath = emittedTileSetByNodeId.get(tileNode.id);
      } else if (tileNode.autoTile) {
        const blobRec = await repo.getBlob(tileNode.processedBlobId ?? tileNode.imageBlobId);
        if (blobRec) {
          try {
            const bytes = await readBlobBytes(blobRec.bytes);
            const decoded = await decodePngBytesToRgba(bytes);
            const sheetRes = composeAutoTileSheet(
              { width: decoded.width, height: decoded.height, data: decoded.rgba },
              null,
              {
                mode: tileNode.autoTile.mode,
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
            const tileSlug = sanitizeRoomSlug(tileNode.generationMeta.promptDelta || tileNode.id);
            const texRel = `tiles/${tileSlug}_autotile_${tileNode.autoTile.mode}.png`;
            const tresRel = `tiles/${tileSlug}_tileset.tres`;
            deduped.set(texRel, { relativePath: texRel, content: sheetPng });
            deduped.set(`${texRel}.import`, {
              relativePath: `${texRel}.import`,
              content: generateGodotPngImport(`res://${texRel}`, isPixelArt),
            });
            deduped.set(tresRel, {
              relativePath: tresRel,
              content: exportGodotTileSetTres({
                assetName: `${tileSlug}_tiles`,
                textureFilename: texRel,
                tileSize: sheetRes.tileSize,
                mode: tileNode.autoTile.mode,
                cells: sheetRes.cells,
              }),
            });
            tileSetResPath = `res://${tresRel}`;
            emittedTileSetByNodeId.set(tileNode.id, tileSetResPath);
          } catch {
            tileSetResPath = undefined;
          }
        }
      }
    }

    const parallaxNode = room.parallaxNodeId ? nodeById.get(room.parallaxNodeId) : undefined;
    let parallaxResPath: string | undefined;
    if (parallaxNode) {
      if (emittedParallaxByNodeId.has(parallaxNode.id)) {
        parallaxResPath = emittedParallaxByNodeId.get(parallaxNode.id);
      } else if (parallaxNode.parallaxScene) {
        try {
          const pSlug = sanitizeRoomSlug(
            parallaxNode.generationMeta.promptDelta || parallaxNode.id,
          );
          const exportLayers = [];
          for (let i = 0; i < parallaxNode.parallaxScene.layers.length; i++) {
            const layer = parallaxNode.parallaxScene.layers[i]!;
            if (!layer.blobId) continue;
            const bRec = await repo.getBlob(layer.blobId);
            if (!bRec) continue;
            const pngBytes = await readBlobBytes(bRec.bytes);
            const decoded = await decodePngBytesToRgba(pngBytes);
            const rel = `parallax/${pSlug}_layer_${i}_${safeParallaxLayerSlug(layer.name, i)}.png`;
            deduped.set(rel, { relativePath: rel, content: pngBytes });
            deduped.set(`${rel}.import`, {
              relativePath: `${rel}.import`,
              content: generateGodotPngImport(`res://${rel}`, isPixelArt),
            });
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
          if (exportLayers.length > 0) {
            const pRel = `parallax/${pSlug}_parallax.tscn`;
            deduped.set(pRel, {
              relativePath: pRel,
              content: exportGodotParallaxTscn(`parallax/${pSlug}`, exportLayers, {
                viewportWidth: 320,
                viewportHeight: 180,
                skyTopHex: parallaxNode.parallaxScene.skyTopHex,
                horizonHex: parallaxNode.parallaxScene.horizonHex,
                contrastDampening: parallaxNode.parallaxScene.contrastDampening,
                cameraSpeedPxPerSec: parallaxNode.parallaxScene.cameraSpeedPxPerSec,
                artMode: project.artBible.artMode,
              }),
            });
            parallaxResPath = `res://${pRel}`;
            emittedParallaxByNodeId.set(parallaxNode.id, parallaxResPath);
          }
        } catch {
          parallaxResPath = undefined;
        }
      }
    }

    const portalNodesSnippet = worldGraph
      ? exportRoomPortalNodes(room.id, worldGraph.edges, roomSlugById, {
          cols: room.blueprint.cols,
          rows: room.blueprint.rows,
          tileSizePx: room.blueprint.tileSizePx,
        })
      : undefined;

    const roomFiles = assembleGodotRoomFiles({
      blueprint: room.blueprint,
      tileSetMode: room.tileSetMode,
      ...(tileSetResPath ? { tileSetResPath } : {}),
      ...(parallaxResPath ? { parallaxResPath } : {}),
      ...(portalNodesSnippet ? { portalNodesSnippet } : {}),
      entityResPaths,
      ...(Object.keys(entityStatResPaths).length > 0 ? { entityStatResPaths } : {}),
      ...(gameKitTemplate && room.id === startRoomId && narrativeBundle
        ? {
            dialogueNpc: {
              scriptResPath: 'res://scripts/runtime/NpcController.gd',
              entryNodeId: narrativeBundle.graph.entryNodeId,
              displayTitle: 'Comms Officer',
            },
          }
        : {}),
      isPixelArt,
    });
    for (const file of roomFiles) {
      deduped.set(file.relativePath, file);
    }
  }

  if (worldGraph && (worldGraph.rooms.length > 0 || worldGraph.edges.length > 0)) {
    const grids = new Map<string, RoomCellGrid>(effectiveRooms.map((r) => [r.id, r.blueprint]));
    const palette = deriveMinimapPaletteFromArtBible(project.artBible.palette);
    const baked = bakeWorldMinimapRgba(worldGraph, grids, { pxPerTile: 2, palette });

    let minimapPngBytes: Uint8Array | null = null;
    if (worldGraph.minimapBlobId) {
      const rec = await repo.getBlob(worldGraph.minimapBlobId);
      if (rec) {
        minimapPngBytes = await readBlobBytes(rec.bytes);
      }
    }
    if (!minimapPngBytes) {
      minimapPngBytes = encodeRgbaToPngBytes(baked.rgba, baked.width, baked.height);
    }

    let minimapAtlas: MinimapAtlas = baked.atlas;
    if (worldGraph.minimapAtlasJson) {
      try {
        const parsed = JSON.parse(worldGraph.minimapAtlasJson) as MinimapAtlas;
        if (parsed && typeof parsed === 'object' && parsed.rooms) {
          minimapAtlas = parsed;
        }
      } catch {
        minimapAtlas = baked.atlas;
      }
    }

    const worldFiles = assembleGodotWorldFiles({
      graph: worldGraph,
      roomSlugById,
      minimapPngBytes,
      minimapAtlas,
    });
    for (const file of worldFiles) {
      deduped.set(file.relativePath, file);
    }

    const campaignBundle = generateMultiBiomeCampaign({
      projectId: project.id,
      title: project.name,
      ...(gameKitTemplate ? { templateId: gameKitTemplate } : {}),
    });
    const biomeFiles = exportBiomeCampaignFiles(campaignBundle.expansion, project.artBible);
    for (const file of biomeFiles) {
      if (!deduped.has(file.relativePath)) {
        deduped.set(file.relativePath, file);
      }
    }

    const questBossPack = buildQuestAndBossTelegraphPack(project.id);
    for (const file of exportQuestBossFiles(questBossPack)) {
      if (!deduped.has(file.relativePath)) {
        deduped.set(file.relativePath, file);
      }
    }
  }

  return { roomSlugById };
}
