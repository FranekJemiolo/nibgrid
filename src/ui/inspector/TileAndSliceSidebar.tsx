import type {
  AudioAsset,
  NineSliceCenterMode,
  NineSliceConfig,
  NineSliceFillMode,
  Project,
  SeamlessTileConfig,
} from '../../domain/schemas';
import { Download, Frame, Grid3X3, Layers, Sparkles, Volume2, Wand2 } from 'lucide-react';
import type { ReactNode } from 'react';
import type { RgbaBuffer } from '../../processing/types';

export interface TileAndSliceSidebarProps {
  readonly mode: 'tile' | 'nineslice';
  readonly sprite: RgbaBuffer;
  readonly project: Project;
  readonly audioAssets: readonly AudioAsset[];
  readonly seamlessConfig: SeamlessTileConfig;
  readonly nineSliceConfig: NineSliceConfig;
  readonly workflowStage: 'idle' | 'wrapped' | 'inpainted';
  readonly isInpainting: boolean;
  readonly exportSlot?: ReactNode;
  readonly onChangeSeamlessConfig: (
    updater: (prev: SeamlessTileConfig) => SeamlessTileConfig,
  ) => void;
  readonly onChangeNineSliceConfig: (updater: (prev: NineSliceConfig) => NineSliceConfig) => void;
  readonly onWrapAndAutoMask: () => void;
  readonly onRunSeamInpaint: () => Promise<void>;
  readonly onUnwrapAndCommit: () => Promise<void>;
  readonly onAutoDetectNineSlice: () => void;
  readonly updateMargin: (side: 'left' | 'right' | 'top' | 'bottom', val: number) => void;
  readonly patchProjectAudioBindings: (patch: { uiClickSfxId?: string }) => Promise<void>;
  readonly onExportNineSliceZip: () => void;
}

export function TileAndSliceSidebar({
  mode,
  sprite,
  project,
  audioAssets,
  seamlessConfig,
  nineSliceConfig,
  workflowStage,
  isInpainting,
  exportSlot,
  onChangeSeamlessConfig,
  onChangeNineSliceConfig,
  onWrapAndAutoMask,
  onRunSeamInpaint,
  onUnwrapAndCommit,
  onAutoDetectNineSlice,
  updateMargin,
  patchProjectAudioBindings,
  onExportNineSliceZip,
}: TileAndSliceSidebarProps) {
  return (
    <aside className="space-y-4 overflow-y-auto border-t border-slate-800 bg-slate-900/70 p-4 lg:border-t-0 lg:border-l">
      {mode === 'tile' ? (
        <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-slate-200">
            <Grid3X3 className="h-3.5 w-3.5 text-indigo-400" />
            <span>Toroidal Seam Controls</span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-slate-300">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                data-testid="seamless-tile-x"
                checked={seamlessConfig.tileX}
                onChange={(e) =>
                  onChangeSeamlessConfig((prev) => ({ ...prev, tileX: e.target.checked }))
                }
                className="accent-indigo-500"
              />
              Tile X
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                data-testid="seamless-tile-y"
                checked={seamlessConfig.tileY}
                onChange={(e) =>
                  onChangeSeamlessConfig((prev) => ({ ...prev, tileY: e.target.checked }))
                }
                className="accent-indigo-500"
              />
              Tile Y
            </label>
          </div>

          <label className="block space-y-1">
            <div className="flex justify-between text-slate-400">
              <span>Seam Band Width</span>
              <span className="font-mono">{seamlessConfig.seamWidthPx} px</span>
            </div>
            <input
              type="range"
              data-testid="seamless-seam-width"
              min={16}
              max={96}
              step={2}
              value={seamlessConfig.seamWidthPx}
              onChange={(e) =>
                onChangeSeamlessConfig((prev) => ({
                  ...prev,
                  seamWidthPx: Number.parseInt(e.target.value, 10),
                }))
              }
              className="w-full accent-indigo-500"
            />
          </label>

          <label className="block space-y-1">
            <div className="flex justify-between text-slate-400">
              <span>Edge Jitter</span>
              <span className="font-mono">{seamlessConfig.jitterPx} px</span>
            </div>
            <input
              type="range"
              data-testid="seamless-jitter"
              min={0}
              max={12}
              step={1}
              value={seamlessConfig.jitterPx}
              onChange={(e) =>
                onChangeSeamlessConfig((prev) => ({
                  ...prev,
                  jitterPx: Number.parseInt(e.target.value, 10),
                }))
              }
              className="w-full accent-indigo-500"
            />
          </label>

          <label className="flex items-center gap-2 text-slate-300">
            <input
              type="checkbox"
              data-testid="seamless-flatten-toggle"
              checked={seamlessConfig.flattenEnabled}
              onChange={(e) =>
                onChangeSeamlessConfig((prev) => ({
                  ...prev,
                  flattenEnabled: e.target.checked,
                }))
              }
              className="accent-indigo-500"
            />
            High-Pass Macro-Lighting Flatten
          </label>

          <div className="space-y-2 border-t border-slate-800 pt-3">
            <button
              type="button"
              data-testid="seamless-wrap-mask-btn"
              onClick={onWrapAndAutoMask}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-indigo-500/40 bg-indigo-600 px-3 py-2 font-semibold text-white hover:bg-indigo-500"
            >
              <Layers className="h-3.5 w-3.5" />
              1. Wrap 50% &amp; Auto-Mask for Inpaint
            </button>

            <button
              type="button"
              data-testid="seamless-inpaint-btn"
              disabled={workflowStage === 'idle' || isInpainting}
              onClick={() => void onRunSeamInpaint()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-600/90 px-3 py-2 font-semibold text-white hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Wand2 className="h-3.5 w-3.5" />
              {isInpainting ? 'Inpainting Center Cross...' : '2. Run Seam Inpaint'}
            </button>

            <button
              type="button"
              data-testid="seamless-unwrap-btn"
              disabled={workflowStage === 'idle' || isInpainting}
              onClick={() => void onUnwrapAndCommit()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 py-2 font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" />
              3. Un-Wrap Result &amp; Commit Node
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-slate-200">
            <Frame className="h-3.5 w-3.5 text-cyan-400" />
            <span>9-Slice UI Panel Controls</span>
          </div>

          <button
            type="button"
            data-testid="nineslice-autodetect-btn"
            onClick={onAutoDetectNineSlice}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-950/40 px-3 py-1.5 font-medium text-cyan-200 hover:bg-cyan-900/50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Auto-Detect Margins
          </button>

          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ['left', 'Left (px)', Math.max(0, sprite.width - 1)],
                ['right', 'Right (px)', Math.max(0, sprite.width - 1)],
                ['top', 'Top (px)', Math.max(0, sprite.height - 1)],
                ['bottom', 'Bottom (px)', Math.max(0, sprite.height - 1)],
              ] as const
            ).map(([side, label, maxVal]) => (
              <label key={side} className="space-y-1">
                <span className="text-slate-400">{label}</span>
                <input
                  type="number"
                  data-testid={`nineslice-${side}`}
                  min={0}
                  max={maxVal}
                  value={nineSliceConfig[side]}
                  onChange={(e) => {
                    const v = Number.parseInt(e.target.value, 10);
                    if (!Number.isNaN(v)) updateMargin(side, v);
                  }}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-slate-100"
                />
              </label>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2 text-slate-300">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                data-testid="nineslice-lock-lr"
                checked={nineSliceConfig.lockHorizontal}
                onChange={(e) =>
                  onChangeNineSliceConfig((prev) => ({
                    ...prev,
                    enabled: true,
                    lockHorizontal: e.target.checked,
                    ...(e.target.checked
                      ? { right: Math.min(prev.left, Math.floor((sprite.width - 1) / 2)) }
                      : {}),
                  }))
                }
                className="accent-cyan-500"
              />
              Lock L = R
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                data-testid="nineslice-lock-tb"
                checked={nineSliceConfig.lockVertical}
                onChange={(e) =>
                  onChangeNineSliceConfig((prev) => ({
                    ...prev,
                    enabled: true,
                    lockVertical: e.target.checked,
                    ...(e.target.checked
                      ? { bottom: Math.min(prev.top, Math.floor((sprite.height - 1) / 2)) }
                      : {}),
                  }))
                }
                className="accent-fuchsia-500"
              />
              Lock T = B
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-slate-400">Edge Mode</span>
              <select
                data-testid="nineslice-edge-mode"
                value={nineSliceConfig.edgeMode}
                onChange={(e) =>
                  onChangeNineSliceConfig((prev) => ({
                    ...prev,
                    enabled: true,
                    edgeMode: e.target.value as NineSliceFillMode,
                  }))
                }
                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-slate-100"
              >
                <option value="stretch">Stretch</option>
                <option value="tile">Tile Repeat</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Center Mode</span>
              <select
                data-testid="nineslice-center-mode"
                value={nineSliceConfig.centerMode}
                onChange={(e) =>
                  onChangeNineSliceConfig((prev) => ({
                    ...prev,
                    enabled: true,
                    centerMode: e.target.value as NineSliceCenterMode,
                  }))
                }
                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-slate-100"
              >
                <option value="stretch">Stretch</option>
                <option value="tile">Tile Repeat</option>
                <option value="transparent">Transparent Cutout</option>
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="flex items-center gap-1.5 text-slate-400">
              <Volume2 className="h-3 w-3 text-indigo-400" />
              UI Click SFX (Matrix Test)
            </span>
            <select
              data-testid="nineslice-click-sfx-select"
              value={project.audioBindings?.uiClickSfxId ?? ''}
              onChange={(e) =>
                void patchProjectAudioBindings({ uiClickSfxId: e.target.value || undefined })
              }
              className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-slate-100"
            >
              <option value="">None</option>
              {audioAssets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            data-testid="nineslice-export-zip-btn"
            onClick={onExportNineSliceZip}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-emerald-600 px-3 py-2 font-semibold text-white hover:bg-emerald-500"
          >
            <Download className="h-3.5 w-3.5" />
            Export 9-Slice ZIP (.tres + JSON)
          </button>
        </div>
      )}

      {exportSlot}
    </aside>
  );
}
