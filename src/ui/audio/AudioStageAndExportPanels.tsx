import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import {
  Download,
  FileArchive,
  FolderOutput,
  Play,
  Repeat,
  Save,
  Square,
  Trash2,
} from 'lucide-react';
import type { RecordedSketchResult } from '../../audio/micRecorder';
import type { AudioPostProcessConfig, PcmBuffer } from '../../audio/types';
import { repository } from '../../db/database';
import {
  SFX_SIGNAL_BINDING_VALUES,
  type AudioAsset,
  type SfxSignalBinding,
} from '../../domain/schemas';
import type { AudioWorkerSuccess } from '../../workers/audio.worker';
import { PitchRibbonCanvas } from './PitchRibbonCanvas';

export function drawAudioWaveformToCanvas(
  canvas: HTMLCanvasElement,
  params: {
    readonly raw: PcmBuffer | undefined;
    readonly processed: PcmBuffer | undefined;
    readonly abMode: 'processed' | 'raw';
    readonly rawDurationSec: number;
    readonly cropStartSec: number;
    readonly cropEndSec: number;
    readonly seamlessLoop: boolean;
    readonly loopCrossfadeMs: number;
    readonly displayedDurationSec: number;
  },
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = '#090D16';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#1E293B';
  ctx.fillRect(0, Math.floor(h / 2), w, 1);

  const {
    raw,
    processed,
    abMode,
    rawDurationSec,
    cropStartSec,
    cropEndSec,
    seamlessLoop,
    loopCrossfadeMs,
    displayedDurationSec,
  } = params;
  const primary = abMode === 'raw' ? raw : (processed ?? raw);
  if (!primary || primary.samples.length === 0) return;

  if (abMode === 'processed' && raw && raw.samples.length > 0) {
    const ch = raw.channels;
    const frames = Math.floor(raw.samples.length / ch);
    ctx.fillStyle = 'rgba(100, 116, 139, 0.28)';
    for (let x = 0; x < w; x++) {
      const f0 = Math.floor((x / w) * frames);
      const f1 = Math.max(f0 + 1, Math.floor(((x + 1) / w) * frames));
      let pk = 0;
      for (let f = f0; f < f1 && f < frames; f += Math.max(1, Math.floor((f1 - f0) / 8))) {
        pk = Math.max(pk, Math.abs(raw.samples[f * ch] ?? 0));
      }
      const barH = Math.max(1, Math.round(pk * (h * 0.86)));
      ctx.fillRect(x, Math.floor((h - barH) / 2), 1, barH);
    }
  }

  const ch = primary.channels;
  const frames = Math.floor(primary.samples.length / ch);
  ctx.fillStyle = abMode === 'raw' ? '#38BDF8' : '#6366F1';
  for (let x = 0; x < w; x++) {
    const f0 = Math.floor((x / w) * frames);
    const f1 = Math.max(f0 + 1, Math.floor(((x + 1) / w) * frames));
    let pk = 0;
    for (let f = f0; f < f1 && f < frames; f += Math.max(1, Math.floor((f1 - f0) / 8))) {
      pk = Math.max(pk, Math.abs(primary.samples[f * ch] ?? 0));
    }
    const barH = Math.max(2, Math.round(pk * (h * 0.86)));
    ctx.fillRect(x, Math.floor((h - barH) / 2), 1, barH);
  }

  if (rawDurationSec > 0 && (cropStartSec > 0 || cropEndSec > 0)) {
    const startX = Math.round((cropStartSec / rawDurationSec) * w);
    const endSec = cropEndSec > 0 ? cropEndSec : rawDurationSec;
    const endX = Math.round((endSec / rawDurationSec) * w);
    ctx.fillStyle = 'rgba(2, 6, 23, 0.55)';
    if (startX > 0) ctx.fillRect(0, 0, startX, h);
    if (endX < w) ctx.fillRect(endX, 0, w - endX, h);
    ctx.fillStyle = '#22D3EE';
    ctx.fillRect(Math.max(0, startX), 0, 2, h);
    ctx.fillStyle = '#F59E0B';
    ctx.fillRect(Math.min(w - 2, endX), 0, 2, h);
  }

  if (seamlessLoop && displayedDurationSec > 0) {
    const crossSec = loopCrossfadeMs / 1000;
    const seamX = Math.min(w - 2, Math.max(4, Math.round((crossSec / displayedDurationSec) * w)));
    ctx.fillStyle = '#10B981';
    ctx.fillRect(seamX, 0, 2, h);
  }
}

export interface AudioTransportStageProps {
  readonly loopPlay: boolean;
  readonly abMode: 'processed' | 'raw';
  readonly sourceTab: 'presets' | 'mic-sketch';
  readonly activeVariation: AudioWorkerSuccess['variations'][number] | null;
  readonly displayedDurationSec: number;
  readonly sketchResult: RecordedSketchResult | null;
  readonly waveformCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  readonly postProcess: AudioPostProcessConfig;
  readonly maxCropSec: number;
  readonly workerResult: AudioWorkerSuccess | null;
  readonly selectedVarIdx: number;
  readonly errorMessage: string | null;
  readonly statusNotice: string | null;
  readonly onPlay: () => Promise<void>;
  readonly onStop: () => void;
  readonly onSetLoopPlay: (loop: boolean) => void;
  readonly onToggleAbMode: () => void;
  readonly onSetPostProcess: Dispatch<SetStateAction<AudioPostProcessConfig>>;
  readonly onSetSelectedVarIdx: (idx: number) => void;
}

export function AudioTransportStage({
  loopPlay,
  abMode,
  sourceTab,
  activeVariation,
  displayedDurationSec,
  sketchResult,
  waveformCanvasRef,
  postProcess,
  maxCropSec,
  workerResult,
  selectedVarIdx,
  errorMessage,
  statusNotice,
  onPlay,
  onStop,
  onSetLoopPlay,
  onToggleAbMode,
  onSetPostProcess,
  onSetSelectedVarIdx,
}: AudioTransportStageProps) {
  return (
    <section className="flex min-w-0 flex-col bg-slate-950">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/50 px-4 py-2.5 text-xs">
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="audio-play-btn"
            onClick={() => void onPlay()}
            className="inline-flex items-center gap-1.5 rounded bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
          >
            <Play className="h-3.5 w-3.5" />
            Play
          </button>
          <button
            type="button"
            data-testid="audio-stop-btn"
            onClick={onStop}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-slate-200 hover:bg-slate-700"
          >
            <Square className="h-3.5 w-3.5" />
            Stop
          </button>
          <label className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200">
            <input
              type="checkbox"
              data-testid="audio-loop-toggle"
              checked={loopPlay}
              onChange={(e) => onSetLoopPlay(e.target.checked)}
              className="accent-indigo-500"
            />
            <Repeat className="h-3.5 w-3.5" />
            Loop
          </label>
          <button
            type="button"
            data-testid="audio-ab-toggle"
            onClick={onToggleAbMode}
            className={`rounded border px-2.5 py-1.5 font-medium ${
              abMode === 'raw'
                ? 'border-sky-500/40 bg-sky-500/20 text-sky-200'
                : 'border-indigo-500/40 bg-indigo-500/20 text-indigo-200'
            }`}
          >
            A/B:{' '}
            {abMode === 'raw'
              ? sourceTab === 'mic-sketch'
                ? 'My Hum'
                : 'Raw Source'
              : sourceTab === 'mic-sketch'
                ? 'Transformed Sound'
                : 'Processed DSP'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          <span
            data-testid="audio-input-lufs"
            className="rounded border border-slate-800 bg-slate-900 px-2 py-1 text-slate-400"
          >
            In:{' '}
            {activeVariation && Number.isFinite(activeVariation.inputLufs)
              ? `${activeVariation.inputLufs.toFixed(1)} LUFS`
              : '-∞'}
          </span>
          <span
            data-testid="audio-output-lufs"
            className="rounded border border-indigo-500/40 bg-indigo-500/15 px-2 py-1 font-semibold text-indigo-200"
          >
            Out:{' '}
            {activeVariation && Number.isFinite(activeVariation.outputLufs)
              ? `${activeVariation.outputLufs.toFixed(1)} LUFS`
              : '-∞'}
          </span>
          <span
            data-testid="audio-peak-db"
            className="rounded border border-slate-800 bg-slate-900 px-2 py-1 text-slate-300"
          >
            Peak:{' '}
            {activeVariation && Number.isFinite(activeVariation.peakDb)
              ? `${activeVariation.peakDb.toFixed(1)} dBFS`
              : '-∞'}
          </span>
          <span
            data-testid="audio-duration-badge"
            className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-emerald-200"
          >
            {displayedDurationSec.toFixed(3)}s
          </span>
        </div>
      </div>

      <div className="flex flex-1 flex-col justify-center gap-4 p-6">
        {sourceTab === 'mic-sketch' && (
          <PitchRibbonCanvas
            sketchPcm={sketchResult?.pcm ?? null}
            contour={sketchResult?.contour ?? null}
            melody={sketchResult?.melody ?? null}
            sha256={sketchResult?.sha256 ?? null}
          />
        )}

        <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/40 p-4">
          <canvas
            ref={waveformCanvasRef}
            data-testid="audio-waveform-canvas"
            width={680}
            height={200}
            className="h-[200px] w-full rounded-lg border border-slate-800 bg-slate-950"
          />

          <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
            <label className="space-y-1">
              <div className="flex justify-between text-slate-400">
                <span>Region Crop Start (s)</span>
                <span className="font-mono">{postProcess.cropStartSec.toFixed(2)}s</span>
              </div>
              <input
                type="range"
                data-testid="audio-crop-start"
                min={0}
                max={maxCropSec}
                step={0.05}
                value={postProcess.cropStartSec}
                onChange={(e) =>
                  onSetPostProcess((p) => ({
                    ...p,
                    cropStartSec: Number(e.target.value),
                  }))
                }
                className="w-full accent-cyan-400"
              />
            </label>
            <label className="space-y-1">
              <div className="flex justify-between text-slate-400">
                <span>Region Crop End (0 = full)</span>
                <span className="font-mono">{postProcess.cropEndSec.toFixed(2)}s</span>
              </div>
              <input
                type="range"
                data-testid="audio-crop-end"
                min={0}
                max={maxCropSec}
                step={0.05}
                value={postProcess.cropEndSec}
                onChange={(e) =>
                  onSetPostProcess((p) => ({
                    ...p,
                    cropEndSec: Number(e.target.value),
                  }))
                }
                className="w-full accent-amber-400"
              />
            </label>
          </div>
        </div>

        {workerResult && workerResult.variations.length > 1 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-400">Preview Variation:</span>
            {workerResult.variations.map((v, idx) => (
              <button
                key={v.filenameSuffix}
                type="button"
                data-testid={`audio-var-pill-${idx}`}
                onClick={() => onSetSelectedVarIdx(idx)}
                className={`rounded border px-2 py-1 font-mono text-[11px] ${
                  selectedVarIdx === idx
                    ? 'border-indigo-500 bg-indigo-600 font-semibold text-white'
                    : 'border-slate-700 bg-slate-900 text-slate-300'
                }`}
              >
                #{idx + 1}
              </button>
            ))}
          </div>
        )}

        {errorMessage && (
          <div
            data-testid="audio-error-banner"
            className="rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200"
          >
            {errorMessage}
          </div>
        )}
        {statusNotice && !errorMessage && (
          <div
            data-testid="audio-status-banner"
            className="rounded-lg border border-indigo-500/30 bg-indigo-950/30 px-3 py-2 text-xs text-indigo-200"
          >
            {statusNotice}
          </div>
        )}
      </div>
    </section>
  );
}

export interface AudioExportAsideProps {
  readonly postProcess: AudioPostProcessConfig;
  readonly variationCount: 1 | 4 | 6;
  readonly clipName: string;
  readonly signalBinding: SfxSignalBinding | '';
  readonly hasActiveProject: boolean;
  readonly workerResult: AudioWorkerSuccess | null;
  readonly fsaSupported: boolean;
  readonly audioAssets: readonly AudioAsset[];
  readonly onSetPostProcess: Dispatch<SetStateAction<AudioPostProcessConfig>>;
  readonly onSetVariationCount: (cnt: 1 | 4 | 6) => void;
  readonly onResetVarIdx: () => void;
  readonly onSetClipName: (name: string) => void;
  readonly onSetSignalBinding: (sig: SfxSignalBinding | '') => void;
  readonly onSaveAsset: () => Promise<void>;
  readonly onDownloadZip: () => void;
  readonly onExportLocalFolder: () => Promise<void>;
  readonly onUpdateAudioAssetSignal: (
    assetId: string,
    projectId: string,
    sig: SfxSignalBinding | undefined,
  ) => Promise<void>;
  readonly onPlayWavBlob: (blob: Blob) => Promise<unknown>;
  readonly onDeleteAudioAsset: (assetId: string, projectId: string) => Promise<void>;
}

export async function writeAudioVariationsToDirectory(params: {
  readonly slug: string;
  readonly recipe: unknown;
  readonly variations: readonly {
    readonly filenameSuffix: string;
    readonly wavBytes: Uint8Array;
  }[];
}): Promise<number> {
  const picker = (
    window as Window & {
      showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
    }
  ).showDirectoryPicker;
  if (!picker) return 0;
  const dir = await picker();
  for (const v of params.variations) {
    const fh = await dir.getFileHandle(`${params.slug}${v.filenameSuffix}`, { create: true });
    const writable = await fh.createWritable();
    const copy = new Uint8Array(v.wavBytes.byteLength);
    copy.set(v.wavBytes);
    await writable.write(copy);
    await writable.close();
  }
  const rfh = await dir.getFileHandle(`${params.slug}.audio.recipe.json`, { create: true });
  const rw = await rfh.createWritable();
  await rw.write(`${JSON.stringify(params.recipe, null, 2)}\n`);
  await rw.close();
  return params.variations.length;
}

export function AudioExportAside({
  postProcess,
  variationCount,
  clipName,
  signalBinding,
  hasActiveProject,
  workerResult,
  fsaSupported,
  audioAssets,
  onSetPostProcess,
  onSetVariationCount,
  onResetVarIdx,
  onSetClipName,
  onSetSignalBinding,
  onSaveAsset,
  onDownloadZip,
  onExportLocalFolder,
  onUpdateAudioAssetSignal,
  onPlayWavBlob,
  onDeleteAudioAsset,
}: AudioExportAsideProps) {
  return (
    <aside className="space-y-4 overflow-y-auto border-t border-slate-800 bg-slate-900/70 p-4 lg:border-t-0 lg:border-l">
      <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs">
        <div className="font-semibold text-slate-200">PCM Post-Processor</div>

        <label className="flex items-center justify-between text-slate-300">
          <span>Auto-Trim Leading/Trailing Silence</span>
          <input
            type="checkbox"
            data-testid="audio-trim-toggle"
            checked={postProcess.trimSilence}
            onChange={(e) => onSetPostProcess((p) => ({ ...p, trimSilence: e.target.checked }))}
            className="accent-indigo-500"
          />
        </label>

        <label className="flex items-center justify-between text-slate-300">
          <span>LUFS Loudness Normalize (-1 dBFS)</span>
          <input
            type="checkbox"
            data-testid="audio-lufs-toggle"
            checked={postProcess.normalizeLufs}
            onChange={(e) => onSetPostProcess((p) => ({ ...p, normalizeLufs: e.target.checked }))}
            className="accent-indigo-500"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[11px] text-slate-400">Target Loudness (LUFS)</span>
          <select
            data-testid="audio-lufs-target"
            value={postProcess.targetLufs}
            onChange={(e) =>
              onSetPostProcess((p) => ({ ...p, targetLufs: Number(e.target.value) }))
            }
            className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200"
          >
            <option value={-12}>-12 LUFS (UI / Announcer)</option>
            <option value={-14}>-14 LUFS (SFX / Impacts)</option>
            <option value={-16}>-16 LUFS (BGM Loop / Steps)</option>
            <option value={-20}>-20 LUFS (Biome Ambience)</option>
          </select>
        </label>

        <label className="flex items-center justify-between text-slate-300">
          <span>Seamless Loop Crossfade</span>
          <input
            type="checkbox"
            data-testid="audio-seamless-loop-toggle"
            checked={postProcess.seamlessLoop}
            onChange={(e) => onSetPostProcess((p) => ({ ...p, seamlessLoop: e.target.checked }))}
            className="accent-indigo-500"
          />
        </label>

        {postProcess.seamlessLoop && (
          <label className="block space-y-1">
            <div className="flex justify-between text-[11px] text-slate-400">
              <span>Crossfade Overlap</span>
              <span className="font-mono">{postProcess.loopCrossfadeMs} ms</span>
            </div>
            <input
              type="range"
              data-testid="audio-crossfade-ms"
              min={40}
              max={600}
              step={20}
              value={postProcess.loopCrossfadeMs}
              onChange={(e) =>
                onSetPostProcess((p) => ({ ...p, loopCrossfadeMs: Number(e.target.value) }))
              }
              className="w-full accent-emerald-500"
            />
          </label>
        )}
      </div>

      <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs">
        <div className="font-semibold text-slate-200">Anti-Repetition Variations</div>
        <div className="grid grid-cols-3 gap-1.5">
          {([1, 4, 6] as const).map((cnt) => (
            <button
              key={cnt}
              type="button"
              data-testid={`audio-var-${cnt}`}
              onClick={() => {
                onSetVariationCount(cnt);
                onResetVarIdx();
              }}
              className={`rounded border py-1.5 font-mono text-[11px] font-semibold ${
                variationCount === cnt
                  ? 'border-indigo-500 bg-indigo-600 text-white'
                  : 'border-slate-700 bg-slate-900 text-slate-300'
              }`}
            >
              {cnt}×
            </button>
          ))}
        </div>

        <label className="block space-y-1">
          <span className="text-[11px] text-slate-400">Clip Name</span>
          <input
            type="text"
            data-testid="audio-clip-name-input"
            value={clipName}
            onChange={(e) => onSetClipName(e.target.value)}
            className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[11px] text-slate-400">EventBus Signal Binding</span>
          <select
            data-testid="audio-signal-binding-select"
            value={signalBinding}
            onChange={(e) => onSetSignalBinding(e.target.value as SfxSignalBinding | '')}
            className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-[11px] text-slate-100"
          >
            <option value="">Unbound</option>
            {SFX_SIGNAL_BINDING_VALUES.map((sig) => (
              <option key={sig} value={sig}>
                {sig === 'unused' ? 'unused (explicit)' : `EventBus: ${sig}`}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          data-testid="audio-save-btn"
          disabled={!hasActiveProject || !workerResult}
          onClick={() => void onSaveAsset()}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-emerald-500/40 bg-emerald-500/20 px-3 py-2 font-semibold text-emerald-100 hover:bg-emerald-500/30 disabled:opacity-40"
        >
          <Save className="h-3.5 w-3.5" />
          Save to Project ({variationCount} WAV)
        </button>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            data-testid="audio-download-zip-btn"
            disabled={!workerResult}
            onClick={onDownloadZip}
            className="inline-flex items-center justify-center gap-1.5 rounded bg-indigo-600 px-2.5 py-2 font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            <FileArchive className="h-3.5 w-3.5" />
            Audio ZIP
          </button>
          <button
            type="button"
            data-testid="audio-export-folder-btn"
            disabled={!fsaSupported || !workerResult}
            onClick={() => void onExportLocalFolder()}
            className="inline-flex items-center justify-center gap-1.5 rounded border border-slate-700 bg-slate-800 px-2.5 py-2 text-slate-200 hover:bg-slate-700 disabled:opacity-40"
          >
            <FolderOutput className="h-3.5 w-3.5" />
            Folder
          </button>
        </div>
      </div>

      <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs">
        <div className="flex items-center justify-between font-semibold text-slate-200">
          <span>Saved Audio Bank ({audioAssets.length})</span>
          <Download className="h-3.5 w-3.5 text-slate-400" />
        </div>

        {audioAssets.length === 0 ? (
          <p className="text-[11px] text-slate-500">
            No saved clips yet. Click Save to bind into Sandbox (4F) or 9-Slice (4D).
          </p>
        ) : (
          <div data-testid="audio-saved-list" className="space-y-1.5">
            {audioAssets.map((asset: AudioAsset) => (
              <div
                key={asset.id}
                data-testid={`audio-saved-item-${asset.id}`}
                className="flex items-center justify-between gap-2 rounded border border-slate-800 bg-slate-900/70 px-2.5 py-1.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-slate-200">{asset.name}</div>
                  <div className="font-mono text-[10px] text-slate-400">
                    {asset.lufs.toFixed(1)} LUFS · {asset.durationSec.toFixed(2)}s ·{' '}
                    {Math.max(1, asset.variationBlobIds.length)} var
                  </div>
                </div>
                <select
                  aria-label={`EventBus signal for ${asset.name}`}
                  data-testid={`audio-saved-signal-${asset.id}`}
                  value={asset.eventSignal ?? ''}
                  onChange={(e) => {
                    const nextVal = e.target.value as SfxSignalBinding | '';
                    void onUpdateAudioAssetSignal(asset.id, asset.projectId, nextVal || undefined);
                  }}
                  className="rounded border border-slate-700 bg-slate-950 px-1 py-0.5 font-mono text-[10px] text-slate-200"
                >
                  <option value="">Unbound</option>
                  {SFX_SIGNAL_BINDING_VALUES.map((sig) => (
                    <option key={sig} value={sig}>
                      {sig}
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      void repository.getBlob(asset.wavBlobId).then((b) => {
                        if (b) {
                          void onPlayWavBlob(b.bytes);
                        }
                      })
                    }
                    className="rounded border border-slate-700 bg-slate-800 p-1 text-emerald-300 hover:bg-slate-700"
                    title="Play saved clip"
                  >
                    <Play className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    data-testid={`audio-delete-${asset.id}`}
                    onClick={() => void onDeleteAudioAsset(asset.id, asset.projectId)}
                    className="rounded border border-rose-500/30 bg-rose-500/10 p-1 text-rose-300 hover:bg-rose-500/20"
                    title="Delete saved clip"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
