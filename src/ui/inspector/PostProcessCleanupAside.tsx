import type { Dispatch, ReactNode, SetStateAction } from 'react';
import {
  Crosshair,
  Download,
  Eraser,
  FileArchive,
  FolderOutput,
  Grid3X3,
  Palette,
  Sliders,
  Sparkles,
} from 'lucide-react';
import type {
  BackgroundRemovalMode,
  DemixelMode,
  ErosionConnectivity,
  Lighting,
  PostProcessConfig,
  Project,
  ResampleMode,
  SelOutMode,
} from '../../domain/schemas';
import type { DetectedGrid } from '../../processing/demixel';
import type { PixelTool } from '../../processing/pixelEditorCore';
import { ScrubInput } from '../primitives/ScrubInput';

export interface PostProcessExportBarProps {
  readonly fsaSupported: boolean;
  readonly exportNotice: string | null;
  readonly onDownloadPng: () => void;
  readonly onDownloadZip: () => void;
  readonly onExportLocalFolder: () => Promise<void>;
}

export function PostProcessExportBar({
  fsaSupported,
  exportNotice,
  onDownloadPng,
  onDownloadZip,
  onExportLocalFolder,
}: PostProcessExportBarProps) {
  return (
    <div
      data-testid="export-bar"
      className="space-y-2.5 rounded-lg border border-indigo-500/30 bg-indigo-950/20 p-3.5"
    >
      <h4 className="text-xs font-semibold tracking-wider text-indigo-200 uppercase">
        Export Bundle
      </h4>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          data-testid="download-png-btn"
          onClick={onDownloadPng}
          className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700"
        >
          <Download className="h-3.5 w-3.5" />
          Download PNG
        </button>
        <button
          type="button"
          data-testid="download-zip-btn"
          onClick={onDownloadZip}
          className="inline-flex items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-2.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
        >
          <FileArchive className="h-3.5 w-3.5" />
          Download ZIP
        </button>
      </div>

      <button
        type="button"
        data-testid="export-folder-btn"
        disabled={!fsaSupported}
        onClick={() => void onExportLocalFolder()}
        className="flex w-full items-center justify-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <FolderOutput className="h-3.5 w-3.5" />
        {fsaSupported ? 'Export to Local Folder' : 'Export to Local Folder (Chrome/Edge Only)'}
      </button>

      {exportNotice && (
        <p data-testid="export-notice" className="text-[11px] text-emerald-300">
          {exportNotice}
        </p>
      )}
    </div>
  );
}

export interface PostProcessCleanupAsideProps {
  readonly activeProject: Project;
  readonly config: PostProcessConfig;
  readonly setConfig: Dispatch<SetStateAction<PostProcessConfig>>;
  readonly aiProgress: { readonly phase: string; readonly progress: number } | null;
  readonly foundryStats: {
    readonly detectedGrid?: DetectedGrid;
    readonly orphanStats?: { readonly removedIslands: number; readonly cleanedSpecks: number };
  };
  readonly processedSize: { readonly width: number; readonly height: number };
  readonly pivotPx: { readonly x: number; readonly y: number };
  readonly pivotPlaceMode: boolean;
  readonly setPivotPlaceMode: Dispatch<SetStateAction<boolean>>;
  readonly setActivePixelTool: Dispatch<SetStateAction<PixelTool | null>>;
  readonly exportBarNode: ReactNode;
}

export function PostProcessCleanupAside({
  activeProject,
  config,
  setConfig,
  aiProgress,
  foundryStats,
  processedSize,
  pivotPx,
  pivotPlaceMode,
  setPivotPlaceMode,
  setActivePixelTool,
  exportBarNode,
}: PostProcessCleanupAsideProps) {
  return (
    <aside
      data-testid="inspector-drawer"
      className="space-y-3 overflow-y-auto border-t border-[var(--border-hairline)] bg-[var(--bg-panel)] p-3 lg:border-t-0 lg:border-l"
    >
      {/* Card 1: Background Removal */}
      <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
          <Eraser className="h-3.5 w-3.5 text-indigo-400" />
          <span>1. Background Removal</span>
        </div>

        <select
          data-testid="pp-bg-mode"
          value={config.bgRemoval}
          onChange={(e) =>
            setConfig((prev) => ({
              ...prev,
              bgRemoval: e.target.value as BackgroundRemovalMode,
            }))
          }
          className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
        >
          <option value="none">None (Keep Original)</option>
          <option value="color-key">Fast Color-Key (Flood Fill)</option>
          <option value="ai-rembg">Local AI Cutout (WebGPU / Single-Thread WASM)</option>
        </select>

        {config.bgRemoval === 'color-key' && (
          <div className="space-y-2 pt-1">
            <ScrubInput
              label="Color Tolerance"
              value={config.bgTolerance}
              min={0}
              max={100}
              step={1}
              decimals={0}
              testId="scrub-bg-tolerance"
              compatRangeTestId="pp-bg-tolerance"
              onChange={(next) =>
                setConfig((prev) => ({
                  ...prev,
                  bgTolerance: Math.round(next),
                }))
              }
            />

            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                data-testid="pp-bg-contiguous"
                checked={config.bgContiguous}
                onChange={(e) => setConfig((prev) => ({ ...prev, bgContiguous: e.target.checked }))}
                className="accent-indigo-500"
              />
              Contiguous border flood-fill
            </label>
          </div>
        )}

        {aiProgress && (
          <div data-testid="pp-ai-progress" className="space-y-1">
            <div className="flex justify-between text-[11px] text-indigo-300">
              <span>{aiProgress.phase}</span>
              <span>{Math.round(aiProgress.progress * 100)}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded bg-slate-800">
              <div
                className="h-full bg-indigo-500 transition-all"
                style={{ width: `${Math.round(aiProgress.progress * 100)}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Card 2: Alpha Cleanup & Defringing */}
      <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
          <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
          <span>2. Alpha Cleanup & Defringe</span>
        </div>

        <ScrubInput
          label="Alpha Cutoff Threshold"
          value={config.alphaThreshold}
          min={0}
          max={255}
          step={1}
          decimals={0}
          testId="scrub-alpha-threshold"
          compatRangeTestId="pp-alpha-threshold"
          onChange={(next) =>
            setConfig((prev) => ({
              ...prev,
              alphaThreshold: Math.round(next),
            }))
          }
        />

        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1 text-xs">
            <span className="text-slate-400">Erosion</span>
            <select
              data-testid="pp-erosion-radius"
              value={config.erosionRadius}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  erosionRadius: Number.parseInt(e.target.value, 10),
                }))
              }
              className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
            >
              <option value={0}>0 px</option>
              <option value={1}>1 px</option>
              <option value={2}>2 px</option>
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="text-slate-400">Connectivity</span>
            <select
              value={config.erosionConnectivity}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  erosionConnectivity: e.target.value as ErosionConnectivity,
                }))
              }
              className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
            >
              <option value="4-connected">4-Connected</option>
              <option value="8-connected">8-Connected</option>
            </select>
          </label>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-200">
          <input
            type="checkbox"
            data-testid="pp-defringe-toggle"
            checked={config.defringe}
            onChange={(e) => setConfig((prev) => ({ ...prev, defringe: e.target.checked }))}
            className="accent-indigo-500"
          />
          Interior-RGB Color Decontamination (Defringe)
        </label>
      </div>

      {/* Card 3: Palette Snap & Bayer Dither */}
      <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
          <Palette className="h-3.5 w-3.5 text-indigo-400" />
          <span>3. OKLab Palette Snap</span>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-200">
          <input
            type="checkbox"
            data-testid="pp-palette-snap-toggle"
            checked={config.paletteSnap}
            onChange={(e) => setConfig((prev) => ({ ...prev, paletteSnap: e.target.checked }))}
            className="accent-indigo-500"
          />
          Snap to Art Bible Palette ({activeProject.artBible.palette.length} colors)
        </label>

        <div className="flex flex-wrap gap-1">
          {activeProject.artBible.palette.map((hex) => (
            <span
              key={hex}
              title={hex}
              className="h-3.5 w-3.5 rounded-sm border border-slate-700"
              style={{ backgroundColor: hex }}
            />
          ))}
        </div>

        {config.paletteSnap && activeProject.artBible.palette.length === 0 && (
          <p
            data-testid="empty-palette-snap-hint"
            className="rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200"
          >
            Your Art Bible palette is empty — add swatches in the Art Bible Editor to snap colors
            cleanly.
          </p>
        )}

        {config.paletteSnap && (
          <div className="space-y-2 border-t border-slate-800 pt-2">
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                data-testid="pp-bayer-toggle"
                checked={config.bayerDither}
                onChange={(e) => setConfig((prev) => ({ ...prev, bayerDither: e.target.checked }))}
                className="accent-indigo-500"
              />
              4×4 Ordered Bayer Dithering
            </label>
            {config.bayerDither && (
              <ScrubInput
                label="Dither Strength"
                value={config.ditherStrength}
                min={0}
                max={1}
                step={0.05}
                decimals={2}
                testId="scrub-dither-strength"
                onChange={(next) =>
                  setConfig((prev) => ({
                    ...prev,
                    ditherStrength: next,
                  }))
                }
              />
            )}
          </div>
        )}
      </div>

      {/* Card 3B: Pixel-Art Foundry (De-Mixel, Orphan Cleaner & OKLab Sel-Out) */}
      <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
        <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
          <div className="flex items-center gap-2">
            <Grid3X3 className="h-3.5 w-3.5 text-emerald-400" />
            <span>Pixel-Art Foundry</span>
          </div>
          {config.demixelEnabled && foundryStats.detectedGrid && (
            <span
              data-testid="pp-demixel-badge"
              className="rounded border border-emerald-500/35 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300"
            >
              {foundryStats.detectedGrid.cellWidth}px (
              {Math.round(foundryStats.detectedGrid.confidence * 100)}%)
            </span>
          )}
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-200">
          <input
            type="checkbox"
            data-testid="pp-demixel-toggle"
            checked={config.demixelEnabled}
            onChange={(e) => setConfig((prev) => ({ ...prev, demixelEnabled: e.target.checked }))}
            className="accent-indigo-500"
          />
          De-Mixel Grid Snap (Auto Period)
        </label>

        {config.demixelEnabled && (
          <div className="grid grid-cols-2 gap-2 pl-1">
            <label className="space-y-1 text-xs">
              <span className="text-slate-400">Grid Mode</span>
              <select
                data-testid="pp-demixel-mode"
                value={config.demixelMode}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    demixelMode: e.target.value as DemixelMode,
                  }))
                }
                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
              >
                <option value="auto">Auto-Detect</option>
                <option value="manual">Manual Cell</option>
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-slate-400">Cell Size (px)</span>
              <input
                type="number"
                data-testid="pp-demixel-cell-size"
                min={1}
                max={32}
                disabled={config.demixelMode === 'auto'}
                value={config.demixelCellSize}
                onChange={(e) => {
                  const v = Number.parseInt(e.target.value, 10);
                  if (!Number.isNaN(v) && v >= 1 && v <= 32) {
                    setConfig((prev) => ({ ...prev, demixelCellSize: v }));
                  }
                }}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100 disabled:opacity-50"
              />
            </label>
          </div>
        )}

        <div className="space-y-2 border-t border-slate-800 pt-2">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                data-testid="pp-orphan-toggle"
                checked={config.orphanCleanEnabled}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, orphanCleanEnabled: e.target.checked }))
                }
                className="accent-indigo-500"
              />
              Orphan-Pixel &amp; Specks Cleaner
            </label>
            {config.orphanCleanEnabled && foundryStats.orphanStats && (
              <span data-testid="pp-orphan-badge" className="font-mono text-[10px] text-slate-400">
                -{foundryStats.orphanStats.removedIslands}i / -
                {foundryStats.orphanStats.cleanedSpecks}s
              </span>
            )}
          </div>

          {config.orphanCleanEnabled && (
            <div className="grid grid-cols-2 gap-2 pl-1">
              <label className="space-y-1 text-xs">
                <span className="text-slate-400">Max Island (px)</span>
                <input
                  type="number"
                  data-testid="pp-orphan-max-island"
                  min={1}
                  max={16}
                  value={config.maxIslandPixels}
                  onChange={(e) => {
                    const v = Number.parseInt(e.target.value, 10);
                    if (!Number.isNaN(v) && v >= 1 && v <= 16) {
                      setConfig((prev) => ({ ...prev, maxIslandPixels: v }));
                    }
                  }}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
                />
              </label>
              <label className="mt-4 flex items-center gap-1.5 text-xs text-slate-300">
                <input
                  type="checkbox"
                  data-testid="pp-orphan-specks-toggle"
                  checked={config.removeInteriorSpecks}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      removeInteriorSpecks: e.target.checked,
                    }))
                  }
                  className="accent-indigo-500"
                />
                Pepper Despeckle
              </label>
            </div>
          )}
        </div>

        <div className="space-y-2 border-t border-slate-800 pt-2">
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-xs">
              <span className="text-slate-400">Sel-Out Outline</span>
              <select
                data-testid="pp-selout-mode"
                value={config.selOutMode}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    selOutMode: e.target.value as SelOutMode,
                  }))
                }
                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
              >
                <option value="off">Off</option>
                <option value="outer">Outer 1px (Sel-Out)</option>
                <option value="inner">Inner 1px (Sel-Out)</option>
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-slate-400">Light Angle</span>
              <select
                data-testid="pp-selout-lighting"
                disabled={config.selOutMode === 'off'}
                value={config.selOutLighting}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    selOutLighting: e.target.value as Lighting,
                  }))
                }
                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 disabled:opacity-50"
              >
                <option value="top-left">Top-Left</option>
                <option value="top-right">Top-Right</option>
                <option value="overhead">Overhead</option>
                <option value="flat">Flat</option>
              </select>
            </label>
          </div>

          {config.selOutMode !== 'off' && (
            <div className="space-y-2 pl-1">
              <div className="grid grid-cols-1 gap-2">
                <ScrubInput
                  label="Lit Darken"
                  value={config.selOutLitDarken}
                  min={0}
                  max={0.6}
                  step={0.02}
                  decimals={2}
                  testId="scrub-selout-lit"
                  compatRangeTestId="pp-selout-lit-darken"
                  onChange={(next) =>
                    setConfig((prev) => ({
                      ...prev,
                      selOutLitDarken: next,
                    }))
                  }
                />
                <ScrubInput
                  label="Shadow Darken"
                  value={config.selOutShadowDarken}
                  min={0.05}
                  max={0.75}
                  step={0.02}
                  decimals={2}
                  testId="scrub-selout-shadow"
                  compatRangeTestId="pp-selout-shadow-darken"
                  onChange={(next) =>
                    setConfig((prev) => ({
                      ...prev,
                      selOutShadowDarken: next,
                    }))
                  }
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  data-testid="pp-selout-palette-toggle"
                  checked={config.selOutSnapToPalette}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      selOutSnapToPalette: e.target.checked,
                    }))
                  }
                  className="accent-indigo-500"
                />
                Snap Sel-Out to Darker Palette Swatches
              </label>
            </div>
          )}
        </div>
      </div>

      {/* Card 4: Resample, Auto-Trim & PoT */}
      <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
          <Sliders className="h-3.5 w-3.5 text-indigo-400" />
          <span>4. Resample, Auto-Trim & PoT</span>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-200">
          <input
            type="checkbox"
            data-testid="pp-resample-toggle"
            checked={config.resampleEnabled}
            onChange={(e) => setConfig((prev) => ({ ...prev, resampleEnabled: e.target.checked }))}
            className="accent-indigo-500"
          />
          Resize / Resample Output
        </label>

        {config.resampleEnabled && (
          <div className="space-y-2.5 pl-1">
            <select
              data-testid="pp-resample-mode"
              value={config.resampleMode}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  resampleMode: e.target.value as ResampleMode,
                }))
              }
              className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
            >
              <option value="nearest">Nearest-Neighbor (Pixel Art)</option>
              <option value="area">Area-Average Box (HD-2D)</option>
            </select>

            <div className="flex gap-1.5">
              {[64, 128, 256].map((dim) => (
                <button
                  key={dim}
                  type="button"
                  data-testid={`pp-preset-${dim}`}
                  onClick={() =>
                    setConfig((prev) => ({
                      ...prev,
                      targetWidth: dim,
                      targetHeight: dim,
                    }))
                  }
                  className={`flex-1 rounded border px-2 py-1 font-mono text-[11px] ${
                    config.targetWidth === dim && config.targetHeight === dim
                      ? 'border-indigo-500 bg-indigo-600 text-white'
                      : 'border-slate-700 bg-slate-900 text-slate-300'
                  }`}
                >
                  {dim}×{dim}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-0.5 text-[11px] text-slate-400">
                <span>Width</span>
                <input
                  type="number"
                  data-testid="pp-target-width"
                  min={16}
                  max={2048}
                  value={config.targetWidth}
                  onChange={(e) => {
                    const v = Number.parseInt(e.target.value, 10);
                    if (!Number.isNaN(v) && v >= 16 && v <= 2048) {
                      setConfig((prev) => ({ ...prev, targetWidth: v }));
                    }
                  }}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
                />
              </label>
              <label className="space-y-0.5 text-[11px] text-slate-400">
                <span>Height</span>
                <input
                  type="number"
                  data-testid="pp-target-height"
                  min={16}
                  max={2048}
                  value={config.targetHeight}
                  onChange={(e) => {
                    const v = Number.parseInt(e.target.value, 10);
                    if (!Number.isNaN(v) && v >= 16 && v <= 2048) {
                      setConfig((prev) => ({ ...prev, targetHeight: v }));
                    }
                  }}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
                />
              </label>
            </div>
          </div>
        )}

        <div className="space-y-2 border-t border-slate-800 pt-2">
          <label className="flex items-center gap-2 text-xs text-slate-200">
            <input
              type="checkbox"
              data-testid="pp-autotrim-toggle"
              checked={config.autoTrim}
              onChange={(e) => setConfig((prev) => ({ ...prev, autoTrim: e.target.checked }))}
              className="accent-indigo-500"
            />
            Auto-Trim Transparent Border
          </label>

          {config.autoTrim && (
            <ScrubInput
              label="Trim Margin"
              value={config.trimMargin}
              min={0}
              max={64}
              step={1}
              decimals={0}
              unit="px"
              testId="scrub-trim-margin"
              onChange={(next) => setConfig((prev) => ({ ...prev, trimMargin: Math.round(next) }))}
            />
          )}

          <label className="flex items-center gap-2 text-xs text-slate-200">
            <input
              type="checkbox"
              data-testid="pp-pot-toggle"
              checked={config.padToPot}
              onChange={(e) => setConfig((prev) => ({ ...prev, padToPot: e.target.checked }))}
              className="accent-indigo-500"
            />
            Pad to Power-of-Two (PoT)
          </label>
        </div>
      </div>

      {/* Card 5: Interactive Pivot Editor */}
      <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Crosshair className="h-3.5 w-3.5 text-amber-400" />
            <span>5. Pivot Anchor</span>
          </div>
          <span data-testid="pivot-norm-readout" className="font-mono text-[11px] text-amber-300">
            ({config.pivotNorm.x.toFixed(2)}, {config.pivotNorm.y.toFixed(2)})
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            data-testid="pivot-preset-center"
            onClick={() => setConfig((prev) => ({ ...prev, pivotNorm: { x: 0.5, y: 0.5 } }))}
            className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
          >
            Center
          </button>
          <button
            type="button"
            data-testid="pivot-preset-bottom-center"
            onClick={() => setConfig((prev) => ({ ...prev, pivotNorm: { x: 0.5, y: 1.0 } }))}
            className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
          >
            Bottom-Center
          </button>
          <button
            type="button"
            data-testid="pivot-preset-top-left"
            onClick={() => setConfig((prev) => ({ ...prev, pivotNorm: { x: 0, y: 0 } }))}
            className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
          >
            Top-Left
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-0.5 text-[11px] text-slate-400">
            <span>Pivot X (px)</span>
            <input
              type="number"
              data-testid="pivot-px-x"
              min={0}
              max={processedSize.width}
              value={pivotPx.x}
              onChange={(e) => {
                const px = Number.parseInt(e.target.value, 10);
                if (!Number.isNaN(px) && px >= 0 && px <= processedSize.width) {
                  setConfig((prev) => ({
                    ...prev,
                    pivotNorm: {
                      ...prev.pivotNorm,
                      x: px / Math.max(1, processedSize.width),
                    },
                  }));
                }
              }}
              className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
            />
          </label>
          <label className="space-y-0.5 text-[11px] text-slate-400">
            <span>Pivot Y (px)</span>
            <input
              type="number"
              data-testid="pivot-px-y"
              min={0}
              max={processedSize.height}
              value={pivotPx.y}
              onChange={(e) => {
                const py = Number.parseInt(e.target.value, 10);
                if (!Number.isNaN(py) && py >= 0 && py <= processedSize.height) {
                  setConfig((prev) => ({
                    ...prev,
                    pivotNorm: {
                      ...prev.pivotNorm,
                      y: py / Math.max(1, processedSize.height),
                    },
                  }));
                }
              }}
              className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
            />
          </label>
        </div>

        <button
          type="button"
          data-testid="pivot-place-mode-btn"
          aria-pressed={pivotPlaceMode}
          onClick={() => {
            const nextPivot = !pivotPlaceMode;
            setPivotPlaceMode(nextPivot);
            if (nextPivot) setActivePixelTool(null);
          }}
          className={`flex w-full items-center justify-center gap-1.5 rounded border px-2.5 py-1.5 text-xs font-medium ${
            pivotPlaceMode
              ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
              : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
          }`}
        >
          <Crosshair className="h-3.5 w-3.5" />
          {pivotPlaceMode ? 'Click/Drag Canvas to Set Pivot (Active)' : 'Place Pivot on Canvas'}
        </button>
      </div>

      {exportBarNode}
    </aside>
  );
}
