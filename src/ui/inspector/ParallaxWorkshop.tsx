import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  artifactToLayerConfig,
  buildParallaxZipPayload,
  collectProcessedExportLayers as collectProcessedExportLayersHelper,
  decodeBlobToBuffer,
  drawParallaxPreviewFrame,
  makeOffscreenCanvas,
  persistParallaxSceneBlobs,
  pickDefaultProviderId,
} from './parallaxWorkshopHelpers';
import { ParallaxControlsSidebar } from './ParallaxControlsSidebar';
import { ParallaxStagePanel } from './ParallaxStagePanel';
import { repository } from '../../db/database';
import type {
  ArtMode,
  ParallaxLayerConfig,
  ParallaxSceneBlueprint,
  ParallaxSceneConfig,
  PostProcessConfig,
  Project,
  ProviderConfig,
  SpriteNode,
} from '../../domain/schemas';
import {
  exportGodotParallaxTscn,
  exportParallaxManifestJson,
  type ParallaxExportLayer,
  type ParallaxExportOptions,
} from '../../export/parallaxExporters';
import { toAssetSlug, triggerBlobDownload } from '../../export/zipPackager';
import { hexToRgbTuple } from '../../processing/parallaxCompositor';
import type { RgbaBuffer } from '../../processing/types';
import { redactSecrets } from '../../providers/errors';
import { AUTO_ROUTE_PROVIDER_ID, getProviderForTask } from '../../providers/taskRouter';
import {
  PARALLAX_BIOME_PRESETS,
  estimateParallaxGenerationCost,
  generateMatchedParallaxStack,
  regenerateParallaxBand,
} from '../../providers/parallaxGenerator';
import { useAppStore } from '../../store/useAppStore';
import {
  createMonotonicRequestGuard,
  processParallaxLayerInWorker,
  type MonotonicRequestGuard,
} from '../../workers/postprocessClient';

export interface ParallaxWorkshopProps {
  readonly sprite: RgbaBuffer;
  readonly artMode: ArtMode;
  readonly project: Project;
  readonly targetNode: SpriteNode;
  readonly spriteNodes: readonly SpriteNode[];
  readonly providers: readonly ProviderConfig[];
  readonly postProcessConfig: PostProcessConfig;
  readonly rawWidth: number;
  readonly rawHeight: number;
  readonly parallaxConfig: ParallaxSceneConfig;
  readonly onChangeConfig: (next: ParallaxSceneConfig) => void;
  readonly onSaveToProject: (saved: ParallaxSceneConfig) => Promise<void>;
}

export function ParallaxWorkshop({
  sprite,
  artMode,
  project,
  targetNode,
  spriteNodes,
  providers,
  postProcessConfig,
  rawWidth,
  rawHeight,
  parallaxConfig,
  onChangeConfig,
  onSaveToProject,
}: ParallaxWorkshopProps) {
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(
    () => parallaxConfig.layers[0]?.id ?? null,
  );
  const [playing, setPlaying] = useState(true);
  const [docHidden, setDocHidden] = useState<boolean>(
    () => typeof document !== 'undefined' && document.hidden,
  );
  const [exportTab, setExportTab] = useState<'godot' | 'json'>('godot');
  const [copied, setCopied] = useState(false);

  // AI Matched-Stack controls
  const {
    routingTable,
    providerAvailability,
    selectedProviderId: storeSelectedProviderId,
    setLastRoutingNotice,
    checkAndReserveBudget,
    recordCostLedgerEntry,
  } = useAppStore();
  const [aiExpanded, setAiExpanded] = useState(true);
  const [selectedProviderId, setSelectedProviderId] = useState<string>(() =>
    storeSelectedProviderId === AUTO_ROUTE_PROVIDER_ID
      ? AUTO_ROUTE_PROVIDER_ID
      : pickDefaultProviderId(providers),
  );
  useEffect(() => {
    if (storeSelectedProviderId === AUTO_ROUTE_PROVIDER_ID) {
      setSelectedProviderId(AUTO_ROUTE_PROVIDER_ID);
    }
  }, [storeSelectedProviderId]);
  const [themePrompt, setThemePrompt] = useState<string>(
    () => parallaxConfig.blueprint?.themePrompt ?? PARALLAX_BIOME_PRESETS[0]!.themePrompt,
  );
  const [bandCount, setBandCount] = useState<3 | 4>(() =>
    parallaxConfig.blueprint?.bandCount === 4 ? 4 : 3,
  );
  const [includeMasterKeyframe, setIncludeMasterKeyframe] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [regenLayerId, setRegenLayerId] = useState<string | null>(null);
  const [aiStatus, setAiStatus] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  // Add project sprite dropdown state
  const [addSpriteNodeId, setAddSpriteNodeId] = useState<string>(
    () => spriteNodes[0]?.id ?? targetNode.id,
  );
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  // Reactivity ticks for raw hydration and worker completion
  const [layerRevisions, setLayerRevisions] = useState<Record<string, number>>({});
  const [layerSizes, setLayerSizes] = useState<Record<string, { width: number; height: number }>>(
    {},
  );
  const [processedRev, setProcessedRev] = useState(0);

  const stageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraXRef = useRef(0);
  const lastFrameTimeRef = useRef<number | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);

  const rawBuffersRef = useRef<Map<string, { rev: number; buffer: RgbaBuffer }>>(new Map());
  const processedBuffersRef = useRef<
    Map<string, { sig: string; buffer: RgbaBuffer; canvas: HTMLCanvasElement }>
  >(new Map());
  const dirtyLayerIdsRef = useRef<Set<string>>(new Set());
  const masterKeyframeBytesRef = useRef<Uint8Array | null>(null);
  const dirtyMasterRef = useRef(false);
  const foregroundCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const layerGuardsRef = useRef<Map<string, MonotonicRequestGuard>>(new Map());

  const latestConfigRef = useRef(parallaxConfig);
  latestConfigRef.current = parallaxConfig;
  const latestSpriteNodesRef = useRef(spriteNodes);
  latestSpriteNodesRef.current = spriteNodes;
  const latestSpriteRef = useRef(sprite);
  latestSpriteRef.current = sprite;
  const hydratedNodeIdRef = useRef<string | null>(null);

  const selectableProviders = useMemo(
    () =>
      providers.filter(
        (p) => p.kind === 'mock' || p.kind === 'gemini' || p.kind === 'antigravity-bridge',
      ),
    [providers],
  );

  const resolvedParallaxTask = useMemo(
    () =>
      getProviderForTask('sprite-inpaint', {
        providers,
        routingTable,
        availability: providerAvailability,
        overrideProviderId: selectedProviderId,
      }),
    [providers, routingTable, providerAvailability, selectedProviderId],
  );
  const activeProvider = resolvedParallaxTask.config;

  // Keep selected provider valid if Vault providers update
  useEffect(() => {
    if (selectedProviderId === AUTO_ROUTE_PROVIDER_ID) return;
    if (!selectableProviders.some((p) => p.id === selectedProviderId)) {
      setSelectedProviderId(pickDefaultProviderId(selectableProviders));
    }
  }, [selectableProviders, selectedProviderId]);

  // Keep selected layer valid when layers change
  useEffect(() => {
    if (parallaxConfig.layers.length === 0) {
      setSelectedLayerId(null);
      return;
    }
    if (!selectedLayerId || !parallaxConfig.layers.some((l) => l.id === selectedLayerId)) {
      setSelectedLayerId(parallaxConfig.layers[0]!.id);
    }
  }, [parallaxConfig.layers, selectedLayerId]);

  // Visibility pause listener
  useEffect(() => {
    const onVisibility = () => setDocHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Unmount cleanup: abort AI fetches, invalidate worker guards, release offscreen canvases
  useEffect(() => {
    const guards = layerGuardsRef.current;
    const processedMap = processedBuffersRef.current;
    return () => {
      aiAbortRef.current?.abort();
      aiAbortRef.current = null;
      for (const guard of guards.values()) {
        guard.invalidate();
      }
      guards.clear();
      for (const entry of processedMap.values()) {
        entry.canvas.width = 0;
        entry.canvas.height = 0;
      }
      processedMap.clear();
      if (foregroundCanvasRef.current) {
        foregroundCanvasRef.current.width = 0;
        foregroundCanvasRef.current.height = 0;
        foregroundCanvasRef.current = null;
      }
    };
  }, []);

  // Keep foreground character dummy offscreen canvas in sync with active sprite
  useEffect(() => {
    foregroundCanvasRef.current = makeOffscreenCanvas(
      sprite,
      foregroundCanvasRef.current ?? undefined,
    );
  }, [sprite]);

  // Hydrate saved master keyframe & layer PNG blobs from Dexie ONLY when targetNode.id changes
  useEffect(() => {
    if (hydratedNodeIdRef.current === targetNode.id) return;
    hydratedNodeIdRef.current = targetNode.id;

    let cancelled = false;
    const processedMap = processedBuffersRef.current;
    for (const entry of processedMap.values()) {
      entry.canvas.width = 0;
      entry.canvas.height = 0;
    }
    processedMap.clear();
    rawBuffersRef.current.clear();
    dirtyLayerIdsRef.current.clear();
    dirtyMasterRef.current = false;
    masterKeyframeBytesRef.current = null;

    const initialConfig = latestConfigRef.current;
    if (initialConfig.blueprint?.themePrompt) {
      setThemePrompt(initialConfig.blueprint.themePrompt);
      setBandCount(initialConfig.blueprint.bandCount === 4 ? 4 : 3);
    }

    const hydrate = async () => {
      if (initialConfig.masterKeyframeBlobId) {
        const masterRec = await repository.getBlob(initialConfig.masterKeyframeBlobId);
        if (!cancelled && masterRec) {
          masterKeyframeBytesRef.current = new Uint8Array(await masterRec.bytes.arrayBuffer());
        }
      }

      const nextRevs: Record<string, number> = {};
      const nodesSnapshot = latestSpriteNodesRef.current;
      for (const layer of initialConfig.layers) {
        if (cancelled) return;
        let resolvedBlobId = layer.blobId;
        if (!resolvedBlobId && layer.sourceNodeId) {
          const srcNode = nodesSnapshot.find((n) => n.id === layer.sourceNodeId);
          resolvedBlobId = srcNode?.processedBlobId ?? srcNode?.imageBlobId;
        }
        if (resolvedBlobId) {
          const rec = await repository.getBlob(resolvedBlobId);
          if (!cancelled && rec) {
            const buf = await decodeBlobToBuffer(rec.bytes);
            if (cancelled) return;
            rawBuffersRef.current.set(layer.id, { rev: 1, buffer: buf });
            nextRevs[layer.id] = 1;
          }
        } else if (layer.sourceKind === 'node') {
          rawBuffersRef.current.set(layer.id, { rev: 1, buffer: latestSpriteRef.current });
          nextRevs[layer.id] = 1;
        }
      }
      if (!cancelled) {
        setLayerRevisions((prev) => ({ ...prev, ...nextRevs }));
      }
    };

    void hydrate();
    return () => {
      cancelled = true;
      hydratedNodeIdRef.current = null;
    };
  }, [targetNode.id]);

  // Process any layer whose raw buffer rev or layer/scene params changed via Dedicated Worker
  useEffect(() => {
    let cancelled = false;
    const horizonRgb = hexToRgbTuple(parallaxConfig.horizonHex);
    const activeIds = new Set(parallaxConfig.layers.map((l) => l.id));

    // Dispose processed caches for removed layers
    for (const [id, entry] of processedBuffersRef.current.entries()) {
      if (!activeIds.has(id)) {
        entry.canvas.width = 0;
        entry.canvas.height = 0;
        processedBuffersRef.current.delete(id);
        layerGuardsRef.current.get(id)?.invalidate();
        layerGuardsRef.current.delete(id);
      }
    }

    for (const layer of parallaxConfig.layers) {
      const rawEntry = rawBuffersRef.current.get(layer.id);
      if (!rawEntry) continue;
      const rev = layerRevisions[layer.id] ?? rawEntry.rev;
      const sig = JSON.stringify({
        rev,
        seamBlendPx: layer.seamBlendPx,
        depthHaze: layer.depthHaze,
        stripChromaKey: layer.stripChromaKey,
        horizonHex: parallaxConfig.horizonHex,
        contrastDampening: parallaxConfig.contrastDampening,
        snapToPalette: parallaxConfig.snapToPalette,
        palette: parallaxConfig.snapToPalette ? project.artBible.palette : [],
      });

      const existing = processedBuffersRef.current.get(layer.id);
      if (existing && existing.sig === sig) continue;

      let guard = layerGuardsRef.current.get(layer.id);
      if (!guard) {
        guard = createMonotonicRequestGuard();
        layerGuardsRef.current.set(layer.id, guard);
      }
      const token = guard.next();

      void processParallaxLayerInWorker({
        layerId: layer.id,
        layerName: layer.name,
        rgba: rawEntry.buffer.data,
        width: rawEntry.buffer.width,
        height: rawEntry.buffer.height,
        scrollRatioX: layer.scrollRatioX,
        yOffsetPx: layer.yOffsetPx,
        seamBlendPx: layer.seamBlendPx,
        depthHaze: layer.depthHaze,
        visible: layer.visible,
        horizonRgb,
        contrastDampening: parallaxConfig.contrastDampening,
        stripChromaKey: layer.stripChromaKey,
        chromaTolerance: 28,
        paletteHex: project.artBible.palette,
        snapToPalette: parallaxConfig.snapToPalette,
      })
        .then((res) => {
          if (cancelled || !guard.isCurrent(token)) return;
          if (!latestConfigRef.current.layers.some((l) => l.id === layer.id)) return;
          const processedBuf: RgbaBuffer = {
            width: res.width,
            height: res.height,
            data: res.rgba,
          };
          const prevEntry = processedBuffersRef.current.get(layer.id);
          const offscreen = makeOffscreenCanvas(processedBuf, prevEntry?.canvas);
          processedBuffersRef.current.set(layer.id, {
            sig,
            buffer: processedBuf,
            canvas: offscreen,
          });
          setLayerSizes((prev) => {
            const cur = prev[layer.id];
            if (cur && cur.width === res.width && cur.height === res.height) return prev;
            return { ...prev, [layer.id]: { width: res.width, height: res.height } };
          });
          setProcessedRev((r) => r + 1);
        })
        .catch(() => {
          // Ignore stale/cancelled layer processing errors cleanly
        });
    }

    return () => {
      cancelled = true;
    };
  }, [
    parallaxConfig.layers,
    parallaxConfig.horizonHex,
    parallaxConfig.contrastDampening,
    parallaxConfig.snapToPalette,
    project.artBible.palette,
    layerRevisions,
  ]);

  // Render function shared by static redraws and the 60 FPS rAF loop
  useEffect(() => {
    const drawFrame = () => {
      const canvas = stageCanvasRef.current;
      if (!canvas) return;
      const cfg = latestConfigRef.current;
      drawParallaxPreviewFrame({
        canvas,
        cfg,
        artMode,
        cameraX: cameraXRef.current,
        processedBuffers: processedBuffersRef.current,
        foregroundCanvas: foregroundCanvasRef.current,
      });
    };

    drawFrame();

    if (!playing || docHidden) {
      lastFrameTimeRef.current = null;
      return;
    }

    let rafId = 0;
    lastFrameTimeRef.current = null;

    const tick = (now: number) => {
      const prev = lastFrameTimeRef.current ?? now;
      const dtSec = Math.min(0.1, Math.max(0, (now - prev) / 1000));
      lastFrameTimeRef.current = now;
      cameraXRef.current += latestConfigRef.current.cameraSpeedPxPerSec * dtSec;
      drawFrame();
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      lastFrameTimeRef.current = null;
    };
  }, [playing, docHidden, artMode, parallaxConfig, processedRev]);

  const updateConfig = (next: ParallaxSceneConfig) => {
    setSaveNotice(null);
    onChangeConfig(next);
  };

  const updateSelectedLayer = (patch: Partial<ParallaxLayerConfig>) => {
    if (!selectedLayerId) return;
    updateConfig({
      ...parallaxConfig,
      layers: parallaxConfig.layers.map((layer) =>
        layer.id === selectedLayerId ? { ...layer, ...patch } : layer,
      ),
    });
  };

  const setLayerRawBuffer = (layerId: string, buf: RgbaBuffer, markDirty: boolean) => {
    const prevRev = rawBuffersRef.current.get(layerId)?.rev ?? 0;
    const nextRev = prevRev + 1;
    rawBuffersRef.current.set(layerId, { rev: nextRev, buffer: buf });
    if (markDirty) {
      dirtyLayerIdsRef.current.add(layerId);
    }
    setLayerRevisions((prev) => ({ ...prev, [layerId]: nextRev }));
  };

  const handleGenerateMatchedStack = async () => {
    const resolvedTask = getProviderForTask('sprite-inpaint', {
      providers,
      routingTable,
      availability: providerAvailability,
      overrideProviderId: selectedProviderId,
    });
    const provider = resolvedTask.config;
    setLastRoutingNotice(resolvedTask.fallbackNotice);
    const est = estimateParallaxGenerationCost(provider.kind, bandCount, includeMasterKeyframe);
    if (!checkAndReserveBudget(est.estimatedUsd, 'sprite-inpaint')) {
      setAiError(useAppStore.getState().budgetBanner ?? 'Project budget cap reached.');
      return;
    }

    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    setIsGenerating(true);
    setAiError(null);
    setSaveNotice(null);
    setAiStatus('Planning parallax blueprint...');
    const startedAt = performance.now();

    const streamedConfigs: ParallaxLayerConfig[] = [];
    let activeBlueprint: ParallaxSceneBlueprint | undefined;

    try {
      const result = await generateMatchedParallaxStack({
        providerConfig: provider,
        artBible: project.artBible,
        themePrompt: themePrompt.trim() || PARALLAX_BIOME_PRESETS[0]!.themePrompt,
        bandCount,
        viewportWidth: parallaxConfig.viewportWidth,
        viewportHeight: parallaxConfig.viewportHeight,
        includeMasterKeyframe,
        signal: controller.signal,
        onStage: (status) => {
          setAiStatus(status);
        },
        onBlueprintReady: (blueprint) => {
          activeBlueprint = blueprint;
          // Clear previous dirty flags for fresh AI stack
          dirtyLayerIdsRef.current.clear();
          updateConfig({
            ...latestConfigRef.current,
            skyTopHex: blueprint.skyTopHex,
            horizonHex: blueprint.horizonHex,
            blueprint,
            masterKeyframeBlobId: undefined,
            layers: [],
          });
        },
        onBandReady: (artifact, idx) => {
          const cfg = artifactToLayerConfig(artifact, idx);
          streamedConfigs.push(cfg);
          setLayerRawBuffer(cfg.id, artifact.rawBuffer, true);
          const nextLayers = [...streamedConfigs];
          setSelectedLayerId(cfg.id);
          updateConfig({
            ...latestConfigRef.current,
            ...(activeBlueprint
              ? {
                  skyTopHex: activeBlueprint.skyTopHex,
                  horizonHex: activeBlueprint.horizonHex,
                  blueprint: activeBlueprint,
                }
              : {}),
            layers: nextLayers,
          });
        },
      });
      recordCostLedgerEntry({
        projectId: project.id,
        task: 'sprite-inpaint',
        providerId: provider.id,
        modelId: provider.modelId,
        estimatedUsd: est.estimatedUsd,
        actualUsd: provider.kind === 'mock' ? 0 : est.estimatedUsd,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        status: 'completed',
      });

      if (result.masterKeyframePngBytes) {
        masterKeyframeBytesRef.current = result.masterKeyframePngBytes;
        dirtyMasterRef.current = true;
      } else {
        masterKeyframeBytesRef.current = null;
        dirtyMasterRef.current = false;
      }

      setAiStatus(`Generated ${result.bands.length} matched bands.`);
    } catch (error) {
      recordCostLedgerEntry({
        projectId: project.id,
        task: 'sprite-inpaint',
        providerId: provider.id,
        modelId: provider.modelId,
        estimatedUsd: est.estimatedUsd,
        actualUsd: 0,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        status: 'failed',
      });
      if (error instanceof DOMException && error.name === 'AbortError') {
        setAiStatus('Generation aborted.');
      } else {
        const rawMsg = error instanceof Error ? error.message : 'Parallax generation failed.';
        const secret = provider.apiKey ? [provider.apiKey] : [];
        setAiError(redactSecrets(rawMsg, secret));
        setAiStatus(null);
      }
    } finally {
      if (aiAbortRef.current === controller) {
        aiAbortRef.current = null;
      }
      setIsGenerating(false);
    }
  };

  const handleRegenerateBand = async (index: number) => {
    const resolvedTask = getProviderForTask('sprite-inpaint', {
      providers,
      routingTable,
      availability: providerAvailability,
      overrideProviderId: selectedProviderId,
    });
    const provider = resolvedTask.config;
    setLastRoutingNotice(resolvedTask.fallbackNotice);
    const est = estimateParallaxGenerationCost(provider.kind, 1, false);
    if (!checkAndReserveBudget(est.estimatedUsd, 'sprite-inpaint')) {
      setAiError(useAppStore.getState().budgetBanner ?? 'Project budget cap reached.');
      return;
    }

    const layer = parallaxConfig.layers[index];
    if (!layer) return;

    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    setRegenLayerId(layer.id);
    setAiError(null);
    setSaveNotice(null);
    setAiStatus(`Regenerating ${layer.name}...`);
    const startedAt = performance.now();

    const blueprint: ParallaxSceneBlueprint = parallaxConfig.blueprint ?? {
      sceneTitle: project.name,
      themePrompt: themePrompt.trim() || project.artBible.stylePrompt,
      skyTopHex: parallaxConfig.skyTopHex,
      horizonHex: parallaxConfig.horizonHex,
      horizonLinePct: 0.6,
      lightingDirection: project.artBible.lighting,
      bandCount: Math.max(2, Math.min(6, parallaxConfig.layers.length)),
      bands: parallaxConfig.layers.map((l) => ({
        id: l.id,
        name: l.name,
        role: l.role ?? 'midground',
        scrollRatioX: l.scrollRatioX,
        depthHaze: l.depthHaze,
        seamBlendPx: l.seamBlendPx,
        yOffsetPx: Math.max(-256, Math.min(256, l.yOffsetPx)),
        subjectPrompt: l.subjectPrompt || `${themePrompt} — ${l.name}`,
        silhouetteRule: 'Flat #FF00FF chroma key background',
        edgeHeightHint: 'Seamless left/right horizontal alignment',
      })),
    };

    const bandSpec = blueprint.bands.find((b) => b.id === layer.id) ?? {
      id: layer.id,
      name: layer.name,
      role: layer.role ?? 'midground',
      scrollRatioX: layer.scrollRatioX,
      depthHaze: layer.depthHaze,
      seamBlendPx: layer.seamBlendPx,
      yOffsetPx: Math.max(-256, Math.min(256, layer.yOffsetPx)),
      subjectPrompt: layer.subjectPrompt || `${themePrompt} — ${layer.name}`,
      silhouetteRule: 'Flat #FF00FF chroma key background',
      edgeHeightHint: 'Seamless left/right horizontal alignment',
    };

    try {
      const artifact = await regenerateParallaxBand({
        providerConfig: provider,
        blueprint,
        band: bandSpec,
        artBible: project.artBible,
        viewportWidth: parallaxConfig.viewportWidth,
        viewportHeight: parallaxConfig.viewportHeight,
        masterKeyframePngBytes: masterKeyframeBytesRef.current ?? undefined,
        variationSeed: (Date.now() & 0xffffff) + index * 31,
        signal: controller.signal,
      });
      recordCostLedgerEntry({
        projectId: project.id,
        task: 'sprite-inpaint',
        providerId: provider.id,
        modelId: provider.modelId,
        estimatedUsd: est.estimatedUsd,
        actualUsd: provider.kind === 'mock' ? 0 : est.estimatedUsd,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        status: 'completed',
      });

      setLayerRawBuffer(layer.id, artifact.rawBuffer, true);
      updateConfig({
        ...latestConfigRef.current,
        layers: latestConfigRef.current.layers.map((item) =>
          item.id === layer.id ? { ...item, stripChromaKey: artifact.stripChromaKey } : item,
        ),
      });
      setAiStatus(`Regenerated ${layer.name}.`);
    } catch (error) {
      recordCostLedgerEntry({
        projectId: project.id,
        task: 'sprite-inpaint',
        providerId: provider.id,
        modelId: provider.modelId,
        estimatedUsd: est.estimatedUsd,
        actualUsd: 0,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        status: 'failed',
      });
      if (error instanceof DOMException && error.name === 'AbortError') {
        setAiStatus('Band regeneration cancelled.');
      } else {
        const rawMsg = error instanceof Error ? error.message : 'Band regeneration failed.';
        const secret = provider.apiKey ? [provider.apiKey] : [];
        setAiError(redactSecrets(rawMsg, secret));
        setAiStatus(null);
      }
    } finally {
      if (aiAbortRef.current === controller) {
        aiAbortRef.current = null;
      }
      setRegenLayerId(null);
    }
  };

  const handleAddCurrentSprite = () => {
    if (parallaxConfig.layers.length >= 6) return;
    const id = `layer-${globalThis.crypto.randomUUID().slice(0, 8)}`;
    const idx = parallaxConfig.layers.length;
    const newLayer: ParallaxLayerConfig = {
      id,
      name: `Sprite Band ${idx + 1}`,
      sourceKind: 'node',
      sourceNodeId: targetNode.id,
      scrollRatioX: Number(Math.min(1.1, 0.25 + idx * 0.25).toFixed(2)),
      yOffsetPx: 0,
      seamBlendPx: 16,
      depthHaze: Number(Math.max(0, 0.45 - idx * 0.15).toFixed(2)),
      visible: true,
      stripChromaKey: false,
    };
    setLayerRawBuffer(id, sprite, true);
    setSelectedLayerId(id);
    updateConfig({
      ...parallaxConfig,
      layers: [...parallaxConfig.layers, newLayer],
    });
  };

  const handleAddProjectSprite = async () => {
    if (parallaxConfig.layers.length >= 6) return;
    const picked = spriteNodes.find((n) => n.id === addSpriteNodeId);
    if (!picked) return;
    const blobId = picked.processedBlobId ?? picked.imageBlobId;
    const blobRec = await repository.getBlob(blobId);
    if (!blobRec) return;
    const buf = await decodeBlobToBuffer(blobRec.bytes);
    const id = `layer-${globalThis.crypto.randomUUID().slice(0, 8)}`;
    const idx = parallaxConfig.layers.length;
    const newLayer: ParallaxLayerConfig = {
      id,
      name: `${picked.kind} #${picked.generationMeta.seed}`,
      sourceKind: 'node',
      sourceNodeId: picked.id,
      blobId,
      scrollRatioX: Number(Math.min(1.1, 0.25 + idx * 0.25).toFixed(2)),
      yOffsetPx: 0,
      seamBlendPx: 16,
      depthHaze: Number(Math.max(0, 0.45 - idx * 0.15).toFixed(2)),
      visible: true,
      stripChromaKey: false,
    };
    setLayerRawBuffer(id, buf, false);
    setSelectedLayerId(id);
    updateConfig({
      ...parallaxConfig,
      layers: [...parallaxConfig.layers, newLayer],
    });
  };

  const handleUploadBandFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || parallaxConfig.layers.length >= 6) return;
    const buf = await decodeBlobToBuffer(file);
    const id = `layer-${globalThis.crypto.randomUUID().slice(0, 8)}`;
    const baseName = file.name.replace(/\.[^.]+$/, '').slice(0, 48) || 'Uploaded Band';
    const newLayer: ParallaxLayerConfig = {
      id,
      name: baseName,
      sourceKind: 'blob',
      scrollRatioX: Number(Math.min(1.1, 0.3 + parallaxConfig.layers.length * 0.2).toFixed(2)),
      yOffsetPx: 0,
      seamBlendPx: 24,
      depthHaze: 0.2,
      visible: true,
      stripChromaKey: false,
    };
    setLayerRawBuffer(id, buf, true);
    setSelectedLayerId(id);
    updateConfig({
      ...parallaxConfig,
      layers: [...parallaxConfig.layers, newLayer],
    });
  };

  const moveLayer = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= parallaxConfig.layers.length) return;
    const copy = [...parallaxConfig.layers];
    const [moved] = copy.splice(index, 1);
    if (!moved) return;
    copy.splice(nextIdx, 0, moved);
    updateConfig({ ...parallaxConfig, layers: copy });
  };

  const removeLayer = (layerId: string) => {
    rawBuffersRef.current.delete(layerId);
    dirtyLayerIdsRef.current.delete(layerId);
    updateConfig({
      ...parallaxConfig,
      layers: parallaxConfig.layers.filter((l) => l.id !== layerId),
    });
  };

  const slug = toAssetSlug(`${project.name}-${targetNode.kind}-${targetNode.generationMeta.seed}`);

  const exportOpts: ParallaxExportOptions = useMemo(
    () => ({
      viewportWidth: parallaxConfig.viewportWidth,
      viewportHeight: parallaxConfig.viewportHeight,
      skyTopHex: parallaxConfig.skyTopHex,
      horizonHex: parallaxConfig.horizonHex,
      contrastDampening: parallaxConfig.contrastDampening,
      cameraSpeedPxPerSec: parallaxConfig.cameraSpeedPxPerSec,
      artMode,
      ...(parallaxConfig.blueprint ? { blueprint: parallaxConfig.blueprint } : {}),
    }),
    [parallaxConfig, artMode],
  );

  const exportPreviewText = useMemo(() => {
    const visibleOrAll = parallaxConfig.layers.some((l) => l.visible)
      ? parallaxConfig.layers.filter((l) => l.visible)
      : parallaxConfig.layers;
    const previewLayers: ParallaxExportLayer[] = visibleOrAll.map((layer) => {
      const dims = layerSizes[layer.id];
      const w = Math.max(16, dims?.width ?? parallaxConfig.viewportWidth);
      const h = Math.max(16, dims?.height ?? parallaxConfig.viewportHeight);
      return {
        id: layer.id,
        name: layer.name,
        ...(layer.role ? { role: layer.role } : {}),
        scrollRatioX: layer.scrollRatioX,
        yOffsetPx: layer.yOffsetPx,
        seamBlendPx: layer.seamBlendPx,
        depthHaze: layer.depthHaze,
        buffer: { width: w, height: h, data: new Uint8ClampedArray(0) },
      };
    });
    return exportTab === 'godot'
      ? exportGodotParallaxTscn(slug, previewLayers, exportOpts)
      : exportParallaxManifestJson(slug, previewLayers, exportOpts);
  }, [
    slug,
    exportTab,
    exportOpts,
    parallaxConfig.layers,
    parallaxConfig.viewportWidth,
    parallaxConfig.viewportHeight,
    layerSizes,
  ]);

  const handleCopyPreview = async () => {
    try {
      await navigator.clipboard.writeText(exportPreviewText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveNotice(null);
    try {
      const savedConfig = await persistParallaxSceneBlobs({
        parallaxConfig,
        masterKeyframeBytes: masterKeyframeBytesRef.current,
        dirtyMaster: dirtyMasterRef.current,
        rawBuffers: rawBuffersRef.current,
        dirtyLayerIds: dirtyLayerIdsRef.current,
        onClearDirtyMaster: () => {
          dirtyMasterRef.current = false;
        },
      });
      onChangeConfig(savedConfig);
      await onSaveToProject(savedConfig);
      setSaveNotice(`Saved ${savedConfig.layers.length} parallax layers to IndexedDB.`);
    } catch (error) {
      setSaveNotice(error instanceof Error ? error.message : 'Failed to save parallax scene.');
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadZip = () => {
    try {
      const exportLayers = collectProcessedExportLayersHelper({
        parallaxConfig,
        paletteHex: project.artBible.palette,
        processedBuffers: processedBuffersRef.current,
        rawBuffers: rawBuffersRef.current,
      });
      if (exportLayers.length === 0) {
        setSaveNotice('No processed parallax layer buffers available to export.');
        return;
      }
      const zipBytes = buildParallaxZipPayload({
        slug,
        project,
        targetNode,
        postProcessConfig,
        rawWidth,
        rawHeight,
        parallaxConfig,
        exportLayers,
        exportOpts,
      });
      const copy = new Uint8Array(zipBytes.byteLength);
      copy.set(zipBytes);
      triggerBlobDownload(
        new Blob([copy.buffer], { type: 'application/zip' }),
        `${slug}_parallax_bundle.zip`,
      );
      setSaveNotice(`Exported ${slug}_parallax_bundle.zip (${exportLayers.length} bands).`);
    } catch (error) {
      setSaveNotice(error instanceof Error ? error.message : 'Failed to build parallax ZIP.');
    }
  };

  const selectedLayer = parallaxConfig.layers.find((l) => l.id === selectedLayerId) ?? null;
  const costEstimate = estimateParallaxGenerationCost(
    activeProvider?.kind ?? 'mock',
    bandCount,
    includeMasterKeyframe,
  );

  return (
    <div
      data-testid="parallax-workshop-panel"
      className="flex flex-1 flex-col overflow-hidden bg-[var(--bg-well)] lg:flex-row"
    >
      <ParallaxStagePanel
        playing={playing}
        artMode={artMode}
        parallaxConfig={parallaxConfig}
        stageCanvasRef={stageCanvasRef}
        cameraXRef={cameraXRef}
        exportTab={exportTab}
        copied={copied}
        exportPreviewText={exportPreviewText}
        onTogglePlaying={() => setPlaying((p) => !p)}
        onUpdateConfig={updateConfig}
        onSetExportTab={setExportTab}
        onCopyPreview={handleCopyPreview}
      />

      <ParallaxControlsSidebar
        aiExpanded={aiExpanded}
        selectedProviderId={selectedProviderId}
        activeProvider={activeProvider}
        selectableProviders={selectableProviders}
        themePrompt={themePrompt}
        bandCount={bandCount}
        includeMasterKeyframe={includeMasterKeyframe}
        costLabel={costEstimate.label}
        isGenerating={isGenerating}
        regenLayerId={regenLayerId}
        aiAbortRef={aiAbortRef}
        aiStatus={aiStatus}
        aiError={aiError}
        parallaxConfig={parallaxConfig}
        spriteNodes={spriteNodes}
        addSpriteNodeId={addSpriteNodeId}
        uploadInputRef={uploadInputRef}
        selectedLayerId={selectedLayerId}
        selectedLayer={selectedLayer}
        layerRevisions={layerRevisions}
        palette={project.artBible.palette}
        saving={saving}
        saveNotice={saveNotice}
        onToggleAiExpanded={() => setAiExpanded((e) => !e)}
        onSetSelectedProviderId={setSelectedProviderId}
        onSetThemePrompt={setThemePrompt}
        onSetBandCount={setBandCount}
        onSetIncludeMasterKeyframe={setIncludeMasterKeyframe}
        onGenerateMatchedStack={handleGenerateMatchedStack}
        onAddCurrentSprite={handleAddCurrentSprite}
        onUploadBandFile={handleUploadBandFile}
        onSetAddSpriteNodeId={setAddSpriteNodeId}
        onAddProjectSprite={handleAddProjectSprite}
        onSelectLayerId={setSelectedLayerId}
        onRegenerateBand={handleRegenerateBand}
        onMoveLayer={moveLayer}
        onRemoveLayer={removeLayer}
        onUpdateConfig={updateConfig}
        onUpdateSelectedLayer={updateSelectedLayer}
        onSave={handleSave}
        onDownloadZip={handleDownloadZip}
      />
    </div>
  );
}
