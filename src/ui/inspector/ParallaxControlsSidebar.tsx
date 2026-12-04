import type { ChangeEvent, MutableRefObject } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FileArchive,
  ImagePlus,
  Layers,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { OFFLINE_MOCK_PROVIDER_ID } from '../../db/database';
import type {
  ParallaxLayerConfig,
  ParallaxSceneConfig,
  ProviderConfig,
  SpriteNode,
} from '../../domain/schemas';
import { PARALLAX_BIOME_PRESETS } from '../../providers/parallaxGenerator';
import { AUTO_ROUTE_PROVIDER_ID } from '../../providers/taskRouter';
import { ScrubInput } from '../primitives/ScrubInput';

export interface ParallaxControlsSidebarProps {
  readonly aiExpanded: boolean;
  readonly selectedProviderId: string;
  readonly activeProvider: ProviderConfig | undefined;
  readonly selectableProviders: readonly ProviderConfig[];
  readonly themePrompt: string;
  readonly bandCount: 3 | 4;
  readonly includeMasterKeyframe: boolean;
  readonly costLabel: string;
  readonly isGenerating: boolean;
  readonly regenLayerId: string | null;
  readonly aiAbortRef: MutableRefObject<AbortController | null>;
  readonly aiStatus: string | null;
  readonly aiError: string | null;
  readonly parallaxConfig: ParallaxSceneConfig;
  readonly spriteNodes: readonly SpriteNode[];
  readonly addSpriteNodeId: string;
  readonly uploadInputRef: MutableRefObject<HTMLInputElement | null>;
  readonly selectedLayerId: string | null;
  readonly selectedLayer: ParallaxLayerConfig | null;
  readonly layerRevisions: Readonly<Record<string, number>>;
  readonly palette: readonly string[];
  readonly saving: boolean;
  readonly saveNotice: string | null;
  readonly onToggleAiExpanded: () => void;
  readonly onSetSelectedProviderId: (id: string) => void;
  readonly onSetThemePrompt: (prompt: string) => void;
  readonly onSetBandCount: (count: 3 | 4) => void;
  readonly onSetIncludeMasterKeyframe: (val: boolean) => void;
  readonly onGenerateMatchedStack: () => Promise<void>;
  readonly onAddCurrentSprite: () => void;
  readonly onUploadBandFile: (e: ChangeEvent<HTMLInputElement>) => Promise<void>;
  readonly onSetAddSpriteNodeId: (id: string) => void;
  readonly onAddProjectSprite: () => Promise<void>;
  readonly onSelectLayerId: (id: string) => void;
  readonly onRegenerateBand: (index: number) => Promise<void>;
  readonly onMoveLayer: (index: number, delta: -1 | 1) => void;
  readonly onRemoveLayer: (layerId: string) => void;
  readonly onUpdateConfig: (next: ParallaxSceneConfig) => void;
  readonly onUpdateSelectedLayer: (patch: Partial<ParallaxLayerConfig>) => void;
  readonly onSave: () => Promise<void>;
  readonly onDownloadZip: () => void;
}

export function ParallaxControlsSidebar({
  aiExpanded,
  selectedProviderId,
  activeProvider,
  selectableProviders,
  themePrompt,
  bandCount,
  includeMasterKeyframe,
  costLabel,
  isGenerating,
  regenLayerId,
  aiAbortRef,
  aiStatus,
  aiError,
  parallaxConfig,
  spriteNodes,
  addSpriteNodeId,
  uploadInputRef,
  selectedLayerId,
  selectedLayer,
  layerRevisions,
  palette,
  saving,
  saveNotice,
  onToggleAiExpanded,
  onSetSelectedProviderId,
  onSetThemePrompt,
  onSetBandCount,
  onSetIncludeMasterKeyframe,
  onGenerateMatchedStack,
  onAddCurrentSprite,
  onUploadBandFile,
  onSetAddSpriteNodeId,
  onAddProjectSprite,
  onSelectLayerId,
  onRegenerateBand,
  onMoveLayer,
  onRemoveLayer,
  onUpdateConfig,
  onUpdateSelectedLayer,
  onSave,
  onDownloadZip,
}: ParallaxControlsSidebarProps) {
  return (
    <aside className="w-full shrink-0 space-y-3.5 overflow-y-auto border-t border-[var(--border-hairline)] bg-[var(--bg-panel)] p-3.5 lg:w-[360px] lg:border-t-0 lg:border-l">
      <section
        data-testid="parallax-ai-card"
        className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-well)]"
      >
        <button
          type="button"
          onClick={onToggleAiExpanded}
          className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-semibold tracking-wider text-slate-200 uppercase"
        >
          <span className="flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-[#F5B82E]" />
            Generate Matched Stack (AI)
          </span>
          {aiExpanded ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>

        {aiExpanded && (
          <div className="space-y-2.5 border-t border-[var(--border-hairline)] p-3 text-xs">
            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--text-muted)]">Provider</span>
              <select
                data-testid="parallax-provider-select"
                value={
                  selectedProviderId === AUTO_ROUTE_PROVIDER_ID
                    ? AUTO_ROUTE_PROVIDER_ID
                    : (activeProvider?.id ?? OFFLINE_MOCK_PROVIDER_ID)
                }
                onChange={(e) => onSetSelectedProviderId(e.target.value)}
                className="w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] px-2 py-1.5 text-xs text-slate-100"
              >
                <option value={AUTO_ROUTE_PROVIDER_ID}>Auto-Route (Task Routing Table)</option>
                {selectableProviders.map((prov) => (
                  <option key={prov.id} value={prov.id}>
                    {prov.displayName} ({prov.kind})
                  </option>
                ))}
              </select>
            </label>

            <div className="space-y-1">
              <span className="text-[11px] text-[var(--text-muted)]">Biome Presets</span>
              <div className="grid grid-cols-2 gap-1.5">
                {PARALLAX_BIOME_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`parallax-biome-${preset.id}`}
                    onClick={() => {
                      onSetThemePrompt(preset.themePrompt);
                      onUpdateConfig({
                        ...parallaxConfig,
                        skyTopHex: preset.skyTopHex,
                        horizonHex: preset.horizonHex,
                      });
                    }}
                    className="truncate rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] px-2 py-1 text-left text-[11px] text-slate-200 hover:border-[#F5B82E]/60 hover:text-white"
                    title={preset.label}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--text-muted)]">Scene Theme</span>
              <textarea
                data-testid="parallax-theme-input"
                rows={2}
                value={themePrompt}
                onChange={(e) => onSetThemePrompt(e.target.value)}
                className="w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-2 text-[11px] text-slate-100"
              />
            </label>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-0.5 text-[11px]">
                <button
                  type="button"
                  data-testid="parallax-band-count-3"
                  onClick={() => onSetBandCount(3)}
                  className={`rounded px-2 py-0.5 font-medium ${
                    bandCount === 3
                      ? 'bg-[#F5B82E] font-semibold text-zinc-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  3 Bands
                </button>
                <button
                  type="button"
                  data-testid="parallax-band-count-4"
                  onClick={() => onSetBandCount(4)}
                  className={`rounded px-2 py-0.5 font-medium ${
                    bandCount === 4
                      ? 'bg-[#F5B82E] font-semibold text-zinc-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  4 Bands
                </button>
              </div>

              <label className="flex items-center gap-1.5 text-[11px] text-slate-300">
                <input
                  type="checkbox"
                  data-testid="parallax-master-toggle"
                  checked={includeMasterKeyframe}
                  onChange={(e) => onSetIncludeMasterKeyframe(e.target.checked)}
                  className="accent-[#F5B82E]"
                />
                Master Ref
              </label>
            </div>

            <div
              data-testid="parallax-cost-badge"
              className="rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] px-2.5 py-1 font-mono text-[10px] text-slate-300 tabular-nums"
            >
              {costLabel}
            </div>

            <div className="flex gap-1.5">
              <button
                type="button"
                data-testid="parallax-generate-stack-btn"
                disabled={isGenerating || regenLayerId !== null}
                onClick={() => void onGenerateMatchedStack()}
                className="flex flex-1 items-center justify-center gap-1.5 rounded bg-[#F5B82E] px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-[#fbcb57] disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {isGenerating ? 'Generating...' : 'Generate Matched Stack'}
              </button>
              {isGenerating && (
                <button
                  type="button"
                  data-testid="parallax-abort-btn"
                  onClick={() => aiAbortRef.current?.abort()}
                  className="rounded border border-rose-500/40 bg-rose-950/60 px-2.5 py-1.5 text-[11px] font-medium text-rose-200 hover:bg-rose-900/60"
                >
                  Cancel
                </button>
              )}
            </div>

            {aiStatus && (
              <p data-testid="parallax-ai-status" className="text-[11px] text-emerald-300">
                {aiStatus}
              </p>
            )}

            {aiError && (
              <div
                data-testid="parallax-ai-error"
                className="rounded border border-rose-500/40 bg-rose-950/70 px-2.5 py-1.5 text-[11px] text-rose-200"
              >
                {aiError}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="space-y-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-well)] p-3">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-slate-200 uppercase">
            <Layers className="h-3.5 w-3.5 text-[#F5B82E]" />
            Bands (Back → Front)
          </h3>
          <span className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
            {parallaxConfig.layers.length} / 6
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            data-testid="parallax-add-current-btn"
            disabled={parallaxConfig.layers.length >= 6}
            onClick={onAddCurrentSprite}
            className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800 disabled:opacity-40"
          >
            <Plus className="h-3 w-3" />
            Current Sprite
          </button>
          <button
            type="button"
            data-testid="parallax-upload-band-btn"
            disabled={parallaxConfig.layers.length >= 6}
            onClick={() => uploadInputRef.current?.click()}
            className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800 disabled:opacity-40"
          >
            <ImagePlus className="h-3 w-3" />
            Upload PNG
          </button>
          <input
            ref={uploadInputRef}
            type="file"
            data-testid="parallax-upload-input"
            accept="image/png,image/webp"
            onChange={(e) => void onUploadBandFile(e)}
            className="hidden"
          />
        </div>

        {spriteNodes.length > 1 && (
          <div className="flex gap-1.5">
            <select
              value={addSpriteNodeId}
              onChange={(e) => onSetAddSpriteNodeId(e.target.value)}
              className="min-w-0 flex-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] px-2 py-1 text-[11px] text-slate-200"
            >
              {spriteNodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.kind} · seed #{n.generationMeta.seed}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={parallaxConfig.layers.length >= 6}
              onClick={() => void onAddProjectSprite()}
              className="rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800 disabled:opacity-40"
            >
              Add
            </button>
          </div>
        )}

        <div data-testid="parallax-layers-list" className="space-y-1">
          {parallaxConfig.layers.map((layer, idx) => {
            const selected = layer.id === selectedLayerId;
            const isBandRegening = regenLayerId === layer.id;
            return (
              <div
                key={layer.id}
                data-testid={`parallax-layer-row-${idx}`}
                data-layer-id={layer.id}
                data-layer-rev={layerRevisions[layer.id] ?? 0}
                onClick={() => onSelectLayerId(layer.id)}
                className={`flex cursor-pointer items-center justify-between gap-1.5 rounded border px-2 py-1.5 text-[11px] transition-colors ${
                  selected
                    ? 'border-[#F5B82E]/70 bg-[#F5B82E]/10 text-white'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-panel)] text-slate-300 hover:border-slate-600'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{layer.name}</div>
                  <div className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                    scroll {layer.scrollRatioX.toFixed(2)}× · haze{' '}
                    {Math.round(layer.depthHaze * 100)}%
                  </div>
                </div>

                <div
                  className="flex shrink-0 items-center gap-0.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    data-testid={`parallax-regen-band-${idx}`}
                    title="Regenerate this band only"
                    disabled={isGenerating || regenLayerId !== null}
                    onClick={() => void onRegenerateBand(idx)}
                    className="rounded p-1 text-slate-300 hover:bg-slate-700 hover:text-[#F5B82E] disabled:opacity-40"
                  >
                    <RefreshCw className={`h-3 w-3 ${isBandRegening ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    title={layer.visible ? 'Hide band' : 'Show band'}
                    onClick={() =>
                      onUpdateConfig({
                        ...parallaxConfig,
                        layers: parallaxConfig.layers.map((l) =>
                          l.id === layer.id ? { ...l, visible: !l.visible } : l,
                        ),
                      })
                    }
                    className="rounded p-1 text-slate-300 hover:bg-slate-700"
                  >
                    {layer.visible ? (
                      <Eye className="h-3 w-3" />
                    ) : (
                      <EyeOff className="h-3 w-3 text-slate-500" />
                    )}
                  </button>
                  <button
                    type="button"
                    title="Move further back"
                    disabled={idx === 0}
                    onClick={() => onMoveLayer(idx, -1)}
                    className="rounded p-1 text-slate-300 hover:bg-slate-700 disabled:opacity-30"
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    title="Move further forward"
                    disabled={idx === parallaxConfig.layers.length - 1}
                    onClick={() => onMoveLayer(idx, 1)}
                    className="rounded p-1 text-slate-300 hover:bg-slate-700 disabled:opacity-30"
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    title="Delete band"
                    onClick={() => onRemoveLayer(layer.id)}
                    className="rounded p-1 text-slate-400 hover:bg-rose-950 hover:text-rose-300"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {selectedLayer && (
        <section className="space-y-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-well)] p-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold tracking-wider text-slate-200 uppercase">
              Layer Settings
            </h3>
            <span className="max-w-[140px] truncate text-[11px] text-[#F5B82E]">
              {selectedLayer.name}
            </span>
          </div>

          <ScrubInput
            label="Scroll Ratio"
            value={selectedLayer.scrollRatioX}
            min={0.05}
            max={1.25}
            step={0.05}
            decimals={2}
            unit="×"
            testId="parallax-scroll-ratio-scrub"
            onChange={(val) => onUpdateSelectedLayer({ scrollRatioX: val })}
          />

          <ScrubInput
            label="Depth Haze"
            value={selectedLayer.depthHaze}
            min={0}
            max={1}
            step={0.05}
            decimals={2}
            testId="parallax-depth-haze-scrub"
            onChange={(val) => onUpdateSelectedLayer({ depthHaze: val })}
          />

          <ScrubInput
            label="Seam Blend Width"
            value={selectedLayer.seamBlendPx}
            min={0}
            max={64}
            step={2}
            decimals={0}
            unit="px"
            testId="parallax-seam-blend-scrub"
            onChange={(val) => onUpdateSelectedLayer({ seamBlendPx: Math.round(val) })}
          />

          <ScrubInput
            label="Y-Offset"
            value={selectedLayer.yOffsetPx}
            min={-256}
            max={256}
            step={2}
            decimals={0}
            unit="px"
            testId="parallax-y-offset-scrub"
            onChange={(val) => onUpdateSelectedLayer({ yOffsetPx: Math.round(val) })}
          />

          <label className="flex items-center justify-between text-[11px] text-slate-300">
            <span>Strip #FF00FF Chroma Key</span>
            <input
              type="checkbox"
              data-testid="parallax-chroma-toggle"
              checked={selectedLayer.stripChromaKey}
              onChange={(e) => onUpdateSelectedLayer({ stripChromaKey: e.target.checked })}
              className="accent-[#F5B82E]"
            />
          </label>
        </section>
      )}

      <section className="space-y-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-well)] p-3 text-xs">
        <h3 className="text-xs font-semibold tracking-wider text-slate-200 uppercase">
          Sky &amp; Horizon Atmosphere
        </h3>

        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1 text-[11px] text-slate-300">
            <span>Sky Top</span>
            <div className="flex items-center gap-1.5">
              <input
                type="color"
                data-testid="parallax-sky-top-color"
                value={parallaxConfig.skyTopHex}
                onChange={(e) =>
                  onUpdateConfig({
                    ...parallaxConfig,
                    skyTopHex: e.target.value.toUpperCase(),
                  })
                }
                className="h-6 w-7 cursor-pointer rounded border border-[var(--border-hairline)] bg-transparent"
              />
              <span className="font-mono text-[10px] text-slate-300">
                {parallaxConfig.skyTopHex}
              </span>
            </div>
          </label>

          <label className="space-y-1 text-[11px] text-slate-300">
            <span>Horizon Scatter</span>
            <div className="flex items-center gap-1.5">
              <input
                type="color"
                data-testid="parallax-horizon-color"
                value={parallaxConfig.horizonHex}
                onChange={(e) =>
                  onUpdateConfig({
                    ...parallaxConfig,
                    horizonHex: e.target.value.toUpperCase(),
                  })
                }
                className="h-6 w-7 cursor-pointer rounded border border-[var(--border-hairline)] bg-transparent"
              />
              <span className="font-mono text-[10px] text-slate-300">
                {parallaxConfig.horizonHex}
              </span>
            </div>
          </label>
        </div>

        {palette.length > 0 && (
          <div className="space-y-1">
            <span className="text-[10px] text-[var(--text-muted)]">
              Art Bible Swatches → Horizon
            </span>
            <div className="flex flex-wrap gap-1">
              {palette.slice(0, 12).map((hex) => (
                <button
                  key={hex}
                  type="button"
                  title={`Set horizon scatter to ${hex}`}
                  onClick={() => onUpdateConfig({ ...parallaxConfig, horizonHex: hex })}
                  className="h-4 w-4 rounded border border-white/20 transition-transform hover:scale-110"
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </div>
        )}

        <label className="flex items-center justify-between text-[11px] text-slate-300">
          <span>Snap to Art Bible Palette</span>
          <input
            type="checkbox"
            data-testid="parallax-palette-snap-toggle"
            checked={parallaxConfig.snapToPalette}
            onChange={(e) => onUpdateConfig({ ...parallaxConfig, snapToPalette: e.target.checked })}
            className="accent-[#F5B82E]"
          />
        </label>
      </section>

      <section className="space-y-2 pt-1">
        <button
          type="button"
          data-testid="parallax-save-btn"
          disabled={saving || isGenerating}
          onClick={() => void onSave()}
          className="flex w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? 'Saving Scene...' : 'Save Parallax Scene'}
        </button>

        <button
          type="button"
          data-testid="parallax-download-zip-btn"
          disabled={parallaxConfig.layers.length === 0 || isGenerating}
          onClick={onDownloadZip}
          className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[#F5B82E] px-3 py-2 text-xs font-semibold text-zinc-950 hover:bg-[#fbcb57] disabled:opacity-50"
        >
          <FileArchive className="h-3.5 w-3.5" />
          Download Parallax Bundle (.zip)
        </button>

        {saveNotice && (
          <p data-testid="parallax-save-notice" className="text-[11px] text-emerald-300">
            {saveNotice}
          </p>
        )}
      </section>
    </aside>
  );
}
