import type { ModelTaskKind, TaskRoutingTable } from '../../packages/model-router/src/routerCore';
import { measurePeakDb, encodeWav16 } from '../audio/pcmPostProcess';
import { synthesizeProceduralSfx } from '../audio/proceduralSynth';
import { NibgridRepository, type NibgridDatabase } from '../db/database';
import {
  deriveAssetManifest,
  type AssetManifest,
  type AssetManifestItem,
} from '../domain/assetManifest';
import {
  EntityDefinitionSchema,
  sanitizeEntitySlug,
  type EntityAnimationClip,
  type EntityDefinition,
} from '../domain/entitySchema';
import type { GameDesignSpec } from '../domain/gameDesignSpec';
import {
  SpriteNodeSchema,
  AudioAssetSchema,
  createDefaultAudioPostProcessConfig,
  createDefaultAutoTileConfig,
  createDefaultBitmapFontConfig,
  createDefaultParallaxSceneConfig,
  createDefaultPostProcessConfig,
  createDefaultUiKitConfig,
  type Project,
  type ProviderConfig,
} from '../domain/schemas';
import { ProjectNarrativeBundleSchema } from '../narrative/dialogueSchemas';
import { encodeRgbaToPngBytes } from '../processing/png';
import { sha256HexSync } from '../processing/projectAudit';
import type { WorldGraph } from '../world/worldGraphCore';
import { ProjectCostLedger, roundUsd, type CostLedgerEntry } from './costLedger';
import { redactSecrets } from './errors';
import { getProviderForTask } from './taskRouter';

const DEFAULT_CLOUD_TASK_USD: Readonly<Record<ModelTaskKind, number>> = {
  'planning-composer': 0.005,
  'sprite-inpaint': 0.04,
  'vision-qa': 0.005,
  audio: 0.02,
  'game-design-architect': 0.006,
  'mechanics-coder': 0.005,
  'level-architect': 0.005,
  'narrative-writer': 0.004,
  'music-composer': 0.03,
  'playtest-agent': 0.004,
};

export interface ManifestBatchRoutingOptions {
  readonly providers: readonly ProviderConfig[];
  readonly selectedProviderId: string | null;
  readonly routingTable?: TaskRoutingTable;
  readonly providerAvailability?: Readonly<Record<string, boolean>>;
  readonly forceMock?: boolean;
  readonly customPricePerTaskUsd?: Readonly<Partial<Record<ModelTaskKind, number>>>;
}

export interface ManifestBatchCostItemEstimate {
  readonly itemId: string;
  readonly task: ModelTaskKind;
  readonly providerId: string;
  readonly modelId: string;
  readonly estimatedUsd: number;
}

export interface ManifestBatchCostEstimate {
  readonly itemCount: number;
  readonly totalEstimatedUsd: number;
  readonly perItem: readonly ManifestBatchCostItemEstimate[];
}

export interface AssetManifestBatchFillResult {
  readonly ok: boolean;
  readonly attemptedCount: number;
  readonly completedCount: number;
  readonly haltedByBudget: boolean;
  readonly aborted: boolean;
  readonly upfrontEstimatedUsd: number;
  readonly totalSpentUsd: number;
  readonly budgetBanner: string | null;
  readonly routingNotices: readonly string[];
  readonly errors: readonly string[];
  readonly manifest: AssetManifest;
}

function deterministicHash(seedText: string): number {
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createManifestSeedSketch(
  width: number,
  height: number,
): { readonly rgba: Uint8ClampedArray; readonly sha256: string } {
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = Math.floor(height * 0.2); y < Math.floor(height * 0.8); y++) {
    for (let x = Math.floor(width * 0.25); x < Math.floor(width * 0.75); x++) {
      const idx = (y * width + x) * 4;
      rgba[idx] = 28;
      rgba[idx + 1] = 28;
      rgba[idx + 2] = 36;
    }
  }
  const png = encodeRgbaToPngBytes(rgba, width, height);
  return {
    rgba,
    sha256: sha256HexSync(`manifest-sketch:${width}x${height}:${png.byteLength}`),
  };
}

function synthesizeMusicStemWav(
  stemId: 'explore' | 'combat' | 'boss',
  seedText: string,
): {
  readonly wavBytes: Uint8Array;
  readonly durationSec: number;
  readonly lufs: number;
} {
  const sampleRate = 22050;
  const durationSec = 0.6;
  const totalSamples = Math.round(sampleRate * durationSec);
  const samples = new Float32Array(totalSamples);
  const baseHz = stemId === 'boss' ? 110 : stemId === 'combat' ? 146.83 : 196;
  const chordRatios = stemId === 'boss' ? [1, 1.189, 1.498] : [1, 1.25, 1.5];
  const hashOffset = (deterministicHash(seedText) % 7) * 0.01;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const env = Math.sin(Math.min(1, t / 0.05) * (Math.PI / 2)) * (1 - 0.15 * (t / durationSec));
    let val = 0;
    for (const r of chordRatios) {
      val += Math.sin(2 * Math.PI * (baseHz * r * (1 + hashOffset)) * t) * 0.22;
    }
    samples[i] = Math.max(-1, Math.min(1, val * env));
  }
  const buf = { sampleRate, channels: 1 as const, samples };
  const peak = measurePeakDb(buf);
  return {
    wavBytes: encodeWav16(buf),
    durationSec,
    lufs: Number.isFinite(peak) ? Number((peak - 3).toFixed(2)) : -16,
  };
}

/**
 * Returns deterministic per-call USD estimate for a routed provider + task kind.
 * Offline mock and local endpoints (`capabilities.isLocal`) default to `$0.00`.
 */
export function estimateProviderTaskUnitCostUsd(
  provider: ProviderConfig,
  task: ModelTaskKind,
  customPricePerTaskUsd?: Readonly<Partial<Record<ModelTaskKind, number>>>,
): number {
  const custom = customPricePerTaskUsd?.[task];
  if (custom !== undefined && Number.isFinite(custom) && custom >= 0) {
    return roundUsd(custom);
  }
  if (provider.kind === 'mock' || provider.capabilities.isLocal) {
    return 0;
  }
  return roundUsd(DEFAULT_CLOUD_TASK_USD[task] ?? 0.01);
}

/**
 * Computes an upfront batch cost estimate across all non-ready manifest items using
 * the active `getProviderForTask` routing configuration.
 */
export function estimateManifestBatchCost(
  manifestOrItems: AssetManifest | readonly AssetManifestItem[],
  routingOpts: ManifestBatchRoutingOptions,
): ManifestBatchCostEstimate {
  const items = Array.isArray(manifestOrItems)
    ? manifestOrItems
    : (manifestOrItems as AssetManifest).items;
  const unfinished = items.filter((item) => item.status !== 'ready');
  const perItem: ManifestBatchCostItemEstimate[] = [];
  let totalEstimatedUsd = 0;

  for (const item of unfinished) {
    const resolved = getProviderForTask(item.task, {
      providers: routingOpts.providers,
      ...(routingOpts.selectedProviderId
        ? { overrideProviderId: routingOpts.selectedProviderId }
        : {}),
      routingTable: routingOpts.routingTable,
      availability: routingOpts.providerAvailability,
      forceMock: routingOpts.forceMock,
    });
    const estimatedUsd = estimateProviderTaskUnitCostUsd(
      resolved.config,
      item.task,
      routingOpts.customPricePerTaskUsd,
    );
    totalEstimatedUsd = roundUsd(totalEstimatedUsd + estimatedUsd);
    perItem.push({
      itemId: item.id,
      task: item.task,
      providerId: resolved.config.id,
      modelId: resolved.config.modelId,
      estimatedUsd,
    });
  }

  return {
    itemCount: unfinished.length,
    totalEstimatedUsd,
    perItem,
  };
}

/**
 * Generates and persists all missing/placeholder manifest assets via the 10-task router,
 * tracking upfront estimates against the project cost ledger + budget cap and leaving zero orphan blobs.
 */
export async function runAssetManifestBatchFill(opts: {
  readonly database: NibgridDatabase;
  readonly project: Project;
  readonly gameDesignSpec?: GameDesignSpec | null;
  readonly worldGraph?: WorldGraph | null;
  readonly providers: readonly ProviderConfig[];
  readonly selectedProviderId: string | null;
  readonly routingTable?: TaskRoutingTable;
  readonly providerAvailability?: Readonly<Record<string, boolean>>;
  readonly forceMock?: boolean;
  readonly customPricePerTaskUsd?: Readonly<Partial<Record<ModelTaskKind, number>>>;
  readonly ledger?: ProjectCostLedger;
  readonly checkBudget?: (estimatedUsd: number) => boolean;
  readonly onLedgerEntry?: (entry: CostLedgerEntry) => void;
  readonly onRoutingNotice?: (notice: string) => void;
  readonly onProgress?: (progress: {
    readonly completed: number;
    readonly total: number;
    readonly currentItem: AssetManifestItem;
  }) => void;
  readonly getActualCostUsd?: (item: AssetManifestItem, estimatedUsd: number) => number;
  readonly signal?: AbortSignal;
}): Promise<AssetManifestBatchFillResult> {
  const repo = new NibgridRepository(opts.database);
  const ledger = opts.ledger ?? new ProjectCostLedger(null);
  const routingOpts: ManifestBatchRoutingOptions = {
    providers: opts.providers,
    selectedProviderId: opts.selectedProviderId,
    routingTable: opts.routingTable,
    providerAvailability: opts.providerAvailability,
    forceMock: opts.forceMock,
    customPricePerTaskUsd: opts.customPricePerTaskUsd,
  };

  const [
    entitiesInit,
    spritesInit,
    audioInit,
    roomsInit,
    specLoaded,
    worldLoaded,
    narrativeLoaded,
  ] = await Promise.all([
    repo.listEntities(opts.project.id),
    repo.listSpriteNodes(opts.project.id),
    repo.listAudioAssets(opts.project.id),
    repo.listRooms(opts.project.id),
    opts.gameDesignSpec !== undefined
      ? Promise.resolve(opts.gameDesignSpec)
      : repo.getGameDesignSpec(opts.project.id).then((s) => s ?? null),
    opts.worldGraph !== undefined
      ? Promise.resolve(opts.worldGraph)
      : repo.getWorldGraph(opts.project.id).then((w) => w ?? null),
    repo.getNarrativeBundle(opts.project.id).then((n) => n ?? null),
  ]);

  const initialManifest = deriveAssetManifest(specLoaded, worldLoaded, {
    entities: entitiesInit,
    spriteNodes: spritesInit,
    audioAssets: audioInit,
    rooms: roomsInit,
    narrativeBundle: narrativeLoaded,
  });

  const targetItems = initialManifest.items.filter((item) => item.status !== 'ready');
  const upfrontEstimate = estimateManifestBatchCost(targetItems, routingOpts);

  if (targetItems.length === 0) {
    return {
      ok: true,
      attemptedCount: 0,
      completedCount: 0,
      haltedByBudget: false,
      aborted: false,
      upfrontEstimatedUsd: 0,
      totalSpentUsd: 0,
      budgetBanner: null,
      routingNotices: [],
      errors: [],
      manifest: initialManifest,
    };
  }

  const width = opts.project.artBible.targetWidth;
  const height = opts.project.artBible.targetHeight;
  const sketch = createManifestSeedSketch(width, height);
  const secrets = opts.providers.map((p) => p.apiKey);

  const entitiesBySlug = new Map<string, EntityDefinition>(
    entitiesInit.map((e) => [sanitizeEntitySlug(e.slug), e]),
  );
  let sharedParallaxNode = spritesInit.find((n) => Boolean(n.parallaxScene)) ?? null;
  let sharedUiNode = spritesInit.find((n) => Boolean(n.uiKitConfig)) ?? null;

  const routingNotices: string[] = [];
  const errors: string[] = [];
  let completedCount = 0;
  let attemptedCount = 0;
  let totalSpentUsd = 0;
  let haltedByBudget = false;
  let aborted = false;
  let budgetBanner: string | null = null;

  for (let i = 0; i < targetItems.length; i++) {
    const item = targetItems[i]!;
    if (opts.signal?.aborted) {
      aborted = true;
      break;
    }

    const resolved = getProviderForTask(item.task, {
      providers: opts.providers,
      ...(opts.selectedProviderId ? { overrideProviderId: opts.selectedProviderId } : {}),
      routingTable: opts.routingTable,
      availability: opts.providerAvailability,
      forceMock: opts.forceMock,
    });
    if (resolved.fallbackNotice && !routingNotices.includes(resolved.fallbackNotice)) {
      routingNotices.push(resolved.fallbackNotice);
      opts.onRoutingNotice?.(resolved.fallbackNotice);
    }

    const estimatedUsd = estimateProviderTaskUnitCostUsd(
      resolved.config,
      item.task,
      opts.customPricePerTaskUsd,
    );

    const allowedByStore = opts.checkBudget ? opts.checkBudget(estimatedUsd) : true;
    const allowedByLedger = ledger.canSpend(estimatedUsd);
    if (!allowedByStore || !allowedByLedger) {
      const cap = ledger.budgetCapUsd ?? ledger.totalSpentUsd;
      budgetBanner = `Budget cap ($${cap.toFixed(2)}) reached at $${ledger.totalSpentUsd.toFixed(2)} — stopped before "${item.label}".`;
      const haltedEntry = ledger.record({
        projectId: opts.project.id,
        task: item.task,
        providerId: resolved.config.id,
        modelId: resolved.config.modelId,
        estimatedUsd,
        actualUsd: 0,
        latencyMs: 0,
        status: 'halted-budget',
      });
      opts.onLedgerEntry?.(haltedEntry);
      haltedByBudget = true;
      break;
    }

    opts.onProgress?.({ completed: completedCount, total: targetItems.length, currentItem: item });
    attemptedCount++;
    const startedAt = performance.now();
    const seed = (deterministicHash(item.id) % 900000) + 1;

    try {
      const generateSpriteOutput = async () => {
        const req = {
          config: resolved.config,
          artBible: opts.project.artBible,
          sketchRgba: sketch.rgba,
          sketchWidth: width,
          sketchHeight: height,
          sketchSha256: sketch.sha256,
          seed,
          adherence: 'strict' as const,
          promptDelta: `manifest:${item.id}`,
          compiledPrompt: `${opts.project.artBible.stylePrompt}. ${item.prompt}`,
          variantCount: 1,
        };
        try {
          const outputs = await resolved.adapter.generate(req, opts.signal);
          if (outputs[0]) return outputs[0];
        } catch (err) {
          if (opts.signal?.aborted) throw err;
          const fallbackMock = getProviderForTask(item.task, {
            providers: opts.providers,
            ...(opts.selectedProviderId ? { overrideProviderId: opts.selectedProviderId } : {}),
            forceMock: true,
          });
          const fallbackNotice = `${resolved.config.displayName} failed (${redactSecrets(err instanceof Error ? err.message : String(err), secrets)}); fell back to Offline Mock.`;
          routingNotices.push(fallbackNotice);
          opts.onRoutingNotice?.(fallbackNotice);
          const mockOuts = await fallbackMock.adapter.generate(
            { ...req, config: fallbackMock.config },
            opts.signal,
          );
          if (mockOuts[0]) return mockOuts[0];
        }
        throw new Error(`No sprite output returned for "${item.id}".`);
      };

      if (item.category === 'character-clip') {
        const out = await generateSpriteOutput();
        const blob = await repo.storeBlobDeduplicated(out.pngBytes, 'image/png');
        const createdAt = new Date().toISOString();
        const node = SpriteNodeSchema.parse({
          id: globalThis.crypto.randomUUID(),
          projectId: opts.project.id,
          parentId: null,
          kind: 'generation',
          assetClass: 'character',
          imageBlobId: blob.id,
          processedBlobId: blob.id,
          postProcessConfig: createDefaultPostProcessConfig(width, height),
          sketchSha256: sketch.sha256,
          generationMeta: {
            providerId: resolved.config.id,
            modelId: resolved.config.modelId,
            seed: out.seed,
            adherence: 'strict',
            promptDelta: `manifest:${item.id}`,
            compiledPrompt: item.prompt,
            createdAt,
          },
        });
        await repo.saveSpriteNode(node);

        const slug = sanitizeEntitySlug(item.entitySlug || 'hero');
        const clipName = item.clipName || 'idle';
        const existingEnt = entitiesBySlug.get(slug);
        const nextClip: EntityAnimationClip = {
          name: clipName,
          spriteNodeId: node.id,
          fps: 8,
          loop: clipName !== 'hurt' && clipName !== 'attack',
        };
        const updatedEnt = EntityDefinitionSchema.parse(
          existingEnt
            ? {
                ...existingEnt,
                clips: [
                  ...existingEnt.clips.filter((c) => c.name.toLowerCase() !== clipName),
                  nextClip,
                ],
                updatedAt: Date.now(),
              }
            : {
                id: globalThis.crypto.randomUUID(),
                projectId: opts.project.id,
                slug,
                displayName: item.label.split('·')[0]?.trim() || slug,
                bodyType: 'CharacterBody2D',
                resSubpath: 'entities',
                clips: [nextClip],
                primarySpriteNodeId: node.id,
                audioAssetIds: [],
                includeNormalMap: false,
                updatedAt: Date.now(),
              },
        );
        await repo.saveEntity(updatedEnt);
        entitiesBySlug.set(slug, updatedEnt);
      } else if (item.category === 'tile') {
        const out = await generateSpriteOutput();
        const blob = await repo.storeBlobDeduplicated(out.pngBytes, 'image/png');
        const node = SpriteNodeSchema.parse({
          id: globalThis.crypto.randomUUID(),
          projectId: opts.project.id,
          parentId: null,
          kind: 'generation',
          assetClass: 'tile',
          autoTile: createDefaultAutoTileConfig(),
          imageBlobId: blob.id,
          processedBlobId: blob.id,
          postProcessConfig: createDefaultPostProcessConfig(width, height),
          sketchSha256: sketch.sha256,
          generationMeta: {
            providerId: resolved.config.id,
            modelId: resolved.config.modelId,
            seed: out.seed,
            adherence: 'strict',
            promptDelta: `manifest:${item.id}`,
            compiledPrompt: item.prompt,
            createdAt: new Date().toISOString(),
          },
        });
        await repo.saveSpriteNode(node);

        if (item.roomId) {
          const matchedRoom = roomsInit.find((r) => r.id === item.roomId);
          if (matchedRoom) {
            await repo.saveRoom({
              ...matchedRoom,
              tileSetNodeId: node.id,
              updatedAt: Date.now(),
            });
          }
        }
      } else if (item.category === 'parallax') {
        const out = await generateSpriteOutput();
        const blob = await repo.storeBlobDeduplicated(out.pngBytes, 'image/png');
        const role = item.parallaxRole ?? 'sky';
        const bandRole =
          role === 'sky'
            ? ('sky-far' as const)
            : role === 'foreground'
              ? ('foreground-silhouette' as const)
              : ('midground' as const);
        const baseConfig = sharedParallaxNode?.parallaxScene ?? createDefaultParallaxSceneConfig();
        const nextLayers = [
          ...baseConfig.layers.filter((l) => l.role !== bandRole && l.name !== role),
          {
            id: `layer_${role}`,
            name: role,
            role: bandRole,
            sourceKind: 'blob' as const,
            blobId: blob.id,
            scrollRatioX: role === 'sky' ? 0.15 : role === 'midground' ? 0.45 : 0.85,
            yOffsetPx: 0,
            seamBlendPx: 24,
            depthHaze: role === 'sky' ? 0.4 : 0.15,
            visible: true,
            stripChromaKey: false,
            subjectPrompt: item.prompt,
          },
        ];
        const parallaxNode = SpriteNodeSchema.parse(
          sharedParallaxNode
            ? {
                ...sharedParallaxNode,
                parallaxScene: {
                  ...baseConfig,
                  layers: nextLayers,
                },
                generationMeta: {
                  ...sharedParallaxNode.generationMeta,
                  promptDelta: `manifest:${item.id}`,
                },
              }
            : {
                id: globalThis.crypto.randomUUID(),
                projectId: opts.project.id,
                parentId: null,
                kind: 'generation',
                assetClass: 'prop',
                parallaxScene: {
                  ...baseConfig,
                  layers: nextLayers,
                },
                imageBlobId: blob.id,
                processedBlobId: blob.id,
                postProcessConfig: createDefaultPostProcessConfig(width, height),
                sketchSha256: sketch.sha256,
                generationMeta: {
                  providerId: resolved.config.id,
                  modelId: resolved.config.modelId,
                  seed: out.seed,
                  adherence: 'strict',
                  promptDelta: `manifest:${item.id}`,
                  compiledPrompt: item.prompt,
                  createdAt: new Date().toISOString(),
                },
              },
        );
        await repo.saveSpriteNode(parallaxNode);
        sharedParallaxNode = parallaxNode;
      } else if (item.category === 'ui') {
        const out = await generateSpriteOutput();
        const blob = await repo.storeBlobDeduplicated(out.pngBytes, 'image/png');
        const uiNode = SpriteNodeSchema.parse({
          id: globalThis.crypto.randomUUID(),
          projectId: opts.project.id,
          parentId: null,
          kind: 'generation',
          assetClass: 'prop',
          uiKitConfig: {
            ...createDefaultUiKitConfig(opts.project.artBible.palette),
            slug: item.id.replace('ui:', ''),
          },
          imageBlobId: blob.id,
          processedBlobId: blob.id,
          postProcessConfig: createDefaultPostProcessConfig(width, height),
          sketchSha256: sketch.sha256,
          generationMeta: {
            providerId: resolved.config.id,
            modelId: resolved.config.modelId,
            seed: out.seed,
            adherence: 'strict',
            promptDelta: `manifest:${item.id}`,
            compiledPrompt: item.prompt,
            createdAt: new Date().toISOString(),
          },
        });
        await repo.saveSpriteNode(uiNode);
        if (!sharedUiNode) {
          sharedUiNode = uiNode;
        }
        if (
          item.id === 'ui:dialogue_box' &&
          narrativeLoaded &&
          narrativeLoaded.graph.nodes.length > 0
        ) {
          await repo.saveNarrativeBundle(ProjectNarrativeBundleSchema.parse(narrativeLoaded));
        }
      } else if (item.category === 'font') {
        const out = await generateSpriteOutput();
        const blob = await repo.storeBlobDeduplicated(out.pngBytes, 'image/png');
        const isDialogue = item.id === 'font:dialogue_bitmap_font';
        const fontNode = SpriteNodeSchema.parse({
          id: globalThis.crypto.randomUUID(),
          projectId: opts.project.id,
          parentId: null,
          kind: 'generation',
          assetClass: 'prop',
          bitmapFont: {
            ...createDefaultBitmapFontConfig(),
            fontName: isDialogue ? 'dialogue_font' : 'hud_font',
            charsetPreset: 'ascii-basic',
            customCharset:
              ' !",-.0123456789:;?ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
          },
          imageBlobId: blob.id,
          processedBlobId: blob.id,
          postProcessConfig: createDefaultPostProcessConfig(width, height),
          sketchSha256: sketch.sha256,
          generationMeta: {
            providerId: resolved.config.id,
            modelId: resolved.config.modelId,
            seed: out.seed,
            adherence: 'strict',
            promptDelta: `manifest:${item.id}`,
            compiledPrompt: item.prompt,
            createdAt: new Date().toISOString(),
          },
        });
        await repo.saveSpriteNode(fontNode);
      } else if (item.category === 'sfx') {
        const pcm = synthesizeProceduralSfx({
          seed,
          durationSec: 0.28,
          sampleRate: 22050,
          transientGain: 0.55,
          transientDecayMs: 12,
          transientFreqHz: 950,
          bodyGain: 0.6,
          bodyShape: item.id.includes('hit') ? 'sawtooth' : 'triangle',
          bodyStartHz: item.id.includes('jump') ? 280 : 520,
          bodyEndHz: item.id.includes('jump') ? 680 : 140,
          bodyAttackMs: 4,
          bodyDecayMs: 180,
          fmRatio: 1.5,
          fmDepth: 120,
          noiseGain: 0.18,
          noiseDecayMs: 90,
          filterStartHz: 3400,
          filterEndHz: 900,
          filterQ: 1.8,
          bitDepth: 16,
          drive: 1.4,
        });
        const wavBytes = encodeWav16(pcm);
        const wavBlob = await repo.storeBlobDeduplicated(wavBytes, 'audio/wav');
        const peak = measurePeakDb(pcm);
        const audioAsset = AudioAssetSchema.parse({
          id: globalThis.crypto.randomUUID(),
          projectId: opts.project.id,
          name: item.id,
          presetId: 'sfx_manifest',
          route: 'local-synth',
          modelId: resolved.config.modelId,
          wavBlobId: wavBlob.id,
          variationBlobIds: [],
          postProcess: createDefaultAudioPostProcessConfig(),
          lufs: Number.isFinite(peak) ? Number((peak - 3).toFixed(2)) : -14,
          durationSec: 0.28,
          createdAt: new Date().toISOString(),
        });
        await repo.saveAudioAsset(audioAsset);
      } else if (item.category === 'music-stem') {
        const stemId = item.musicStemId ?? 'explore';
        const stem = synthesizeMusicStemWav(stemId, item.id);
        const wavBlob = await repo.storeBlobDeduplicated(stem.wavBytes, 'audio/wav');
        const audioAsset = AudioAssetSchema.parse({
          id: globalThis.crypto.randomUUID(),
          projectId: opts.project.id,
          name: `music_${stemId}`,
          presetId: `stem_${stemId}`,
          route: 'local-synth',
          modelId: resolved.config.modelId,
          wavBlobId: wavBlob.id,
          variationBlobIds: [],
          postProcess: { ...createDefaultAudioPostProcessConfig(), seamlessLoop: true },
          lufs: stem.lufs,
          durationSec: stem.durationSec,
          createdAt: new Date().toISOString(),
        });
        await repo.saveAudioAsset(audioAsset);
      }

      const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
      const actualUsd = roundUsd(
        opts.getActualCostUsd ? opts.getActualCostUsd(item, estimatedUsd) : estimatedUsd,
      );
      totalSpentUsd = roundUsd(totalSpentUsd + actualUsd);
      const entry = ledger.record({
        projectId: opts.project.id,
        task: item.task,
        providerId: resolved.config.id,
        modelId: resolved.config.modelId,
        estimatedUsd,
        actualUsd,
        latencyMs,
        status: 'completed',
      });
      opts.onLedgerEntry?.(entry);
      completedCount++;
    } catch (err) {
      const msg = redactSecrets(err instanceof Error ? err.message : String(err), secrets);
      errors.push(`${item.id}: ${msg}`);
      const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
      const failedEntry = ledger.record({
        projectId: opts.project.id,
        task: item.task,
        providerId: resolved.config.id,
        modelId: resolved.config.modelId,
        estimatedUsd,
        actualUsd: 0,
        latencyMs,
        status: 'failed',
      });
      opts.onLedgerEntry?.(failedEntry);
      if (opts.signal?.aborted) {
        aborted = true;
        break;
      }
    }
  }

  await repo.cleanupOrphanedBlobs();

  const [entitiesAfter, spritesAfter, audioAfter, roomsAfter, narrativeAfter] = await Promise.all([
    repo.listEntities(opts.project.id),
    repo.listSpriteNodes(opts.project.id),
    repo.listAudioAssets(opts.project.id),
    repo.listRooms(opts.project.id),
    repo.getNarrativeBundle(opts.project.id).then((n) => n ?? null),
  ]);

  const finalManifest = deriveAssetManifest(specLoaded, worldLoaded, {
    entities: entitiesAfter,
    spriteNodes: spritesAfter,
    audioAssets: audioAfter,
    rooms: roomsAfter,
    narrativeBundle: narrativeAfter,
  });

  return {
    ok: !haltedByBudget && !aborted && errors.length === 0 && finalManifest.summary.missing === 0,
    attemptedCount,
    completedCount,
    haltedByBudget,
    aborted,
    upfrontEstimatedUsd: upfrontEstimate.totalEstimatedUsd,
    totalSpentUsd,
    budgetBanner,
    routingNotices,
    errors,
    manifest: finalManifest,
  };
}
