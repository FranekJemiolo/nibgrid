import { useEffect, useMemo, useRef, useState } from 'react';
import { AudioSourceSidebar } from './AudioSourceSidebar';
import {
  AudioExportAside,
  AudioTransportStage,
  drawAudioWaveformToCanvas,
  writeAudioVariationsToDirectory,
} from './AudioStageAndExportPanels';
import { STARTER_CONTOUR_PATCHES, type ContourTimbrePatch } from '../../audio/contourPatchSchema';
import {
  GOOGLE_AUDIO_PRESETS,
  compileAudioPresetPrompt,
  getGoogleAudioPreset,
} from '../../audio/googlePresets';
import {
  estimateGoogleAudioCost,
  invokeGoogleAudioRoute,
  type LyriaReferenceImage,
} from '../../audio/googleAudioProvider';
import { getProviderForTask } from '../../providers/taskRouter';
import { invokeHumToSoundRoute, type HumToSoundRoute } from '../../audio/humToSoundProvider';
import {
  ingestWavSketchBytes,
  MicRecorder,
  type RecordedSketchResult,
} from '../../audio/micRecorder';
import { AudioPlaybackEngine, decodeAudioBytesToPcm } from '../../audio/playbackEngine';
import { detectNonVocalSfxTags } from '../../audio/synthResponseSchema';
import type {
  AudioCategory,
  AudioPostProcessConfig,
  GoogleAudioRoute,
  PcmBuffer,
  ProceduralSfxParams,
} from '../../audio/types';
import { repository } from '../../db/database';
import { inferEventSignalForSfxCue } from '../../domain/audioGameplay';
import { createDefaultAudioPostProcessConfig, type SfxSignalBinding } from '../../domain/schemas';
import { buildAudioRecipe, packageAudioZip } from '../../export/audioExport';
import { supportsFileSystemAccess } from '../../export/fsAccess';
import { toAssetSlug, triggerBlobDownload } from '../../export/zipPackager';
import { uint8ToBase64 } from '../../processing/png';
import { createMonotonicRequestGuard } from '../../workers/postprocessClient';
import { runAudioPipelineInWorker } from '../../workers/audioClient';
import { type AudioWorkerSuccess } from '../../workers/audio.worker';
import { useAppStore } from '../../store/useAppStore';
import { type HumQuickChipId } from './MicSketchPanel';

export function AudioFoundry() {
  const {
    route: appRoute,
    activeProject,
    spriteNodes,
    audioAssets,
    providers,
    routingTable,
    providerAvailability,
    setLastRoutingNotice,
    checkAndReserveBudget,
    recordCostLedgerEntry,
    setVaultOpen,
    saveAudioAssetRecord,
    updateAudioAssetSignal,
    deleteAudioAssetRecord,
    setManifestSfxDisposition,
  } = useAppStore();

  const initialPreset = useMemo(() => getGoogleAudioPreset('sfx-sprite-impact'), []);

  const [categoryFilter, setCategoryFilter] = useState<'all' | AudioCategory>('all');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(initialPreset.id);
  const [route, setRoute] = useState<GoogleAudioRoute>('local-synth');
  const [modelId, setModelId] = useState<string>(initialPreset.modelId);
  const [clipName, setClipName] = useState<string>(initialPreset.label);

  // Prompt / Voice / Music authoring inputs
  const [promptText, setPromptText] = useState<string>(() =>
    compileAudioPresetPrompt(initialPreset.promptTemplate, {
      subject: activeProject?.name || '2D warrior sprite',
      biome: 'dark dungeon',
      mood: 'punchy retro indie',
      bpm: 128,
    }),
  );
  const [bpm, setBpm] = useState<number>(128);
  const [mood, setMood] = useState<string>('punchy retro indie');
  const [attachSprite, setAttachSprite] = useState<boolean>(
    Boolean(initialPreset.attachActiveSpriteImage),
  );
  const [ttsVoice, setTtsVoice] = useState<string>('Fenrir');
  const [ttsStyle, setTtsStyle] = useState<string>(
    'Gritty armored warrior taking a sudden physical hit, short sharp exertion, dry studio mic',
  );
  const [ttsScript, setTtsScript] = useState<string>('<grunt> Agh!');

  // Procedural 3-layer synth state & external decoded PCM state
  const [synthParams, setSynthParams] = useState<ProceduralSfxParams>(
    initialPreset.fallbackSynthParams,
  );
  const [sourcePcm, setSourcePcm] = useState<PcmBuffer | null>(null);
  const [postProcess, setPostProcess] = useState<AudioPostProcessConfig>(() => ({
    ...createDefaultAudioPostProcessConfig(),
    ...initialPreset.postProcessDefaults,
  }));
  const [variationCount, setVariationCount] = useState<1 | 4 | 6>(4);
  const [selectedVarIdx, setSelectedVarIdx] = useState<number>(0);

  // Hum-to-Sound (Mic Sketch) state (M15)
  const [sourceTab, setSourceTab] = useState<'presets' | 'mic-sketch'>(() =>
    appRoute.screen === 'audio' && appRoute.initialSourceTab === 'mic-sketch'
      ? 'mic-sketch'
      : 'presets',
  );
  const [signalBinding, setSignalBinding] = useState<SfxSignalBinding | ''>(() =>
    appRoute.screen === 'audio' && appRoute.cueSlug
      ? (inferEventSignalForSfxCue(appRoute.cueSlug) ?? '')
      : (inferEventSignalForSfxCue(initialPreset.label) ?? ''),
  );
  const [sketchResult, setSketchResult] = useState<RecordedSketchResult | null>(null);
  const [humRoute, setHumRoute] = useState<HumToSoundRoute>('local-contour');
  const [humModelId, setHumModelId] = useState<string>('local-contour-follow');
  const [contourPatch, setContourPatch] = useState<ContourTimbrePatch>(
    () => STARTER_CONTOUR_PATCHES[0]!.patch,
  );
  const [humPrompt, setHumPrompt] = useState<string>(STARTER_CONTOUR_PATCHES[0]!.promptHint);
  const [humRemotePcm, setHumRemotePcm] = useState<PcmBuffer | null>(null);
  const [isRecordingMic, setIsRecordingMic] = useState<boolean>(false);
  const [micVuLevel, setMicVuLevel] = useState<number>(0);
  const [micElapsedSec, setMicElapsedSec] = useState<number>(0);

  // Transport & UI state
  const [workerResult, setWorkerResult] = useState<AudioWorkerSuccess | null>(null);
  const [abMode, setAbMode] = useState<'processed' | 'raw'>('processed');
  const [loopPlay, setLoopPlay] = useState<boolean>(false);
  const [isGeneratingRemote, setIsGeneratingRemote] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const waveformCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const playerRef = useRef<AudioPlaybackEngine | null>(null);
  const micRecorderRef = useRef<MicRecorder | null>(null);
  const requestGuardRef = useRef(createMonotonicRequestGuard());
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const engine = new AudioPlaybackEngine();
    playerRef.current = engine;
    const guard = requestGuardRef.current;
    return () => {
      guard.invalidate();
      abortControllerRef.current?.abort();
      micRecorderRef.current?.dispose();
      micRecorderRef.current = null;
      void engine.dispose();
      playerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (appRoute.screen !== 'audio') return;
    if (appRoute.initialSourceTab === 'mic-sketch') {
      setSourceTab('mic-sketch');
    }
    if (appRoute.cueSlug) {
      setClipName(appRoute.cueSlug);
      setSignalBinding(inferEventSignalForSfxCue(appRoute.cueSlug) ?? '');
    }
    if (appRoute.cuePrompt) {
      setHumPrompt(appRoute.cuePrompt);
      setPromptText(appRoute.cuePrompt);
    }
  }, [appRoute]);

  const handleSelectPreset = (presetId: string) => {
    const preset = getGoogleAudioPreset(presetId);
    setSelectedPresetId(preset.id);
    setRoute(preset.route);
    setModelId(preset.modelId);
    setClipName(preset.label);
    setSynthParams(preset.fallbackSynthParams);
    setSourcePcm(null);
    setSelectedVarIdx(0);
    setAttachSprite(Boolean(preset.attachActiveSpriteImage));
    setPromptText(
      compileAudioPresetPrompt(preset.promptTemplate, {
        subject: activeProject?.name || '2D warrior sprite',
        biome: 'dark dungeon',
        mood,
        bpm,
      }),
    );
    if (preset.ttsConfig) {
      setTtsVoice(preset.ttsConfig.defaultVoice);
      setTtsStyle(preset.ttsConfig.styleDirection);
      setTtsScript(preset.ttsConfig.sampleScript);
    }
    setPostProcess({
      ...createDefaultAudioPostProcessConfig(),
      trimSilence: preset.postProcessDefaults.trimSilence,
      silenceThresholdDb: preset.postProcessDefaults.silenceThresholdDb ?? -48,
      targetLufs: preset.postProcessDefaults.targetLufs,
      seamlessLoop: preset.postProcessDefaults.seamlessLoop,
      loopCrossfadeMs: preset.postProcessDefaults.loopCrossfadeMs,
      pitchShiftPercent: preset.postProcessDefaults.pitchShiftPercent,
      cropStartSec: 0,
      cropEndSec: 0,
    });
    setVariationCount(preset.postProcessDefaults.variationCount);
    setErrorMessage(null);
  };

  // Run pure-TS audio synthesis + DSP + variations inside Dedicated Audio Web Worker
  useEffect(() => {
    const token = requestGuardRef.current.next();

    if (sourceTab === 'mic-sketch') {
      if (!sketchResult) {
        setWorkerResult(null);
        return;
      }
      const useRemotePcm =
        humRemotePcm !== null && (humRoute === 'hum-to-lyria' || humRoute === 'hum-to-tts');
      void runAudioPipelineInWorker({
        sourceKind: useRemotePcm ? 'pcm' : 'contour',
        ...(useRemotePcm
          ? { rawPcm: humRemotePcm }
          : {
              rawPcm: sketchResult.pcm,
              contour: sketchResult.contour,
              contourPatch,
            }),
        postProcess,
        variationCount,
        seed: synthParams.seed,
      })
        .then((res) => {
          if (!requestGuardRef.current.isCurrent(token)) return;
          setWorkerResult(res);
        })
        .catch((err: unknown) => {
          if (!requestGuardRef.current.isCurrent(token)) return;
          setErrorMessage(err instanceof Error ? err.message : 'Audio worker processing failed.');
        });
      return;
    }

    const useRawPcm = sourcePcm !== null && route !== 'local-synth' && route !== 'gemini-to-synth';

    void runAudioPipelineInWorker({
      sourceKind: useRawPcm ? 'pcm' : 'procedural',
      ...(useRawPcm ? { rawPcm: sourcePcm } : { synthParams }),
      postProcess,
      variationCount,
      seed: synthParams.seed,
    })
      .then((res) => {
        if (!requestGuardRef.current.isCurrent(token)) return;
        setWorkerResult(res);
      })
      .catch((err: unknown) => {
        if (!requestGuardRef.current.isCurrent(token)) return;
        setErrorMessage(err instanceof Error ? err.message : 'Audio worker processing failed.');
      });
  }, [
    sourceTab,
    sketchResult,
    humRoute,
    humRemotePcm,
    contourPatch,
    synthParams,
    sourcePcm,
    postProcess,
    variationCount,
    route,
  ]);

  const rawDurationSec = useMemo(() => {
    const pcm = workerResult?.rawPcm;
    if (!pcm) return 0;
    const frames = Math.floor(pcm.samples.length / pcm.channels);
    return frames / Math.max(1, pcm.sampleRate);
  }, [workerResult?.rawPcm]);

  const effectiveRawPcm = useMemo(
    () => (sourceTab === 'mic-sketch' && sketchResult ? sketchResult.pcm : workerResult?.rawPcm),
    [sourceTab, sketchResult, workerResult?.rawPcm],
  );

  const activeVariation =
    workerResult?.variations[
      Math.min(selectedVarIdx, Math.max(0, (workerResult?.variations.length ?? 1) - 1))
    ] ??
    workerResult?.variations[0] ??
    null;

  const displayedDurationSec = useMemo(() => {
    const targetPcm = abMode === 'raw' ? effectiveRawPcm : activeVariation?.buffer;
    if (!targetPcm) return 0;
    return (
      Math.floor(targetPcm.samples.length / targetPcm.channels) / Math.max(1, targetPcm.sampleRate)
    );
  }, [abMode, effectiveRawPcm, activeVariation?.buffer]);

  // Draw interactive Canvas2D waveform with pre-trim ghost region, crop handles & loop seam
  useEffect(() => {
    const canvas = waveformCanvasRef.current;
    if (!canvas) return;
    drawAudioWaveformToCanvas(canvas, {
      raw: effectiveRawPcm,
      processed: activeVariation?.buffer,
      abMode,
      rawDurationSec,
      cropStartSec: postProcess.cropStartSec,
      cropEndSec: postProcess.cropEndSec,
      seamlessLoop: postProcess.seamlessLoop,
      loopCrossfadeMs: postProcess.loopCrossfadeMs,
      displayedDurationSec,
    });
  }, [
    workerResult,
    effectiveRawPcm,
    activeVariation,
    abMode,
    rawDurationSec,
    postProcess.cropStartSec,
    postProcess.cropEndSec,
    postProcess.seamlessLoop,
    postProcess.loopCrossfadeMs,
    displayedDurationSec,
  ]);

  const nonVocalTags = useMemo(
    () => (route === 'gemini-tts' ? detectNonVocalSfxTags(ttsScript) : []),
    [route, ttsScript],
  );

  const costEstimate = useMemo(() => estimateGoogleAudioCost(route, modelId), [route, modelId]);

  const loadReferenceAttachments = async (): Promise<{
    spritePngBase64?: string;
    lyriaRefs: LyriaReferenceImage[];
  }> => {
    const lyriaRefs: LyriaReferenceImage[] = [];
    let spritePngBase64: string | undefined;

    if (attachSprite) {
      const targetNode = spriteNodes[spriteNodes.length - 1];
      const blobId = targetNode?.processedBlobId ?? targetNode?.imageBlobId;
      if (blobId) {
        const rec = await repository.getBlob(blobId);
        if (rec) {
          const bytes = new Uint8Array(await rec.bytes.arrayBuffer());
          spritePngBase64 = uint8ToBase64(bytes);
          lyriaRefs.push({ base64: spritePngBase64, mimeType: rec.mimeType || 'image/png' });
        }
      }
      if (route === 'lyria-full' && activeProject) {
        for (const refId of activeProject.artBible.goldenReferenceBlobIds.slice(0, 9)) {
          const rec = await repository.getBlob(refId);
          if (rec) {
            const bytes = new Uint8Array(await rec.bytes.arrayBuffer());
            lyriaRefs.push({
              base64: uint8ToBase64(bytes),
              mimeType: rec.mimeType || 'image/png',
            });
          }
        }
      }
    }

    return { spritePngBase64, lyriaRefs };
  };

  const handleGenerateAudio = async () => {
    setErrorMessage(null);
    setStatusNotice(null);

    if (route === 'local-synth') {
      setSourcePcm(null);
      setSynthParams((prev) => ({ ...prev, seed: (prev.seed + 1) >>> 0 }));
      setStatusNotice('Rendered procedural 3-layer synth locally ($0.00).');
      return;
    }

    const audioTask = route === 'lyria-clip' || route === 'lyria-full' ? 'music-composer' : 'audio';
    const resolvedTask = getProviderForTask(audioTask, {
      providers,
      routingTable,
      availability: providerAvailability,
    });
    setLastRoutingNotice(resolvedTask.fallbackNotice);
    const cred =
      resolvedTask.config.kind === 'gemini' && resolvedTask.config.apiKey.trim()
        ? {
            providerId: resolvedTask.config.id,
            apiKey: resolvedTask.config.apiKey.trim(),
            baseUrl: resolvedTask.config.endpointUrl,
          }
        : null;
    if (!cred) {
      setErrorMessage(
        'No enabled Gemini API key found in Provider Vault. Add your key or switch to Local Synth ($0.00).',
      );
      setVaultOpen(true);
      return;
    }

    const audioEst = estimateGoogleAudioCost(route, modelId);
    if (!checkAndReserveBudget(audioEst.estimatedUsd, audioTask)) {
      setErrorMessage(useAppStore.getState().budgetBanner ?? 'Project budget cap reached.');
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsGeneratingRemote(true);
    const startedAt = performance.now();

    try {
      const { spritePngBase64, lyriaRefs } = await loadReferenceAttachments();
      const res = await invokeGoogleAudioRoute({
        route,
        modelId,
        apiKey: cred.apiKey,
        baseUrl: cred.baseUrl,
        providerId: cred.providerId,
        prompt: promptText,
        spritePngBase64,
        referenceImages: lyriaRefs,
        voiceName: ttsVoice,
        styleDirection: ttsStyle,
        script: ttsScript,
        seed: synthParams.seed,
        signal: controller.signal,
      });
      recordCostLedgerEntry({
        projectId: activeProject?.id ?? 'global',
        task: audioTask,
        providerId: cred.providerId,
        modelId: res.modelId,
        estimatedUsd: audioEst.estimatedUsd,
        actualUsd: audioEst.estimatedUsd,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        status: 'completed',
      });

      if (res.kind === 'synth-params') {
        setSourcePcm(null);
        setSynthParams(res.params);
        setStatusNotice(`Gemini (${res.modelId}) synthesized procedural patch parameters cleanly.`);
      } else if (res.kind === 'pcm') {
        setSourcePcm(res.pcm);
        setStatusNotice(`Decoded audio clip from Google (${res.modelId}).`);
      } else {
        const decoded = await decodeAudioBytesToPcm(res.bytes);
        setSourcePcm(decoded);
        setStatusNotice(`Decoded ${res.mimeType} audio clip from Google (${res.modelId}).`);
      }
    } catch (err: unknown) {
      recordCostLedgerEntry({
        projectId: activeProject?.id ?? 'global',
        task: audioTask,
        providerId: cred.providerId,
        modelId,
        estimatedUsd: audioEst.estimatedUsd,
        actualUsd: 0,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        status: 'failed',
      });
      setErrorMessage(err instanceof Error ? err.message : 'Google Audio generation failed.');
    } finally {
      setIsGeneratingRemote(false);
    }
  };

  const handleStartRecording = async () => {
    setErrorMessage(null);
    setStatusNotice(null);
    try {
      micRecorderRef.current?.dispose();
      const recorder = new MicRecorder({
        maxDurationSec: 10,
        onLevel: (rms, elapsedSec) => {
          setMicVuLevel(rms);
          setMicElapsedSec(elapsedSec);
        },
        onAutoStop: (res) => {
          setSketchResult(res);
          setHumRemotePcm(null);
          setSelectedVarIdx(0);
          setIsRecordingMic(false);
          setMicVuLevel(0);
          setClipName((prev) =>
            prev === initialPreset.label || !prev.trim() ? 'Mic Hum Sketch' : prev,
          );
          setStatusNotice(
            `Captured ${res.contour.durationSec.toFixed(2)}s sketch (${res.melody.detectedBpm} BPM, ${res.melody.dominantKey}).`,
          );
        },
      });
      micRecorderRef.current = recorder;
      await recorder.start();
      setMicElapsedSec(0);
      setIsRecordingMic(true);
    } catch (err: unknown) {
      micRecorderRef.current?.dispose();
      micRecorderRef.current = null;
      setIsRecordingMic(false);
      setMicVuLevel(0);
      setErrorMessage(
        err instanceof Error ? err.message : 'Microphone capture failed or permission denied.',
      );
    }
  };

  const handleStopRecording = async () => {
    const rec = micRecorderRef.current;
    if (!rec) {
      setIsRecordingMic(false);
      return;
    }
    try {
      const res = await rec.stop();
      if (res) {
        setSketchResult(res);
        setHumRemotePcm(null);
        setSelectedVarIdx(0);
        setStatusNotice(
          `Captured ${res.contour.durationSec.toFixed(2)}s sketch (${res.melody.detectedBpm} BPM, ${res.melody.dominantKey}).`,
        );
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to stop recording.');
    } finally {
      setIsRecordingMic(false);
      setMicVuLevel(0);
      rec.dispose();
      if (micRecorderRef.current === rec) {
        micRecorderRef.current = null;
      }
    }
  };

  const handleUploadWavSketch = async (file: File) => {
    setErrorMessage(null);
    setStatusNotice(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const res = await ingestWavSketchBytes(bytes);
      setSketchResult(res);
      setHumRemotePcm(null);
      setSelectedVarIdx(0);
      const baseName = file.name.replace(/\.wav$/i, '').trim();
      if (baseName && !clipName.trim().toLowerCase().startsWith('sfx:')) {
        setClipName(baseName);
        if (!signalBinding) {
          setSignalBinding(inferEventSignalForSfxCue(baseName) ?? '');
        }
      }
      setStatusNotice(
        `Loaded ${file.name} (${res.contour.durationSec.toFixed(2)}s, ${res.melody.detectedBpm} BPM, ${res.melody.dominantKey}).`,
      );
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to ingest .wav sketch.');
    }
  };

  const handleApplyHumChip = (chipId: HumQuickChipId) => {
    setErrorMessage(null);
    const chipMap: Record<'scifi' | 'engine' | 'impact' | 'melody', string> = {
      scifi: 'scifi-weapon',
      engine: 'engine-rev',
      impact: 'heavy-impact',
      melody: 'chiptune-melody',
    };
    if (chipId === 'lyria') {
      setHumRoute('hum-to-lyria');
      setHumModelId('lyria-3-clip-preview');
      setHumPrompt('Transform hummed melody into punchy retro indie game boss track');
      setClipName('Hum Lyria Clip');
      return;
    }
    if (chipId === 'bark') {
      setHumRoute('hum-to-tts');
      setHumModelId('gemini-3.8-flash-tts');
      setHumPrompt('Convert vocal rhythm and cadence into a gritty armored warrior monster bark');
      setClipName('Hum Monster Bark');
      return;
    }
    const starter =
      STARTER_CONTOUR_PATCHES.find((s) => s.id === chipMap[chipId]) ?? STARTER_CONTOUR_PATCHES[0]!;
    setHumRoute('local-contour');
    setHumModelId('local-contour-follow');
    setHumRemotePcm(null);
    setContourPatch(starter.patch);
    setHumPrompt(starter.promptHint);
    setClipName(starter.label);
  };

  const handleTransformHumSketch = async () => {
    if (!sketchResult) return;
    setErrorMessage(null);
    setStatusNotice(null);

    if (humRoute === 'local-contour') {
      setHumRemotePcm(null);
      setHumModelId('local-contour-follow');
      setSynthParams((prev) => ({ ...prev, seed: (prev.seed + 1) >>> 0 }));
      setStatusNotice('Rendered contour-following synthesis locally ($0.00).');
      return;
    }

    const humTask = humRoute === 'hum-to-lyria' ? 'music-composer' : 'audio';
    const resolvedTask = getProviderForTask(humTask, {
      providers,
      routingTable,
      availability: providerAvailability,
    });
    setLastRoutingNotice(resolvedTask.fallbackNotice);
    const cred =
      resolvedTask.config.kind === 'gemini' && resolvedTask.config.apiKey.trim()
        ? {
            providerId: resolvedTask.config.id,
            apiKey: resolvedTask.config.apiKey.trim(),
            baseUrl: resolvedTask.config.endpointUrl,
          }
        : null;
    if (!cred) {
      setErrorMessage(
        'No enabled Gemini API key found in Provider Vault. Add your key or use Local Contour ($0.00).',
      );
      setVaultOpen(true);
      return;
    }

    const mappedHumRoute: GoogleAudioRoute =
      humRoute === 'hum-to-lyria'
        ? 'lyria-clip'
        : humRoute === 'hum-to-tts'
          ? 'gemini-tts'
          : 'gemini-to-synth';
    const humEst = estimateGoogleAudioCost(mappedHumRoute);
    if (!checkAndReserveBudget(humEst.estimatedUsd, humTask)) {
      setErrorMessage(useAppStore.getState().budgetBanner ?? 'Project budget cap reached.');
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsGeneratingRemote(true);
    const startedAt = performance.now();

    try {
      const res = await invokeHumToSoundRoute({
        route: humRoute,
        apiKey: cred.apiKey,
        baseUrl: cred.baseUrl,
        providerId: cred.providerId,
        prompt:
          humRoute === 'hum-to-tts' && (ttsVoice || ttsStyle)
            ? `${humPrompt} (prefer voice: ${ttsVoice}; direction: ${ttsStyle})`
            : humPrompt,
        humWavBytes: sketchResult.wavBytes,
        melodySummary: sketchResult.melody,
        signal: controller.signal,
      });
      recordCostLedgerEntry({
        projectId: activeProject?.id ?? 'global',
        task: humTask,
        providerId: cred.providerId,
        modelId: res.modelId,
        estimatedUsd: humEst.estimatedUsd,
        actualUsd: humEst.estimatedUsd,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        status: 'completed',
      });

      setHumModelId(res.modelId);
      if (res.kind === 'timbre-patch') {
        setHumRemotePcm(null);
        setContourPatch(res.patch);
        setStatusNotice(
          `Gemini (${res.modelId}) styled ContourTimbrePatch (${res.patch.oscShape}, octave ${res.patch.octaveShift}).`,
        );
      } else if (res.kind === 'pcm') {
        setHumRemotePcm(res.pcm);
        if (res.ttsMeta) {
          setTtsVoice(res.ttsMeta.voiceName);
          setTtsStyle(res.ttsMeta.styleDirection);
          setTtsScript(res.ttsMeta.script);
        }
        setStatusNotice(`Rendered vocal cadence output via Google (${res.modelId}).`);
      } else {
        const decoded = await decodeAudioBytesToPcm(res.bytes);
        setHumRemotePcm(decoded);
        setStatusNotice(`Decoded ${res.mimeType} clip via Google (${res.modelId}).`);
      }
    } catch (err: unknown) {
      recordCostLedgerEntry({
        projectId: activeProject?.id ?? 'global',
        task: humTask,
        providerId: cred.providerId,
        modelId: humModelId || mappedHumRoute,
        estimatedUsd: humEst.estimatedUsd,
        actualUsd: 0,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        status: 'failed',
      });
      setErrorMessage(err instanceof Error ? err.message : 'Hum-to-Sound route failed.');
    } finally {
      setIsGeneratingRemote(false);
    }
  };

  const handlePlay = async () => {
    const pcm = abMode === 'raw' ? effectiveRawPcm : activeVariation?.buffer;
    if (!pcm || !playerRef.current) return;
    await playerRef.current.playPcm(pcm, { loop: loopPlay });
  };

  const handleStop = () => {
    playerRef.current?.stop();
  };

  const resolveEffectivePersistenceMeta = () => {
    const mappedGoogleRoute: GoogleAudioRoute =
      sourceTab === 'mic-sketch'
        ? humRoute === 'hum-to-lyria'
          ? 'lyria-clip'
          : humRoute === 'hum-to-tts'
            ? 'gemini-tts'
            : humRoute === 'hum-to-timbre'
              ? 'gemini-to-synth'
              : 'local-synth'
        : route;

    const effectivePresetId = sourceTab === 'mic-sketch' ? 'mic-sketch' : selectedPresetId;
    const effectiveModelId = sourceTab === 'mic-sketch' ? humModelId : modelId;
    const activeAudioSketch =
      sourceTab === 'mic-sketch' && sketchResult
        ? {
            sketchSha256: sketchResult.sha256,
            durationSec: sketchResult.contour.durationSec,
            humRoute,
            ...(humRoute === 'local-contour' || humRoute === 'hum-to-timbre'
              ? { contourPatch }
              : {}),
            detectedBpm: sketchResult.melody.detectedBpm,
            dominantKey: sketchResult.melody.dominantKey,
          }
        : undefined;

    return {
      mappedGoogleRoute,
      effectivePresetId,
      effectiveModelId,
      activeAudioSketch,
    };
  };

  const handleSaveAsset = async () => {
    if (!activeProject || !workerResult || workerResult.variations.length === 0) return;
    const primary = workerResult.variations[0]!;
    const primaryCopy = new Uint8Array(primary.wavBytes.byteLength);
    primaryCopy.set(primary.wavBytes);
    const primaryBlob = await repository.storeBlob(
      new Blob([primaryCopy.buffer], { type: 'audio/wav' }),
      'audio/wav',
    );

    const varBlobIds: string[] = [];
    for (const v of workerResult.variations) {
      const copy = new Uint8Array(v.wavBytes.byteLength);
      copy.set(v.wavBytes);
      const rec = await repository.storeBlob(
        new Blob([copy.buffer], { type: 'audio/wav' }),
        'audio/wav',
      );
      varBlobIds.push(rec.id);
    }

    const { mappedGoogleRoute, effectivePresetId, effectiveModelId, activeAudioSketch } =
      resolveEffectivePersistenceMeta();
    const frames = Math.floor(primary.buffer.samples.length / primary.buffer.channels);
    const trimmedName = clipName.trim() || 'Untitled Audio';
    const effectiveSignal = signalBinding || inferEventSignalForSfxCue(trimmedName) || undefined;
    const saved = await saveAudioAssetRecord({
      id: globalThis.crypto.randomUUID(),
      projectId: activeProject.id,
      name: trimmedName,
      presetId: effectivePresetId,
      route: mappedGoogleRoute,
      modelId: effectiveModelId,
      wavBlobId: primaryBlob.id,
      variationBlobIds: varBlobIds,
      ...(effectiveSignal ? { eventSignal: effectiveSignal } : {}),
      ...(sourceTab === 'presets' && sourcePcm === null ? { synthParams } : {}),
      ...(activeAudioSketch ? { audioSketch: activeAudioSketch } : {}),
      postProcess,
      lufs: Number.isFinite(primary.outputLufs) ? Number(primary.outputLufs.toFixed(2)) : -60,
      durationSec: Number((frames / Math.max(1, primary.buffer.sampleRate)).toFixed(4)),
      createdAt: new Date().toISOString(),
    });
    if (trimmedName.toLowerCase().startsWith('sfx:') && effectiveSignal) {
      await setManifestSfxDisposition(activeProject.id, trimmedName, effectiveSignal);
    }
    setStatusNotice(`Saved "${saved.name}" (${workerResult.variations.length} WAVs) to IndexedDB.`);
  };

  const buildCurrentRecipeAndSlug = () => {
    if (!workerResult || workerResult.variations.length === 0) {
      throw new Error('No audio variation rendered yet.');
    }
    const { mappedGoogleRoute, effectivePresetId, effectiveModelId, activeAudioSketch } =
      resolveEffectivePersistenceMeta();
    const slug = toAssetSlug(clipName || effectivePresetId || 'audio-sfx');
    const resolvedRecipeTask = getProviderForTask('audio', {
      providers,
      routingTable,
      availability: providerAvailability,
    });
    const secretCandidates = providers.map((p) => p.apiKey).filter(Boolean);
    const recipe = buildAudioRecipe({
      slug,
      assetName: clipName.trim() || effectivePresetId,
      presetId: effectivePresetId,
      route: mappedGoogleRoute,
      modelId: effectiveModelId,
      promptOrScript:
        sourceTab === 'mic-sketch' ? humPrompt : route === 'gemini-tts' ? ttsScript : promptText,
      ...(sourceTab === 'presets' && sourcePcm === null ? { synthParams } : {}),
      ...(activeAudioSketch ? { audioSketch: activeAudioSketch } : {}),
      postProcess,
      variations: workerResult.variations,
      secretsToRedact: [resolvedRecipeTask.config.apiKey, ...secretCandidates],
    });
    return { slug, recipe, variations: workerResult.variations };
  };

  const handleDownloadZip = () => {
    try {
      const { slug, recipe, variations } = buildCurrentRecipeAndSlug();
      const zipBytes = packageAudioZip({ slug, variations, recipe });
      const copy = new Uint8Array(zipBytes.byteLength);
      copy.set(zipBytes);
      triggerBlobDownload(
        new Blob([copy.buffer], { type: 'application/zip' }),
        `${slug}-audio.zip`,
      );
      setStatusNotice(`Exported ${variations.length} WAV file(s) + ${slug}.audio.recipe.json.`);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to export audio ZIP.');
    }
  };

  const handleExportLocalFolder = async () => {
    if (!supportsFileSystemAccess()) return;
    try {
      const count = await writeAudioVariationsToDirectory(buildCurrentRecipeAndSlug());
      if (count > 0) {
        setStatusNotice(`Exported ${count} WAV(s) to local folder.`);
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setErrorMessage(err instanceof Error ? err.message : 'Local folder export failed.');
    }
  };

  const visiblePresets = useMemo(
    () =>
      categoryFilter === 'all'
        ? GOOGLE_AUDIO_PRESETS
        : GOOGLE_AUDIO_PRESETS.filter((p) => p.category === categoryFilter),
    [categoryFilter],
  );

  const fsaSupported = supportsFileSystemAccess();
  const maxCropSec = Math.max(0.25, Number(rawDurationSec.toFixed(2)) || 1.0);

  return (
    <div
      data-testid="audio-foundry"
      className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)_320px]"
    >
      <AudioSourceSidebar
        appRoute={appRoute}
        signalBinding={signalBinding}
        sourceTab={sourceTab}
        isRecordingMic={isRecordingMic}
        sketchResult={sketchResult}
        humRoute={humRoute}
        contourPatch={contourPatch}
        humPrompt={humPrompt}
        ttsVoice={ttsVoice}
        ttsStyle={ttsStyle}
        abMode={abMode}
        isGeneratingRemote={isGeneratingRemote}
        micVuLevel={micVuLevel}
        micElapsedSec={micElapsedSec}
        costLabel={costEstimate.label}
        categoryFilter={categoryFilter}
        visiblePresets={visiblePresets}
        selectedPresetId={selectedPresetId}
        route={route}
        modelId={modelId}
        ttsScript={ttsScript}
        nonVocalTags={nonVocalTags}
        bpm={bpm}
        mood={mood}
        promptText={promptText}
        attachSprite={attachSprite}
        synthParams={synthParams}
        onSetSourceTab={setSourceTab}
        onClearError={() => setErrorMessage(null)}
        onStopRecording={handleStopRecording}
        onStartRecording={handleStartRecording}
        onUploadWavSketch={handleUploadWavSketch}
        onSetHumRoute={setHumRoute}
        onSetHumRemotePcm={setHumRemotePcm}
        onSetHumModelId={setHumModelId}
        onSetHumPrompt={setHumPrompt}
        onSetTtsVoice={setTtsVoice}
        onSetTtsStyle={setTtsStyle}
        onSetContourPatch={setContourPatch}
        onApplyHumChip={handleApplyHumChip}
        onTransformHumSketch={handleTransformHumSketch}
        onToggleAbMode={() => setAbMode((m) => (m === 'processed' ? 'raw' : 'processed'))}
        onPlay={handlePlay}
        onSetCategoryFilter={setCategoryFilter}
        onSelectPreset={handleSelectPreset}
        onSetRoute={setRoute}
        onSetModelId={setModelId}
        onSetSourcePcm={setSourcePcm}
        onSetTtsScript={setTtsScript}
        onSetBpm={setBpm}
        onSetMood={setMood}
        onSetPromptText={setPromptText}
        onSetAttachSprite={setAttachSprite}
        onGenerateAudio={handleGenerateAudio}
        onSetSynthParams={setSynthParams}
      />

      <AudioTransportStage
        loopPlay={loopPlay}
        abMode={abMode}
        sourceTab={sourceTab}
        activeVariation={activeVariation}
        displayedDurationSec={displayedDurationSec}
        sketchResult={sketchResult}
        waveformCanvasRef={waveformCanvasRef}
        postProcess={postProcess}
        maxCropSec={maxCropSec}
        workerResult={workerResult}
        selectedVarIdx={selectedVarIdx}
        errorMessage={errorMessage}
        statusNotice={statusNotice}
        onPlay={handlePlay}
        onStop={handleStop}
        onSetLoopPlay={setLoopPlay}
        onToggleAbMode={() => setAbMode((m) => (m === 'processed' ? 'raw' : 'processed'))}
        onSetPostProcess={setPostProcess}
        onSetSelectedVarIdx={setSelectedVarIdx}
      />

      <AudioExportAside
        postProcess={postProcess}
        variationCount={variationCount}
        clipName={clipName}
        signalBinding={signalBinding}
        hasActiveProject={Boolean(activeProject)}
        workerResult={workerResult}
        fsaSupported={fsaSupported}
        audioAssets={audioAssets}
        onSetPostProcess={setPostProcess}
        onSetVariationCount={setVariationCount}
        onResetVarIdx={() => setSelectedVarIdx(0)}
        onSetClipName={setClipName}
        onSetSignalBinding={setSignalBinding}
        onSaveAsset={handleSaveAsset}
        onDownloadZip={handleDownloadZip}
        onExportLocalFolder={handleExportLocalFolder}
        onUpdateAudioAssetSignal={updateAudioAssetSignal}
        onPlayWavBlob={(blob) => playerRef.current?.playWavBlob(blob) ?? Promise.resolve()}
        onDeleteAudioAsset={deleteAudioAssetRecord}
      />
    </div>
  );
}
