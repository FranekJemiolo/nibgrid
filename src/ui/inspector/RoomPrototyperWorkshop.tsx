import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent as ReactChangeEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  RoomCanvasStage,
  RoomDirectorSidebar,
  RoomEditorToolbar,
  RoomExportAside,
  type RoomToolMode,
} from './RoomPrototyperPanels';
import { OFFLINE_MOCK_PROVIDER_ID, db } from '../../db/database';
import { normalizeResSubpath, sanitizeEntitySlug } from '../../domain/entitySchema';
import type {
  ArtMode,
  PostProcessConfig,
  Project,
  ProviderConfig,
  SpriteNode,
} from '../../domain/schemas';
import { exportGodotRoomTscn, packageRoomBundleZip } from '../../export/godotRoomExporter';
import { buildAssetRecipe } from '../../export/recipeBuilder';
import { triggerBlobDownload } from '../../export/zipPackager';
import { BIT_E, BIT_N, BIT_S, BIT_W } from '../../processing/autoTile';
import { computeArtBibleHash } from '../../processing/projectAudit';
import {
  resolveRoomAutoTileCells,
  sanitizeRoomPlacements,
  sanitizeRoomSlug,
  type RoomCellKind,
  type RoomLayoutBlueprint,
  type RoomTileSetMode,
  type StoredRoomRecord,
} from '../../processing/roomLayoutCore';
import { redactSecrets } from '../../providers/errors';
import { AUTO_ROUTE_PROVIDER_ID, getProviderForTask } from '../../providers/taskRouter';
import {
  ROOM_STARTER_PRESETS,
  estimateRoomPrototyperCost,
  generateMockRoomBlueprint,
  generateRoomBlueprint,
} from '../../providers/roomPrototyperAdapter';
import { repairRoomFromBotFailure } from '../../processing/playtestBotPlan';
import { PlaytestReportSchema } from '../../processing/playtestTriage';
import { computePlayerJumpEnvelope } from '../../processing/sceneReachability';
import { useAppStore } from '../../store/useAppStore';
import {
  bindGodotDirectory,
  collectProjectGodotSyncFiles,
  getBoundDirectoryHandle,
  isFsaaSupported,
  syncFilesToGodotDirectory,
} from '../../sync/fsaaSyncEngine';

export interface RoomPrototyperWorkshopProps {
  readonly artMode: ArtMode;
  readonly project: Project;
  readonly targetNode: SpriteNode;
  readonly spriteNodes: readonly SpriteNode[];
  readonly providers: readonly ProviderConfig[];
  readonly postProcessConfig: PostProcessConfig;
  readonly rawWidth: number;
  readonly rawHeight: number;
}

const CELL_DRAW_PX = 24;

function resizeRoomCells(
  cells: readonly (readonly RoomCellKind[])[],
  nextCols: number,
  nextRows: number,
): RoomCellKind[][] {
  return Array.from({ length: nextRows }, (_, y) =>
    Array.from({ length: nextCols }, (_, x) => {
      const existing = cells[y]?.[x];
      if (existing === 1 || existing === 2) return existing;
      if (y === 0 || y === nextRows - 1 || x === 0 || x === nextCols - 1) return 1;
      return 0;
    }),
  );
}

function pickDefaultRoomProviderId(providers: readonly ProviderConfig[]): string {
  const gemini = providers.find((p) => p.enabled && p.kind === 'gemini' && p.apiKey.trim());
  if (gemini) return gemini.id;
  return (
    providers.find((p) => p.id === OFFLINE_MOCK_PROVIDER_ID)?.id ??
    providers[0]?.id ??
    OFFLINE_MOCK_PROVIDER_ID
  );
}

export function RoomPrototyperWorkshop({
  artMode,
  project,
  targetNode,
  spriteNodes,
  providers,
  postProcessConfig,
  rawWidth,
  rawHeight,
}: RoomPrototyperWorkshopProps) {
  const {
    rooms,
    entities,
    audioAssets,
    syncTarget,
    focusedRoomId,
    setFocusedRoomId,
    importedPlaytestReport,
    setImportedPlaytestReport,
    saveRoomRecord,
    deleteRoomRecord,
    refreshSyncTarget,
    routingTable,
    providerAvailability,
    selectedProviderId: storeSelectedProviderId,
    setLastRoutingNotice,
    checkAndReserveBudget,
    recordCostLedgerEntry,
  } = useAppStore();

  const entitySlugs = useMemo(
    () =>
      entities.length > 0
        ? entities.map((e) => sanitizeEntitySlug(e.slug || e.displayName))
        : ['goblin_scout', 'treasure_chest'],
    [entities],
  );

  const entityResPaths = useMemo(() => {
    const map: Record<string, string> = {};
    for (const ent of entities) {
      const slug = sanitizeEntitySlug(ent.slug || ent.displayName);
      map[slug] = `res://${normalizeResSubpath(ent.resSubpath)}/${slug}/${slug}.tscn`;
    }
    return map;
  }, [entities]);

  const initialRecord = rooms[0] ?? null;
  const [activeRoomId, setActiveRoomId] = useState<string>(
    () => initialRecord?.id ?? globalThis.crypto.randomUUID(),
  );
  const [blueprint, setBlueprint] = useState<RoomLayoutBlueprint>(() =>
    initialRecord
      ? initialRecord.blueprint
      : generateMockRoomBlueprint({
          prompt: ROOM_STARTER_PRESETS[0]!.prompt,
          cols: 24,
          rows: 14,
          tileSizePx: 32,
          availableEntitySlugs: entitySlugs,
        }),
  );
  const [tileSetNodeId, setTileSetNodeId] = useState<string | null>(
    () => initialRecord?.tileSetNodeId ?? null,
  );
  const [tileSetMode, setTileSetMode] = useState<RoomTileSetMode>(
    () => initialRecord?.tileSetMode ?? 'blob47',
  );
  const [parallaxNodeId, setParallaxNodeId] = useState<string | null>(
    () => initialRecord?.parallaxNodeId ?? null,
  );

  const [selectedProviderId, setSelectedProviderId] = useState<string>(() =>
    storeSelectedProviderId === AUTO_ROUTE_PROVIDER_ID
      ? AUTO_ROUTE_PROVIDER_ID
      : pickDefaultRoomProviderId(providers),
  );
  useEffect(() => {
    if (storeSelectedProviderId === AUTO_ROUTE_PROVIDER_ID) {
      setSelectedProviderId(AUTO_ROUTE_PROVIDER_ID);
    }
  }, [storeSelectedProviderId]);
  const [tool, setTool] = useState<RoomToolMode>('solid');
  const [entityBrushSlug, setEntityBrushSlug] = useState<string>(
    () => entitySlugs[0] ?? 'goblin_scout',
  );
  const [entityFacing, setEntityFacing] = useState<'left' | 'right'>('left');
  const [zoomScale, setZoomScale] = useState<number>(1.0);
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [copiedTscn, setCopiedTscn] = useState(false);
  const [heatmapFixStatus, setHeatmapFixStatus] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const heatmapInputRef = useRef<HTMLInputElement | null>(null);
  const isPaintingRef = useRef(false);
  const lastPaintedCellRef = useRef<string | null>(null);
  const hasDirtyLocalEditsRef = useRef(false);

  const heroEntity = useMemo(
    () =>
      entities.find((ent) => {
        const lower = ent.slug.toLowerCase();
        return lower.includes('player') || lower.includes('hero') || lower.includes('cat');
      }) ??
      entities[0] ??
      null,
    [entities],
  );

  const roomEnvelope = useMemo(
    () =>
      computePlayerJumpEnvelope({
        moveSpeedPx:
          heroEntity?.playtestConfig?.feelProfile?.move_speed ??
          heroEntity?.playtestConfig?.moveSpeedPx ??
          140,
        jumpVelocityPx:
          heroEntity?.playtestConfig?.feelProfile?.jump_velocity ??
          heroEntity?.playtestConfig?.jumpVelocityPx ??
          -310,
        gravityPx:
          heroEntity?.playtestConfig?.feelProfile?.gravity_up ??
          heroEntity?.playtestConfig?.gravityPx ??
          980,
        tileSizePx: blueprint.tileSizePx,
        hasDoubleJump: true,
      }),
    [heroEntity, blueprint.tileSizePx],
  );

  const activeRoomRun = useMemo(() => {
    if (!importedPlaytestReport) return null;
    const targetSlug = sanitizeRoomSlug(blueprint.slug);
    return (
      importedPlaytestReport.roomRuns.find((r) => sanitizeRoomSlug(r.roomSlug) === targetSlug) ??
      null
    );
  }, [importedPlaytestReport, blueprint.slug]);

  const heatmapCells = useMemo(() => {
    if (!activeRoomRun) return [];
    const byKey = new Map<
      string,
      { cellX: number; cellY: number; visits: number; deaths: number; stuckCount: number }
    >();
    for (const c of activeRoomRun.heatmap) {
      const k = `${c.cellX},${c.cellY}`;
      const existing = byKey.get(k);
      byKey.set(k, {
        cellX: c.cellX,
        cellY: c.cellY,
        visits: (existing?.visits ?? 0) + c.visits,
        deaths: (existing?.deaths ?? 0) + c.deaths,
        stuckCount: (existing?.stuckCount ?? 0) + c.stuckCount,
      });
    }
    for (const s of activeRoomRun.stuckCoords) {
      const k = `${s.cellX},${s.cellY}`;
      const existing = byKey.get(k);
      byKey.set(k, {
        cellX: s.cellX,
        cellY: s.cellY,
        visits: existing?.visits ?? 1,
        deaths: existing?.deaths ?? 0,
        stuckCount: Math.max(1, existing?.stuckCount ?? 1),
      });
    }
    return [...byKey.values()];
  }, [activeRoomRun]);

  const handleImportPlaytestReportFile = (e: ReactChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void file
      .text()
      .then((text) => {
        const parsed = PlaytestReportSchema.parse(JSON.parse(text) as unknown);
        setImportedPlaytestReport(parsed);
        setHeatmapFixStatus(null);
        setErrorMessage(null);
        const failingRun =
          parsed.roomRuns.find((r) => r.unbeatable || r.stuckCoords.length > 0) ??
          parsed.roomRuns[0];
        if (failingRun) {
          const targetSlug = sanitizeRoomSlug(failingRun.roomSlug);
          const match = rooms.find((room) => sanitizeRoomSlug(room.slug) === targetSlug);
          if (match && match.id !== activeRoomId) {
            hasDirtyLocalEditsRef.current = false;
            setActiveRoomId(match.id);
            setBlueprint(match.blueprint);
            setTileSetNodeId(match.tileSetNodeId);
            setTileSetMode(match.tileSetMode);
            setParallaxNodeId(match.parallaxNodeId);
          }
        }
        const completed = parsed.rooms_completed ?? parsed.roomsChecked;
        const total = parsed.rooms_total ?? Math.max(parsed.roomsChecked, parsed.roomRuns.length);
        setStatusNotice(`Loaded Godot playtest heatmap (${completed}/${total} rooms completed).`);
      })
      .catch((err) => {
        setErrorMessage(err instanceof Error ? err.message : 'Invalid playtest_report.json file.');
      });
  };

  const handleFixHeatmapGap = async () => {
    if (!activeRoomRun) return;
    const repaired = repairRoomFromBotFailure(blueprint, activeRoomRun.stuckCoords, roomEnvelope);
    const cleanBp = sanitizeRoomPlacements(repaired.blueprint);
    hasDirtyLocalEditsRef.current = true;
    setBlueprint(cleanBp);
    await saveRoomRecord({
      id: activeRoomId,
      projectId: project.id,
      slug: cleanBp.slug,
      tileSetNodeId,
      tileSetMode,
      parallaxNodeId,
      blueprint: cleanBp,
      updatedAt: Date.now(),
    });
    hasDirtyLocalEditsRef.current = false;
    if (importedPlaytestReport) {
      const targetSlug = sanitizeRoomSlug(cleanBp.slug);
      setImportedPlaytestReport({
        ...importedPlaytestReport,
        roomRuns: importedPlaytestReport.roomRuns.map((r) =>
          sanitizeRoomSlug(r.roomSlug) === targetSlug
            ? {
                ...r,
                unbeatable: false,
                stuckCoords: [],
                completed: true,
              }
            : r,
        ),
      });
    }
    setHeatmapFixStatus(
      `Inserted ${repaired.insertedPlatforms.length} bridge platform(s) at flagged gap in ${cleanBp.displayName}.`,
    );
  };

  // Focus a flagged room when jumping from M45 World Map Softlock Audit
  useEffect(() => {
    if (!focusedRoomId) return;
    const match = rooms.find((r) => r.id === focusedRoomId);
    if (!match) return;
    hasDirtyLocalEditsRef.current = false;
    setActiveRoomId(match.id);
    setBlueprint(match.blueprint);
    setTileSetNodeId(match.tileSetNodeId);
    setTileSetMode(match.tileSetMode);
    setParallaxNodeId(match.parallaxNodeId);
    setFocusedRoomId(null);
  }, [focusedRoomId, rooms, setFocusedRoomId]);

  // Hydrate first saved room when IndexedDB store loads asynchronously on page reload
  useEffect(() => {
    if (rooms.length === 0 || hasDirtyLocalEditsRef.current) return;
    const match = rooms.find((r) => r.id === activeRoomId) ?? rooms[0]!;
    setActiveRoomId(match.id);
    setBlueprint(match.blueprint);
    setTileSetNodeId(match.tileSetNodeId);
    setTileSetMode(match.tileSetMode);
    setParallaxNodeId(match.parallaxNodeId);
  }, [rooms, activeRoomId]);

  const resolvedRoomTask = useMemo(
    () =>
      getProviderForTask('level-architect', {
        providers,
        routingTable,
        availability: providerAvailability,
        overrideProviderId: selectedProviderId,
      }),
    [providers, routingTable, providerAvailability, selectedProviderId],
  );
  const activeProvider = resolvedRoomTask.config;

  const costEstimate = useMemo(
    () => estimateRoomPrototyperCost(activeProvider?.kind ?? 'mock'),
    [activeProvider],
  );

  const tileSetNodes = useMemo(
    () =>
      spriteNodes.filter(
        (n) => Boolean(n.autoTile) || n.seamlessTile?.isSeamlessTile || n.assetClass === 'tile',
      ),
    [spriteNodes],
  );
  const parallaxNodes = useMemo(
    () => spriteNodes.filter((n) => Boolean(n.parallaxScene)),
    [spriteNodes],
  );

  const resolvedTileSetNode = useMemo(
    () => spriteNodes.find((n) => n.id === tileSetNodeId),
    [spriteNodes, tileSetNodeId],
  );
  const resolvedParallaxNode = useMemo(
    () => spriteNodes.find((n) => n.id === parallaxNodeId),
    [spriteNodes, parallaxNodeId],
  );

  const tileSetResPath = resolvedTileSetNode
    ? `res://tilesets/${sanitizeRoomSlug(resolvedTileSetNode.generationMeta.promptDelta || resolvedTileSetNode.id)}_tileset.tres`
    : undefined;
  const parallaxResPath = resolvedParallaxNode
    ? `res://parallax/${sanitizeRoomSlug(resolvedParallaxNode.generationMeta.promptDelta || resolvedParallaxNode.id)}_parallax.tscn`
    : undefined;

  const tscnContent = useMemo(
    () =>
      exportGodotRoomTscn({
        blueprint,
        tileSetMode,
        ...(tileSetResPath ? { tileSetResPath } : {}),
        ...(parallaxResPath ? { parallaxResPath } : {}),
        entityResPaths,
        isPixelArt: artMode === 'pixel-art',
      }),
    [blueprint, tileSetMode, tileSetResPath, parallaxResPath, entityResPaths, artMode],
  );

  const resolvedAutoCells = useMemo(
    () => resolveRoomAutoTileCells(blueprint, tileSetMode),
    [blueprint, tileSetMode],
  );

  const cellStats = useMemo(() => {
    let solid = 0;
    let platform = 0;
    for (const c of resolvedAutoCells) {
      if (c.kind === 1) solid++;
      else platform++;
    }
    return { solid, platform };
  }, [resolvedAutoCells]);

  // Draw live Canvas2D room preview
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = blueprint.cols * CELL_DRAW_PX;
    const height = blueprint.rows * CELL_DRAW_PX;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = artMode !== 'pixel-art';

    // Sky / Parallax preview backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    if (resolvedParallaxNode?.parallaxScene) {
      grad.addColorStop(0, resolvedParallaxNode.parallaxScene.skyTopHex || '#181A2F');
      grad.addColorStop(1, resolvedParallaxNode.parallaxScene.horizonHex || '#29366F');
    } else {
      grad.addColorStop(0, '#0f172a');
      grad.addColorStop(1, '#1e293b');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    const paletteFill = project.artBible.palette[1] ?? '#3b4252';
    const paletteAccent = project.artBible.palette[2] ?? '#88c0d0';

    // Render auto-tiled solid & one-way platform cells
    for (const cell of resolvedAutoCells) {
      const px = cell.x * CELL_DRAW_PX;
      const py = cell.y * CELL_DRAW_PX;

      if (cell.kind === 2) {
        ctx.fillStyle = '#d97706';
        ctx.fillRect(px + 1, py + 2, CELL_DRAW_PX - 2, 7);
        ctx.fillStyle = '#fcd34d';
        ctx.fillRect(px + 1, py + 2, CELL_DRAW_PX - 2, 2);
        continue;
      }

      ctx.fillStyle = paletteFill;
      ctx.fillRect(px, py, CELL_DRAW_PX, CELL_DRAW_PX);

      // Highlight exposed top/left edges & darken exposed right/bottom edges according to M20 mask
      const hasN = (cell.mask & BIT_N) !== 0;
      const hasS = (cell.mask & BIT_S) !== 0;
      const hasW = (cell.mask & BIT_W) !== 0;
      const hasE = (cell.mask & BIT_E) !== 0;

      ctx.fillStyle = paletteAccent;
      if (!hasN) ctx.fillRect(px, py, CELL_DRAW_PX, 3);
      if (!hasW) ctx.fillRect(px, py, 3, CELL_DRAW_PX);

      ctx.fillStyle = '#090d16';
      if (!hasS) ctx.fillRect(px, py + CELL_DRAW_PX - 3, CELL_DRAW_PX, 3);
      if (!hasE) ctx.fillRect(px + CELL_DRAW_PX - 3, py, 3, CELL_DRAW_PX);
    }

    if (showGrid) {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 1;
      for (let c = 0; c <= blueprint.cols; c++) {
        ctx.beginPath();
        ctx.moveTo(c * CELL_DRAW_PX + 0.5, 0);
        ctx.lineTo(c * CELL_DRAW_PX + 0.5, height);
        ctx.stroke();
      }
      for (let r = 0; r <= blueprint.rows; r++) {
        ctx.beginPath();
        ctx.moveTo(0, r * CELL_DRAW_PX + 0.5);
        ctx.lineTo(width, r * CELL_DRAW_PX + 0.5);
        ctx.stroke();
      }
    }

    // PlayerSpawn Marker2D badge
    const spX = (blueprint.playerSpawn.cellX + 0.5) * CELL_DRAW_PX;
    const spY = (blueprint.playerSpawn.cellY + 0.5) * CELL_DRAW_PX;
    ctx.fillStyle = '#10b981';
    ctx.beginPath();
    ctx.arc(spX, spY, CELL_DRAW_PX * 0.36, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ecfdf5';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#022c22';
    ctx.font = 'bold 10px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('P', spX, spY + 0.5);

    // Entity spawn markers
    for (const ent of blueprint.entities) {
      const ex = (ent.cellX + 0.5) * CELL_DRAW_PX;
      const ey = (ent.cellY + 0.5) * CELL_DRAW_PX;
      const isChest = ent.entitySlug.includes('chest') || ent.entitySlug.includes('pickup');
      ctx.fillStyle = isChest ? '#f59e0b' : '#f43f5e';
      ctx.fillRect(ex - 7, ey - 7, 14, 14);
      ctx.strokeStyle = '#fff1f2';
      ctx.lineWidth = 1;
      ctx.strokeRect(ex - 7, ey - 7, 14, 14);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 9px monospace';
      ctx.fillText(ent.facing === 'left' ? '<' : '>', ex, ey + 0.5);
    }
  }, [
    blueprint,
    resolvedAutoCells,
    showGrid,
    artMode,
    project.artBible.palette,
    resolvedParallaxNode,
  ]);

  const applyToolAtCell = useCallback(
    (cellX: number, cellY: number) => {
      hasDirtyLocalEditsRef.current = true;
      setStatusNotice(null);
      setBlueprint((prev) => {
        if (cellX < 0 || cellY < 0 || cellX >= prev.cols || cellY >= prev.rows) return prev;

        if (tool === 'spawn') {
          if (prev.cells[cellY]?.[cellX] === 1) {
            return prev;
          }
          return {
            ...prev,
            playerSpawn: { cellX, cellY },
          };
        }

        if (tool === 'entity') {
          if (prev.cells[cellY]?.[cellX] === 1) return prev;
          const existingIdx = prev.entities.findIndex(
            (e) => e.cellX === cellX && e.cellY === cellY,
          );
          if (existingIdx >= 0) {
            return {
              ...prev,
              entities: prev.entities.filter((_, i) => i !== existingIdx),
            };
          }
          const slug = sanitizeRoomSlug(entityBrushSlug || 'goblin_scout');
          return {
            ...prev,
            entities: [
              ...prev.entities,
              {
                id: `${slug}_${Date.now().toString(36)}_${prev.entities.length + 1}`,
                entitySlug: slug,
                cellX,
                cellY,
                patrolSpanCells: slug.includes('chest') ? 0 : 3,
                facing: entityFacing,
              },
            ],
          };
        }

        const nextKind: RoomCellKind = tool === 'solid' ? 1 : tool === 'platform' ? 2 : 0;
        if (prev.cells[cellY]?.[cellX] === nextKind) return prev;
        const nextCells = prev.cells.map((row, r) =>
          r === cellY ? row.map((v, c) => (c === cellX ? nextKind : v)) : row,
        );
        return sanitizeRoomPlacements({
          ...prev,
          cells: nextCells,
        });
      });
    },
    [tool, entityBrushSlug, entityFacing],
  );

  const clientToCell = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(
      0,
      Math.min(
        blueprint.cols - 1,
        Math.floor(((clientX - rect.left) / rect.width) * blueprint.cols),
      ),
    );
    const y = Math.max(
      0,
      Math.min(
        blueprint.rows - 1,
        Math.floor(((clientY - rect.top) / rect.height) * blueprint.rows),
      ),
    );
    return { x, y };
  };

  const handleCanvasPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const pt = clientToCell(e.clientX, e.clientY);
    if (!pt) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }
    isPaintingRef.current = tool === 'solid' || tool === 'platform' || tool === 'erase';
    lastPaintedCellRef.current = `${pt.x},${pt.y}`;
    applyToolAtCell(pt.x, pt.y);
  };

  const handleCanvasPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!isPaintingRef.current) return;
    const pt = clientToCell(e.clientX, e.clientY);
    if (!pt) return;
    const key = `${pt.x},${pt.y}`;
    if (key === lastPaintedCellRef.current) return;
    lastPaintedCellRef.current = key;
    applyToolAtCell(pt.x, pt.y);
  };

  const handleCanvasPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    isPaintingRef.current = false;
    lastPaintedCellRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleResizeDimensions = (nextCols: number, nextRows: number) => {
    hasDirtyLocalEditsRef.current = true;
    setBlueprint((prev) =>
      sanitizeRoomPlacements({
        ...prev,
        cols: nextCols,
        rows: nextRows,
        cells: resizeRoomCells(prev.cells, nextCols, nextRows),
      }),
    );
  };

  const handleGenerateRoom = async () => {
    const resolvedTask = getProviderForTask('level-architect', {
      providers,
      routingTable,
      availability: providerAvailability,
      overrideProviderId: selectedProviderId,
    });
    const provider = resolvedTask.config;
    setLastRoutingNotice(resolvedTask.fallbackNotice);
    const est = estimateRoomPrototyperCost(provider.kind);
    if (!checkAndReserveBudget(est.usd, 'level-architect')) {
      setErrorMessage(useAppStore.getState().budgetBanner ?? 'Project budget cap reached.');
      return;
    }

    setIsGenerating(true);
    setErrorMessage(null);
    setStatusNotice(null);
    const startedAt = performance.now();
    try {
      const res = await generateRoomBlueprint({
        prompt: blueprint.prompt,
        cols: blueprint.cols,
        rows: blueprint.rows,
        tileSizePx: blueprint.tileSizePx,
        artBible: project.artBible,
        availableEntitySlugs: entitySlugs,
        providerConfig: provider,
      });
      recordCostLedgerEntry({
        projectId: project.id,
        task: 'level-architect',
        providerId: provider.id,
        modelId: provider.modelId,
        estimatedUsd: est.usd,
        actualUsd: res.usedMock ? 0 : est.usd,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        status: 'completed',
      });
      hasDirtyLocalEditsRef.current = true;
      setBlueprint(res.blueprint);
      setStatusNotice(
        res.usedMock
          ? `Synthesized ${res.blueprint.cols}×${res.blueprint.rows} offline room layout.`
          : `Generated ${res.blueprint.cols}×${res.blueprint.rows} AI room layout.`,
      );
    } catch (err) {
      recordCostLedgerEntry({
        projectId: project.id,
        task: 'level-architect',
        providerId: provider.id,
        modelId: provider.modelId,
        estimatedUsd: est.usd,
        actualUsd: 0,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        status: 'failed',
      });
      const secrets = providers.map((p) => p.apiKey);
      const msg = err instanceof Error ? err.message : 'Room generation failed.';
      setErrorMessage(redactSecrets(msg, secrets));
    } finally {
      setIsGenerating(false);
    }
  };

  const buildCurrentStoredRecord = (): StoredRoomRecord => {
    const cleanBp = sanitizeRoomPlacements(blueprint);
    return {
      id: activeRoomId,
      projectId: project.id,
      slug: cleanBp.slug,
      tileSetNodeId,
      tileSetMode,
      parallaxNodeId,
      blueprint: cleanBp,
      updatedAt: Date.now(),
    };
  };

  const handleSaveRoom = async () => {
    setErrorMessage(null);
    const saved = await saveRoomRecord(buildCurrentStoredRecord());
    hasDirtyLocalEditsRef.current = false;
    setBlueprint(saved.blueprint);
    setStatusNotice(`Saved "${saved.blueprint.displayName}" (levels/${saved.slug}.tscn)`);
    return saved;
  };

  const handleNewRoom = () => {
    hasDirtyLocalEditsRef.current = true;
    const nextId = globalThis.crypto.randomUUID();
    const fresh = generateMockRoomBlueprint({
      prompt: ROOM_STARTER_PRESETS[0]!.prompt,
      cols: 24,
      rows: 14,
      tileSizePx: 32,
      availableEntitySlugs: entitySlugs,
    });
    setActiveRoomId(nextId);
    setBlueprint({
      ...fresh,
      slug: `room_${rooms.length + 1}`,
      displayName: `Room ${rooms.length + 1}`,
    });
    setStatusNotice('Started new room draft.');
  };

  const handleDeleteRoom = async () => {
    await deleteRoomRecord(activeRoomId, project.id);
    hasDirtyLocalEditsRef.current = false;
    setStatusNotice('Deleted saved room.');
  };

  const handleSyncRoomToGodot = async () => {
    setIsSyncing(true);
    setErrorMessage(null);
    setSyncNotice(null);
    try {
      const saved = await handleSaveRoom();
      if (!isFsaaSupported()) {
        throw new Error('File System Access API (showDirectoryPicker) is unavailable.');
      }
      let handle = await getBoundDirectoryHandle(db, project.id);
      if (!handle) {
        await bindGodotDirectory(db, project.id);
        handle = await getBoundDirectoryHandle(db, project.id);
      }
      const nextRooms = [saved, ...rooms.filter((r) => r.id !== saved.id)];
      const files = await collectProjectGodotSyncFiles(
        db,
        project,
        entities,
        spriteNodes,
        audioAssets,
        nextRooms,
      );
      const res = await syncFilesToGodotDirectory(db, project.id, files);
      await refreshSyncTarget(project.id);
      setSyncNotice(
        `Synced levels/${saved.slug}.tscn (${res.writtenCount} written to ${res.folderName})`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Godot res:// sync failed.';
      setErrorMessage(
        redactSecrets(
          msg,
          providers.map((p) => p.apiKey),
        ),
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleDownloadBundleZip = () => {
    const cleanBp = sanitizeRoomPlacements(blueprint);
    const recipe = buildAssetRecipe({
      project,
      node: targetNode,
      postProcess: postProcessConfig,
      filename: `levels/${cleanBp.slug}.tscn`,
      outputWidth: cleanBp.cols * cleanBp.tileSizePx,
      outputHeight: cleanBp.rows * cleanBp.tileSizePx,
      normalizedWidth: rawWidth,
      normalizedHeight: rawHeight,
      recipeArtBibleHash: computeArtBibleHash(project.artBible),
      roomLayout: cleanBp,
    });
    const zipBytes = packageRoomBundleZip({
      slug: cleanBp.slug,
      tscnContent,
      recipe,
    });
    const copy = new Uint8Array(zipBytes.byteLength);
    copy.set(zipBytes);
    triggerBlobDownload(
      new Blob([copy.buffer], { type: 'application/zip' }),
      `${cleanBp.slug}_level_bundle.zip`,
    );
    setStatusNotice(`Downloaded ${cleanBp.slug}_level_bundle.zip`);
  };

  return (
    <div
      data-testid="room-workshop-panel"
      className="flex h-full min-h-0 flex-1 overflow-hidden bg-slate-950 text-slate-100"
    >
      {/* Left Pane: AI Prompt, Grid Sizing & Asset Bindings */}
      <RoomDirectorSidebar
        costLabel={costEstimate.label}
        rooms={rooms}
        activeRoomId={activeRoomId}
        blueprint={blueprint}
        selectedProviderId={selectedProviderId}
        activeProvider={activeProvider}
        providers={providers}
        isGenerating={isGenerating}
        errorMessage={errorMessage}
        tileSetNodeId={tileSetNodeId}
        tileSetNodes={tileSetNodes}
        tileSetMode={tileSetMode}
        parallaxNodeId={parallaxNodeId}
        parallaxNodes={parallaxNodes}
        entityBrushSlug={entityBrushSlug}
        entitySlugs={entitySlugs}
        entityFacing={entityFacing}
        onSelectSavedRoom={(found) => {
          hasDirtyLocalEditsRef.current = false;
          setActiveRoomId(found.id);
          setBlueprint(found.blueprint);
          setTileSetNodeId(found.tileSetNodeId);
          setTileSetMode(found.tileSetMode);
          setParallaxNodeId(found.parallaxNodeId);
        }}
        onNewRoom={handleNewRoom}
        onDeleteRoom={handleDeleteRoom}
        onChangeDisplayName={(displayName) => {
          hasDirtyLocalEditsRef.current = true;
          setBlueprint((prev) => ({
            ...prev,
            displayName,
            slug: sanitizeRoomSlug(displayName || prev.slug),
          }));
        }}
        onChangePrompt={(prompt) => {
          hasDirtyLocalEditsRef.current = true;
          setBlueprint((prev) => ({ ...prev, prompt }));
        }}
        onSelectPreset={(preset) => {
          hasDirtyLocalEditsRef.current = true;
          setBlueprint((prev) =>
            sanitizeRoomPlacements({
              ...prev,
              prompt: preset.prompt,
              displayName: preset.label,
              slug: sanitizeRoomSlug(preset.label),
              cols: preset.cols,
              rows: preset.rows,
              cells: resizeRoomCells(prev.cells, preset.cols, preset.rows),
            }),
          );
        }}
        onResizeDimensions={handleResizeDimensions}
        onChangeTileSize={(px) => {
          hasDirtyLocalEditsRef.current = true;
          setBlueprint((prev) => ({ ...prev, tileSizePx: px }));
        }}
        onSelectProviderId={setSelectedProviderId}
        onGenerateRoom={handleGenerateRoom}
        onChangeTileSetNodeId={setTileSetNodeId}
        onChangeTileSetMode={setTileSetMode}
        onChangeParallaxNodeId={setParallaxNodeId}
        onChangeEntityBrushSlug={setEntityBrushSlug}
        onChangeEntityFacing={setEntityFacing}
      />

      {/* Center Pane: Interactive Canvas2D Grid Editor */}
      <main className="flex min-w-0 flex-1 flex-col bg-slate-950">
        <RoomEditorToolbar
          tool={tool}
          showGrid={showGrid}
          zoomScale={zoomScale}
          onSelectTool={setTool}
          onToggleGrid={setShowGrid}
          onChangeZoomScale={setZoomScale}
        />

        <RoomCanvasStage
          blueprint={blueprint}
          zoomScale={zoomScale}
          cellDrawPx={CELL_DRAW_PX}
          artMode={artMode}
          canvasRef={canvasRef}
          activeRoomRun={activeRoomRun}
          heatmapCells={heatmapCells}
          cellStats={cellStats}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
        />
      </main>

      {/* Right Pane: Godot 4.3+ .tscn Preview, Save, M25 Sync & Bundle ZIP */}
      <RoomExportAside
        tscnContent={tscnContent}
        copiedTscn={copiedTscn}
        onCopyTscn={() => {
          void navigator.clipboard?.writeText(tscnContent);
          setCopiedTscn(true);
          setTimeout(() => setCopiedTscn(false), 1500);
        }}
        statusNotice={statusNotice}
        syncNotice={syncNotice}
        heatmapInputRef={heatmapInputRef}
        activeRoomRun={activeRoomRun}
        heatmapFixStatus={heatmapFixStatus}
        isSyncing={isSyncing}
        syncFolderName={syncTarget?.folderName}
        onImportPlaytestReportFile={handleImportPlaytestReportFile}
        onFixHeatmapGap={handleFixHeatmapGap}
        onSaveRoom={handleSaveRoom}
        onSyncRoomToGodot={handleSyncRoomToGodot}
        onDownloadBundleZip={handleDownloadBundleZip}
      />
    </div>
  );
}
