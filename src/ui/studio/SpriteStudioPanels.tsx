import type { ChangeEvent, MutableRefObject, PointerEvent as ReactPointerEvent } from 'react';
import {
  AlertTriangle,
  Eraser,
  Eye,
  EyeOff,
  Grid3X3,
  Hand,
  Paintbrush,
  Pencil,
  Redo2,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { Project } from '../../domain/schemas';
import type { SpriteNode } from '../../domain/schemas';
import type { StudioTool, ViewportBackdrop } from './spriteStudioCanvasHelpers';

export interface StudioTopBarProps {
  readonly project: Project;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly statusMessage: string | null;
  readonly activeViewportNode: SpriteNode | null;
  readonly autoAssembling: boolean;
  readonly onAutoAssemble: () => Promise<void>;
  readonly onOpenPostProcess: (nodeId: string) => void;
  readonly onOpenBible: () => void;
}

export function StudioTopBar({
  project,
  targetWidth,
  targetHeight,
  statusMessage,
  activeViewportNode,
  autoAssembling,
  onAutoAssemble,
  onOpenPostProcess,
  onOpenBible,
}: StudioTopBarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/70 px-4 py-2.5">
      <div className="flex items-center gap-3">
        <span className="text-sm font-semibold text-slate-100">{project.name}</span>
        <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-xs text-slate-300">
          {targetWidth}×{targetHeight}
        </span>
        <span className="rounded border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-xs text-indigo-300">
          {project.artBible.projection} · {project.artBible.artMode}
        </span>
      </div>

      <div className="flex items-center gap-3">
        {statusMessage && (
          <span data-testid="studio-status" className="text-xs text-emerald-300">
            {statusMessage}
          </span>
        )}
        {activeViewportNode && (
          <>
            <button
              type="button"
              data-testid="auto-assemble-entity-btn"
              disabled={autoAssembling}
              onClick={() => void onAutoAssemble()}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/45 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
              title="Run zero-touch pipeline: Cutout, Palette, Normal/Emission, Collider, Sockets, Shader, SFX & Entity .tscn"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {autoAssembling ? 'Assembling...' : 'Auto-Assemble Entity'}
            </button>
            <button
              type="button"
              data-testid="open-postprocess-btn"
              onClick={() => onOpenPostProcess(activeViewportNode.id)}
              className="rounded-md bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-500"
            >
              Post-Process &amp; Export
            </button>
          </>
        )}
        <button
          type="button"
          onClick={onOpenBible}
          className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700"
        >
          Edit Art Bible
        </button>
      </div>
    </div>
  );
}

export interface StudioErrorBannerProps {
  readonly providerError: { readonly message: string; readonly remediation?: string } | null;
  readonly onDismiss: () => void;
}

export function StudioErrorBanner({ providerError, onDismiss }: StudioErrorBannerProps) {
  if (!providerError) return null;
  return (
    <div
      data-testid="studio-error-banner"
      role="alert"
      className="flex items-start justify-between gap-3 border-b border-rose-500/40 bg-rose-950/70 px-4 py-2.5 text-xs text-rose-100"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
        <div>
          <p className="font-semibold text-rose-200">{providerError.message}</p>
          {providerError.remediation && (
            <p className="mt-0.5 font-mono text-[11px] text-rose-300">
              {providerError.remediation}
            </p>
          )}
        </div>
      </div>
      <button
        type="button"
        data-testid="dismiss-error-banner-btn"
        onClick={onDismiss}
        className="rounded p-1 text-rose-300 hover:bg-rose-900/60 hover:text-white"
        aria-label="Dismiss provider error"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export interface SpriteStudioLeftToolsPaneProps {
  readonly isNormalized: boolean;
  readonly isNormalizing: boolean;
  readonly tool: StudioTool;
  readonly brushSize: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly maskPixelCount: number;
  readonly showMask: boolean;
  readonly onUploadSketch: (e: ChangeEvent<HTMLInputElement>) => Promise<void>;
  readonly onToggleNormalize: () => Promise<void>;
  readonly onSelectTool: (tool: StudioTool) => void;
  readonly onChangeBrushSize: (size: number) => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onClearSketch: () => Promise<void>;
  readonly onToggleMaskVisibility: () => void;
  readonly onClearMask: () => void;
}

export function SpriteStudioLeftToolsPane({
  isNormalized,
  isNormalizing,
  tool,
  brushSize,
  canUndo,
  canRedo,
  maskPixelCount,
  showMask,
  onUploadSketch,
  onToggleNormalize,
  onSelectTool,
  onChangeBrushSize,
  onUndo,
  onRedo,
  onClearSketch,
  onToggleMaskVisibility,
  onClearMask,
}: SpriteStudioLeftToolsPaneProps) {
  return (
    <aside
      data-testid="studio-left-pane"
      className="space-y-5 border-b border-slate-800 bg-slate-900/50 p-4 lg:border-r lg:border-b-0"
    >
      <div className="space-y-2">
        <h3 className="text-xs font-semibold tracking-wider text-slate-400 uppercase">
          Sketch Ingestion
        </h3>
        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-slate-700 bg-slate-950/70 px-3 py-2.5 text-xs font-medium text-slate-200 hover:border-indigo-500 hover:text-white">
          <Upload className="h-3.5 w-3.5 text-indigo-400" />
          Upload Sketch PNG/JPG
          <input
            type="file"
            data-testid="sketch-upload-input"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => void onUploadSketch(e)}
            className="hidden"
          />
        </label>

        <button
          type="button"
          role="switch"
          aria-checked={isNormalized}
          data-testid="normalize-sketch-btn"
          disabled={isNormalizing}
          onClick={() => void onToggleNormalize()}
          className={`flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
            isNormalized
              ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200'
              : 'border-indigo-500/40 bg-indigo-600/20 text-indigo-200 hover:bg-indigo-600/30'
          } disabled:opacity-50`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          {isNormalizing
            ? 'Normalizing in Worker...'
            : isNormalized
              ? 'Normalized (Extract Lines & Center: ON)'
              : 'Extract Lines & Center'}
        </button>
      </div>

      <div className="space-y-2 border-t border-slate-800 pt-4">
        <h3 className="text-xs font-semibold tracking-wider text-slate-400 uppercase">
          Drawing &amp; Mask Tools
        </h3>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            data-testid="tool-sketch-pen"
            aria-pressed={tool === 'sketch-pen'}
            onClick={() => onSelectTool('sketch-pen')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium ${
              tool === 'sketch-pen'
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Pencil className="h-3.5 w-3.5" />
            Sketch Pen
          </button>
          <button
            type="button"
            data-testid="tool-sketch-eraser"
            aria-pressed={tool === 'sketch-eraser'}
            onClick={() => onSelectTool('sketch-eraser')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium ${
              tool === 'sketch-eraser'
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Eraser className="h-3.5 w-3.5" />
            Eraser
          </button>
          <button
            type="button"
            data-testid="mode-inpaint-mask"
            aria-pressed={tool === 'mask-brush'}
            onClick={() => onSelectTool('mask-brush')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium ${
              tool === 'mask-brush'
                ? 'bg-rose-600 text-white'
                : 'border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Paintbrush className="h-3.5 w-3.5" />
            Inpaint Mask
          </button>
          <button
            type="button"
            data-testid="tool-mask-eraser"
            aria-pressed={tool === 'mask-eraser'}
            onClick={() => onSelectTool('mask-eraser')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium ${
              tool === 'mask-eraser'
                ? 'bg-rose-600 text-white'
                : 'border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Eraser className="h-3.5 w-3.5" />
            Mask Erase
          </button>
        </div>

        <button
          type="button"
          data-testid="tool-pan"
          aria-pressed={tool === 'pan'}
          onClick={() => onSelectTool('pan')}
          className={`flex w-full items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium ${
            tool === 'pan'
              ? 'bg-sky-600 text-white'
              : 'border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
          }`}
        >
          <Hand className="h-3.5 w-3.5" />
          Pan Viewport (or Shift+Drag)
        </button>

        <label className="block space-y-1 pt-1 text-xs">
          <div className="flex justify-between text-slate-300">
            <span>Brush Size</span>
            <span className="font-mono">{brushSize}px</span>
          </div>
          <input
            type="range"
            data-testid="brush-size-slider"
            min={1}
            max={32}
            value={brushSize}
            onChange={(e) => onChangeBrushSize(Number.parseInt(e.target.value, 10))}
            className="w-full accent-indigo-500"
          />
        </label>

        <div className="flex gap-1.5 pt-1">
          <button
            type="button"
            data-testid="sketch-undo-btn"
            disabled={!canUndo}
            onClick={onUndo}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
          >
            <Undo2 className="h-3.5 w-3.5" />
            Undo
          </button>
          <button
            type="button"
            data-testid="sketch-redo-btn"
            disabled={!canRedo}
            onClick={onRedo}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
          >
            <Redo2 className="h-3.5 w-3.5" />
            Redo
          </button>
          <button
            type="button"
            data-testid="sketch-clear-btn"
            onClick={() => void onClearSketch()}
            className="inline-flex items-center justify-center rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            title="Clear Sketch"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="space-y-2 border-t border-slate-800 pt-4">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold tracking-wider text-slate-400 uppercase">
            Mask Layer
          </h3>
          <span data-testid="mask-pixel-count" className="font-mono text-[11px] text-rose-300">
            {maskPixelCount} px
          </span>
        </div>
        <div className="flex gap-1.5">
          <button
            type="button"
            data-testid="toggle-mask-visibility"
            aria-pressed={showMask}
            onClick={onToggleMaskVisibility}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
          >
            {showMask ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            {showMask ? 'Mask Visible' : 'Mask Hidden'}
          </button>
          <button
            type="button"
            data-testid="clear-mask-btn"
            onClick={onClearMask}
            className="rounded border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300 hover:bg-rose-500/20"
          >
            Clear Mask
          </button>
        </div>
      </div>

      <div
        data-testid="shortcuts-hint"
        className="space-y-1 border-t border-slate-800 pt-3 text-[11px] text-slate-500"
      >
        <p className="font-semibold tracking-wider text-slate-400 uppercase">Shortcuts</p>
        <p className="font-mono leading-relaxed">
          B Brush · E Eraser · M Mask · G Grid · Space Pan · Cmd/Ctrl+Z Undo
        </p>
      </div>
    </aside>
  );
}

export interface SpriteStudioViewportPaneProps {
  readonly zoomPercent: number;
  readonly showPixelGrid: boolean;
  readonly backdrop: ViewportBackdrop;
  readonly backdropClass: string;
  readonly displayWidth: number;
  readonly displayHeight: number;
  readonly panOffset: { readonly x: number; readonly y: number };
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly showMask: boolean;
  readonly scale: number;
  readonly canvasImageRendering: 'pixelated' | 'auto';
  readonly stageRef: MutableRefObject<HTMLDivElement | null>;
  readonly sketchCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  readonly maskCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  readonly onZoomOut: () => void;
  readonly onZoomIn: () => void;
  readonly onResetView: () => void;
  readonly onToggleGrid: () => void;
  readonly onSelectBackdrop: (b: ViewportBackdrop) => void;
  readonly onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onPointerUp: () => void;
  readonly onPointerCancel: () => void;
}

export function SpriteStudioViewportPane({
  zoomPercent,
  showPixelGrid,
  backdrop,
  backdropClass,
  displayWidth,
  displayHeight,
  panOffset,
  targetWidth,
  targetHeight,
  showMask,
  scale,
  canvasImageRendering,
  stageRef,
  sketchCanvasRef,
  maskCanvasRef,
  onZoomOut,
  onZoomIn,
  onResetView,
  onToggleGrid,
  onSelectBackdrop,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
}: SpriteStudioViewportPaneProps) {
  return (
    <section
      data-testid="studio-viewport-pane"
      className="flex min-w-0 flex-col overflow-hidden bg-slate-950"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/40 px-4 py-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="zoom-out-btn"
            onClick={onZoomOut}
            className="rounded border border-slate-700 bg-slate-900 p-1.5 text-slate-200 hover:bg-slate-800"
            aria-label="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span
            data-testid="zoom-level-badge"
            className="min-w-14 text-center font-mono text-xs text-slate-200"
          >
            {zoomPercent}%
          </span>
          <button
            type="button"
            data-testid="zoom-in-btn"
            onClick={onZoomIn}
            className="rounded border border-slate-700 bg-slate-900 p-1.5 text-slate-200 hover:bg-slate-800"
            aria-label="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            data-testid="pan-reset-btn"
            onClick={onResetView}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-300 hover:bg-slate-800"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="toggle-pixel-grid"
            aria-pressed={showPixelGrid}
            onClick={onToggleGrid}
            className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs ${
              showPixelGrid
                ? 'border-indigo-500/50 bg-indigo-500/20 text-indigo-200'
                : 'border-slate-700 bg-slate-900 text-slate-300'
            }`}
          >
            <Grid3X3 className="h-3.5 w-3.5" />
            Grid
          </button>

          <div className="flex overflow-hidden rounded border border-slate-700 text-xs">
            <button
              type="button"
              data-testid="backdrop-checkerboard"
              onClick={() => onSelectBackdrop('checkerboard')}
              className={`px-2 py-1 ${
                backdrop === 'checkerboard'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              Checker
            </button>
            <button
              type="button"
              data-testid="backdrop-dark"
              onClick={() => onSelectBackdrop('dark')}
              className={`border-x border-slate-700 px-2 py-1 ${
                backdrop === 'dark'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              Dark
            </button>
            <button
              type="button"
              data-testid="backdrop-light"
              onClick={() => onSelectBackdrop('light')}
              className={`px-2 py-1 ${
                backdrop === 'light'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              Light
            </button>
          </div>
        </div>
      </div>

      <div
        data-testid="viewport-backdrop"
        data-backdrop={backdrop}
        className={`relative flex flex-1 items-center justify-center overflow-hidden p-8 select-none ${backdropClass}`}
      >
        <div
          ref={stageRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          className="relative cursor-crosshair shadow-2xl ring-1 ring-slate-600/70"
          style={{
            width: `${displayWidth}px`,
            height: `${displayHeight}px`,
            transform: `translate(${panOffset.x}px, ${panOffset.y}px)`,
            touchAction: 'none',
          }}
        >
          <canvas
            ref={sketchCanvasRef}
            data-testid="sketch-canvas"
            width={targetWidth}
            height={targetHeight}
            className="absolute inset-0 h-full w-full"
            style={{ imageRendering: canvasImageRendering }}
          />
          <canvas
            ref={maskCanvasRef}
            data-testid="mask-canvas"
            width={targetWidth}
            height={targetHeight}
            className={`pointer-events-none absolute inset-0 h-full w-full transition-opacity ${
              showMask ? 'opacity-100' : 'opacity-0'
            }`}
            style={{ imageRendering: canvasImageRendering }}
          />
          {showPixelGrid && zoomPercent >= 150 && (
            <div
              data-testid="pixel-grid-overlay"
              className="pointer-events-none absolute inset-0"
              style={{
                backgroundSize: `${scale}px ${scale}px`,
                backgroundImage:
                  'linear-gradient(to right, rgba(148, 163, 184, 0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, 0.18) 1px, transparent 1px)',
              }}
            />
          )}
        </div>
      </div>
    </section>
  );
}
