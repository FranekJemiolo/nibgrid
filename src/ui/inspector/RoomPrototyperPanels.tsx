import type { ChangeEvent, MutableRefObject, PointerEvent as ReactPointerEvent } from 'react';
import {
  AlertTriangle,
  Copy,
  Download,
  Eraser,
  FolderSync,
  Grid,
  MapPin,
  Minus,
  Plus,
  Save,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UserPlus,
  Wrench,
} from 'lucide-react';
import type { ProviderConfig, SpriteNode } from '../../domain/schemas';
import type { BotRoomRun, BotHeatmapCell } from '../../processing/playtestTriage';
import {
  sanitizeRoomSlug,
  type RoomLayoutBlueprint,
  type RoomTileSetMode,
  type StoredRoomRecord,
} from '../../processing/roomLayoutCore';
import {
  ROOM_STARTER_PRESETS,
  type RoomStarterPreset,
} from '../../providers/roomPrototyperAdapter';
import { OFFLINE_MOCK_PROVIDER_ID } from '../../db/database';
import { AUTO_ROUTE_PROVIDER_ID } from '../../providers/taskRouter';
import { ScrubInput } from '../primitives/ScrubInput';

export type RoomToolMode = 'solid' | 'platform' | 'erase' | 'entity' | 'spawn';

export interface RoomDirectorSidebarProps {
  readonly costLabel: string;
  readonly rooms: readonly StoredRoomRecord[];
  readonly activeRoomId: string;
  readonly blueprint: RoomLayoutBlueprint;
  readonly selectedProviderId: string;
  readonly activeProvider: ProviderConfig | undefined;
  readonly providers: readonly ProviderConfig[];
  readonly isGenerating: boolean;
  readonly errorMessage: string | null;
  readonly tileSetNodeId: string | null;
  readonly tileSetNodes: readonly SpriteNode[];
  readonly tileSetMode: RoomTileSetMode;
  readonly parallaxNodeId: string | null;
  readonly parallaxNodes: readonly SpriteNode[];
  readonly entityBrushSlug: string;
  readonly entitySlugs: readonly string[];
  readonly entityFacing: 'left' | 'right';
  readonly onSelectSavedRoom: (room: StoredRoomRecord) => void;
  readonly onNewRoom: () => void;
  readonly onDeleteRoom: () => Promise<void>;
  readonly onChangeDisplayName: (displayName: string) => void;
  readonly onChangePrompt: (prompt: string) => void;
  readonly onSelectPreset: (preset: RoomStarterPreset) => void;
  readonly onResizeDimensions: (cols: number, rows: number) => void;
  readonly onChangeTileSize: (px: number) => void;
  readonly onSelectProviderId: (id: string) => void;
  readonly onGenerateRoom: () => Promise<void>;
  readonly onChangeTileSetNodeId: (id: string | null) => void;
  readonly onChangeTileSetMode: (mode: RoomTileSetMode) => void;
  readonly onChangeParallaxNodeId: (id: string | null) => void;
  readonly onChangeEntityBrushSlug: (slug: string) => void;
  readonly onChangeEntityFacing: (facing: 'left' | 'right') => void;
}

export function RoomDirectorSidebar({
  costLabel,
  rooms,
  activeRoomId,
  blueprint,
  selectedProviderId,
  activeProvider,
  providers,
  isGenerating,
  errorMessage,
  tileSetNodeId,
  tileSetNodes,
  tileSetMode,
  parallaxNodeId,
  parallaxNodes,
  entityBrushSlug,
  entitySlugs,
  entityFacing,
  onSelectSavedRoom,
  onNewRoom,
  onDeleteRoom,
  onChangeDisplayName,
  onChangePrompt,
  onSelectPreset,
  onResizeDimensions,
  onChangeTileSize,
  onSelectProviderId,
  onGenerateRoom,
  onChangeTileSetNodeId,
  onChangeTileSetMode,
  onChangeParallaxNodeId,
  onChangeEntityBrushSlug,
  onChangeEntityFacing,
}: RoomDirectorSidebarProps) {
  return (
    <aside className="flex w-80 shrink-0 flex-col gap-3 overflow-y-auto border-r border-slate-800 bg-slate-900/70 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-300">
          Room Director
        </h3>
        <span
          data-testid="room-cost-badge"
          className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-emerald-300"
        >
          {costLabel}
        </span>
      </div>

      <div className="flex items-center gap-1.5">
        <select
          data-testid="room-saved-select"
          value={rooms.some((r) => r.id === activeRoomId) ? activeRoomId : ''}
          onChange={(e) => {
            const found = rooms.find((r) => r.id === e.target.value);
            if (found) onSelectSavedRoom(found);
          }}
          className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
        >
          {!rooms.some((r) => r.id === activeRoomId) && (
            <option value="">Draft: {blueprint.displayName}</option>
          )}
          {rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.blueprint.displayName} ({r.blueprint.cols}×{r.blueprint.rows})
            </option>
          ))}
        </select>
        <button
          type="button"
          data-testid="room-new-btn"
          onClick={onNewRoom}
          title="New Room"
          className="rounded border border-slate-700 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        {rooms.some((r) => r.id === activeRoomId) && (
          <button
            type="button"
            data-testid="room-delete-btn"
            onClick={() => void onDeleteRoom()}
            title="Delete Saved Room"
            className="rounded border border-rose-900/60 bg-rose-950/50 p-1.5 text-rose-300 hover:bg-rose-900/60"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-[11px] font-medium text-slate-400">Room Name &amp; Slug</span>
        <input
          type="text"
          data-testid="room-name-input"
          value={blueprint.displayName}
          onChange={(e) => onChangeDisplayName(e.target.value)}
          className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
        />
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-[11px] font-medium text-slate-400">Room Prompt</span>
        <textarea
          data-testid="room-prompt-input"
          rows={3}
          value={blueprint.prompt}
          onChange={(e) => onChangePrompt(e.target.value)}
          className="resize-none rounded border border-slate-700 bg-slate-950 p-2 text-xs text-slate-100"
          placeholder="Dungeon boss arena with stone pillars, raised side platforms, and 3 goblin scouts"
        />
      </label>

      <div className="flex flex-wrap gap-1">
        {ROOM_STARTER_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            data-testid={`room-preset-${preset.id}`}
            onClick={() => onSelectPreset(preset)}
            className="rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[10px] text-slate-300 hover:border-indigo-500/60 hover:text-white"
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <ScrubInput
          label="Cols"
          testId="room-cols-scrub"
          value={blueprint.cols}
          min={12}
          max={64}
          step={1}
          onChange={(nextCols) => onResizeDimensions(Math.round(nextCols), blueprint.rows)}
        />
        <ScrubInput
          label="Rows"
          testId="room-rows-scrub"
          value={blueprint.rows}
          min={8}
          max={32}
          step={1}
          onChange={(nextRows) => onResizeDimensions(blueprint.cols, Math.round(nextRows))}
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-slate-400">Tile Size</span>
          <select
            data-testid="room-tilesize-select"
            value={blueprint.tileSizePx}
            onChange={(e) => onChangeTileSize(Number(e.target.value) || 32)}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          >
            <option value={16}>16 px</option>
            <option value={32}>32 px</option>
            <option value={64}>64 px</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-slate-400">Provider</span>
          <select
            data-testid="room-provider-select"
            value={
              selectedProviderId === AUTO_ROUTE_PROVIDER_ID
                ? AUTO_ROUTE_PROVIDER_ID
                : (activeProvider?.id ?? OFFLINE_MOCK_PROVIDER_ID)
            }
            onChange={(e) => onSelectProviderId(e.target.value)}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          >
            <option value={AUTO_ROUTE_PROVIDER_ID}>Auto-Route (Task Routing Table)</option>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.displayName}
              </option>
            ))}
          </select>
        </label>
      </div>

      <button
        type="button"
        data-testid="room-generate-btn"
        disabled={isGenerating}
        onClick={() => void onGenerateRoom()}
        className="flex items-center justify-center gap-1.5 rounded bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
      >
        <Sparkles className="h-3.5 w-3.5" />
        {isGenerating ? 'Planning Room...' : 'Generate Room (AI)'}
      </button>

      {errorMessage && (
        <div
          data-testid="room-error-banner"
          className="rounded border border-rose-700/70 bg-rose-950/70 p-2 text-[11px] text-rose-200"
        >
          {errorMessage}
        </div>
      )}

      <hr className="border-slate-800" />
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
        Godot Asset Bindings
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-slate-400">M20 TileSet</span>
          <select
            data-testid="room-tileset-select"
            value={tileSetNodeId ?? ''}
            onChange={(e) => onChangeTileSetNodeId(e.target.value || null)}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          >
            <option value="">Unbound (Default)</option>
            {tileSetNodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.generationMeta.promptDelta.slice(0, 24) || n.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-slate-400">Auto-Tile Mode</span>
          <select
            data-testid="room-tileset-mode-select"
            value={tileSetMode}
            onChange={(e) => onChangeTileSetMode(e.target.value as RoomTileSetMode)}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          >
            <option value="blob47">Blob-47 (8×6)</option>
            <option value="wang16">Wang-16 (4×4)</option>
          </select>
        </label>
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-[11px] text-slate-400">M23 Parallax Backdrop</span>
        <select
          data-testid="room-parallax-select"
          value={parallaxNodeId ?? ''}
          onChange={(e) => onChangeParallaxNodeId(e.target.value || null)}
          className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
        >
          <option value="">None (Solid Backdrop)</option>
          {parallaxNodes.map((n) => (
            <option key={n.id} value={n.id}>
              {n.generationMeta.promptDelta.slice(0, 28) || n.id.slice(0, 8)}
            </option>
          ))}
        </select>
      </label>

      <div className="grid grid-cols-3 gap-2">
        <label className="col-span-2 flex flex-col gap-1">
          <span className="text-[11px] text-slate-400">M25 Entity Brush</span>
          <select
            data-testid="room-entity-brush-select"
            value={entityBrushSlug}
            onChange={(e) => onChangeEntityBrushSlug(e.target.value)}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          >
            {entitySlugs.map((slug) => (
              <option key={slug} value={slug}>
                {slug}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-slate-400">Facing</span>
          <select
            data-testid="room-entity-facing-select"
            value={entityFacing}
            onChange={(e) => onChangeEntityFacing(e.target.value as 'left' | 'right')}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          >
            <option value="left">Left</option>
            <option value="right">Right</option>
          </select>
        </label>
      </div>
    </aside>
  );
}

export interface RoomEditorToolbarProps {
  readonly tool: RoomToolMode;
  readonly showGrid: boolean;
  readonly zoomScale: number;
  readonly onSelectTool: (tool: RoomToolMode) => void;
  readonly onToggleGrid: (show: boolean) => void;
  readonly onChangeZoomScale: (scale: number) => void;
}

export function RoomEditorToolbar({
  tool,
  showGrid,
  zoomScale,
  onSelectTool,
  onToggleGrid,
  onChangeZoomScale,
}: RoomEditorToolbarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/60 px-3 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: 'solid', label: 'Paint Solid (1)', icon: Square, testId: 'room-tool-solid' },
            {
              id: 'platform',
              label: 'Paint Platform (2)',
              icon: Minus,
              testId: 'room-tool-platform',
            },
            { id: 'erase', label: 'Erase (0)', icon: Eraser, testId: 'room-tool-erase' },
            {
              id: 'entity',
              label: 'Place Entity',
              icon: UserPlus,
              testId: 'room-tool-entity',
            },
            {
              id: 'spawn',
              label: 'Move PlayerSpawn',
              icon: MapPin,
              testId: 'room-tool-spawn',
            },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tool === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={item.testId}
              onClick={() => onSelectTool(item.id)}
              className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition ${
                active
                  ? 'bg-indigo-600 text-white'
                  : 'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Icon className="h-3 w-3" />
              {item.label}
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-3 text-xs">
        <label className="flex items-center gap-1.5 text-[11px] text-slate-300">
          <input
            type="checkbox"
            checked={showGrid}
            onChange={(e) => onToggleGrid(e.target.checked)}
          />
          <Grid className="h-3.5 w-3.5 text-slate-400" />
          Grid
        </label>
        <div className="w-28">
          <ScrubInput
            label="Zoom"
            value={Math.round(zoomScale * 100)}
            min={50}
            max={200}
            step={10}
            unit="%"
            onChange={(v) => onChangeZoomScale(v / 100)}
          />
        </div>
      </div>
    </div>
  );
}

export interface RoomCanvasStageProps {
  readonly blueprint: RoomLayoutBlueprint;
  readonly zoomScale: number;
  readonly cellDrawPx: number;
  readonly artMode: 'pixel-art' | 'hd-2d';
  readonly canvasRef: MutableRefObject<HTMLCanvasElement | null>;
  readonly activeRoomRun: BotRoomRun | null | undefined;
  readonly heatmapCells: readonly BotHeatmapCell[];
  readonly cellStats: { readonly solid: number; readonly platform: number };
  readonly onPointerDown: (e: ReactPointerEvent<HTMLCanvasElement>) => void;
  readonly onPointerMove: (e: ReactPointerEvent<HTMLCanvasElement>) => void;
  readonly onPointerUp: (e: ReactPointerEvent<HTMLCanvasElement>) => void;
}

export function RoomCanvasStage({
  blueprint,
  zoomScale,
  cellDrawPx,
  artMode,
  canvasRef,
  activeRoomRun,
  heatmapCells,
  cellStats,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: RoomCanvasStageProps) {
  return (
    <>
      <div className="flex flex-1 items-center justify-center overflow-auto p-4">
        <div
          className="relative inline-block"
          style={{
            width: `${Math.round(blueprint.cols * cellDrawPx * zoomScale)}px`,
            height: `${Math.round(blueprint.rows * cellDrawPx * zoomScale)}px`,
          }}
        >
          <canvas
            ref={canvasRef}
            data-testid="room-editor-canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            style={{
              width: `${Math.round(blueprint.cols * cellDrawPx * zoomScale)}px`,
              height: `${Math.round(blueprint.rows * cellDrawPx * zoomScale)}px`,
              imageRendering: artMode === 'pixel-art' ? 'pixelated' : 'auto',
            }}
            className="cursor-crosshair rounded border border-slate-700 shadow-xl"
          />
          {activeRoomRun && heatmapCells.length > 0 && (
            <div
              data-testid="room-heatmap-overlay"
              className="pointer-events-none absolute inset-0"
            >
              {heatmapCells.map((cell) => {
                const cellPx = cellDrawPx * zoomScale;
                const toneClass =
                  cell.stuckCount > 0
                    ? 'border border-rose-300/90 bg-rose-500/45'
                    : cell.deaths > 0
                      ? 'border border-amber-300/80 bg-amber-500/40'
                      : 'bg-cyan-400/20';
                return (
                  <div
                    key={`${cell.cellX},${cell.cellY}`}
                    data-testid="room-heatmap-cell"
                    data-cell-x={cell.cellX}
                    data-cell-y={cell.cellY}
                    data-stuck={cell.stuckCount}
                    data-deaths={cell.deaths}
                    title={`Cell (${cell.cellX}, ${cell.cellY}) · visits=${cell.visits} deaths=${cell.deaths} stuck=${cell.stuckCount}`}
                    className={`absolute ${toneClass}`}
                    style={{
                      left: `${Math.round(cell.cellX * cellPx)}px`,
                      top: `${Math.round(cell.cellY * cellPx)}px`,
                      width: `${Math.round(cellPx)}px`,
                      height: `${Math.round(cellPx)}px`,
                    }}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div
        data-testid="room-stats-bar"
        className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/70 px-3 py-1.5 text-[11px] text-slate-300"
      >
        <span>
          {blueprint.cols}×{blueprint.rows} ({blueprint.tileSizePx}px) • {cellStats.solid} solid •{' '}
          {cellStats.platform} platform • {blueprint.entities.length} entities
        </span>
        <span>
          PlayerSpawn: ({blueprint.playerSpawn.cellX}, {blueprint.playerSpawn.cellY}) • Path:
          levels/{sanitizeRoomSlug(blueprint.slug)}.tscn
        </span>
      </div>
    </>
  );
}

export interface RoomExportAsideProps {
  readonly tscnContent: string;
  readonly copiedTscn: boolean;
  readonly onCopyTscn: () => void;
  readonly statusNotice: string | null;
  readonly syncNotice: string | null;
  readonly heatmapInputRef: MutableRefObject<HTMLInputElement | null>;
  readonly activeRoomRun: BotRoomRun | null | undefined;
  readonly heatmapFixStatus: string | null;
  readonly isSyncing: boolean;
  readonly syncFolderName?: string;
  readonly onImportPlaytestReportFile: (e: ChangeEvent<HTMLInputElement>) => void;
  readonly onFixHeatmapGap: () => Promise<void>;
  readonly onSaveRoom: () => Promise<unknown>;
  readonly onSyncRoomToGodot: () => Promise<void>;
  readonly onDownloadBundleZip: () => void;
}

export function RoomExportAside({
  tscnContent,
  copiedTscn,
  onCopyTscn,
  statusNotice,
  syncNotice,
  heatmapInputRef,
  activeRoomRun,
  heatmapFixStatus,
  isSyncing,
  syncFolderName,
  onImportPlaytestReportFile,
  onFixHeatmapGap,
  onSaveRoom,
  onSyncRoomToGodot,
  onDownloadBundleZip,
}: RoomExportAsideProps) {
  return (
    <aside className="flex w-80 shrink-0 flex-col gap-2.5 border-l border-slate-800 bg-slate-900/70 p-3 text-xs">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-300">
          Godot 4.3+ Scene (.tscn)
        </span>
        <button
          type="button"
          onClick={onCopyTscn}
          className="flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700"
        >
          <Copy className="h-3 w-3" />
          {copiedTscn ? 'Copied' : 'Copy'}
        </button>
      </div>

      <pre
        data-testid="room-tscn-preview"
        className="min-h-0 flex-1 overflow-auto rounded border border-slate-800 bg-slate-950 p-2 font-mono text-[10px] leading-relaxed text-emerald-300"
      >
        {tscnContent}
      </pre>

      {statusNotice && (
        <div
          data-testid="room-status-notice"
          className="rounded border border-emerald-700/60 bg-emerald-950/60 p-2 text-[11px] text-emerald-200"
        >
          {statusNotice}
        </div>
      )}

      {syncNotice && (
        <div
          data-testid="room-sync-status"
          className="rounded border border-cyan-700/60 bg-cyan-950/60 p-2 text-[11px] text-cyan-200"
        >
          {syncNotice}
        </div>
      )}

      <input
        ref={heatmapInputRef}
        type="file"
        accept=".json,application/json"
        data-testid="room-import-playtest-input"
        onChange={onImportPlaytestReportFile}
        className="hidden"
      />

      <div className="flex flex-col gap-1.5 rounded border border-slate-700/80 bg-slate-900/70 p-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-200">Bot Playtest Heatmap</span>
          <button
            type="button"
            data-testid="room-import-playtest-btn"
            onClick={() => heatmapInputRef.current?.click()}
            className="inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800 px-2 py-1 text-[10px] font-semibold text-slate-200 hover:bg-slate-700"
          >
            <Upload className="h-3 w-3" />
            Import Playtest Report
          </button>
        </div>
        {activeRoomRun && (activeRoomRun.unbeatable || activeRoomRun.stuckCoords.length > 0) && (
          <div
            data-testid="room-heatmap-banner"
            className="flex flex-col gap-1.5 rounded border border-rose-500/60 bg-rose-950/60 p-2 text-[11px] text-rose-200"
          >
            <div className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
              <div>
                <div className="font-semibold">
                  Unbeatable gap detected in {activeRoomRun.roomSlug}
                </div>
                <div className="text-[10px] text-rose-300/90">
                  {activeRoomRun.stuckCoords[0]
                    ? `Bot stalled at (${activeRoomRun.stuckCoords[0].cellX}, ${activeRoomRun.stuckCoords[0].cellY}): ${activeRoomRun.stuckCoords[0].reason}`
                    : `Bot failed after ${activeRoomRun.deaths} death(s).`}
                </div>
              </div>
            </div>
            <button
              type="button"
              data-testid="room-heatmap-fix-btn"
              onClick={() => void onFixHeatmapGap()}
              className="inline-flex items-center justify-center gap-1 rounded bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
            >
              <Wrench className="h-3 w-3" />
              Fix Bridge / Gap
            </button>
          </div>
        )}
        {heatmapFixStatus && (
          <div
            data-testid="room-heatmap-fix-status"
            className="rounded border border-emerald-500/50 bg-emerald-950/60 p-2 text-[11px] text-emerald-200"
          >
            {heatmapFixStatus}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <button
          type="button"
          data-testid="room-save-btn"
          onClick={() => void onSaveRoom()}
          className="flex items-center justify-center gap-1.5 rounded border border-indigo-500/60 bg-indigo-950/70 px-3 py-1.5 text-xs font-semibold text-indigo-200 hover:bg-indigo-900/70"
        >
          <Save className="h-3.5 w-3.5" />
          Save Room to Project
        </button>

        <button
          type="button"
          data-testid="room-sync-godot-btn"
          disabled={isSyncing}
          onClick={() => void onSyncRoomToGodot()}
          className="flex items-center justify-center gap-1.5 rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          <FolderSync className="h-3.5 w-3.5" />
          {isSyncing
            ? 'Syncing...'
            : syncFolderName
              ? `Sync Room to Godot (${syncFolderName})`
              : 'Sync Room to Godot (res://)'}
        </button>

        <button
          type="button"
          data-testid="room-export-zip-btn"
          onClick={onDownloadBundleZip}
          className="flex items-center justify-center gap-1.5 rounded border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-700"
        >
          <Download className="h-3.5 w-3.5" />
          Download Level Bundle (.zip)
        </button>
      </div>
    </aside>
  );
}
