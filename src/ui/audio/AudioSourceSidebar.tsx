import type { Dispatch, SetStateAction } from 'react';
import { AlertTriangle, Dices, Mic, Music, Sparkles } from 'lucide-react';
import type { ContourTimbrePatch } from '../../audio/contourPatchSchema';
import type { GOOGLE_AUDIO_PRESETS } from '../../audio/googlePresets';

export type GoogleAudioPreset = (typeof GOOGLE_AUDIO_PRESETS)[number];
import type { HumToSoundRoute } from '../../audio/humToSoundProvider';
import type { RecordedSketchResult } from '../../audio/micRecorder';
import type {
  AudioCategory,
  GoogleAudioRoute,
  PcmBuffer,
  ProceduralSfxParams,
} from '../../audio/types';
import type { ScreenRoute } from '../../store/useAppStore';
import { MicSketchPanel, type HumQuickChipId } from './MicSketchPanel';

const TTS_VOICES = ['Fenrir', 'Puck', 'Charon', 'Kore', 'Aoede'] as const;
const VOCAL_TAG_CHIPS = ['<grunt>', '<chuckle>', '<gasp>', '<sigh>', '<pause>'] as const;

export interface AudioSourceSidebarProps {
  readonly appRoute: ScreenRoute;
  readonly signalBinding: string;
  readonly sourceTab: 'presets' | 'mic-sketch';
  readonly isRecordingMic: boolean;
  readonly sketchResult: RecordedSketchResult | null;
  readonly humRoute: HumToSoundRoute;
  readonly contourPatch: ContourTimbrePatch;
  readonly humPrompt: string;
  readonly ttsVoice: string;
  readonly ttsStyle: string;
  readonly abMode: 'processed' | 'raw';
  readonly isGeneratingRemote: boolean;
  readonly micVuLevel: number;
  readonly micElapsedSec: number;
  readonly costLabel: string;
  readonly categoryFilter: 'all' | AudioCategory;
  readonly visiblePresets: readonly GoogleAudioPreset[];
  readonly selectedPresetId: string;
  readonly route: GoogleAudioRoute;
  readonly modelId: string;
  readonly ttsScript: string;
  readonly nonVocalTags: readonly string[];
  readonly bpm: number;
  readonly mood: string;
  readonly promptText: string;
  readonly attachSprite: boolean;
  readonly synthParams: ProceduralSfxParams;
  readonly onSetSourceTab: (tab: 'presets' | 'mic-sketch') => void;
  readonly onClearError: () => void;
  readonly onStopRecording: () => Promise<void>;
  readonly onStartRecording: () => Promise<void>;
  readonly onUploadWavSketch: (file: File) => Promise<void>;
  readonly onSetHumRoute: (route: HumToSoundRoute) => void;
  readonly onSetHumRemotePcm: (pcm: PcmBuffer | null) => void;
  readonly onSetHumModelId: (modelId: string) => void;
  readonly onSetHumPrompt: (prompt: string) => void;
  readonly onSetTtsVoice: (voice: string) => void;
  readonly onSetTtsStyle: (style: string) => void;
  readonly onSetContourPatch: (patch: ContourTimbrePatch) => void;
  readonly onApplyHumChip: (chipId: HumQuickChipId) => void;
  readonly onTransformHumSketch: () => Promise<void>;
  readonly onToggleAbMode: () => void;
  readonly onPlay: () => Promise<void>;
  readonly onSetCategoryFilter: (cat: 'all' | AudioCategory) => void;
  readonly onSelectPreset: (presetId: string) => void;
  readonly onSetRoute: (route: GoogleAudioRoute) => void;
  readonly onSetModelId: (modelId: string) => void;
  readonly onSetSourcePcm: (pcm: PcmBuffer | null) => void;
  readonly onSetTtsScript: Dispatch<SetStateAction<string>>;
  readonly onSetBpm: (bpm: number) => void;
  readonly onSetMood: (mood: string) => void;
  readonly onSetPromptText: (prompt: string) => void;
  readonly onSetAttachSprite: (attach: boolean) => void;
  readonly onGenerateAudio: () => Promise<void>;
  readonly onSetSynthParams: Dispatch<SetStateAction<ProceduralSfxParams>>;
}

export function AudioSourceSidebar({
  appRoute,
  signalBinding,
  sourceTab,
  isRecordingMic,
  sketchResult,
  humRoute,
  contourPatch,
  humPrompt,
  ttsVoice,
  ttsStyle,
  abMode,
  isGeneratingRemote,
  micVuLevel,
  micElapsedSec,
  costLabel,
  categoryFilter,
  visiblePresets,
  selectedPresetId,
  route,
  modelId,
  ttsScript,
  nonVocalTags,
  bpm,
  mood,
  promptText,
  attachSprite,
  synthParams,
  onSetSourceTab,
  onClearError,
  onStopRecording,
  onStartRecording,
  onUploadWavSketch,
  onSetHumRoute,
  onSetHumRemotePcm,
  onSetHumModelId,
  onSetHumPrompt,
  onSetTtsVoice,
  onSetTtsStyle,
  onSetContourPatch,
  onApplyHumChip,
  onTransformHumSketch,
  onToggleAbMode,
  onPlay,
  onSetCategoryFilter,
  onSelectPreset,
  onSetRoute,
  onSetModelId,
  onSetSourcePcm,
  onSetTtsScript,
  onSetBpm,
  onSetMood,
  onSetPromptText,
  onSetAttachSprite,
  onGenerateAudio,
  onSetSynthParams,
}: AudioSourceSidebarProps) {
  return (
    <aside className="space-y-4 overflow-y-auto border-b border-slate-800 bg-slate-900/70 p-4 lg:border-r lg:border-b-0">
      <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-800 bg-slate-950 p-1 text-[11px]">
        <button
          type="button"
          data-testid="audio-tab-presets"
          onClick={() => {
            if (isRecordingMic) {
              void onStopRecording();
            }
            onSetSourceTab('presets');
            onClearError();
          }}
          className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 font-semibold transition-colors ${
            sourceTab === 'presets'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-300 hover:bg-slate-900'
          }`}
        >
          <Music className="h-3.5 w-3.5" />
          Presets &amp; Google
        </button>
        <button
          type="button"
          data-testid="audio-tab-mic-sketch"
          onClick={() => {
            onSetSourceTab('mic-sketch');
            onClearError();
          }}
          className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 font-semibold transition-colors ${
            sourceTab === 'mic-sketch'
              ? 'bg-cyan-600 text-white'
              : 'text-slate-300 hover:bg-slate-900'
          }`}
        >
          <Mic className="h-3.5 w-3.5" />
          Mic Sketch
        </button>
      </div>

      {sourceTab === 'mic-sketch' && appRoute.screen === 'audio' && appRoute.cueSlug && (
        <div
          data-testid="audio-hum-manifest-banner"
          className="rounded-md border border-cyan-500/40 bg-cyan-950/35 px-3 py-2 text-[11px] text-cyan-100"
        >
          Linked from Asset Needs cue{' '}
          <span className="font-mono font-semibold">{appRoute.cueSlug}</span> · EventBus:{' '}
          <span className="font-mono font-semibold">{signalBinding || 'unbound'}</span>
        </div>
      )}

      {sourceTab === 'mic-sketch' ? (
        <MicSketchPanel
          isActiveTab={sourceTab === 'mic-sketch'}
          sketchResult={sketchResult}
          humRoute={humRoute}
          contourPatch={contourPatch}
          promptText={humPrompt}
          ttsVoice={ttsVoice}
          ttsStyle={ttsStyle}
          abMode={abMode}
          isRecording={isRecordingMic}
          isTransforming={isGeneratingRemote}
          vuLevel={micVuLevel}
          recordingSec={micElapsedSec}
          onStartRecording={() => void onStartRecording()}
          onStopRecording={() => void onStopRecording()}
          onUploadWav={(file) => void onUploadWavSketch(file)}
          onSelectRoute={(nextRoute) => {
            onSetHumRoute(nextRoute);
            if (nextRoute === 'local-contour') {
              onSetHumRemotePcm(null);
              onSetHumModelId('local-contour-follow');
            } else if (nextRoute === 'hum-to-timbre') {
              onSetHumRemotePcm(null);
              onSetHumModelId('gemini-2.5-flash');
            } else if (nextRoute === 'hum-to-lyria') {
              onSetHumModelId('lyria-3-clip-preview');
            } else if (nextRoute === 'hum-to-tts') {
              onSetHumModelId('gemini-3.8-flash-tts');
            }
          }}
          onChangePrompt={onSetHumPrompt}
          onChangeTtsVoice={onSetTtsVoice}
          onChangeTtsStyle={onSetTtsStyle}
          onChangePatch={onSetContourPatch}
          onApplyChip={onApplyHumChip}
          onTransformSketch={() => void onTransformHumSketch()}
          onToggleAbMode={onToggleAbMode}
          onPlayAb={() => void onPlay()}
        />
      ) : (
        <>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-xs font-semibold tracking-wider text-slate-200 uppercase">
                <Music className="h-3.5 w-3.5 text-indigo-400" />
                Google Audio Presets (12)
              </h2>
              <span
                data-testid="audio-cost-badge"
                className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-200"
              >
                {costLabel}
              </span>
            </div>

            <div className="flex flex-wrap gap-1 text-[11px]">
              {(['all', 'sfx', 'ui', 'voice', 'music', 'ambience'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  data-testid={`audio-cat-${cat}`}
                  onClick={() => onSetCategoryFilter(cat)}
                  className={`rounded border px-2 py-0.5 uppercase ${
                    categoryFilter === cat
                      ? 'border-indigo-500 bg-indigo-600 font-semibold text-white'
                      : 'border-slate-700 bg-slate-950 text-slate-300'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="grid max-h-48 grid-cols-1 gap-1.5 overflow-y-auto pr-1">
              {visiblePresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`audio-preset-${preset.id}`}
                  onClick={() => onSelectPreset(preset.id)}
                  className={`flex items-center justify-between rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors ${
                    selectedPresetId === preset.id
                      ? 'border-indigo-500 bg-indigo-600/20 text-white'
                      : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <span className="font-medium">{preset.label}</span>
                  <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                    {preset.route}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
            <label className="block space-y-1">
              <span className="font-semibold text-slate-200">Generation Route</span>
              <select
                data-testid="audio-route-select"
                value={route}
                onChange={(e) => {
                  const nextRoute = e.target.value as GoogleAudioRoute;
                  onSetRoute(nextRoute);
                  if (nextRoute === 'lyria-clip') onSetModelId('lyria-3-clip-preview');
                  if (nextRoute === 'lyria-full') onSetModelId('lyria-3.5');
                  if (nextRoute === 'gemini-tts') onSetModelId('gemini-3.8-flash-tts');
                  if (nextRoute === 'gemini-to-synth') onSetModelId('gemini-2.5-flash');
                  if (nextRoute === 'local-synth') onSetSourcePcm(null);
                }}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-200"
              >
                <option value="local-synth">Local Procedural Synth ($0.00)</option>
                <option value="gemini-to-synth">Sprite-to-SFX Gemini JSON (~$0.001)</option>
                <option value="gemini-tts">Gemini 3.8 TTS Barks (~$0.005)</option>
                <option value="lyria-clip">Lyria 3 Clip (~$0.04)</option>
                <option value="lyria-full">Lyria 3.5 Full Track (~$0.08)</option>
              </select>
            </label>

            {route === 'gemini-tts' ? (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-400">Voice</span>
                    <select
                      data-testid="audio-tts-voice"
                      value={ttsVoice}
                      onChange={(e) => onSetTtsVoice(e.target.value)}
                      className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                    >
                      {TTS_VOICES.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-400">TTS Model</span>
                    <select
                      data-testid="audio-tts-model"
                      value={modelId}
                      onChange={(e) => onSetModelId(e.target.value)}
                      className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                    >
                      <option value="gemini-3.8-flash-tts">gemini-3.8-flash-tts</option>
                      <option value="gemini-3.8-flash-lite-tts">gemini-3.8-flash-lite-tts</option>
                    </select>
                  </label>
                </div>
                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-400">Style Direction</span>
                  <input
                    type="text"
                    data-testid="audio-tts-style"
                    value={ttsStyle}
                    onChange={(e) => onSetTtsStyle(e.target.value)}
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-400">Script (Vocal Tags)</span>
                  <textarea
                    rows={2}
                    data-testid="audio-tts-script"
                    value={ttsScript}
                    onChange={(e) => onSetTtsScript(e.target.value)}
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                  />
                </label>
                <div className="flex flex-wrap gap-1">
                  {VOCAL_TAG_CHIPS.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => onSetTtsScript((prev) => `${prev.trim()} ${tag}`.trim())}
                      className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 hover:bg-slate-800"
                    >
                      {tag}
                    </button>
                  ))}
                </div>
                {nonVocalTags.length > 0 && (
                  <div
                    data-testid="audio-vocal-tag-warning"
                    className="flex items-start gap-1.5 rounded border border-amber-500/40 bg-amber-950/40 p-2 text-[10px] text-amber-200"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      Avoid non-vocal SFX tags ({nonVocalTags.join(', ')}) in Gemini TTS scripts.
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {(route === 'lyria-clip' || route === 'lyria-full') && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-400">BPM</span>
                      <input
                        type="number"
                        min={60}
                        max={200}
                        value={bpm}
                        onChange={(e) => onSetBpm(Number(e.target.value))}
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-400">Mood</span>
                      <input
                        type="text"
                        value={mood}
                        onChange={(e) => onSetMood(e.target.value)}
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                      />
                    </label>
                  </div>
                )}

                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-400">Audio Prompt</span>
                  <textarea
                    rows={2}
                    data-testid="audio-prompt-input"
                    value={promptText}
                    onChange={(e) => onSetPromptText(e.target.value)}
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                  />
                </label>

                <label className="flex items-center gap-2 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    data-testid="audio-attach-sprite-toggle"
                    checked={attachSprite}
                    onChange={(e) => onSetAttachSprite(e.target.checked)}
                    className="accent-indigo-500"
                  />
                  Attach Active Sprite / Art Bible Refs
                </label>
              </div>
            )}

            <button
              type="button"
              data-testid="audio-generate-btn"
              disabled={isGeneratingRemote}
              onClick={() => void onGenerateAudio()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {isGeneratingRemote
                ? 'Generating...'
                : route === 'local-synth'
                  ? 'Render Local Synth ($0.00)'
                  : `Generate with Google (${costLabel})`}
            </button>
          </div>

          {(route === 'local-synth' || route === 'gemini-to-synth') && (
            <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-200">3-Layer Synth Patch</span>
                <button
                  type="button"
                  data-testid="audio-mutate-seed-btn"
                  onClick={() =>
                    onSetSynthParams((prev) => ({
                      ...prev,
                      seed: ((prev.seed + 137) * 3) >>> 0,
                    }))
                  }
                  className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-800"
                >
                  <Dices className="h-3 w-3" />
                  Seed #{synthParams.seed}
                </button>
              </div>

              <label className="block space-y-1">
                <div className="flex justify-between text-[11px] text-slate-400">
                  <span>Body Start Hz</span>
                  <span data-testid="audio-body-start-hz" className="font-mono">
                    {Math.round(synthParams.bodyStartHz)} Hz
                  </span>
                </div>
                <input
                  type="range"
                  data-testid="audio-body-start-slider"
                  min={30}
                  max={2000}
                  value={Math.round(synthParams.bodyStartHz)}
                  onChange={(e) =>
                    onSetSynthParams((p) => ({ ...p, bodyStartHz: Number(e.target.value) }))
                  }
                  className="w-full accent-indigo-500"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between text-[11px] text-slate-400">
                  <span>Transient Attack Gain</span>
                  <span className="font-mono">{synthParams.transientGain.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={synthParams.transientGain}
                  onChange={(e) =>
                    onSetSynthParams((p) => ({ ...p, transientGain: Number(e.target.value) }))
                  }
                  className="w-full accent-indigo-500"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between text-[11px] text-slate-400">
                  <span>Noise Tail Gain</span>
                  <span className="font-mono">{synthParams.noiseGain.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={synthParams.noiseGain}
                  onChange={(e) =>
                    onSetSynthParams((p) => ({ ...p, noiseGain: Number(e.target.value) }))
                  }
                  className="w-full accent-indigo-500"
                />
              </label>
            </div>
          )}
        </>
      )}
    </aside>
  );
}
