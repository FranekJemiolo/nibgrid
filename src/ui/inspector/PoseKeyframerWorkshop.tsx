import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  drawRgbaToCanvas,
  PoseExportDrawer,
  PoseRigControlSidebar,
  PoseTimelineStrip,
} from './PoseKeyframerSubpanels';
import { repository } from '../../db/database';
import { sanitizeEntitySlug, type EntityDefinition } from '../../domain/entitySchema';
import type {
  ArtMode,
  PoseClipDefinitionSchemaType,
  PostProcessConfig,
  Project,
  ProviderConfig,
  SpriteNode,
} from '../../domain/schemas';
import { buildAssetRecipe } from '../../export/recipeBuilder';
import { packageSpriteZip, toAssetSlug, triggerBlobDownload } from '../../export/zipPackager';
import { decodePngBytesToRgba, encodeRgbaToPngBytes, rgbaToPngBlob } from '../../processing/png';
import {
  POSE_CYCLE_PRESETS,
  createPoseClipFromPreset,
  type PoseCyclePresetId,
} from '../../processing/posePresets';
import {
  ALL_POSE_JOINT_IDS,
  POSE_BONES,
  POSE_JOINT_COLORS,
  applyJointDragWithIk,
  interpolatePoseFrames,
  packFramesToHorizontalStrip,
  renderOpenPoseFrame,
  renderOpenPoseStrip,
  type PoseKeyframe,
  type PoseJointId,
  type RgbTriplet,
  type Vec2,
} from '../../processing/poseRigCore';
import { computeArtBibleHash } from '../../processing/projectAudit';
import type { RgbaBuffer } from '../../processing/types';
import {
  estimatePoseCycleCost,
  generatePoseSpriteCycle,
  regenerateSinglePoseFrame,
} from '../../providers/poseAnimationAdapter';
import { AUTO_ROUTE_PROVIDER_ID, getProviderForTask } from '../../providers/taskRouter';
import { useAppStore } from '../../store/useAppStore';
import {
  createMonotonicRequestGuard,
  sliceAndAlignPoseStripInWorker,
} from '../../workers/postprocessClient';

export interface PoseKeyframerWorkshopProps {
  readonly sprite: RgbaBuffer;
  readonly artMode: ArtMode;
  readonly project: Project;
  readonly targetNode: SpriteNode;
  readonly providers: readonly ProviderConfig[];
  readonly postProcessConfig: PostProcessConfig;
  readonly rawWidth: number;
  readonly rawHeight: number;
  readonly poseClip: PoseClipDefinitionSchemaType;
  readonly onChangeClip: (next: PoseClipDefinitionSchemaType) => void;
  readonly onSaveToProject: (saved: PoseClipDefinitionSchemaType) => Promise<void>;
}

/**
 * Screen 4O: 2D Stick-Figure Pose Keyframer with 2-Bone IK, OpenPose Strip Conditioning,
 * Red/Cyan Onion-Skinning, Timeline Playback & M25 EntityAnimationClip Commit.
 */
export function PoseKeyframerWorkshop({
  sprite,
  artMode,
  project,
  targetNode,
  providers,
  postProcessConfig,
  rawWidth,
  rawHeight,
  poseClip,
  onChangeClip,
  onSaveToProject,
}: PoseKeyframerWorkshopProps) {
  const { entities, saveEntityRecord, refreshSpriteNodes } = useAppStore();

  const [selectedFrameIdx, setSelectedFrameIdx] = useState(0);
  const [useIk, setUseIk] = useState(true);
  const [mirrorLimbs, setMirrorLimbs] = useState(false);
  const [showPropArc, setShowPropArc] = useState(() =>
    poseClip.frames.some((f) => Boolean(f.propLine)),
  );
  const [onionPrev, setOnionPrev] = useState(true);
  const [onionNext, setOnionNext] = useState(true);
  const [viewOpenPoseGuide, setViewOpenPoseGuide] = useState(false);
  const [lockPalette, setLockPalette] = useState(true);

  const {
    routingTable,
    providerAvailability,
    selectedProviderId: storeSelectedProviderId,
    setLastRoutingNotice,
    checkAndReserveBudget,
    recordCostLedgerEntry,
  } = useAppStore();
  const [selectedProviderId, setSelectedProviderId] = useState<string>(() => {
    if (storeSelectedProviderId === AUTO_ROUTE_PROVIDER_ID) return AUTO_ROUTE_PROVIDER_ID;
    const preferred = providers.find((p) => p.enabled && p.kind === 'gemini') ?? providers[0];
    return preferred?.id ?? '';
  });
  useEffect(() => {
    if (storeSelectedProviderId === AUTO_ROUTE_PROVIDER_ID) {
      setSelectedProviderId(AUTO_ROUTE_PROVIDER_ID);
    }
  }, [storeSelectedProviderId]);
  const [selectedEntityId, setSelectedEntityId] = useState<string>(() => entities[0]?.id ?? '');

  const [generatedFrames, setGeneratedFrames] = useState<readonly RgbaBuffer[]>([]);
  const [generating, setGenerating] = useState(false);
  const [rerollingIdx, setRerollingIdx] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [docHidden, setDocHidden] = useState(() =>
    typeof document !== 'undefined' ? document.hidden : false,
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const stageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const draggingJointRef = useRef<PoseJointId | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const guardRef = useRef(createMonotonicRequestGuard());

  const resolvedPoseTask = useMemo(
    () =>
      getProviderForTask('sprite-inpaint', {
        providers,
        routingTable,
        availability: providerAvailability,
        overrideProviderId: selectedProviderId,
      }),
    [providers, routingTable, providerAvailability, selectedProviderId],
  );
  const activeProvider = resolvedPoseTask.config;
  const costEstimate = useMemo(
    () => estimatePoseCycleCost(activeProvider?.kind ?? 'mock', poseClip.frames.length),
    [activeProvider?.kind, poseClip.frames.length],
  );

  // Sync entity selection when entities change
  useEffect(() => {
    if (!selectedEntityId && entities.length > 0) {
      setSelectedEntityId(entities[0]!.id);
    }
  }, [entities, selectedEntityId]);

  // Hydrate persisted generated frame blobs from IndexedDB on mount / reload
  const frameBlobIdsKey = (poseClip.generatedFrameBlobIds ?? []).join(',');
  useEffect(() => {
    const blobIds = frameBlobIdsKey ? frameBlobIdsKey.split(',') : [];
    if (blobIds.length === 0) {
      setGeneratedFrames([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      const loaded: RgbaBuffer[] = [];
      for (const blobId of blobIds) {
        const rec = await repository.getBlob(blobId);
        if (!rec || cancelled) continue;
        const bytes = new Uint8Array(await rec.bytes.arrayBuffer());
        const decoded = await decodePngBytesToRgba(bytes);
        loaded.push({ width: decoded.width, height: decoded.height, data: decoded.rgba });
      }
      if (!cancelled && loaded.length > 0) {
        setGeneratedFrames(loaded);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [frameBlobIdsKey]);

  useEffect(() => {
    const guard = guardRef.current;
    return () => {
      abortRef.current?.abort();
      guard.invalidate();
    };
  }, []);

  useEffect(() => {
    const onVis = () => setDocHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // Safe frame index clamp
  const safeIdx = Math.max(0, Math.min(poseClip.frames.length - 1, selectedFrameIdx));
  const activeKeyframe = poseClip.frames[safeIdx]!;
  const prevIdx =
    safeIdx > 0 ? safeIdx - 1 : poseClip.loop ? Math.max(0, poseClip.frames.length - 1) : -1;
  const nextIdx =
    safeIdx < poseClip.frames.length - 1
      ? safeIdx + 1
      : poseClip.loop && poseClip.frames.length > 1
        ? 0
        : -1;
  const prevKeyframe = prevIdx >= 0 && prevIdx !== safeIdx ? poseClip.frames[prevIdx] : undefined;
  const nextKeyframe = nextIdx >= 0 && nextIdx !== safeIdx ? poseClip.frames[nextIdx] : undefined;

  // Visibility-aware FPS playback loop
  useEffect(() => {
    if (!playing || docHidden || poseClip.frames.length < 2) return;
    let rafId = 0;
    let lastTick = performance.now();
    const intervalMs = 1000 / Math.max(4, Math.min(24, poseClip.fps));
    const step = (now: number) => {
      if (now - lastTick >= intervalMs) {
        lastTick = now;
        setSelectedFrameIdx((cur) => {
          const next = cur + 1;
          if (next >= poseClip.frames.length) {
            if (!poseClip.loop) {
              setPlaying(false);
              return cur;
            }
            return 0;
          }
          return next;
        });
      }
      rafId = window.requestAnimationFrame(step);
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [docHidden, playing, poseClip.fps, poseClip.frames.length, poseClip.loop]);

  // Stage canvas rendering (Active Sprite / OpenPose Guide + Red/Cyan Onion-Skin sprite frames)
  useEffect(() => {
    const activeGen = generatedFrames[safeIdx];
    const baseBuf = viewOpenPoseGuide
      ? renderOpenPoseFrame(activeKeyframe, poseClip.frameWidthPx, poseClip.frameHeightPx)
      : (activeGen ?? {
          width: poseClip.frameWidthPx,
          height: poseClip.frameHeightPx,
          data: new Uint8ClampedArray(poseClip.frameWidthPx * poseClip.frameHeightPx * 4),
        });

    const overlays: Array<{ buf: RgbaBuffer; tintRgb: RgbTriplet; alpha: number }> = [];
    if (!viewOpenPoseGuide) {
      if (onionPrev && prevIdx >= 0 && generatedFrames[prevIdx]) {
        overlays.push({
          buf: generatedFrames[prevIdx]!,
          tintRgb: [244, 63, 94],
          alpha: 0.35,
        });
      }
      if (onionNext && nextIdx >= 0 && generatedFrames[nextIdx]) {
        overlays.push({
          buf: generatedFrames[nextIdx]!,
          tintRgb: [6, 182, 212],
          alpha: 0.35,
        });
      }
    }

    drawRgbaToCanvas(stageCanvasRef.current, baseBuf, artMode, overlays);
  }, [
    activeKeyframe,
    artMode,
    generatedFrames,
    nextIdx,
    onionNext,
    onionPrev,
    poseClip.frameHeightPx,
    poseClip.frameWidthPx,
    prevIdx,
    safeIdx,
    viewOpenPoseGuide,
  ]);

  const mapPointerToNorm = useCallback((clientX: number, clientY: number): Vec2 => {
    const svg = svgRef.current;
    if (!svg) return { x: 0.5, y: 0.5 };
    const rect = svg.getBoundingClientRect();
    const x = Math.max(0.02, Math.min(0.98, (clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0.02, Math.min(0.98, (clientY - rect.top) / Math.max(1, rect.height)));
    return { x, y };
  }, []);

  const handleJointPointerDown = (jointId: PoseJointId, e: ReactPointerEvent<SVGCircleElement>) => {
    e.stopPropagation();
    draggingJointRef.current = jointId;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };

  const handleSvgPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const jointId = draggingJointRef.current;
    if (!jointId) return;
    const nextPt = mapPointerToNorm(e.clientX, e.clientY);
    const updatedJoints = applyJointDragWithIk(activeKeyframe.joints, jointId, nextPt, {
      useIk,
      mirrorLimbs,
    });
    const nextFrames = poseClip.frames.map((frame, i) =>
      i === safeIdx ? { ...frame, joints: updatedJoints } : frame,
    );
    onChangeClip({ ...poseClip, frames: nextFrames });
  };

  const handleSvgPointerUp = () => {
    draggingJointRef.current = null;
  };

  const persistGeneratedFrames = async (
    clipBase: PoseClipDefinitionSchemaType,
    frames: readonly RgbaBuffer[],
    strip: RgbaBuffer,
  ): Promise<PoseClipDefinitionSchemaType> => {
    const frameBlobs = frames.map((frame) => rgbaToPngBlob(frame.data, frame.width, frame.height));
    const stripBlob = rgbaToPngBlob(strip.data, strip.width, strip.height);
    const committed = await repository.commitPoseClipFrames(
      targetNode.id,
      clipBase,
      frameBlobs,
      stripBlob,
    );
    onChangeClip(committed.poseClip);
    await refreshSpriteNodes(project.id);
    return committed.poseClip;
  };

  const toSchemaFrame = (frame: PoseKeyframe): PoseClipDefinitionSchemaType['frames'][number] => ({
    id: frame.id,
    joints: { ...frame.joints },
    ...(frame.propLine
      ? {
          propLine: [{ ...frame.propLine[0] }, { ...frame.propLine[1] }] as [
            { x: number; y: number },
            { x: number; y: number },
          ],
        }
      : {}),
  });

  const handleSelectPreset = (presetId: PoseCyclePresetId) => {
    setPlaying(false);
    const next = createPoseClipFromPreset(presetId, poseClip.frameWidthPx, poseClip.frameHeightPx);
    onChangeClip({
      slug: next.slug,
      fps: next.fps,
      loop: next.loop,
      frameWidthPx: next.frameWidthPx,
      frameHeightPx: next.frameHeightPx,
      frames: next.frames.map(toSchemaFrame),
    });
    setSelectedFrameIdx(0);
    setGeneratedFrames([]);
    setShowPropArc(next.frames.some((f) => Boolean(f.propLine)));
    setStatusNotice(
      `Loaded "${POSE_CYCLE_PRESETS[presetId].label}" preset (${next.frames.length} frames).`,
    );
    setErrorMsg(null);
  };

  const handleTogglePropArc = (checked: boolean) => {
    setShowPropArc(checked);
    const nextFrames = poseClip.frames.map((f) => {
      if (checked && !f.propLine) {
        const w = f.joints.r_wrist;
        return {
          ...f,
          propLine: [
            { x: w.x, y: w.y },
            { x: Math.min(0.95, w.x + 0.16), y: Math.max(0.05, w.y - 0.14) },
          ] as [{ x: number; y: number }, { x: number; y: number }],
        };
      }
      if (!checked && f.propLine) {
        const copy = { ...f };
        delete copy.propLine;
        return copy;
      }
      return toSchemaFrame(f);
    });
    onChangeClip({ ...poseClip, frames: nextFrames });
  };

  const handleAddFrame = () => {
    if (poseClip.frames.length >= 24) return;
    const cloned = toSchemaFrame({
      id: `pose-${Date.now()}`,
      joints: { ...activeKeyframe.joints },
      ...(activeKeyframe.propLine ? { propLine: activeKeyframe.propLine } : {}),
    });
    const nextFrames = [
      ...poseClip.frames.slice(0, safeIdx + 1).map(toSchemaFrame),
      cloned,
      ...poseClip.frames.slice(safeIdx + 1).map(toSchemaFrame),
    ];
    onChangeClip({ ...poseClip, frames: nextFrames });
    setSelectedFrameIdx(safeIdx + 1);
  };

  const handleInterpolateNext = () => {
    if (poseClip.frames.length >= 24 || poseClip.frames.length < 2) return;
    const neighborIdx = (safeIdx + 1) % poseClip.frames.length;
    const mid = toSchemaFrame(
      interpolatePoseFrames(
        poseClip.frames[safeIdx]!,
        poseClip.frames[neighborIdx]!,
        0.5,
        `pose-mid-${Date.now()}`,
      ),
    );
    const nextFrames = [
      ...poseClip.frames.slice(0, safeIdx + 1).map(toSchemaFrame),
      mid,
      ...poseClip.frames.slice(safeIdx + 1).map(toSchemaFrame),
    ];
    onChangeClip({ ...poseClip, frames: nextFrames });
    setSelectedFrameIdx(safeIdx + 1);
    setStatusNotice('Inserted interpolated midpoint keyframe.');
  };

  const handleDeleteFrame = () => {
    if (poseClip.frames.length <= 1) return;
    const nextFrames = poseClip.frames.filter((_, i) => i !== safeIdx);
    const nextGen = generatedFrames.filter((_, i) => i !== safeIdx);
    setGeneratedFrames(nextGen);
    onChangeClip({ ...poseClip, frames: nextFrames });
    setSelectedFrameIdx(Math.max(0, safeIdx - 1));
  };

  const handleGenerateCycle = async () => {
    const resolvedTask = getProviderForTask('sprite-inpaint', {
      providers,
      routingTable,
      availability: providerAvailability,
      overrideProviderId: selectedProviderId,
    });
    const provider = resolvedTask.config;
    setLastRoutingNotice(resolvedTask.fallbackNotice);
    const est = estimatePoseCycleCost(provider.kind, poseClip.frames.length);
    if (!checkAndReserveBudget(est.estimatedUsd, 'sprite-inpaint')) {
      setErrorMsg(useAppStore.getState().budgetBanner ?? 'Project budget cap reached.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const token = guardRef.current.next();
    setGenerating(true);
    setErrorMsg(null);
    setStatusNotice(null);
    const startedAt = performance.now();

    try {
      const res = await generatePoseSpriteCycle(sprite, poseClip, project.artBible, provider, {
        lockPalette,
        signal: controller.signal,
        sliceInWorker: sliceAndAlignPoseStripInWorker,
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
      if (!guardRef.current.isCurrent(token)) return;
      await persistGeneratedFrames(poseClip, res.frames, res.generatedStrip);
      if (!guardRef.current.isCurrent(token)) return;
      setGeneratedFrames(res.frames);
      setStatusNotice(
        `Generated ${res.frames.length} aligned ${poseClip.frameWidthPx}×${poseClip.frameHeightPx} frames via ${res.providerLabel}.`,
      );
    } catch (err) {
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
      if (err instanceof DOMException && err.name === 'AbortError') {
        setStatusNotice('Pose generation cancelled.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Pose cycle generation failed.');
      }
    } finally {
      if (guardRef.current.isCurrent(token)) {
        setGenerating(false);
      }
    }
  };

  const handleRerollFrame = async (idx: number) => {
    const resolvedTask = getProviderForTask('sprite-inpaint', {
      providers,
      routingTable,
      availability: providerAvailability,
      overrideProviderId: selectedProviderId,
    });
    const provider = resolvedTask.config;
    setLastRoutingNotice(resolvedTask.fallbackNotice);
    const est = estimatePoseCycleCost(provider.kind, 1);
    if (!checkAndReserveBudget(est.estimatedUsd, 'sprite-inpaint')) {
      setErrorMsg(useAppStore.getState().budgetBanner ?? 'Project budget cap reached.');
      return;
    }

    setRerollingIdx(idx);
    setErrorMsg(null);
    const startedAt = performance.now();
    try {
      const prevFrame = generatedFrames[Math.max(0, idx - 1)] ?? sprite;
      const frame = await regenerateSinglePoseFrame(
        sprite,
        prevFrame,
        poseClip.frames[idx]!,
        poseClip.frameWidthPx,
        poseClip.frameHeightPx,
        project.artBible,
        provider,
        { lockPalette },
      );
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
      const nextFrames = poseClip.frames.map((_, fi) =>
        fi === idx ? frame : (generatedFrames[fi] ?? sprite),
      );
      const strip = packFramesToHorizontalStrip(nextFrames);
      await persistGeneratedFrames(poseClip, nextFrames, strip);
      setGeneratedFrames(nextFrames);
      setStatusNotice(`Re-rolled Frame ${idx + 1} cleanly.`);
    } catch (err) {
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
      setErrorMsg(err instanceof Error ? err.message : 'Frame re-roll failed.');
    } finally {
      setRerollingIdx(null);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      if (generatedFrames.length > 0) {
        const strip = packFramesToHorizontalStrip(generatedFrames);
        await persistGeneratedFrames(poseClip, generatedFrames, strip);
      } else {
        await onSaveToProject(poseClip);
      }
      setStatusNotice(`Saved "${poseClip.slug}" pose clip (${poseClip.frames.length} keyframes).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save pose clip.');
    } finally {
      setSaving(false);
    }
  };

  const handleCommitToEntity = async () => {
    setCommitting(true);
    setErrorMsg(null);
    try {
      let currentClip = poseClip;
      if (generatedFrames.length > 0) {
        const strip = packFramesToHorizontalStrip(generatedFrames);
        currentClip = await persistGeneratedFrames(poseClip, generatedFrames, strip);
      } else {
        await onSaveToProject(poseClip);
      }

      const clipName = sanitizeEntitySlug(currentClip.slug || 'run');
      const existing = entities.find((e) => e.id === selectedEntityId) ?? entities[0];

      if (existing) {
        const nextClips = [
          ...existing.clips.filter((c) => sanitizeEntitySlug(c.name) !== clipName),
          {
            name: clipName,
            spriteNodeId: targetNode.id,
            fps: currentClip.fps,
            loop: currentClip.loop,
          },
        ];
        const savedEnt = await saveEntityRecord({
          ...existing,
          clips: nextClips,
          updatedAt: Date.now(),
        });
        setSelectedEntityId(savedEnt.id);
        setStatusNotice(`Committed "${clipName}" clip to entity "${savedEnt.displayName}".`);
      } else {
        const newEntity: EntityDefinition = {
          id: globalThis.crypto.randomUUID(),
          projectId: project.id,
          slug: sanitizeEntitySlug(project.name || 'hero'),
          displayName: project.name.trim() || 'Hero Entity',
          bodyType: 'CharacterBody2D',
          resSubpath: 'assets/nibgrid',
          primarySpriteNodeId: targetNode.id,
          clips: [
            {
              name: clipName,
              spriteNodeId: targetNode.id,
              fps: currentClip.fps,
              loop: currentClip.loop,
            },
          ],
          audioAssetIds: [],
          includeNormalMap: false,
          updatedAt: Date.now(),
        };
        const savedEnt = await saveEntityRecord(newEntity);
        setSelectedEntityId(savedEnt.id);
        setStatusNotice(`Created entity "${savedEnt.displayName}" with "${clipName}" clip.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to commit pose clip to entity.');
    } finally {
      setCommitting(false);
    }
  };

  const handleDownloadZip = () => {
    const slug = toAssetSlug(
      `${project.name}-${targetNode.kind}-${targetNode.generationMeta.seed}`,
    );
    const openPoseStrip = renderOpenPoseStrip(
      poseClip.frames,
      poseClip.frameWidthPx,
      poseClip.frameHeightPx,
    );
    const framesForStrip = generatedFrames.length > 0 ? generatedFrames : [sprite];
    const stripBuf = packFramesToHorizontalStrip(framesForStrip);
    const stripPngBytes = encodeRgbaToPngBytes(stripBuf.data, stripBuf.width, stripBuf.height);
    const openPoseStripPngBytes = encodeRgbaToPngBytes(
      openPoseStrip.data,
      openPoseStrip.width,
      openPoseStrip.height,
    );
    const recipe = buildAssetRecipe({
      project,
      node: targetNode,
      postProcess: postProcessConfig,
      filename: `${slug}.png`,
      outputWidth: sprite.width,
      outputHeight: sprite.height,
      normalizedWidth: rawWidth,
      normalizedHeight: rawHeight,
      poseClip,
      recipeArtBibleHash: computeArtBibleHash(project.artBible),
      assetClass: targetNode.assetClass ?? 'character',
    });

    const zipBytes = packageSpriteZip({
      slug,
      pngBytes: encodeRgbaToPngBytes(sprite.data, sprite.width, sprite.height),
      recipe,
      poseClipBundle: {
        stripPngBytes,
        openPoseStripPngBytes,
        clipName: poseClip.slug,
      },
    });
    const copy = new Uint8Array(zipBytes.byteLength);
    copy.set(zipBytes);
    triggerBlobDownload(
      new Blob([copy.buffer], { type: 'application/zip' }),
      `${slug}_${sanitizeEntitySlug(poseClip.slug)}.zip`,
    );
    setStatusNotice(
      `Downloaded ${slug}_${sanitizeEntitySlug(poseClip.slug)}.zip (strip + OpenPose guide + recipe).`,
    );
  };

  const renderSkeletonLines = (
    kf: PoseKeyframe,
    opts: { colorOverride?: string; opacity?: number; testIdPrefix?: string },
  ) => (
    <g opacity={opts.opacity ?? 1} pointerEvents="none">
      {POSE_BONES.map((bone) => {
        const a = kf.joints[bone.from];
        const b = kf.joints[bone.to];
        const stroke = opts.colorOverride ?? `rgb(${bone.rgb[0]}, ${bone.rgb[1]}, ${bone.rgb[2]})`;
        return (
          <line
            key={`${opts.testIdPrefix ?? 'bone'}-${bone.from}-${bone.to}`}
            x1={a.x * 100}
            y1={a.y * 100}
            x2={b.x * 100}
            y2={b.y * 100}
            stroke={stroke}
            strokeWidth={2.4}
            strokeLinecap="round"
          />
        );
      })}
      {kf.propLine && (
        <line
          x1={kf.propLine[0].x * 100}
          y1={kf.propLine[0].y * 100}
          x2={kf.propLine[1].x * 100}
          y2={kf.propLine[1].y * 100}
          stroke={opts.colorOverride ?? '#00FFFF'}
          strokeWidth={2.0}
          strokeLinecap="round"
        />
      )}
    </g>
  );

  return (
    <div
      data-testid="pose-keyframer-panel"
      className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[300px_minmax(0,1fr)_290px]"
    >
      {/* Left Pane: Presets, Rig & AI Generation */}
      <PoseRigControlSidebar
        poseClip={poseClip}
        costLabel={costEstimate.label}
        useIk={useIk}
        mirrorLimbs={mirrorLimbs}
        showPropArc={showPropArc}
        lockPalette={lockPalette}
        selectedProviderId={selectedProviderId}
        activeProviderId={activeProvider?.id ?? ''}
        providers={providers}
        generating={generating}
        errorMsg={errorMsg}
        onChangeClip={onChangeClip}
        onSelectPreset={handleSelectPreset}
        onToggleIk={setUseIk}
        onToggleMirror={setMirrorLimbs}
        onTogglePropArc={handleTogglePropArc}
        onToggleLockPalette={setLockPalette}
        onChangeProviderId={setSelectedProviderId}
        onGenerateCycle={handleGenerateCycle}
      />

      {/* Center Pane: Interactive Onion-Skin Canvas + Timeline */}
      <section className="flex min-h-0 flex-col overflow-hidden bg-[var(--bg-well)]">
        {/* Top Stage Controls Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[11px] text-slate-200">
          <div className="flex items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                data-testid="pose-onion-prev-toggle"
                checked={onionPrev}
                onChange={(e) => setOnionPrev(e.target.checked)}
                className="accent-rose-500"
              />
              <span className="text-rose-300">Prev Frame (Red)</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                data-testid="pose-onion-next-toggle"
                checked={onionNext}
                onChange={(e) => setOnionNext(e.target.checked)}
                className="accent-cyan-400"
              />
              <span className="text-cyan-300">Next Frame (Cyan)</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                data-testid="pose-view-guide-toggle"
                checked={viewOpenPoseGuide}
                onChange={(e) => setViewOpenPoseGuide(e.target.checked)}
                className="accent-[#F5B82E]"
              />
              <span>OpenPose Guide</span>
            </label>
          </div>
          <span className="font-mono text-[10px] text-slate-400">
            Frame {safeIdx + 1}/{poseClip.frames.length} · {poseClip.frameWidthPx}×
            {poseClip.frameHeightPx}
          </span>
        </div>

        {/* Interactive Canvas + Draggable SVG Rig */}
        <div className="flex min-h-0 flex-1 items-center justify-center p-4">
          <div className="bg-checkerboard relative h-[288px] w-[288px] rounded-lg border border-[var(--border-hairline)] shadow-xl">
            <canvas
              ref={stageCanvasRef}
              data-testid="pose-stage-canvas"
              className="block h-full w-full rounded-lg"
              style={{ imageRendering: artMode === 'pixel-art' ? 'pixelated' : 'auto' }}
            />
            <svg
              ref={svgRef}
              data-testid="pose-rig-svg"
              viewBox="0 0 100 100"
              onPointerMove={handleSvgPointerMove}
              onPointerUp={handleSvgPointerUp}
              onPointerLeave={handleSvgPointerUp}
              className="absolute inset-0 h-full w-full select-none overflow-visible"
              style={{ touchAction: 'none' }}
            >
              {onionPrev && prevKeyframe && (
                <g data-testid="pose-onion-prev-rig">
                  {renderSkeletonLines(prevKeyframe, {
                    colorOverride: '#f43f5e',
                    opacity: 0.35,
                    testIdPrefix: 'prev',
                  })}
                </g>
              )}
              {onionNext && nextKeyframe && (
                <g data-testid="pose-onion-next-rig">
                  {renderSkeletonLines(nextKeyframe, {
                    colorOverride: '#06b6d4',
                    opacity: 0.35,
                    testIdPrefix: 'next',
                  })}
                </g>
              )}
              {renderSkeletonLines(activeKeyframe, { opacity: 0.95, testIdPrefix: 'active' })}
              {ALL_POSE_JOINT_IDS.map((jointId) => {
                const pt = activeKeyframe.joints[jointId];
                const rgb = POSE_JOINT_COLORS[jointId];
                return (
                  <circle
                    key={jointId}
                    data-testid={`pose-joint-${jointId}`}
                    data-x={pt.x.toFixed(4)}
                    data-y={pt.y.toFixed(4)}
                    cx={pt.x * 100}
                    cy={pt.y * 100}
                    r={3.1}
                    fill={`rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`}
                    stroke="#111113"
                    strokeWidth={0.9}
                    className="cursor-grab active:cursor-grabbing"
                    onPointerDown={(e) => handleJointPointerDown(jointId, e)}
                  />
                );
              })}
            </svg>
          </div>
        </div>

        {/* Bottom Timeline Strip & Playback */}
        <PoseTimelineStrip
          poseClip={poseClip}
          artMode={artMode}
          safeIdx={safeIdx}
          playing={playing}
          generatedFrames={generatedFrames}
          rerollingIdx={rerollingIdx}
          onTogglePlay={() => setPlaying((p) => !p)}
          onAddFrame={handleAddFrame}
          onInterpolateNext={handleInterpolateNext}
          onDeleteFrame={handleDeleteFrame}
          onSelectFrameIdx={setSelectedFrameIdx}
          onRerollFrame={handleRerollFrame}
          onChangeClip={onChangeClip}
        />
      </section>

      {/* Right Pane: Save, Commit to M25 Entity & Export */}
      <PoseExportDrawer
        project={project}
        poseClip={poseClip}
        generatedCount={generatedFrames.length}
        entities={entities}
        selectedEntityId={selectedEntityId}
        saving={saving}
        generating={generating}
        committing={committing}
        statusNotice={statusNotice}
        onChangeSelectedEntityId={setSelectedEntityId}
        onSave={handleSave}
        onCommitToEntity={handleCommitToEntity}
        onDownloadZip={handleDownloadZip}
      />
    </div>
  );
}
