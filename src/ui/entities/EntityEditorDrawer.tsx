import { Code2, FileCode2, Plus, Save, Settings2, Trash2, X } from 'lucide-react';
import {
  GodotBodyTypeSchema,
  normalizeResSubpath,
  sanitizeEntitySlug,
  type EntityDefinition,
  type GodotBodyType,
} from '../../domain/entitySchema';
import type { AudioAsset, SpriteNode } from '../../domain/schemas';
import type { VirtualSyncFile } from '../../export/godotPrefabAssembler';

const BODY_TYPES: readonly GodotBodyType[] = GodotBodyTypeSchema.options;

export interface EntityEditorDrawerProps {
  readonly draft: EntityDefinition;
  readonly setDraft: (next: EntityDefinition) => void;
  readonly drawerTab: 'config' | 'tscn' | 'gdscript';
  readonly setDrawerTab: (tab: 'config' | 'tscn' | 'gdscript') => void;
  readonly slugLocked: boolean;
  readonly setSlugLocked: (locked: boolean) => void;
  readonly uxMode: string;
  readonly spriteNodes: readonly SpriteNode[];
  readonly audioAssets: readonly AudioAsset[];
  readonly previewFiles: readonly VirtualSyncFile[];
  readonly tscnPreviewText: string;
  readonly saving: boolean;
  readonly onAddClip: () => void;
  readonly onToggleAudioAsset: (assetId: string) => void;
  readonly onClose: () => void;
  readonly onSave: () => Promise<void>;
}

export function EntityEditorDrawer({
  draft,
  setDraft,
  drawerTab,
  setDrawerTab,
  slugLocked,
  setSlugLocked,
  uxMode,
  spriteNodes,
  audioAssets,
  previewFiles,
  tscnPreviewText,
  saving,
  onAddClip,
  onToggleAudioAsset,
  onClose,
  onSave,
}: EntityEditorDrawerProps) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs">
      <div
        data-testid="entity-editor-drawer"
        className="flex h-full w-full max-w-xl flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-panel)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Configure Godot 4 Entity Prefab
            </h3>
            <p className="font-mono text-[11px] text-slate-400">
              res://{normalizeResSubpath(draft.resSubpath)}/{sanitizeEntitySlug(draft.slug)}/
              {sanitizeEntitySlug(draft.slug)}.tscn
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1 border-b border-[var(--border-hairline)] bg-[var(--bg-well)] p-2 text-xs">
          <button
            type="button"
            data-testid="entity-tab-config"
            onClick={() => setDrawerTab('config')}
            className={`inline-flex items-center justify-center gap-1.5 rounded px-3 py-1.5 font-medium ${
              drawerTab === 'config'
                ? 'bg-[#F5B82E] font-semibold text-zinc-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Settings2 className="h-3.5 w-3.5" />
            Configure
          </button>
          <button
            type="button"
            data-testid="entity-tab-tscn"
            onClick={() => setDrawerTab('tscn')}
            className={`inline-flex items-center justify-center gap-1.5 rounded px-3 py-1.5 font-medium ${
              drawerTab === 'tscn'
                ? 'bg-[#F5B82E] font-semibold text-zinc-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            .tscn Preview
          </button>
          <button
            type="button"
            data-testid="entity-tab-gdscript"
            onClick={() => setDrawerTab('gdscript')}
            className={`inline-flex items-center justify-center gap-1.5 rounded px-3 py-1.5 font-medium ${
              drawerTab === 'gdscript'
                ? 'bg-[#F5B82E] font-semibold text-zinc-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <FileCode2 className="h-3.5 w-3.5" />
            .gd Script
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {drawerTab === 'config' ? (
            <div className="space-y-4 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-slate-300">
                  <span>Display Name</span>
                  <input
                    type="text"
                    data-testid="entity-name-input"
                    value={draft.displayName}
                    onChange={(e) => {
                      const displayName = e.target.value;
                      setDraft({
                        ...draft,
                        displayName,
                        slug: slugLocked ? draft.slug : sanitizeEntitySlug(displayName),
                      });
                    }}
                    className="w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-1.5 text-slate-100"
                  />
                </label>

                <label className="space-y-1 text-slate-300">
                  <span>Entity Slug (snake_case)</span>
                  <input
                    type="text"
                    data-testid="entity-slug-input"
                    value={draft.slug}
                    onChange={(e) => {
                      setSlugLocked(true);
                      setDraft({ ...draft, slug: sanitizeEntitySlug(e.target.value) });
                    }}
                    className="w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-1.5 font-mono text-slate-100"
                  />
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-slate-300">
                  <span>Godot Root Body</span>
                  <select
                    data-testid="entity-body-type-select"
                    value={draft.bodyType}
                    onChange={(e) =>
                      setDraft({ ...draft, bodyType: e.target.value as GodotBodyType })
                    }
                    className="w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-1.5 text-slate-100"
                  >
                    {BODY_TYPES.map((bt) => (
                      <option key={bt} value={bt}>
                        {bt}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-slate-300">
                  <span>Target res:// Subpath</span>
                  <input
                    type="text"
                    data-testid="entity-res-subpath-input"
                    value={draft.resSubpath}
                    onChange={(e) => setDraft({ ...draft, resSubpath: e.target.value })}
                    className="w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-1.5 font-mono text-slate-100"
                  />
                </label>
              </div>

              <label className="block space-y-1 text-slate-300">
                <span>Primary SpriteNode (Colliders, Sockets &amp; Base Texture)</span>
                <select
                  data-testid="entity-primary-sprite-select"
                  value={draft.primarySpriteNodeId}
                  onChange={(e) => {
                    const spriteNodeId = e.target.value;
                    const updatedClips =
                      draft.clips.length > 0
                        ? draft.clips
                        : [{ name: 'idle', spriteNodeId, fps: 8, loop: true }];
                    setDraft({
                      ...draft,
                      primarySpriteNodeId: spriteNodeId,
                      clips: updatedClips,
                    });
                  }}
                  className="w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-1.5 text-slate-100"
                >
                  {spriteNodes.map((node) => (
                    <option key={node.id} value={node.id}>
                      {node.kind} · seed #{node.generationMeta.seed} (
                      {node.collisionShapes?.length ?? 0} shapes, {node.sockets?.length ?? 0}{' '}
                      sockets)
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1 text-slate-300">
                <span>Optional Attached Script (res://...)</span>
                <input
                  type="text"
                  data-testid="entity-script-path-input"
                  placeholder="res://scripts/goblin_scout.gd"
                  value={draft.scriptResPath ?? ''}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      scriptResPath: e.target.value || undefined,
                    })
                  }
                  className="w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-1.5 font-mono text-slate-100"
                />
              </label>

              <label className="flex items-center justify-between rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-3 py-2 text-slate-200">
                <span>Bake Normal Map (`_n.png`) &amp; `CanvasTexture` `.tres`</span>
                <input
                  type="checkbox"
                  data-testid="entity-normal-toggle"
                  checked={draft.includeNormalMap}
                  onChange={(e) => setDraft({ ...draft, includeNormalMap: e.target.checked })}
                  className="accent-[#F5B82E]"
                />
              </label>

              <div className="space-y-2 border-t border-[var(--border-hairline)] pt-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold tracking-wider text-slate-300 uppercase">
                    Animation Clips ({draft.clips.length})
                  </span>
                  <button
                    type="button"
                    data-testid="entity-add-clip-btn"
                    onClick={onAddClip}
                    className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2 py-1 text-[11px] text-[#F5B82E] hover:bg-slate-800"
                  >
                    <Plus className="h-3 w-3" />
                    Add Clip
                  </button>
                </div>

                <div className="space-y-2">
                  {draft.clips.map((clip, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-12 items-center gap-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] p-2"
                    >
                      <input
                        type="text"
                        value={clip.name}
                        onChange={(e) => {
                          const next = [...draft.clips];
                          next[idx] = { ...clip, name: e.target.value };
                          setDraft({ ...draft, clips: next });
                        }}
                        className="col-span-4 rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] px-2 py-1 font-mono text-[11px] text-slate-100"
                      />
                      <select
                        value={clip.spriteNodeId}
                        onChange={(e) => {
                          const next = [...draft.clips];
                          next[idx] = { ...clip, spriteNodeId: e.target.value };
                          setDraft({ ...draft, clips: next });
                        }}
                        className="col-span-4 rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] px-1.5 py-1 text-[11px] text-slate-200"
                      >
                        {spriteNodes.map((n) => (
                          <option key={n.id} value={n.id}>
                            #{n.generationMeta.seed}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={1}
                        max={60}
                        value={clip.fps}
                        onChange={(e) => {
                          const next = [...draft.clips];
                          next[idx] = {
                            ...clip,
                            fps: Math.max(1, Math.min(60, Number(e.target.value) || 8)),
                          };
                          setDraft({ ...draft, clips: next });
                        }}
                        className="col-span-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] px-1.5 py-1 text-center font-mono text-[11px] text-slate-100 tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const next = draft.clips.filter((_, ci) => ci !== idx);
                          setDraft({ ...draft, clips: next });
                        }}
                        className="col-span-2 flex justify-center text-slate-400 hover:text-rose-300"
                        title="Remove clip"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2 border-t border-[var(--border-hairline)] pt-3">
                <span className="font-semibold tracking-wider text-slate-300 uppercase">
                  Bound Audio Clips ({audioAssets.length})
                </span>
                {audioAssets.length === 0 ? (
                  <p className="text-[11px] text-slate-400">
                    No audio clips yet. Generate procedural or AI SFX in Audio Foundry to bind them
                    to <code>AudioStreamPlayer2D</code>.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {audioAssets.map((asset) => {
                      const checked = draft.audioAssetIds.includes(asset.id);
                      return (
                        <label
                          key={asset.id}
                          className="flex cursor-pointer items-center justify-between rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-1.5 text-[11px] text-slate-200"
                        >
                          <span>
                            {asset.name}{' '}
                            <span className="font-mono text-[10px] text-slate-400">
                              ({asset.durationSec.toFixed(2)}s · {asset.lufs.toFixed(1)} LUFS)
                            </span>
                          </span>
                          <input
                            type="checkbox"
                            data-testid={`entity-audio-checkbox-${asset.id}`}
                            checked={checked}
                            onChange={() => onToggleAudioAsset(asset.id)}
                            className="accent-[#F5B82E]"
                          />
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : drawerTab === 'tscn' ? (
            <div className="space-y-3 text-xs">
              {uxMode === 'creator' && (
                <div
                  data-testid="entity-creator-code-hint"
                  className="rounded border border-indigo-500/30 bg-indigo-950/30 px-2.5 py-1.5 text-[11px] text-indigo-200"
                >
                  Auto-managed by the Nibgrid Godot 4 Compiler in Creator Mode. Switch to Pro Mode
                  for manual schema overrides.
                </div>
              )}
              <div className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-300">
                  Generated Prefab Files ({previewFiles.length})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {previewFiles.map((f) => (
                    <span
                      key={f.relativePath}
                      className="rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2 py-0.5 font-mono text-[10px] text-slate-300"
                    >
                      {f.relativePath.split('/').pop()}
                    </span>
                  ))}
                </div>
              </div>

              <pre
                data-testid="entity-tscn-preview"
                className="max-h-[480px] overflow-auto rounded-md border border-[var(--border-hairline)] bg-[var(--bg-well)] p-3 font-mono text-[11px] leading-relaxed whitespace-pre text-slate-200"
              >
                {tscnPreviewText}
              </pre>
            </div>
          ) : (
            <div className="space-y-2 text-xs">
              {uxMode === 'creator' && (
                <div
                  data-testid="entity-creator-code-hint"
                  className="rounded border border-indigo-500/30 bg-indigo-950/30 px-2.5 py-1.5 text-[11px] text-indigo-200"
                >
                  Auto-generated typed Godot 4.3+ controller. Use Composer or Pro Mode to customize.
                </div>
              )}
              <p className="font-mono text-[11px] text-slate-400">
                {draft.scriptResPath ||
                  `res://${normalizeResSubpath(draft.resSubpath)}/${sanitizeEntitySlug(draft.slug)}/${sanitizeEntitySlug(draft.slug)}.gd`}
              </p>
              <pre
                data-testid="entity-gdscript-preview"
                className="max-h-[500px] overflow-auto rounded-md border border-[var(--border-hairline)] bg-[var(--bg-well)] p-3 font-mono text-[11px] leading-relaxed whitespace-pre text-slate-200"
              >
                {draft.scriptContent ||
                  '# No attached GDScript controller yet.\n# Use Prompt-to-Entity (AI) to generate a typed Godot 4.3+ .gd controller.'}
              </pre>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-hairline)] px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-3 py-1.5 text-xs text-slate-300 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="entity-save-btn"
            disabled={saving}
            onClick={() => void onSave()}
            className="inline-flex items-center gap-1.5 rounded bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Entity'}
          </button>
        </div>
      </div>
    </div>
  );
}
