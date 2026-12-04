import type { ChangeEvent, MutableRefObject } from 'react';
import {
  ArrowDownToLine,
  CheckCircle2,
  FileArchive,
  FolderSync,
  HardDrive,
  Plug,
  Rocket,
  ShieldAlert,
} from 'lucide-react';
import { db } from '../../db/database';
import type { Project } from '../../domain/schemas';
import type { GodotGraphValidationReport } from '../../export/godotProjectCompiler';
import { getBoundDirectoryHandle } from '../../sync/fsaaSyncEngine';
import { isOpfsSupported } from '../../sync/opfsWorkspace';

export interface ShipHeaderBarProps {
  readonly activeProject: Project;
  readonly graphReport: GodotGraphValidationReport | null;
  readonly preserveUserScaffolds: boolean;
  readonly autoSyncEnabled: boolean;
  readonly isPullingDelta: boolean;
  readonly isSyncing: boolean;
  readonly deltaFileInputRef: MutableRefObject<HTMLInputElement | null>;
  readonly onTogglePreserveScaffolds: () => void;
  readonly onToggleAutoSync: () => void;
  readonly onDeltaFileUpload: (e: ChangeEvent<HTMLInputElement>) => void;
  readonly onPullDelta: () => Promise<void>;
  readonly onDownloadStorefrontKit: () => Promise<void>;
  readonly onSync: (includeGameKit: boolean, downloadZipOnly?: boolean) => Promise<void>;
  readonly onSyncOpfs: () => Promise<void>;
}

export function ShipHeaderBar({
  activeProject,
  graphReport,
  preserveUserScaffolds,
  autoSyncEnabled,
  isPullingDelta,
  isSyncing,
  deltaFileInputRef,
  onTogglePreserveScaffolds,
  onToggleAutoSync,
  onDeltaFileUpload,
  onPullDelta,
  onDownloadStorefrontKit,
  onSync,
  onSyncOpfs,
}: ShipHeaderBarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3">
      <div className="flex items-center gap-2.5">
        <Rocket className="h-4 w-4 text-emerald-400" />
        <div>
          <h2 className="text-sm font-semibold text-white">Ship to Godot 4 · Turnkey GameKit</h2>
          <p className="text-[11px] text-slate-400">
            Export F5-ready project.godot, main.tscn, composable entity prefabs &amp;
            addons/nibgrid_sync.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {graphReport && (
          <span
            data-testid="ship-graph-integrity-badge"
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
              graphReport.ok
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
            }`}
          >
            {graphReport.ok ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5" />
            )}
            {graphReport.brokenReferences.length} broken res:// refs ·{' '}
            {graphReport.placeholderReferences.length} placeholder_* · {graphReport.totalFiles}{' '}
            files
          </span>
        )}
        {graphReport && (
          <span
            data-testid="ship-sfx-binding-status"
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
              (graphReport.unboundSfxIssues?.length ?? 0) === 0
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
            }`}
          >
            {graphReport.unboundSfxIssues?.length ?? 0} unbound SFX
          </span>
        )}
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-slate-800 bg-slate-900/70 px-2.5 py-1 text-[11px] text-slate-300">
          <input
            type="checkbox"
            data-testid="ship-preserve-scaffolds-toggle"
            checked={preserveUserScaffolds}
            onChange={onTogglePreserveScaffolds}
            className="accent-emerald-500"
          />
          Preserve User Scaffolds
        </label>
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-slate-800 bg-slate-900/70 px-2.5 py-1 text-[11px] text-slate-300">
          <input
            type="checkbox"
            data-testid="ship-autosync-toggle"
            checked={autoSyncEnabled}
            onChange={onToggleAutoSync}
            className="accent-emerald-500"
          />
          Auto-Sync on Commit
        </label>
        <input
          ref={deltaFileInputRef}
          type="file"
          accept=".json"
          data-testid="ship-delta-file-input"
          onChange={onDeltaFileUpload}
          className="hidden"
        />
        <button
          type="button"
          data-testid="ship-pull-delta-btn"
          disabled={isPullingDelta}
          onClick={() => {
            void getBoundDirectoryHandle(db, activeProject.id).then((boundHandle) => {
              if (boundHandle) {
                void onPullDelta();
              } else {
                deltaFileInputRef.current?.click();
              }
            });
          }}
          className="inline-flex items-center gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
          title="Reconcile .nibgrid_sync_delta.json edits back from Godot Inspector"
        >
          <ArrowDownToLine className="h-3.5 w-3.5" />
          {isPullingDelta ? 'Pulling...' : 'Pull Godot Tweaks'}
        </button>
        <button
          type="button"
          data-testid="ship-storefront-kit-btn"
          disabled={isSyncing}
          onClick={() => void onDownloadStorefrontKit()}
          className="inline-flex items-center gap-1.5 rounded border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/20 disabled:opacity-50"
        >
          <FileArchive className="h-3.5 w-3.5" />
          Storefront Kit (.zip)
        </button>
        <button
          type="button"
          data-testid="ship-download-zip-btn"
          disabled={isSyncing}
          onClick={() => void onSync(true, true)}
          className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 disabled:opacity-50"
        >
          <FileArchive className="h-3.5 w-3.5" />
          Download ZIP
        </button>
        <button
          type="button"
          data-testid="ship-sync-res-btn"
          disabled={isSyncing}
          onClick={() => void onSync(false)}
          className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 disabled:opacity-50"
        >
          <FolderSync className="h-3.5 w-3.5" />
          Sync Assets Only
        </button>
        {isOpfsSupported() && (
          <button
            type="button"
            data-testid="ship-sync-opfs-btn"
            disabled={isSyncing}
            onClick={() => void onSyncOpfs()}
            className="inline-flex items-center gap-1.5 rounded border border-indigo-500/45 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
            title="Incremental OPFS working directory export (writes only modified files, preserves scaffolds)"
          >
            <HardDrive className="h-3.5 w-3.5" />
            OPFS Incremental Export
          </button>
        )}
        <button
          type="button"
          data-testid="ship-sync-gamekit-btn"
          disabled={isSyncing}
          onClick={() => void onSync(true)}
          className="inline-flex items-center gap-1.5 rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          <Plug className="h-3.5 w-3.5" />
          {isSyncing ? 'Syncing...' : 'Sync Turnkey GameKit + Plugin to res://'}
        </button>
      </div>
    </div>
  );
}
