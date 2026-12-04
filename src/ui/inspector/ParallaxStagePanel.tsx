import type { MutableRefObject } from 'react';
import { Check, Copy, Pause, Play, RotateCcw, UserCheck } from 'lucide-react';
import type { ArtMode, ParallaxSceneConfig } from '../../domain/schemas';
import { VIEWPORT_PRESETS } from './parallaxWorkshopHelpers';
import { ScrubInput } from '../primitives/ScrubInput';

export interface ParallaxStagePanelProps {
  readonly playing: boolean;
  readonly artMode: ArtMode;
  readonly parallaxConfig: ParallaxSceneConfig;
  readonly stageCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  readonly cameraXRef: MutableRefObject<number>;
  readonly exportTab: 'godot' | 'json';
  readonly copied: boolean;
  readonly exportPreviewText: string;
  readonly onTogglePlaying: () => void;
  readonly onUpdateConfig: (next: ParallaxSceneConfig) => void;
  readonly onSetExportTab: (tab: 'godot' | 'json') => void;
  readonly onCopyPreview: () => Promise<void>;
}

export function ParallaxStagePanel({
  playing,
  artMode,
  parallaxConfig,
  stageCanvasRef,
  cameraXRef,
  exportTab,
  copied,
  exportPreviewText,
  onTogglePlaying,
  onUpdateConfig,
  onSetExportTab,
  onCopyPreview,
}: ParallaxStagePanelProps) {
  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] px-4 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="parallax-play-toggle"
            onClick={onTogglePlaying}
            className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
          >
            {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            {playing ? 'Pause' : 'Play'}
          </button>

          <button
            type="button"
            data-testid="parallax-reset-scroll-btn"
            onClick={() => {
              cameraXRef.current = 0;
            }}
            className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
          >
            <RotateCcw className="h-3 w-3" />
            Reset X
          </button>

          <button
            type="button"
            data-testid="parallax-dummy-toggle"
            aria-pressed={parallaxConfig.showForegroundDummy}
            onClick={() =>
              onUpdateConfig({
                ...parallaxConfig,
                showForegroundDummy: !parallaxConfig.showForegroundDummy,
              })
            }
            className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium ${
              parallaxConfig.showForegroundDummy
                ? 'border-[#F5B82E]/70 bg-[#F5B82E]/15 text-[#F5B82E]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-slate-300 hover:bg-slate-700'
            }`}
          >
            <UserCheck className="h-3 w-3" />
            1× Sprite Contrast
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] p-0.5 text-[11px]">
            {VIEWPORT_PRESETS.map((vp) => {
              const active =
                parallaxConfig.viewportWidth === vp.w && parallaxConfig.viewportHeight === vp.h;
              return (
                <button
                  key={vp.label}
                  type="button"
                  data-testid={`parallax-vp-${vp.w}x${vp.h}`}
                  onClick={() =>
                    onUpdateConfig({
                      ...parallaxConfig,
                      viewportWidth: vp.w,
                      viewportHeight: vp.h,
                    })
                  }
                  className={`rounded px-2 py-0.5 tabular-nums ${
                    active
                      ? 'bg-[#F5B82E] font-semibold text-zinc-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {vp.label}
                </button>
              );
            })}
          </div>

          <span
            data-testid="parallax-meta-badge"
            className="rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-0.5 font-mono text-[11px] text-slate-200 tabular-nums"
          >
            {parallaxConfig.layers.length} bands · {parallaxConfig.viewportWidth}×
            {parallaxConfig.viewportHeight}
          </span>
        </div>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center overflow-auto bg-[var(--bg-well)] p-3">
        <div className="relative w-full max-w-[600px] rounded-md border border-[var(--border-hairline)] bg-[#0b0b0d] p-1.5 shadow-2xl">
          <canvas
            ref={stageCanvasRef}
            data-testid="parallax-preview-canvas"
            className="aspect-video w-full rounded bg-black object-contain"
            style={{ imageRendering: artMode === 'pixel-art' ? 'pixelated' : 'auto' }}
          />
          {parallaxConfig.layers.length === 0 && (
            <div className="pointer-events-none absolute inset-x-4 bottom-4 flex justify-center">
              <span className="rounded border border-white/10 bg-black/75 px-3 py-1 text-[11px] text-slate-300">
                Pick a biome preset + Generate Matched Stack (AI/Mock), or add bands on the right.
              </span>
            </div>
          )}
        </div>

        <div className="mt-2 flex w-full max-w-[600px] flex-wrap items-center gap-3">
          <div className="min-w-[200px] flex-1">
            <ScrubInput
              label="Camera Scroll Speed"
              value={parallaxConfig.cameraSpeedPxPerSec}
              min={-400}
              max={400}
              step={8}
              decimals={0}
              unit="px/s"
              testId="parallax-camera-speed-scrub"
              onChange={(val) => onUpdateConfig({ ...parallaxConfig, cameraSpeedPxPerSec: val })}
            />
          </div>
          <div className="min-w-[200px] flex-1">
            <ScrubInput
              label="Contrast Dampening"
              value={parallaxConfig.contrastDampening}
              min={0}
              max={1}
              step={0.05}
              decimals={2}
              testId="parallax-contrast-damp-scrub"
              onChange={(val) => onUpdateConfig({ ...parallaxConfig, contrastDampening: val })}
            />
          </div>
        </div>
      </div>

      <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-panel)] px-4 py-2.5">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] p-0.5 text-[11px]">
            <button
              type="button"
              data-testid="parallax-export-tab-godot"
              onClick={() => onSetExportTab('godot')}
              className={`rounded px-2.5 py-0.5 font-medium ${
                exportTab === 'godot'
                  ? 'bg-[#F5B82E] font-semibold text-zinc-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Godot 4 Parallax2D (.tscn)
            </button>
            <button
              type="button"
              data-testid="parallax-export-tab-json"
              onClick={() => onSetExportTab('json')}
              className={`rounded px-2.5 py-0.5 font-medium ${
                exportTab === 'json'
                  ? 'bg-[#F5B82E] font-semibold text-zinc-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Phaser TileSprite / PixiJS JSON
            </button>
          </div>

          <button
            type="button"
            data-testid="parallax-copy-btn"
            onClick={() => void onCopyPreview()}
            className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                Copy
              </>
            )}
          </button>
        </div>
        <pre
          data-testid="parallax-export-preview"
          className="max-h-28 overflow-auto rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] p-2 font-mono text-[11px] leading-snug whitespace-pre text-slate-300"
        >
          {exportPreviewText}
        </pre>
      </div>
    </div>
  );
}
