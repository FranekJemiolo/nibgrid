import type { CSSProperties, MutableRefObject, PointerEvent as ReactPointerEvent } from 'react';
import { slugifyAssetLabel } from '../../agent/contextResolver';
import type { Project, ProviderConfig, SpriteNode } from '../../domain/schemas';
import type { PixelBrushSize, PixelTool } from '../../processing/pixelEditorCore';
import type { RgbaBuffer } from '../../processing/types';
import type { InspectorTab } from '../../store/useAppStore';
import { BeforeAfterWipe } from '../primitives/BeforeAfterWipe';
import { CanvasHud } from '../primitives/CanvasHud';
import type { InspectorBackdrop } from './postProcessHelpers';
import { PipBiomePreview } from './PipBiomePreview';
import { PixelMicroEditorToolbar } from './PixelMicroEditorToolbar';

export interface PostProcessCleanupStageProps {
  readonly canvasWellRef: MutableRefObject<HTMLElement | null>;
  readonly rawCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  readonly processedCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  readonly maskOverlayCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  readonly backdropClass: string;
  readonly backdropStyle: CSSProperties | undefined;
  readonly activePixelTool: PixelTool | null;
  readonly mirrorX: boolean;
  readonly brushSize: PixelBrushSize;
  readonly undoState: { readonly canUndo: boolean; readonly canRedo: boolean };
  readonly activeProject: Project;
  readonly activeColorHex: string;
  readonly freeColorUnlocked: boolean;
  readonly maskedPixelCount: number;
  readonly inpaintPrompt: string;
  readonly inpaintProviders: readonly ProviderConfig[];
  readonly inpaintProviderId: string;
  readonly inpaintSnapPalette: boolean;
  readonly inpaintBusy: boolean;
  readonly inpaintStatus: string | null;
  readonly inpaintError: string | null;
  readonly targetNode: SpriteNode;
  readonly wipeEnabled: boolean;
  readonly splitPercent: number;
  readonly stageW: number;
  readonly stageH: number;
  readonly pivotPlaceMode: boolean;
  readonly inspectorImageRendering: 'pixelated' | 'auto';
  readonly processedReady: boolean;
  readonly hoverTexel: { readonly x: number; readonly y: number } | null;
  readonly processedSize: { readonly width: number; readonly height: number };
  readonly showPixelGrid: boolean;
  readonly zoomPercent: number;
  readonly pivotPx: { readonly x: number; readonly y: number };
  readonly activeSpriteBuffer: RgbaBuffer | null;
  readonly backdrop: InspectorBackdrop;
  readonly onSelectPixelTool: (tool: PixelTool | null) => void;
  readonly onToggleMirrorX: () => void;
  readonly onChangeBrushSize: (size: PixelBrushSize) => void;
  readonly onPixelUndo: () => void;
  readonly onPixelRedo: () => void;
  readonly onSelectColorHex: (hex: string) => void;
  readonly onToggleFreeColor: () => void;
  readonly onChangeInpaintPrompt: (prompt: string) => void;
  readonly onChangeInpaintProviderId: (id: string) => void;
  readonly onToggleSnapToPalette: () => void;
  readonly onClearInpaintMask: () => void;
  readonly onRunRegionInpaint: () => Promise<void>;
  readonly onClearHoverTexel: () => void;
  readonly onChangeSplitPercent: (pct: number) => void;
  readonly onToggleWipe: () => void;
  readonly onCanvasSurfacePointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onCanvasSurfacePointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onCanvasSurfacePointerUp: (e: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onOpenSandbox: (tab: InspectorTab) => void;
  readonly onZoomChange: (pct: number) => void;
  readonly onFitZoom: () => void;
  readonly onTogglePixelGrid: () => void;
  readonly onBackdropChange: (backdrop: InspectorBackdrop) => void;
}

export function PostProcessCleanupStage({
  canvasWellRef,
  rawCanvasRef,
  processedCanvasRef,
  maskOverlayCanvasRef,
  backdropClass,
  backdropStyle,
  activePixelTool,
  mirrorX,
  brushSize,
  undoState,
  activeProject,
  activeColorHex,
  freeColorUnlocked,
  maskedPixelCount,
  inpaintPrompt,
  inpaintProviders,
  inpaintProviderId,
  inpaintSnapPalette,
  inpaintBusy,
  inpaintStatus,
  inpaintError,
  targetNode,
  wipeEnabled,
  splitPercent,
  stageW,
  stageH,
  pivotPlaceMode,
  inspectorImageRendering,
  processedReady,
  hoverTexel,
  processedSize,
  showPixelGrid,
  zoomPercent,
  pivotPx,
  activeSpriteBuffer,
  backdrop,
  onSelectPixelTool,
  onToggleMirrorX,
  onChangeBrushSize,
  onPixelUndo,
  onPixelRedo,
  onSelectColorHex,
  onToggleFreeColor,
  onChangeInpaintPrompt,
  onChangeInpaintProviderId,
  onToggleSnapToPalette,
  onClearInpaintMask,
  onRunRegionInpaint,
  onClearHoverTexel,
  onChangeSplitPercent,
  onToggleWipe,
  onCanvasSurfacePointerDown,
  onCanvasSurfacePointerMove,
  onCanvasSurfacePointerUp,
  onOpenSandbox,
  onZoomChange,
  onFitZoom,
  onTogglePixelGrid,
  onBackdropChange,
}: PostProcessCleanupStageProps) {
  return (
    <section
      ref={canvasWellRef}
      data-testid="inspector-canvas-well"
      className={`relative flex min-w-0 flex-1 flex-col overflow-hidden ${backdropClass}`}
      style={backdropStyle}
    >
      <PixelMicroEditorToolbar
        activeTool={activePixelTool}
        onSelectTool={onSelectPixelTool}
        mirrorX={mirrorX}
        onToggleMirrorX={onToggleMirrorX}
        brushSize={brushSize}
        onChangeBrushSize={onChangeBrushSize}
        canUndo={undoState.canUndo}
        canRedo={undoState.canRedo}
        onUndo={onPixelUndo}
        onRedo={onPixelRedo}
        paletteHex={activeProject.artBible.palette}
        activeColorHex={activeColorHex}
        onSelectColorHex={onSelectColorHex}
        freeColorUnlocked={freeColorUnlocked}
        onToggleFreeColor={onToggleFreeColor}
        maskedPixelCount={maskedPixelCount}
        inpaintPrompt={inpaintPrompt}
        onChangeInpaintPrompt={onChangeInpaintPrompt}
        inpaintProviders={inpaintProviders}
        inpaintProviderId={inpaintProviderId}
        onChangeInpaintProviderId={onChangeInpaintProviderId}
        snapToPalette={inpaintSnapPalette}
        onToggleSnapToPalette={onToggleSnapToPalette}
        onClearMask={onClearInpaintMask}
        onRunInpaint={() => void onRunRegionInpaint()}
        inpaintBusy={inpaintBusy}
        inpaintStatus={inpaintStatus}
        inpaintError={inpaintError}
      />

      <div
        tabIndex={0}
        data-testid="inspector-canvas-stage"
        data-inline-agent-target="sprite"
        data-inline-agent-id={targetNode.id}
        data-inline-agent-slug={slugifyAssetLabel(
          targetNode.generationMeta.promptDelta ||
            `${targetNode.kind}_${targetNode.generationMeta.seed}`,
        )}
        className="flex flex-1 items-center justify-center overflow-auto p-6 pt-14 pb-28 focus:outline-none focus:ring-1 focus:ring-amber-500/40"
        onPointerLeave={onClearHoverTexel}
      >
        <BeforeAfterWipe
          enabled={wipeEnabled && activePixelTool === null}
          percent={splitPercent}
          onChangePercent={onChangeSplitPercent}
          onToggleEnabled={onToggleWipe}
          enableBackslashShortcut
          beforeLabel="Raw"
          afterLabel="Processed"
          widthPx={stageW}
          heightPx={stageH}
          disabledDrag={pivotPlaceMode || activePixelTool !== null}
          onSurfacePointerDown={onCanvasSurfacePointerDown}
          onSurfacePointerMove={onCanvasSurfacePointerMove}
          onSurfacePointerUp={onCanvasSurfacePointerUp}
          className="shadow-2xl ring-1 ring-slate-600/80"
          before={
            <canvas
              ref={rawCanvasRef}
              data-testid="raw-preview-canvas"
              className="h-full w-full"
              style={{ imageRendering: inspectorImageRendering }}
            />
          }
          after={
            <canvas
              ref={processedCanvasRef}
              data-testid="processed-preview-canvas"
              data-ready={String(processedReady)}
              className="h-full w-full"
              style={{ imageRendering: inspectorImageRendering }}
            />
          }
          overlay={
            <>
              <canvas
                ref={maskOverlayCanvasRef}
                data-testid="inpaint-mask-canvas"
                className="pointer-events-none absolute inset-0 h-full w-full"
                style={{ imageRendering: 'pixelated' }}
              />

              {mirrorX && activePixelTool !== null && (
                <div
                  data-testid="mirror-x-guide"
                  className="pointer-events-none absolute top-0 bottom-0 left-1/2 w-px -translate-x-1/2 border-l border-dashed border-cyan-400/75"
                />
              )}

              {hoverTexel && activePixelTool !== null && (
                <>
                  <div
                    data-testid="pixel-hover-reticle"
                    className="pointer-events-none absolute border border-[#F5B82E] shadow-[0_0_2px_#000]"
                    style={{
                      left: `${(Math.max(0, hoverTexel.x - Math.floor(brushSize / 2)) / Math.max(1, processedSize.width)) * 100}%`,
                      top: `${(Math.max(0, hoverTexel.y - Math.floor(brushSize / 2)) / Math.max(1, processedSize.height)) * 100}%`,
                      width: `${(brushSize / Math.max(1, processedSize.width)) * 100}%`,
                      height: `${(brushSize / Math.max(1, processedSize.height)) * 100}%`,
                    }}
                  />
                  {mirrorX && (
                    <div
                      className="pointer-events-none absolute border border-cyan-300/85 shadow-[0_0_2px_#000]"
                      style={{
                        left: `${(Math.max(0, processedSize.width - 1 - hoverTexel.x - Math.floor(brushSize / 2)) / Math.max(1, processedSize.width)) * 100}%`,
                        top: `${(Math.max(0, hoverTexel.y - Math.floor(brushSize / 2)) / Math.max(1, processedSize.height)) * 100}%`,
                        width: `${(brushSize / Math.max(1, processedSize.width)) * 100}%`,
                        height: `${(brushSize / Math.max(1, processedSize.height)) * 100}%`,
                      }}
                    />
                  )}
                </>
              )}

              {showPixelGrid && zoomPercent >= 200 && (
                <div
                  className="pointer-events-none absolute inset-0"
                  style={{
                    backgroundSize: `${stageW / Math.max(1, processedSize.width)}px ${stageH / Math.max(1, processedSize.height)}px`,
                    backgroundImage:
                      'linear-gradient(to right, rgba(228, 228, 231, 0.14) 1px, transparent 1px), linear-gradient(to bottom, rgba(228, 228, 231, 0.14) 1px, transparent 1px)',
                  }}
                />
              )}

              <div
                data-testid="pivot-crosshair"
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                style={{
                  left: `${(pivotPx.x / Math.max(1, processedSize.width)) * 100}%`,
                  top: `${(pivotPx.y / Math.max(1, processedSize.height)) * 100}%`,
                }}
              >
                <div className="relative h-5 w-5">
                  <span className="absolute top-1/2 right-0 left-0 h-0.5 -translate-y-1/2 bg-amber-400 shadow-[0_0_4px_#000]" />
                  <span className="absolute top-0 bottom-0 left-1/2 w-0.5 -translate-x-1/2 bg-amber-400 shadow-[0_0_4px_#000]" />
                  <span className="absolute top-1/2 left-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-slate-950 bg-amber-300" />
                </div>
              </div>
            </>
          }
        />
      </div>

      <PipBiomePreview
        sprite={activeSpriteBuffer}
        pixelArt={activeProject.artBible.artMode === 'pixel-art'}
        onOpenSandbox={() => onOpenSandbox('sandbox')}
      />

      <CanvasHud
        zoomPercent={zoomPercent}
        onZoomChange={onZoomChange}
        onFitZoom={onFitZoom}
        showPixelGrid={showPixelGrid}
        onTogglePixelGrid={onTogglePixelGrid}
        wipeEnabled={wipeEnabled}
        onToggleWipe={onToggleWipe}
        backdrop={backdrop}
        onBackdropChange={onBackdropChange}
      />
    </section>
  );
}
