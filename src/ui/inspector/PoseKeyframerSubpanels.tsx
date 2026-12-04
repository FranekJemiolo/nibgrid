import { useEffect, useMemo, useRef } from 'react';
import {
  Copy,
  FileArchive,
  GitBranch,
  Layers,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { EntityDefinition } from '../../domain/entitySchema';
import { sanitizeEntitySlug } from '../../domain/entitySchema';
import type {
  ArtMode,
  PoseClipDefinitionSchemaType,
  Project,
  ProviderConfig,
} from '../../domain/schemas';
import { POSE_CYCLE_PRESETS, type PoseCyclePresetId } from '../../processing/posePresets';
import { AUTO_ROUTE_PROVIDER_ID } from '../../providers/taskRouter';
import {
  renderOpenPoseFrame,
  type PoseKeyframe,
  type RgbTriplet,
} from '../../processing/poseRigCore';
import type { RgbaBuffer } from '../../processing/types';
import { ScrubInput } from '../primitives/ScrubInput';

export function drawRgbaToCanvas(
  canvas: HTMLCanvasElement | null,
  buf: RgbaBuffer,
  artMode: ArtMode,
  overlays?: readonly {
    readonly buf: RgbaBuffer;
    readonly tintRgb: RgbTriplet;
    readonly alpha: number;
  }[],
): void {
  if (!canvas) return;
  const w = Math.max(1, buf.width);
  const h = Math.max(1, buf.height);
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.imageSmoothingEnabled = artMode !== 'pixel-art';
  ctx.clearRect(0, 0, w, h);

  if (overlays && overlays.length > 0) {
    for (const ov of overlays) {
      const tinted = new Uint8ClampedArray(ov.buf.data.length);
      for (let i = 0; i < ov.buf.data.length; i += 4) {
        const a = ov.buf.data[i + 3] ?? 0;
        if (a <= 8) continue;
        tinted[i] = Math.round((ov.buf.data[i] ?? 0) * 0.35 + ov.tintRgb[0] * 0.65);
        tinted[i + 1] = Math.round((ov.buf.data[i + 1] ?? 0) * 0.35 + ov.tintRgb[1] * 0.65);
        tinted[i + 2] = Math.round((ov.buf.data[i + 2] ?? 0) * 0.35 + ov.tintRgb[2] * 0.65);
        tinted[i + 3] = Math.round(a * ov.alpha);
      }
      const off = document.createElement('canvas');
      off.width = Math.max(1, ov.buf.width);
      off.height = Math.max(1, ov.buf.height);
      const offCtx = off.getContext('2d');
      if (offCtx) {
        offCtx.putImageData(new ImageData(tinted, off.width, off.height), 0, 0);
        ctx.drawImage(off, 0, 0, w, h);
      }
    }
  }

  const mainOff = document.createElement('canvas');
  mainOff.width = w;
  mainOff.height = h;
  const mainCtx = mainOff.getContext('2d');
  if (mainCtx) {
    mainCtx.putImageData(new ImageData(new Uint8ClampedArray(buf.data), w, h), 0, 0);
    ctx.drawImage(mainOff, 0, 0, w, h);
  }
}

export function PoseFrameThumb({
  buffer,
  openPoseFrame,
  artMode,
}: {
  readonly buffer?: RgbaBuffer;
  readonly openPoseFrame: PoseKeyframe;
  readonly artMode: ArtMode;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const displayBuf = useMemo(
    () => buffer ?? renderOpenPoseFrame(openPoseFrame, 48, 48),
    [buffer, openPoseFrame],
  );
  useEffect(() => {
    drawRgbaToCanvas(ref.current, displayBuf, artMode);
  }, [artMode, displayBuf]);
  return (
    <canvas
      ref={ref}
      className="h-11 w-11 rounded border border-[var(--border-hairline)] bg-[#111115]"
      style={{ imageRendering: artMode === 'pixel-art' ? 'pixelated' : 'auto' }}
    />
  );
}

export interface PoseTimelineStripProps {
  readonly poseClip: PoseClipDefinitionSchemaType;
  readonly artMode: ArtMode;
  readonly safeIdx: number;
  readonly playing: boolean;
  readonly generatedFrames: readonly RgbaBuffer[];
  readonly rerollingIdx: number | null;
  readonly onTogglePlay: () => void;
  readonly onAddFrame: () => void;
  readonly onInterpolateNext: () => void;
  readonly onDeleteFrame: () => void;
  readonly onSelectFrameIdx: (idx: number) => void;
  readonly onRerollFrame: (idx: number) => Promise<void>;
  readonly onChangeClip: (next: PoseClipDefinitionSchemaType) => void;
}

export function PoseTimelineStrip({
  poseClip,
  artMode,
  safeIdx,
  playing,
  generatedFrames,
  rerollingIdx,
  onTogglePlay,
  onAddFrame,
  onInterpolateNext,
  onDeleteFrame,
  onSelectFrameIdx,
  onRerollFrame,
  onChangeClip,
}: PoseTimelineStripProps) {
  return (
    <div
      data-testid="pose-timeline-strip"
      className="space-y-2 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="pose-play-btn"
            onClick={onTogglePlay}
            className="inline-flex items-center gap-1 rounded bg-[#F5B82E] px-2.5 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-[#fbcb57]"
          >
            {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            {playing ? 'Pause' : 'Play'}
          </button>
          <button
            type="button"
            data-testid="pose-add-frame-btn"
            onClick={onAddFrame}
            className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2 py-1 text-[11px] text-slate-200 hover:border-[#F5B82E]/50"
          >
            <Plus className="h-3 w-3" />
            Add
          </button>
          <button
            type="button"
            data-testid="pose-dup-frame-btn"
            onClick={onAddFrame}
            className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2 py-1 text-[11px] text-slate-200 hover:border-[#F5B82E]/50"
          >
            <Copy className="h-3 w-3" />
            Dup
          </button>
          <button
            type="button"
            data-testid="pose-interp-frame-btn"
            onClick={onInterpolateNext}
            className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2 py-1 text-[11px] text-slate-200 hover:border-[#F5B82E]/50"
          >
            <Layers className="h-3 w-3" />
            Interp
          </button>
          <button
            type="button"
            data-testid="pose-del-frame-btn"
            disabled={poseClip.frames.length <= 1}
            onClick={onDeleteFrame}
            className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2 py-1 text-[11px] text-slate-200 hover:border-rose-500/50 disabled:opacity-40"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>

        <div className="flex items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-slate-300">
            <input
              type="checkbox"
              data-testid="pose-loop-toggle"
              checked={poseClip.loop}
              onChange={(e) => onChangeClip({ ...poseClip, loop: e.target.checked })}
              className="accent-[#F5B82E]"
            />
            Loop
          </label>
          <div className="w-32">
            <ScrubInput
              label="FPS"
              value={poseClip.fps}
              min={4}
              max={24}
              step={1}
              testId="pose-fps-scrub"
              onChange={(v) => onChangeClip({ ...poseClip, fps: Math.round(v) })}
            />
          </div>
        </div>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1">
        {poseClip.frames.map((kf, idx) => (
          <div
            key={kf.id}
            className={`flex shrink-0 flex-col items-center gap-1 rounded border p-1 ${
              idx === safeIdx
                ? 'border-[#F5B82E] bg-[#F5B82E]/10'
                : 'border-[var(--border-hairline)] bg-[var(--bg-well)]'
            }`}
          >
            <button
              type="button"
              data-testid={`pose-frame-thumb-${idx}`}
              onClick={() => onSelectFrameIdx(idx)}
              className="focus:outline-none"
            >
              <PoseFrameThumb buffer={generatedFrames[idx]} openPoseFrame={kf} artMode={artMode} />
            </button>
            <div className="flex w-full items-center justify-between px-0.5 text-[10px] font-mono text-slate-300">
              <span>F{idx + 1}</span>
              <button
                type="button"
                data-testid={`pose-reroll-frame-${idx}`}
                disabled={rerollingIdx === idx}
                title={`Regenerate Frame ${idx + 1}`}
                onClick={() => void onRerollFrame(idx)}
                className="rounded p-0.5 text-slate-300 hover:bg-slate-700 hover:text-[#F5B82E] disabled:opacity-40"
              >
                <RefreshCw
                  className={`h-2.5 w-2.5 ${rerollingIdx === idx ? 'animate-spin' : ''}`}
                />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export interface PoseExportDrawerProps {
  readonly project: Project;
  readonly poseClip: PoseClipDefinitionSchemaType;
  readonly generatedCount: number;
  readonly entities: readonly EntityDefinition[];
  readonly selectedEntityId: string;
  readonly saving: boolean;
  readonly generating: boolean;
  readonly committing: boolean;
  readonly statusNotice: string | null;
  readonly onChangeSelectedEntityId: (id: string) => void;
  readonly onSave: () => Promise<void>;
  readonly onCommitToEntity: () => Promise<void>;
  readonly onDownloadZip: () => void;
}

export function PoseExportDrawer({
  project,
  poseClip,
  generatedCount,
  entities,
  selectedEntityId,
  saving,
  generating,
  committing,
  statusNotice,
  onChangeSelectedEntityId,
  onSave,
  onCommitToEntity,
  onDownloadZip,
}: PoseExportDrawerProps) {
  return (
    <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
      <h4 className="text-xs font-semibold tracking-wider text-slate-200 uppercase">
        M25 Entity &amp; Export
      </h4>

      <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] p-2.5 text-[11px] text-slate-300">
        <div className="flex justify-between">
          <span>Clip Slug</span>
          <span className="font-mono text-slate-100">{sanitizeEntitySlug(poseClip.slug)}</span>
        </div>
        <div className="mt-1 flex justify-between">
          <span>Keyframes</span>
          <span data-testid="pose-frame-count" className="font-mono text-slate-100">
            {poseClip.frames.length} frames
          </span>
        </div>
        <div className="mt-1 flex justify-between">
          <span>Generated Cells</span>
          <span data-testid="pose-generated-count" className="font-mono text-emerald-300">
            {generatedCount}/{poseClip.frames.length}
          </span>
        </div>
      </div>

      <label className="block space-y-1">
        <span className="text-[11px] font-medium text-slate-300">Target M25 Entity</span>
        <select
          data-testid="pose-entity-select"
          value={selectedEntityId}
          onChange={(e) => onChangeSelectedEntityId(e.target.value)}
          className="w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2 py-1.5 text-xs text-slate-100 focus:border-[#F5B82E] focus:outline-none"
        >
          {entities.length === 0 ? (
            <option value="">Create New Entity ({project.name || 'Hero'})</option>
          ) : (
            entities.map((ent) => (
              <option key={ent.id} value={ent.id}>
                {ent.displayName} ({ent.slug})
              </option>
            ))
          )}
        </select>
      </label>

      <div className="space-y-2 border-t border-[var(--border-hairline)] pt-3">
        <button
          type="button"
          data-testid="pose-save-btn"
          disabled={saving || generating}
          onClick={() => void onSave()}
          className="flex w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? 'Saving Clip...' : 'Save Pose Clip'}
        </button>

        <button
          type="button"
          data-testid="pose-commit-entity-btn"
          disabled={committing || generating}
          onClick={() => void onCommitToEntity()}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[#F5B82E]/50 bg-[#F5B82E]/15 px-3 py-2 text-xs font-semibold text-[#F5B82E] hover:bg-[#F5B82E]/25 disabled:opacity-50"
        >
          <Layers className="h-3.5 w-3.5" />
          {committing ? 'Committing...' : 'Commit Clip to Active M25 Entity'}
        </button>

        <button
          type="button"
          data-testid="pose-download-zip-btn"
          onClick={onDownloadZip}
          className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[#F5B82E] px-3 py-2 text-xs font-semibold text-zinc-950 hover:bg-[#fbcb57]"
        >
          <FileArchive className="h-3.5 w-3.5" />
          Download Sprite Sheet ZIP
        </button>

        {statusNotice && (
          <p data-testid="pose-status-notice" className="text-[11px] text-emerald-300">
            {statusNotice}
          </p>
        )}
      </div>
    </aside>
  );
}

const PRESET_ORDER: readonly PoseCyclePresetId[] = [
  'run_6f',
  'melee_slash_5f',
  'jump_4f',
  'idle_4f',
];

export interface PoseRigControlSidebarProps {
  readonly poseClip: PoseClipDefinitionSchemaType;
  readonly costLabel: string;
  readonly useIk: boolean;
  readonly mirrorLimbs: boolean;
  readonly showPropArc: boolean;
  readonly lockPalette: boolean;
  readonly selectedProviderId: string;
  readonly activeProviderId: string;
  readonly providers: readonly ProviderConfig[];
  readonly generating: boolean;
  readonly errorMsg: string | null;
  readonly onChangeClip: (next: PoseClipDefinitionSchemaType) => void;
  readonly onSelectPreset: (pid: PoseCyclePresetId) => void;
  readonly onToggleIk: (v: boolean) => void;
  readonly onToggleMirror: (v: boolean) => void;
  readonly onTogglePropArc: (v: boolean) => void;
  readonly onToggleLockPalette: (v: boolean) => void;
  readonly onChangeProviderId: (id: string) => void;
  readonly onGenerateCycle: () => Promise<void>;
}

export function PoseRigControlSidebar({
  poseClip,
  costLabel,
  useIk,
  mirrorLimbs,
  showPropArc,
  lockPalette,
  selectedProviderId,
  activeProviderId,
  providers,
  generating,
  errorMsg,
  onChangeClip,
  onSelectPreset,
  onToggleIk,
  onToggleMirror,
  onTogglePropArc,
  onToggleLockPalette,
  onChangeProviderId,
  onGenerateCycle,
}: PoseRigControlSidebarProps) {
  return (
    <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <GitBranch className="h-3.5 w-3.5 text-[#F5B82E]" />
          <h3 className="text-xs font-semibold tracking-wider text-slate-200 uppercase">
            Pose Keyframer
          </h3>
        </div>
        <span
          data-testid="pose-cost-badge"
          className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-300"
        >
          {costLabel}
        </span>
      </div>

      <label className="block space-y-1">
        <span className="text-[11px] font-medium text-slate-300">Clip Name</span>
        <input
          type="text"
          data-testid="pose-clip-slug-input"
          value={poseClip.slug}
          onChange={(e) => onChangeClip({ ...poseClip, slug: e.target.value })}
          className="w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2 py-1 font-mono text-xs text-slate-100 focus:border-[#F5B82E] focus:outline-none"
        />
      </label>

      <div className="space-y-1.5">
        <span className="block text-[11px] font-medium text-slate-300">Cycle Presets</span>
        <div className="grid grid-cols-2 gap-1.5">
          {PRESET_ORDER.map((pid) => {
            const preset = POSE_CYCLE_PRESETS[pid];
            const active =
              poseClip.slug === preset.slug && poseClip.frames.length === preset.frames.length;
            return (
              <button
                key={pid}
                type="button"
                data-testid={`pose-preset-${pid}`}
                onClick={() => onSelectPreset(pid)}
                className={`rounded border px-2 py-1.5 text-left text-[11px] font-medium ${
                  active
                    ? 'border-[#F5B82E] bg-[#F5B82E]/15 text-[#F5B82E]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-well)] text-slate-300 hover:text-white'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2 border-t border-[var(--border-hairline)] pt-2.5 text-xs text-slate-200">
        <label className="flex cursor-pointer items-center justify-between">
          <span>2-Bone IK (Wrists / Ankles)</span>
          <input
            type="checkbox"
            data-testid="pose-ik-toggle"
            checked={useIk}
            onChange={(e) => onToggleIk(e.target.checked)}
            className="accent-[#F5B82E]"
          />
        </label>
        <label className="flex cursor-pointer items-center justify-between">
          <span>Auto-Mirror Limbs</span>
          <input
            type="checkbox"
            data-testid="pose-mirror-toggle"
            checked={mirrorLimbs}
            onChange={(e) => onToggleMirror(e.target.checked)}
            className="accent-[#F5B82E]"
          />
        </label>
        <label className="flex cursor-pointer items-center justify-between">
          <span>Show Weapon / Prop Arc</span>
          <input
            type="checkbox"
            data-testid="pose-prop-toggle"
            checked={showPropArc}
            onChange={(e) => onTogglePropArc(e.target.checked)}
            className="accent-[#F5B82E]"
          />
        </label>
        <label className="flex cursor-pointer items-center justify-between">
          <span>Lock to Art Bible Palette</span>
          <input
            type="checkbox"
            data-testid="pose-lock-palette-toggle"
            checked={lockPalette}
            onChange={(e) => onToggleLockPalette(e.target.checked)}
            className="accent-[#F5B82E]"
          />
        </label>
      </div>

      <div className="space-y-2 border-t border-[var(--border-hairline)] pt-2.5">
        <label className="block space-y-1">
          <span className="text-[11px] font-medium text-slate-300">Conditioning Provider</span>
          <select
            data-testid="pose-provider-select"
            value={
              selectedProviderId === AUTO_ROUTE_PROVIDER_ID
                ? AUTO_ROUTE_PROVIDER_ID
                : activeProviderId
            }
            onChange={(e) => onChangeProviderId(e.target.value)}
            className="w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2 py-1.5 text-xs text-slate-100 focus:border-[#F5B82E] focus:outline-none"
          >
            <option value={AUTO_ROUTE_PROVIDER_ID}>Auto-Route (Task Routing Table)</option>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.displayName}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          data-testid="pose-generate-btn"
          disabled={generating}
          onClick={() => void onGenerateCycle()}
          className="flex w-full items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          <Sparkles className="h-3.5 w-3.5" />
          {generating ? 'Generating Cycle...' : 'Generate Sprite Cycle (AI)'}
        </button>

        {errorMsg && (
          <p data-testid="pose-error-banner" className="text-[11px] text-rose-300">
            {errorMsg}
          </p>
        )}
      </div>
    </aside>
  );
}
