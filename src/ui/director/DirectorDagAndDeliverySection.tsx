import {
  CheckCircle2,
  FileArchive,
  FolderSync,
  Gamepad2,
  Rocket,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { EntityDefinition } from '../../domain/entitySchema';
import type { Project } from '../../domain/schemas';
import type {
  SliceDagNode,
  SliceJobRecord,
  SliceNodeStatus,
} from '../../processing/sliceDagRunner';
import type { ScreenRoute } from '../../store/useAppStore';
import { BlobImage } from '../components/BlobImage';

const STATUS_BADGE: Record<SliceNodeStatus, string> = {
  pending: 'border-zinc-700 bg-zinc-900/70 text-zinc-400',
  running: 'border-amber-500/60 bg-amber-500/15 text-amber-300',
  'awaiting-approval': 'border-sky-500/60 bg-sky-500/15 text-sky-300',
  done: 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300',
  failed: 'border-rose-500/60 bg-rose-500/15 text-rose-300',
  aborted: 'border-orange-500/50 bg-orange-500/10 text-orange-300',
};

export interface DirectorDagAndDeliverySectionProps {
  readonly activeProject: Project;
  readonly activeJob: SliceJobRecord;
  readonly entities: readonly EntityDefinition[];
  readonly anchorAwaiting: boolean;
  readonly anchorBlobId: string | null;
  readonly completedCount: number;
  readonly totalCount: number;
  readonly isRunning: boolean;
  readonly syncMessage: string | null;
  readonly onRerollAnchor: () => Promise<void>;
  readonly onApproveAndBuild: () => Promise<void>;
  readonly onEditCastName: (idx: number, nextPrompt: string) => Promise<void>;
  readonly onInspectNode: (node: SliceDagNode) => Promise<void>;
  readonly onSyncToGodot: (downloadZipOnly: boolean) => Promise<void>;
  readonly navigate: (target: ScreenRoute) => Promise<void>;
}

export function DirectorDagAndDeliverySection({
  activeProject,
  activeJob,
  entities,
  anchorAwaiting,
  anchorBlobId,
  completedCount,
  totalCount,
  isRunning,
  syncMessage,
  onRerollAnchor,
  onApproveAndBuild,
  onEditCastName,
  onInspectNode,
  onSyncToGodot,
  navigate,
}: DirectorDagAndDeliverySectionProps) {
  return (
    <>
      {anchorAwaiting && (
        <section
          data-testid="director-anchor-gate"
          className="space-y-3 rounded-xl border border-sky-500/45 bg-sky-950/20 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold tracking-wider text-sky-300 uppercase">
                2. Visual Style Anchor Gate
              </p>
              <p className="text-xs text-zinc-300">
                Approve the locked palette and Hero Anchor before launching all {totalCount - 2}{' '}
                downstream production stages.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="director-reroll-anchor-btn"
                disabled={isRunning}
                onClick={() => void onRerollAnchor()}
                className="inline-flex items-center gap-1.5 rounded border border-[#2E2E35] bg-[#1B1B20] px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:border-zinc-500"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Re-Roll Anchor
              </button>
              <button
                type="button"
                data-testid="director-approve-build-btn"
                disabled={isRunning}
                onClick={() => void onApproveAndBuild()}
                className="inline-flex items-center gap-1.5 rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Approve Style &amp; Build Full Godot Game
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 rounded-md border border-[#26262C] bg-[#121215] p-3">
            {anchorBlobId && (
              <div className="flex items-center gap-3">
                <BlobImage
                  blobId={anchorBlobId}
                  alt="Hero anchor 1x"
                  artMode={activeJob.blueprint.artMode === 'hd-handdrawn' ? 'hd-2d' : 'pixel-art'}
                  className="h-16 w-16 rounded border border-[#2A2A2E] bg-[#1B1B20]"
                />
                <BlobImage
                  blobId={anchorBlobId}
                  alt="Hero anchor 2x"
                  artMode={activeJob.blueprint.artMode === 'hd-handdrawn' ? 'hd-2d' : 'pixel-art'}
                  className="h-24 w-24 rounded border border-[#2A2A2E] bg-[#1B1B20]"
                />
              </div>
            )}
            <div className="flex flex-1 flex-wrap gap-1.5">
              {(activeJob.blueprint.paletteHex ?? []).map((hex) => (
                <span
                  key={hex}
                  className="inline-flex items-center gap-1 rounded border border-[#2E2E35] bg-[#1A1A1F] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300"
                >
                  <span
                    className="inline-block h-3 w-3 rounded-sm border border-white/20"
                    style={{ backgroundColor: hex }}
                  />
                  {hex}
                </span>
              ))}
            </div>
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="space-y-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-4 lg:col-span-4">
          <h3 className="text-xs font-semibold tracking-wider text-zinc-400 uppercase">
            Editable Cast Roster (Reactive)
          </h3>
          <p className="text-[11px] text-zinc-500">
            Tweaking a cast prompt invalidates only that entity&apos;s branch without rebuilding the
            rest of the game.
          </p>
          <div className="space-y-2">
            {activeJob.blueprint.cast.map((member, idx) => (
              <div
                key={member.slug}
                className="space-y-1 rounded-md border border-[#2A2A2E] bg-[#141418] p-2.5"
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-mono font-semibold text-zinc-100">{member.slug}</span>
                  <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-amber-300 uppercase">
                    {member.role}
                  </span>
                </div>
                <input
                  type="text"
                  value={member.prompt}
                  disabled={isRunning}
                  onChange={(e) => void onEditCastName(idx, e.target.value)}
                  className="w-full rounded border border-[#2E2E35] bg-[#1A1A1F] px-2 py-1 text-[11px] text-zinc-200 focus:border-amber-500/60 focus:outline-none"
                />
              </div>
            ))}
          </div>
        </section>

        <section
          data-testid="director-dag-board"
          className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-4 lg:col-span-8"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold tracking-wider text-zinc-400 uppercase">
              3. Reactive Production DAG ({completedCount}/{totalCount} Done)
            </span>
            <span className="font-mono text-[11px] text-zinc-400">{activeJob.status}</span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {activeJob.nodes.map((node) => (
              <button
                key={node.id}
                type="button"
                data-testid={`director-node-${node.id}`}
                data-status={node.status}
                disabled={node.status !== 'done'}
                onClick={() => void onInspectNode(node)}
                className={`flex flex-col items-start gap-1 rounded-md border p-2.5 text-left transition-colors ${STATUS_BADGE[node.status]} ${
                  node.status === 'done' ? 'cursor-pointer hover:brightness-110' : 'cursor-default'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold">{node.label}</span>
                  <span className="shrink-0 font-mono text-[10px] uppercase">{node.status}</span>
                </div>
                {node.status === 'done' && (
                  <span className="text-[10px] text-emerald-300/80">Inspect →</span>
                )}
              </button>
            ))}
          </div>
        </section>
      </div>

      {activeJob.status === 'completed' && (
        <section
          data-testid="director-completion-bar"
          className="space-y-2.5 rounded-xl border border-emerald-500/45 bg-emerald-950/20 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span className="text-xs font-semibold">
                Full Godot 4 Game Built &amp; Self-Healed — Ready for F5 Playtest &amp; res:// Sync
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="director-playtest-btn"
                onClick={() =>
                  void navigate({
                    screen: 'entities',
                    projectId: activeProject.id,
                    ...(entities[0]?.id ? { playtestEntityId: entities[0].id } : {}),
                  })
                }
                className="inline-flex items-center gap-1.5 rounded border border-[#2E2E35] bg-[#1B1B20] px-3 py-1.5 text-xs font-medium text-zinc-100 hover:border-amber-500/60"
              >
                <Gamepad2 className="h-3.5 w-3.5 text-amber-400" />
                Playtest Hero
              </button>
              <button
                type="button"
                data-testid="director-download-zip-btn"
                onClick={() => void onSyncToGodot(true)}
                className="inline-flex items-center gap-1.5 rounded border border-[#2E2E35] bg-[#1B1B20] px-3 py-1.5 text-xs font-medium text-zinc-100 hover:border-slate-500"
              >
                <FileArchive className="h-3.5 w-3.5" />
                Download Godot ZIP
              </button>
              <button
                type="button"
                data-testid="director-sync-godot-btn"
                onClick={() => void onSyncToGodot(false)}
                className="inline-flex items-center gap-1.5 rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                <FolderSync className="h-3.5 w-3.5" />
                Sync Full GameKit to Godot (res://)
              </button>
              <button
                type="button"
                onClick={() => void navigate({ screen: 'ship', projectId: activeProject.id })}
                className="inline-flex items-center gap-1.5 rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/20"
              >
                <Rocket className="h-3.5 w-3.5" />
                Ship Console
              </button>
            </div>
          </div>

          {syncMessage && (
            <p
              data-testid="director-sync-status"
              className="rounded border border-emerald-500/35 bg-emerald-950/35 px-3 py-1.5 text-xs text-emerald-200"
            >
              {syncMessage}
            </p>
          )}
        </section>
      )}
    </>
  );
}
