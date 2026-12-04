import type { MutableRefObject } from 'react';
import { repository } from '../../db/database';
import { appendChildNode, getAncestorPath } from '../../domain/dag';
import type { HeroSheetPack } from '../../domain/heroSheet';
import { compilePrompt, type PromptSheetLayout } from '../../domain/promptCompiler';
import type { AdherenceLevel, Project, ProviderConfig, SpriteNode } from '../../domain/schemas';
import { CanvasHistory } from '../../processing/history';
import { consistencyScore } from '../../processing/heroConsistency';
import { runAutoPixelPolishPipeline } from '../../processing/pixelPolish';
import { decodePngBytesToRgba, encodeRgbaToPngBytes } from '../../processing/png';
import {
  AntigravityBridgeProvider,
  selectStatefulInteractionChain,
} from '../../providers/antigravityBridgeProvider';
import type { BridgeCritiqueResponse } from '../../providers/bridgeContract';
import { ProviderError } from '../../providers/errors';
import { getProviderForTask } from '../../providers/taskRouter';
import type {
  GoldenReferencePayload,
  HeroSheetLockContext,
  HeroSheetReferencePayload,
  ProviderOutput,
} from '../../providers/types';
import { useAppStore } from '../../store/useAppStore';
import { decodeBlobToRgba } from './spriteStudioCanvasHelpers';

type StudioTaskRouterOpts = NonNullable<Parameters<typeof getProviderForTask>[1]>;

export interface StudioGenerateActionCtx {
  readonly activeProject: Project | null;
  readonly isGenerating: boolean;
  readonly providers: readonly ProviderConfig[];
  readonly routingTable: StudioTaskRouterOpts['routingTable'];
  readonly providerAvailability: StudioTaskRouterOpts['availability'];
  readonly selectedProviderId: string;
  readonly adherence: AdherenceLevel;
  readonly promptDelta: string;
  readonly sheetMode: PromptSheetLayout;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly seed: number;
  readonly variantCount: 1 | 2 | 4;
  readonly forkParentId: string | null;
  readonly activeNodeId: string | null;
  readonly activeViewportNode: SpriteNode | null;
  readonly activeHeroSheet: HeroSheetPack | null;
  readonly autoPolishEnabled: boolean;
  readonly pendingSketchUploadRef: MutableRefObject<Promise<SpriteNode | null> | null>;
  readonly generationAbortRef: MutableRefObject<AbortController | null>;
  readonly sketchBufferRef: MutableRefObject<Uint8ClampedArray>;
  readonly lastLoadedNodeIdRef: MutableRefObject<string | null>;
  readonly historyRef: MutableRefObject<CanvasHistory>;
  readonly persistRootSketchNode: (
    rgba: Uint8ClampedArray,
    label: string,
  ) => Promise<SpriteNode | undefined>;
  readonly loadGoldenReferencePayloads: () => Promise<GoldenReferencePayload[]>;
  readonly setLastRoutingNotice: (notice: string | null) => void;
  readonly checkAndReserveBudget: (usd: number, task?: 'sprite-inpaint') => boolean;
  readonly recordCostLedgerEntry: (entry: {
    projectId: string;
    task: 'sprite-inpaint';
    providerId: string;
    modelId: string;
    estimatedUsd: number;
    actualUsd: number;
    latencyMs: number;
    status: 'completed';
  }) => void;
  readonly setIsGenerating: (val: boolean) => void;
  readonly setProviderError: (err: { message: string; remediation?: string } | null) => void;
  readonly setStatusMessage: (msg: string | null) => void;
  readonly setChainNotice: (msg: string | null) => void;
  readonly setBridgeCritique: (critique: BridgeCritiqueResponse | null) => void;
  readonly setPolishSummary: (summary: string | null) => void;
  readonly syncHistoryFlags: () => void;
  readonly renderSketchCanvas: () => void;
  readonly setActiveNodeId: (id: string | null) => void;
  readonly setForkParentId: (id: string | null) => void;
  readonly refreshSpriteNodes: (projectId: string) => Promise<void>;
}

export async function runStudioGenerateAction(ctx: StudioGenerateActionCtx): Promise<void> {
  const {
    activeProject,
    isGenerating,
    providers,
    routingTable,
    providerAvailability,
    selectedProviderId,
    adherence,
    promptDelta,
    sheetMode,
    targetWidth,
    targetHeight,
    seed,
    variantCount,
    forkParentId,
    activeNodeId,
    activeViewportNode,
    activeHeroSheet,
    autoPolishEnabled,
    pendingSketchUploadRef,
    generationAbortRef,
    sketchBufferRef,
    lastLoadedNodeIdRef,
    historyRef,
    persistRootSketchNode,
    loadGoldenReferencePayloads,
    setLastRoutingNotice,
    checkAndReserveBudget,
    recordCostLedgerEntry,
    setIsGenerating,
    setProviderError,
    setStatusMessage,
    setChainNotice,
    setBridgeCritique,
    setPolishSummary,
    syncHistoryFlags,
    renderSketchCanvas,
    setActiveNodeId,
    setForkParentId,
    refreshSpriteNodes,
  } = ctx;

  if (!activeProject || isGenerating) return;
  const resolvedTask = getProviderForTask('sprite-inpaint', {
    providers,
    routingTable,
    availability: providerAvailability,
    overrideProviderId: selectedProviderId,
  });
  const providerConfig = resolvedTask.config;
  const adapter = resolvedTask.adapter;
  setLastRoutingNotice(resolvedTask.fallbackNotice);

  const compiledForBudget = compilePrompt(activeProject.artBible, {
    adherence,
    promptDelta,
    sheetLayout: sheetMode,
  });
  const budgetEst = adapter.estimateCost({
    config: providerConfig,
    artBible: activeProject.artBible,
    sketchRgba: new Uint8ClampedArray(4),
    sketchWidth: targetWidth,
    sketchHeight: targetHeight,
    sketchSha256: '0'.repeat(64),
    seed,
    adherence,
    promptDelta,
    compiledPrompt: compiledForBudget.fullCompiledPrompt,
    variantCount,
  });
  if (!checkAndReserveBudget(budgetEst.estimatedUsd)) {
    setStatusMessage(useAppStore.getState().budgetBanner ?? 'Project budget cap reached.');
    return;
  }

  const startedProjectId = activeProject.id;
  const abortController = new AbortController();
  const isStaleOrAborted = () =>
    abortController.signal.aborted || useAppStore.getState().activeProject?.id !== startedProjectId;

  generationAbortRef.current = abortController;
  setIsGenerating(true);
  setProviderError(null);
  setStatusMessage(`Generating ${variantCount} sprite variant(s)...`);

  try {
    let uploadedRoot: SpriteNode | null = null;
    if (pendingSketchUploadRef.current) {
      uploadedRoot = await pendingSketchUploadRef.current;
      if (isStaleOrAborted()) return;
    }

    const latestNodes = await repository.listSpriteNodes(startedProjectId);
    if (isStaleOrAborted()) return;

    let workingNodes = [...latestNodes];
    let parentNode =
      uploadedRoot ??
      (forkParentId ? latestNodes.find((n) => n.id === forkParentId) : undefined) ??
      (activeNodeId ? latestNodes.find((n) => n.id === activeNodeId) : undefined) ??
      latestNodes[latestNodes.length - 1] ??
      null;

    if (!parentNode) {
      const savedRoot = await persistRootSketchNode(sketchBufferRef.current, 'sketch root');
      if (!savedRoot) {
        throw new Error('Failed to persist root sketch node.');
      }
      workingNodes = [savedRoot];
      parentNode = savedRoot;
    }

    if (isStaleOrAborted()) return;

    const currentViewportNodeId = uploadedRoot?.id ?? activeViewportNode?.id;
    let sourceRgba: Uint8ClampedArray = new Uint8ClampedArray(sketchBufferRef.current);
    if (parentNode.id !== currentViewportNodeId) {
      const parentBlob = await repository.getBlob(parentNode.imageBlobId);
      if (parentBlob) {
        const decoded = await decodeBlobToRgba(
          parentBlob.bytes,
          targetWidth,
          targetHeight,
          'stretch',
        );
        sourceRgba = decoded.rgba;
      }
    }

    if (isStaleOrAborted()) return;

    const ancestry = getAncestorPath(workingNodes, parentNode.id);
    const rootSketchSha = ancestry[0]?.sketchSha256 ?? parentNode.sketchSha256;
    const compiled = compilePrompt(activeProject.artBible, {
      adherence,
      promptDelta,
      sheetLayout: sheetMode,
    });
    const goldenReferenceImages = await loadGoldenReferencePayloads();
    if (providerConfig.kind === 'antigravity-bridge') {
      const decision = selectStatefulInteractionChain(parentNode, providerConfig.id);
      setChainNotice(
        decision.reAnchoredReason ?? (decision.usedStatefulChain ? 'Stateful chain linked' : null),
      );
    } else {
      setChainNotice(null);
    }
    setBridgeCritique(null);

    if (isStaleOrAborted()) return;

    let heroSheetLockCtx: HeroSheetLockContext | undefined;
    if (activeHeroSheet?.locked) {
      const refSpecs: Array<{
        readonly view: 'front' | 'side' | 'back';
        readonly blobId?: string;
      }> = [
        { view: 'front', blobId: activeHeroSheet.turnaround.frontBlobId },
        { view: 'side', blobId: activeHeroSheet.turnaround.sideBlobId },
        { view: 'back', blobId: activeHeroSheet.turnaround.backBlobId },
      ];
      const refPayloads: HeroSheetReferencePayload[] = [];
      for (const spec of refSpecs) {
        if (!spec.blobId) continue;
        const rec = await repository.getBlob(spec.blobId);
        if (!rec) continue;
        refPayloads.push({
          view: spec.view,
          mimeType: rec.mimeType || 'image/png',
          bytes: new Uint8Array(await rec.bytes.arrayBuffer()),
        });
      }
      if (refPayloads.length > 0) {
        heroSheetLockCtx = {
          heroSheetId: activeHeroSheet.id,
          characterSlug: activeHeroSheet.characterSlug,
          lockedPaletteHex: activeHeroSheet.lockedPaletteHex,
          references: refPayloads,
        };
      }
    }

    const maxAttempts = activeHeroSheet?.locked === true ? 1 + activeHeroSheet.maxAutoRerolls : 1;
    const createdNodes: SpriteNode[] = [];
    let acceptedOutput: ProviderOutput | null = null;
    let acceptedNode: SpriteNode | null = null;
    let firstOutputAny: ProviderOutput | null = null;
    let rerollCount = 0;

    for (let attemptIdx = 1; attemptIdx <= maxAttempts; attemptIdx++) {
      if (isStaleOrAborted()) return;
      if (attemptIdx > 1 && !checkAndReserveBudget(budgetEst.estimatedUsd, 'sprite-inpaint')) {
        setStatusMessage(useAppStore.getState().budgetBanner ?? 'Project budget cap reached.');
        break;
      }

      const attemptSeed = seed + (attemptIdx - 1) * 97;
      const genStart = performance.now();
      const outputs = await adapter.generate(
        {
          config: providerConfig,
          artBible: activeProject.artBible,
          sketchRgba: sourceRgba,
          sketchWidth: targetWidth,
          sketchHeight: targetHeight,
          sketchSha256: rootSketchSha,
          seed: attemptSeed,
          adherence,
          promptDelta,
          compiledPrompt: compiled.fullCompiledPrompt,
          variantCount,
          ...(sheetMode !== 'single' ? { turnaroundLayout: sheetMode } : {}),
          goldenReferenceImages,
          ...(heroSheetLockCtx ? { heroSheet: heroSheetLockCtx } : {}),
          parentNode,
        },
        abortController.signal,
      );
      const genLatencyMs = Math.max(0, Math.round(performance.now() - genStart));
      recordCostLedgerEntry({
        projectId: startedProjectId,
        task: 'sprite-inpaint',
        providerId: providerConfig.id,
        modelId: providerConfig.modelId,
        estimatedUsd: budgetEst.estimatedUsd,
        actualUsd: budgetEst.estimatedUsd,
        latencyMs: genLatencyMs,
        status: 'completed',
      });

      if (isStaleOrAborted()) return;

      let anyPassedThisAttempt = !activeHeroSheet?.locked;
      for (const output of outputs) {
        if (!firstOutputAny) firstOutputAny = output;
        if (isStaleOrAborted()) {
          await repository.cleanupOrphanedBlobs();
          return;
        }

        const evalScore = activeHeroSheet?.locked
          ? consistencyScore(
              { width: output.width, height: output.height, data: output.rgba },
              activeHeroSheet,
            )
          : null;
        if (evalScore?.passed) {
          anyPassedThisAttempt = true;
        }

        let storedBlob = output.blob;
        let processedBlobId: string | undefined;
        if (autoPolishEnabled) {
          const decoded = await decodePngBytesToRgba(
            new Uint8Array(await output.blob.arrayBuffer()),
          );
          const polished = runAutoPixelPolishPipeline(
            decoded.rgba,
            decoded.width,
            decoded.height,
            activeProject.artBible.palette,
          );
          const pngBytes = encodeRgbaToPngBytes(polished.data, polished.width, polished.height);
          const polishedRec = await repository.storeBlobDeduplicated(pngBytes, 'image/png');
          storedBlob = polishedRec.bytes;
          processedBlobId = polishedRec.id;
          setPolishSummary(
            `Palette-Locked · ${polished.detectedScale}x grid · ${polished.strippedPixels} orphan px cleaned`,
          );
        }
        const blobRecord = await repository.storeBlob(storedBlob, 'image/png');
        const childNode: SpriteNode = {
          id: globalThis.crypto.randomUUID(),
          projectId: startedProjectId,
          parentId: parentNode.id,
          kind: 'generation',
          imageBlobId: blobRecord.id,
          ...(processedBlobId ? { processedBlobId } : {}),
          sketchSha256: rootSketchSha,
          ...(sheetMode !== 'single'
            ? {
                turnaroundMeta: {
                  isTurnaroundSheet: true,
                  turnaroundLayout: sheetMode,
                },
              }
            : {}),
          ...(evalScore
            ? {
                consistencyMeta: {
                  heroSheetId: activeHeroSheet!.id,
                  score: evalScore.score,
                  paletteScore: evalScore.paletteScore,
                  silhouetteIoU: evalScore.silhouetteIoU,
                  embeddingSimilarity: evalScore.embeddingSimilarity,
                  threshold: evalScore.threshold,
                  passed: evalScore.passed,
                  rejected: !evalScore.passed,
                  attemptIndex: attemptIdx,
                },
              }
            : {}),
          generationMeta: {
            providerId: providerConfig.id,
            modelId: providerConfig.modelId,
            seed: output.seed,
            adherence,
            promptDelta,
            compiledPrompt: compiled.fullCompiledPrompt,
            createdAt: new Date(
              Date.now() + (attemptIdx - 1) * 10 + output.variantIndex,
            ).toISOString(),
            ...(output.interactionId ? { interactionId: output.interactionId } : {}),
            ...(output.parentInteractionId
              ? { parentInteractionId: output.parentInteractionId }
              : {}),
            ...(output.interactionExpiresAt
              ? { interactionExpiresAt: output.interactionExpiresAt }
              : {}),
            ...(output.usedStatefulChain !== undefined
              ? { usedStatefulChain: output.usedStatefulChain }
              : {}),
          },
        };
        if (isStaleOrAborted()) {
          await repository.cleanupOrphanedBlobs();
          return;
        }
        workingNodes = appendChildNode(workingNodes, childNode);
        await repository.saveSpriteNode(childNode);
        createdNodes.push(childNode);

        if (!acceptedNode || evalScore?.passed) {
          acceptedNode = childNode;
          acceptedOutput = output;
        }
      }

      if (anyPassedThisAttempt) {
        break;
      }
      rerollCount++;
    }

    if (isStaleOrAborted()) return;

    const firstOutput = acceptedOutput ?? firstOutputAny;
    const firstNode = acceptedNode ?? createdNodes[0];
    if (firstOutput && firstNode) {
      lastLoadedNodeIdRef.current = firstNode.id;
      let displayRgba: Uint8ClampedArray;
      if (firstOutput.width === targetWidth && firstOutput.height === targetHeight) {
        displayRgba = new Uint8ClampedArray(firstOutput.rgba);
      } else {
        const resized = await decodeBlobToRgba(
          firstOutput.blob,
          targetWidth,
          targetHeight,
          'stretch',
        );
        if (isStaleOrAborted()) return;
        displayRgba = resized.rgba;
      }
      sketchBufferRef.current = displayRgba;
      historyRef.current.reset(displayRgba);
      syncHistoryFlags();
      renderSketchCanvas();
      setActiveNodeId(firstNode.id);
      setForkParentId(firstNode.id);

      if (adapter instanceof AntigravityBridgeProvider) {
        try {
          const critique = await adapter.critiqueSprite(
            providerConfig,
            firstOutput.pngBytes,
            activeProject.artBible,
            promptDelta,
            abortController.signal,
          );
          if (!isStaleOrAborted()) {
            setBridgeCritique(critique);
          }
        } catch {
          // Optional critique check failures never fail an already succeeded generation
        }
      }
    }

    await refreshSpriteNodes(startedProjectId);
    setStatusMessage(
      rerollCount > 0
        ? `Generated ${createdNodes.length} variant(s) (${rerollCount} consistency auto-reroll(s)).`
        : `Generated ${createdNodes.length} variant(s) under ${parentNode.kind}.`,
    );
  } catch (error) {
    if (
      abortController.signal.aborted ||
      (error instanceof ProviderError && error.code === 'ABORTED')
    ) {
      if (useAppStore.getState().activeProject?.id === startedProjectId) {
        setStatusMessage('Generation cancelled.');
      }
    } else if (useAppStore.getState().activeProject?.id === startedProjectId) {
      if (error instanceof ProviderError) {
        setProviderError({ message: error.message, remediation: error.remediation });
      } else {
        setProviderError({
          message: error instanceof Error ? error.message : 'Generation failed.',
        });
      }
      setStatusMessage(null);
    }
  } finally {
    if (generationAbortRef.current === abortController) {
      generationAbortRef.current = null;
    }
    if (useAppStore.getState().activeProject?.id === startedProjectId) {
      setIsGenerating(false);
    }
  }
}
