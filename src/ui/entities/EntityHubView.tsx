import { useEffect, useMemo, useState } from 'react';
import {
  Boxes,
  FileArchive,
  Film,
  FolderSync,
  Play,
  Plus,
  Settings2,
  Sun,
  Trash2,
  Wand2,
} from 'lucide-react';
import { EntityEditorDrawer } from './EntityEditorDrawer';
import { db, repository } from '../../db/database';
import { commitZeroTouchAssetToDb } from '../../sync/autoPipelineCommit';
import {
  EntityDefinitionSchema,
  normalizeResSubpath,
  sanitizeEntitySlug,
  type EntityAnimationClip,
  type EntityDefinition,
} from '../../domain/entitySchema';
import type { SpriteNode } from '../../domain/schemas';
import { assembleGodotEntityFiles, type VirtualSyncFile } from '../../export/godotPrefabAssembler';
import { decodePngBytesToRgba } from '../../processing/png';
import type { RgbaBuffer } from '../../processing/types';
import {
  commitFullAnimationSetToDb,
  generateFullAnimationSetFromSprite,
  type FullAnimationSetResult,
} from '../../providers/animationSetGenerator';
import { getProviderForTask } from '../../providers/taskRouter';
import { useUxModeStore } from '../../state/uxModeStore';
import { useAppStore } from '../../store/useAppStore';
import {
  collectEntitySyncFiles,
  downloadGodotSyncZip,
  isFsaaSupported,
  syncFilesToGodotDirectory,
} from '../../sync/fsaaSyncEngine';
import { BlobImage } from '../components/BlobImage';
import { LightingBakerPanel } from '../lighting/LightingBakerPanel';
import { EntityDirectorModal } from './EntityDirectorModal';
import { EntityPlaytestStage } from './EntityPlaytestStage';

function createDraftEntity(
  projectId: string,
  spriteNodes: ReturnType<typeof useAppStore.getState>['spriteNodes'],
): EntityDefinition {
  const firstSprite = spriteNodes[spriteNodes.length - 1];
  return EntityDefinitionSchema.parse({
    id: globalThis.crypto.randomUUID(),
    projectId,
    slug: 'new_entity',
    displayName: 'New Entity',
    bodyType: 'CharacterBody2D',
    resSubpath: 'assets/nibgrid',
    primarySpriteNodeId: firstSprite?.id ?? 'unassigned',
    clips: firstSprite
      ? [
          {
            name: 'idle',
            spriteNodeId: firstSprite.id,
            fps: firstSprite.puppetAnim?.fps ?? 8,
            loop: true,
          },
        ]
      : [],
    audioAssetIds: [],
    includeNormalMap: false,
    updatedAt: Date.now(),
  });
}

export function EntityHubView() {
  const {
    route,
    activeProject,
    spriteNodes,
    audioAssets,
    entities,
    providers,
    routingTable,
    providerAvailability,
    syncTarget,
    navigate,
    saveEntityRecord,
    deleteEntityRecord,
    setLastRoutingNotice,
    checkAndReserveBudget,
    recordCostLedgerEntry,
    refreshSyncTarget,
    refreshSpriteNodes,
    refreshAudioAssets,
    refreshEntities,
  } = useAppStore();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'config' | 'tscn' | 'gdscript'>('config');
  const uxMode = useUxModeStore((s) => s.mode);
  const [directorOpen, setDirectorOpen] = useState(false);
  const [playtestEntityId, setPlaytestEntityId] = useState<string | null>(() =>
    route.screen === 'entities' && route.playtestEntityId ? route.playtestEntityId : null,
  );
  const [lightingModal, setLightingModal] = useState<{
    readonly entity: EntityDefinition;
    readonly spriteNode: SpriteNode;
    readonly sprite: RgbaBuffer;
  } | null>(null);
  const [draft, setDraft] = useState<EntityDefinition | null>(null);
  const [slugLocked, setSlugLocked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [autoAssembling, setAutoAssembling] = useState(false);
  const [generatingAnimSetId, setGeneratingAnimSetId] = useState<string | null>(null);
  const [animSetReport, setAnimSetReport] = useState<FullAnimationSetResult | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [previewFiles, setPreviewFiles] = useState<readonly VirtualSyncFile[]>([]);

  const spriteById = useMemo(() => new Map(spriteNodes.map((n) => [n.id, n])), [spriteNodes]);

  // Keep `.tscn` live preview in sync whenever draft or drawer tab updates
  useEffect(() => {
    if (!activeProject || !drawerOpen || !draft || drawerTab !== 'tscn') return;
    let cancelled = false;

    void (async () => {
      try {
        const files = await collectEntitySyncFiles(
          db,
          activeProject,
          draft,
          spriteNodes,
          audioAssets,
        );
        if (!cancelled) {
          setPreviewFiles(files);
        }
      } catch {
        if (!cancelled) {
          // Pure fallback preview in case a blob is unavailable
          const primaryNode = spriteById.get(draft.primarySpriteNodeId);
          setPreviewFiles(
            assembleGodotEntityFiles({
              entity: draft,
              isPixelArt: activeProject.artBible.artMode === 'pixel-art',
              spriteFiles: primaryNode
                ? [
                    {
                      spriteNodeId: primaryNode.id,
                      filename: `${sanitizeEntitySlug(draft.slug)}.png`,
                      bytes: new Uint8Array([137, 80, 78, 71]),
                    },
                  ]
                : [],
              audioFiles: [],
              colliderPolygons: (primaryNode?.collisionShapes ?? []).map((s) => ({
                layer: s.layer,
                points: s.vertices,
                ...(s.activeFrames ? { activeFrames: s.activeFrames } : {}),
              })),
              sockets: (primaryNode?.sockets ?? []).map((s) => ({
                name: s.name,
                x: s.restPosPx.x - activeProject.artBible.targetWidth / 2,
                y: s.restPosPx.y - activeProject.artBible.targetHeight / 2,
                angleDeg: s.baseAngleDeg,
              })),
            }),
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeProject, drawerOpen, drawerTab, draft, spriteNodes, audioAssets, spriteById]);

  const tscnPreviewText = useMemo(() => {
    const tscn = previewFiles.find((f) => f.relativePath.endsWith('.tscn'));
    if (!tscn) return '# Preparing Godot 4 .tscn scene...';
    return typeof tscn.content === 'string' ? tscn.content : new TextDecoder().decode(tscn.content);
  }, [previewFiles]);

  if (!activeProject) return null;

  const handleOpenNew = () => {
    setErrorBanner(null);
    setDraft(createDraftEntity(activeProject.id, spriteNodes));
    setSlugLocked(false);
    setDrawerTab('config');
    setDrawerOpen(true);
  };

  const handleOpenEdit = (entity: EntityDefinition) => {
    setErrorBanner(null);
    setDraft({ ...entity, clips: [...entity.clips], audioAssetIds: [...entity.audioAssetIds] });
    setSlugLocked(true);
    setDrawerTab('config');
    setDrawerOpen(true);
  };

  const handleSave = async () => {
    if (!draft) return;
    setErrorBanner(null);
    if (spriteNodes.length === 0 || !spriteById.has(draft.primarySpriteNodeId)) {
      setErrorBanner('Select a valid primary SpriteNode from Sprite Studio before saving.');
      return;
    }

    setSaving(true);
    try {
      const normalized = EntityDefinitionSchema.parse({
        ...draft,
        slug: sanitizeEntitySlug(draft.slug || draft.displayName),
        resSubpath: normalizeResSubpath(draft.resSubpath),
        displayName: draft.displayName.trim() || 'Entity',
        scriptResPath: draft.scriptResPath?.trim() || undefined,
        updatedAt: Date.now(),
      });
      await saveEntityRecord(normalized);
      setStatusBanner(`Saved entity "${normalized.slug}" (${normalized.bodyType}).`);
      setDrawerOpen(false);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to save entity.');
    } finally {
      setSaving(false);
    }
  };

  const handleSyncSingleEntity = async (entity: EntityDefinition) => {
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const files = await collectEntitySyncFiles(
        db,
        activeProject,
        entity,
        spriteNodes,
        audioAssets,
      );
      if (syncTarget && isFsaaSupported()) {
        const res = await syncFilesToGodotDirectory(db, activeProject.id, files);
        await refreshSyncTarget(activeProject.id);
        setStatusBanner(
          res.writtenCount === 0
            ? `${entity.slug}: 0 files changed — up to date.`
            : `${entity.slug}: Synced ${res.writtenCount} file(s) to res://${res.folderName}.`,
        );
      } else {
        downloadGodotSyncZip(entity.slug, files);
        setStatusBanner(`${entity.slug}: Downloaded ${files.length}-file Godot sync ZIP.`);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to sync entity.');
    }
  };

  const addClip = () => {
    if (!draft) return;
    const fallbackNodeId = spriteNodes[0]?.id ?? draft.primarySpriteNodeId;
    const nextClip: EntityAnimationClip = {
      name: `clip_${draft.clips.length + 1}`,
      spriteNodeId: fallbackNodeId,
      fps: 8,
      loop: true,
    };
    setDraft({ ...draft, clips: [...draft.clips, nextClip] });
  };

  const toggleAudioAsset = (audioId: string) => {
    if (!draft) return;
    const exists = draft.audioAssetIds.includes(audioId);
    const next = exists
      ? draft.audioAssetIds.filter((id) => id !== audioId)
      : [...draft.audioAssetIds, audioId];
    setDraft({ ...draft, audioAssetIds: next });
  };

  const handleAutoAssembleLatest = async () => {
    const latest =
      [...spriteNodes].reverse().find((n) => n.kind !== 'sketch') ??
      spriteNodes[spriteNodes.length - 1];
    if (!latest || autoAssembling) return;
    setAutoAssembling(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await commitZeroTouchAssetToDb(db, activeProject, latest);
      await Promise.all([
        refreshSpriteNodes(activeProject.id),
        refreshEntities(activeProject.id),
        refreshAudioAssets(activeProject.id),
      ]);
      setStatusBanner(
        `Auto-Assembled "${res.entity.slug}" (${res.pipelineResult.summarySteps.join(' · ')}) — ready for Godot res:// sync.`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Auto-assemble failed.');
    } finally {
      setAutoAssembling(false);
    }
  };

  const handleGenerate7ClipAnimSet = async (entity: EntityDefinition, primaryNode: SpriteNode) => {
    if (!activeProject || generatingAnimSetId) return;
    const resolvedTask = getProviderForTask('sprite-inpaint', {
      providers,
      routingTable,
      availability: providerAvailability,
    });
    const provider = resolvedTask.config;
    setLastRoutingNotice(resolvedTask.fallbackNotice);
    const estUsd = provider.kind === 'mock' || provider.kind === 'comfyui' ? 0 : 0.08;
    if (!checkAndReserveBudget(estUsd, 'sprite-inpaint')) {
      setErrorBanner(useAppStore.getState().budgetBanner ?? 'Project budget cap reached.');
      return;
    }

    setGeneratingAnimSetId(entity.id);
    setErrorBanner(null);
    setStatusBanner(null);
    const startedAt = performance.now();

    try {
      const blobId = primaryNode.processedBlobId ?? primaryNode.imageBlobId;
      const rec = await repository.getBlob(blobId);
      if (!rec) throw new Error('Primary sprite blob missing.');
      const bytes = new Uint8Array(await rec.bytes.arrayBuffer());
      const decoded = await decodePngBytesToRgba(bytes);

      const res = await generateFullAnimationSetFromSprite({
        sourceSprite: {
          width: decoded.width,
          height: decoded.height,
          data: decoded.rgba,
        },
        artBible: activeProject.artBible,
        providerConfig: provider,
      });

      recordCostLedgerEntry({
        projectId: activeProject.id,
        task: 'sprite-inpaint',
        providerId: provider.id,
        modelId: provider.modelId,
        estimatedUsd: estUsd,
        actualUsd: provider.kind === 'mock' || provider.kind === 'comfyui' ? 0 : estUsd,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        status: 'completed',
      });

      await commitFullAnimationSetToDb(db, activeProject, entity, primaryNode, res);
      await Promise.all([refreshSpriteNodes(activeProject.id), refreshEntities(activeProject.id)]);
      setAnimSetReport(res);
      setStatusBanner(
        `Generated ${res.clips.length} clips (${res.totalFrames} frames) for "${entity.displayName}" via ${res.providerLabel}.`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : '7-clip animation generation failed.');
    } finally {
      setGeneratingAnimSetId(null);
    }
  };

  return (
    <div
      data-testid="entity-hub-view"
      className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 p-4 sm:p-6"
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-panel)] px-4 py-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-100">
            <Boxes className="h-4 w-4 text-[#F5B82E]" />
            Entity Hub & Godot 4 Prefab Foundry
          </h2>
          <p className="text-xs text-slate-400">
            Group sprites, normal maps, M16 colliders, M21 sockets, and M14/M15 audio into synced{' '}
            <code>.tscn</code> prefabs.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-1 font-mono text-xs text-slate-300 tabular-nums">
            {entities.length} entit{entities.length === 1 ? 'y' : 'ies'}
          </span>
          <button
            type="button"
            data-testid="auto-assemble-entity-btn"
            disabled={spriteNodes.length === 0 || autoAssembling}
            onClick={() => void handleAutoAssembleLatest()}
            className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/45 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
            title="Zero-touch pipeline: Cutout, Palette, Normal, Collider, Sockets, Shader, SFX & Entity .tscn"
          >
            <Wand2 className="h-3.5 w-3.5" />
            {autoAssembling ? 'Assembling...' : 'Auto-Assemble Entity'}
          </button>
          <button
            type="button"
            data-testid="entity-director-open-btn"
            onClick={() => setDirectorOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#F5B82E]/50 bg-[#F5B82E]/15 px-3 py-1.5 text-xs font-semibold text-[#F5B82E] hover:bg-[#F5B82E]/25"
          >
            <Wand2 className="h-3.5 w-3.5" />+ Prompt-to-Entity (AI)
          </button>
          <button
            type="button"
            data-testid="entity-create-btn"
            disabled={spriteNodes.length === 0}
            onClick={handleOpenNew}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#F5B82E] px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-[#fbcb57] disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            New Entity
          </button>
        </div>
      </div>

      {statusBanner && (
        <div
          data-testid="entity-status-banner"
          className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
        >
          {statusBanner}
        </div>
      )}

      {errorBanner && (
        <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {errorBanner}
        </div>
      )}

      {animSetReport && (
        <div
          data-testid="entity-animset-report"
          className="rounded-md border border-indigo-500/35 bg-indigo-950/30 px-3 py-2 font-mono text-[11px] text-indigo-100"
        >
          7-Clip Set: {animSetReport.clips.map((c) => `${c.name}(${c.frameCount}f)`).join(', ')} ·{' '}
          {animSetReport.providerLabel} · Loop seams ok={String(animSetReport.allCoherent)}
        </div>
      )}

      {spriteNodes.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-[var(--border-hairline)] bg-[var(--bg-panel)] p-8 text-center">
          <p className="text-sm text-slate-300">
            No sprites found in <strong>{activeProject.name}</strong> yet.
          </p>
          <p className="max-w-md text-xs text-slate-400">
            Launch the AI Prompt-to-Entity Director to generate sprite, collider, sockets, SFX pack,
            and GDScript in one pass, or create sprites in Sprite Studio first.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setDirectorOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#F5B82E] px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-[#fbcb57]"
            >
              <Wand2 className="h-3.5 w-3.5" />+ Prompt-to-Entity (AI)
            </button>
            <button
              type="button"
              onClick={() => void navigate({ screen: 'studio', projectId: activeProject.id })}
              className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-well)] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              Go to Sprite Studio
            </button>
          </div>
        </div>
      ) : entities.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-[var(--border-hairline)] bg-[var(--bg-panel)] p-8 text-center">
          <Boxes className="h-8 w-8 text-[#F5B82E]/80" />
          <p className="text-sm font-medium text-slate-200">No Godot 4 Entities assembled yet</p>
          <p className="max-w-lg text-xs text-slate-400">
            Create an Entity Card to emit <code>.tscn</code> scenes, lossless{' '}
            <code>.png.import</code> sidecars, <code>SpriteFrames</code>, and synchronized{' '}
            <code>AnimationLibrary</code> tracks automatically.
          </p>
          <button
            type="button"
            onClick={handleOpenNew}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#F5B82E] px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-[#fbcb57]"
          >
            <Plus className="h-3.5 w-3.5" />
            Create First Entity
          </button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {entities.map((entity) => {
            const primaryNode = spriteById.get(entity.primarySpriteNodeId);
            const hasSprite = Boolean(primaryNode);
            const hasNormal =
              entity.includeNormalMap || Boolean(primaryNode?.lightingBake?.normalBlobId);
            const hasCollider = (primaryNode?.collisionShapes?.length ?? 0) > 0;
            const hasSockets = (primaryNode?.sockets?.length ?? 0) > 0;
            const hasAudio = entity.audioAssetIds.length > 0;
            const hasScript = Boolean(entity.scriptContent || entity.scriptResPath);

            const coverage = [
              { label: 'Sprite', ok: hasSprite },
              { label: 'Normal', ok: hasNormal },
              { label: 'Collider', ok: hasCollider },
              { label: 'Sockets', ok: hasSockets },
              { label: 'Audio', ok: hasAudio },
              { label: '.gd', ok: hasScript },
            ];

            return (
              <div
                key={entity.id}
                tabIndex={0}
                data-testid={`entity-card-${entity.slug}`}
                data-inline-agent-target="entity"
                data-inline-agent-id={entity.id}
                data-inline-agent-slug={entity.slug}
                className="flex flex-col justify-between gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-4 focus:outline-none focus:ring-1 focus:ring-amber-500/40"
              >
                <div className="flex items-start gap-3">
                  <div className="bg-checkerboard flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded border border-[var(--border-hairline)]">
                    {primaryNode ? (
                      <BlobImage
                        blobId={primaryNode.processedBlobId ?? primaryNode.imageBlobId}
                        alt={entity.displayName}
                        artMode={activeProject.artBible.artMode}
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <span className="text-[10px] text-rose-400">Missing</span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="truncate text-sm font-semibold text-slate-100">
                        {entity.displayName}
                      </h3>
                      <span className="shrink-0 rounded border border-[#F5B82E]/40 bg-[#F5B82E]/10 px-1.5 py-0.5 font-mono text-[10px] text-[#F5B82E]">
                        {entity.bodyType}
                      </span>
                    </div>
                    <p className="truncate font-mono text-[11px] text-slate-400">
                      res://{entity.resSubpath}/{entity.slug}/{entity.slug}.tscn
                    </p>
                    <p className="mt-1 text-[11px] text-slate-400 tabular-nums">
                      {entity.clips.length} clip{entity.clips.length === 1 ? '' : 's'} ·{' '}
                      {entity.audioAssetIds.length} audio
                    </p>
                  </div>
                </div>

                {/* 5 Coverage Dots */}
                <div
                  data-testid={`entity-coverage-${entity.slug}`}
                  className="flex flex-wrap items-center gap-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-1.5"
                >
                  {coverage.map((item) => (
                    <span
                      key={item.label}
                      data-covered={item.ok ? 'true' : 'false'}
                      className="inline-flex items-center gap-1 text-[10px] text-slate-300"
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${
                          item.ok ? 'bg-emerald-400' : 'bg-zinc-600'
                        }`}
                      />
                      {item.label}
                    </span>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid={`entity-edit-${entity.slug}`}
                      onClick={() => handleOpenEdit(entity)}
                      className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                    >
                      <Settings2 className="h-3 w-3" />
                      Configure
                    </button>
                    <button
                      type="button"
                      data-testid={`entity-playtest-${entity.slug}`}
                      onClick={() => setPlaytestEntityId(entity.id)}
                      className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/25"
                    >
                      <Play className="h-3 w-3" />
                      Playtest
                    </button>
                    {primaryNode && (
                      <button
                        type="button"
                        data-testid={`entity-lighting-${entity.slug}`}
                        onClick={() => {
                          void (async () => {
                            const blobId = primaryNode.processedBlobId ?? primaryNode.imageBlobId;
                            const rec = await repository.getBlob(blobId);
                            if (!rec) return;
                            const bytes = new Uint8Array(await rec.bytes.arrayBuffer());
                            const decoded = await decodePngBytesToRgba(bytes);
                            setLightingModal({
                              entity,
                              spriteNode: primaryNode,
                              sprite: {
                                width: decoded.width,
                                height: decoded.height,
                                data: decoded.rgba,
                              },
                            });
                          })();
                        }}
                        className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25"
                      >
                        <Sun className="h-3 w-3" />
                        Lighting
                      </button>
                    )}
                    {primaryNode && (
                      <button
                        type="button"
                        data-testid={`entity-animset-${entity.slug}`}
                        disabled={generatingAnimSetId === entity.id}
                        onClick={() => void handleGenerate7ClipAnimSet(entity, primaryNode)}
                        className="inline-flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
                      >
                        <Film className="h-3 w-3" />
                        {generatingAnimSetId === entity.id ? 'Generating 7...' : '7-Clip Anim Set'}
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid={`entity-sync-${entity.slug}`}
                      onClick={() => void handleSyncSingleEntity(entity)}
                      className="inline-flex items-center gap-1 rounded bg-[#F5B82E]/15 px-2.5 py-1 text-[11px] font-medium text-[#F5B82E] hover:bg-[#F5B82E]/25"
                    >
                      {syncTarget && isFsaaSupported() ? (
                        <FolderSync className="h-3 w-3" />
                      ) : (
                        <FileArchive className="h-3 w-3" />
                      )}
                      Sync Unit
                    </button>
                    <button
                      type="button"
                      data-testid={`entity-delete-${entity.slug}`}
                      aria-label={`Delete ${entity.displayName}`}
                      onClick={() => void deleteEntityRecord(entity.id, activeProject.id)}
                      className="rounded p-1.5 text-slate-400 hover:bg-rose-950/60 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Entity Drawer */}
      {drawerOpen && draft && (
        <EntityEditorDrawer
          draft={draft}
          setDraft={setDraft}
          drawerTab={drawerTab}
          setDrawerTab={setDrawerTab}
          slugLocked={slugLocked}
          setSlugLocked={setSlugLocked}
          uxMode={uxMode}
          spriteNodes={spriteNodes}
          audioAssets={audioAssets}
          previewFiles={previewFiles}
          tscnPreviewText={tscnPreviewText}
          saving={saving}
          onAddClip={addClip}
          onToggleAudioAsset={toggleAudioAsset}
          onClose={() => setDrawerOpen(false)}
          onSave={handleSave}
        />
      )}

      <EntityDirectorModal
        open={directorOpen}
        onClose={() => setDirectorOpen(false)}
        onCreated={(created) => {
          setStatusBanner(
            `Built entity "${created.displayName}" (${created.slug}) with typed Godot 4.3+ script.`,
          );
        }}
      />

      {(() => {
        const activePlaytest = playtestEntityId
          ? entities.find((e) => e.id === playtestEntityId)
          : undefined;
        if (!activePlaytest) return null;
        return (
          <EntityPlaytestStage
            entity={activePlaytest}
            project={activeProject}
            spriteNodes={spriteNodes}
            audioAssets={audioAssets}
            onApplyStats={async (updated) => {
              await saveEntityRecord(updated);
              setStatusBanner(
                `Updated "${updated.slug}" playtest stats & GDScript @export values.`,
              );
            }}
            onClose={() => setPlaytestEntityId(null)}
          />
        );
      })()}
      {lightingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <LightingBakerPanel
            sprite={lightingModal.sprite}
            spriteNode={lightingModal.spriteNode}
            artMode={activeProject.artBible.artMode}
            paletteHex={activeProject.artBible.palette}
            slug={lightingModal.entity.slug}
            onBaked={(updatedNode) => {
              setLightingModal((prev) => (prev ? { ...prev, spriteNode: updatedNode } : null));
              void refreshSpriteNodes(activeProject.id);
              setStatusBanner(
                `Baked _n.png + CanvasTexture metadata for "${lightingModal.entity.slug}". Ready for Godot res:// sync.`,
              );
            }}
            onClose={() => setLightingModal(null)}
          />
        </div>
      )}
    </div>
  );
}
