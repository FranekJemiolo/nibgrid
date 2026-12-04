import { Camera, Link2, Play, Square, Upload } from 'lucide-react';
import type { EntityDefinition } from '../../domain/entitySchema';
import type { Project, SpriteNode } from '../../domain/schemas';
import type { StoredRoomRecord } from '../../processing/roomLayoutCore';
import type { ScreenRoute } from '../../store/useAppStore';
import type { LiveLinkConnectionState } from '../../sync/liveLinkClient';
import type { LiveLinkScriptErrorEvent } from '../../sync/liveLinkProtocol';
import { resolveErrorNavigationTarget } from '../../sync/liveLinkTweaks';

export interface ShipLiveLinkPanelProps {
  readonly activeProject: Project | null;
  readonly entities: readonly EntityDefinition[];
  readonly spriteNodes: readonly SpriteNode[];
  readonly rooms: readonly StoredRoomRecord[];
  readonly liveLinkState: LiveLinkConnectionState;
  readonly liveLinkUrl: string;
  readonly liveLinkToken: string;
  readonly liveLinkBusy: boolean;
  readonly liveLinkStatus: string | null;
  readonly liveLinkTweakStatus: string | null;
  readonly viewportScreenshotSrc: string | null;
  readonly streamedErrors: readonly LiveLinkScriptErrorEvent[];
  readonly onChangeLiveLinkUrl: (url: string) => void;
  readonly onChangeLiveLinkToken: (token: string) => void;
  readonly onToggleConnect: () => Promise<void>;
  readonly onPushGameKit: () => Promise<void>;
  readonly onRunScene: () => Promise<void>;
  readonly onStop: () => Promise<void>;
  readonly onCaptureScreenshot: () => Promise<void>;
  readonly onClearErrors: () => void;
  readonly navigate: (route: ScreenRoute) => Promise<void>;
}

export function ShipLiveLinkPanel({
  activeProject,
  entities,
  spriteNodes,
  rooms,
  liveLinkState,
  liveLinkUrl,
  liveLinkToken,
  liveLinkBusy,
  liveLinkStatus,
  liveLinkTweakStatus,
  viewportScreenshotSrc,
  streamedErrors,
  onChangeLiveLinkUrl,
  onChangeLiveLinkToken,
  onToggleConnect,
  onPushGameKit,
  onRunScene,
  onStop,
  onCaptureScreenshot,
  onClearErrors,
  navigate,
}: ShipLiveLinkPanelProps) {
  return (
    <div
      data-testid="live-link-panel"
      className="space-y-2.5 rounded-lg border border-sky-500/35 bg-[var(--bg-surface)] p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Link2 className="h-3.5 w-3.5 text-sky-400" />
          <h3 className="text-xs font-semibold tracking-wider text-slate-200 uppercase">
            Live Godot Link (WebSocket · No FSAA Required)
          </h3>
        </div>
        <span
          data-testid="live-link-status-badge"
          className={`rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase ${
            liveLinkState === 'connected'
              ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
              : liveLinkState === 'error'
                ? 'border-rose-500/45 bg-rose-500/15 text-rose-200'
                : 'border-slate-700 bg-slate-900 text-slate-400'
          }`}
        >
          {liveLinkState}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
        <input
          type="text"
          data-testid="live-link-url-input"
          value={liveLinkUrl}
          onChange={(e) => onChangeLiveLinkUrl(e.target.value)}
          placeholder="ws://127.0.0.1:41789"
          className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 sm:col-span-5"
        />
        <input
          type="password"
          data-testid="live-link-token-input"
          value={liveLinkToken}
          onChange={(e) => onChangeLiveLinkToken(e.target.value)}
          placeholder="Pairing token (from Godot console)"
          className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 sm:col-span-5"
        />
        <button
          type="button"
          data-testid="live-link-connect-btn"
          disabled={liveLinkBusy || (liveLinkState !== 'connected' && !liveLinkToken.trim())}
          onClick={() => void onToggleConnect()}
          className="rounded border border-sky-500/45 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50 sm:col-span-2"
        >
          {liveLinkState === 'connected' ? 'Disconnect' : 'Connect'}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="live-link-push-btn"
          disabled={liveLinkBusy || liveLinkState !== 'connected'}
          onClick={() => void onPushGameKit()}
          className="inline-flex items-center gap-1.5 rounded bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
        >
          <Upload className="h-3.5 w-3.5" />
          Push GameKit via Live Link
        </button>
        <button
          type="button"
          data-testid="live-link-run-btn"
          disabled={liveLinkBusy || liveLinkState !== 'connected'}
          onClick={() => void onRunScene()}
          className="inline-flex items-center gap-1.5 rounded border border-emerald-500/45 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
        >
          <Play className="h-3.5 w-3.5" />
          Run Scene (F5)
        </button>
        <button
          type="button"
          data-testid="live-link-stop-btn"
          disabled={liveLinkBusy || liveLinkState !== 'connected'}
          onClick={() => void onStop()}
          className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-500 disabled:opacity-50"
        >
          <Square className="h-3 w-3" />
          Stop
        </button>
        <button
          type="button"
          data-testid="live-link-screenshot-btn"
          disabled={liveLinkBusy || liveLinkState !== 'connected'}
          onClick={() => void onCaptureScreenshot()}
          className="inline-flex items-center gap-1.5 rounded border border-indigo-500/45 bg-indigo-500/15 px-2.5 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
        >
          <Camera className="h-3.5 w-3.5" />
          Capture Viewport
        </button>
      </div>

      {liveLinkStatus && (
        <p
          data-testid="live-link-activity-status"
          className={`rounded border px-2.5 py-1.5 font-mono text-[11px] ${
            liveLinkState === 'error'
              ? 'border-rose-500/35 bg-rose-950/30 text-rose-200'
              : 'border-sky-500/30 bg-sky-950/25 text-sky-200'
          }`}
        >
          {liveLinkStatus}
        </p>
      )}

      {liveLinkTweakStatus && (
        <p
          data-testid="live-link-tweak-status"
          className="rounded border border-emerald-500/35 bg-emerald-950/25 px-2.5 py-1.5 font-mono text-[11px] text-emerald-200"
        >
          {liveLinkTweakStatus}
        </p>
      )}

      {viewportScreenshotSrc && (
        <div className="rounded border border-slate-800 bg-slate-950 p-2">
          <img
            data-testid="live-link-screenshot-preview"
            src={viewportScreenshotSrc}
            alt="Captured Godot viewport"
            className="max-h-36 rounded border border-slate-700 object-contain"
          />
        </div>
      )}

      {(liveLinkState === 'connected' || streamedErrors.length > 0) && (
        <div
          data-testid="live-link-error-panel"
          className="space-y-1.5 rounded border border-slate-800 bg-slate-950/80 p-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-semibold text-slate-300">
              Streamed Godot Errors ({streamedErrors.length})
            </span>
            {streamedErrors.length > 0 && (
              <button
                type="button"
                data-testid="live-link-clear-errors-btn"
                onClick={onClearErrors}
                className="rounded border border-slate-700 px-2 py-0.5 text-[10px] text-slate-400 hover:text-slate-200"
              >
                Clear
              </button>
            )}
          </div>
          {streamedErrors.length === 0 ? (
            <p className="text-[11px] text-slate-500">
              No streamed editor/runtime errors reported.
            </p>
          ) : (
            <ul className="max-h-36 space-y-1 overflow-y-auto">
              {streamedErrors.map((err, idx) => (
                <li key={`${err.filePath}-${err.line}-${idx}`}>
                  <button
                    type="button"
                    data-testid="live-link-error-item"
                    onClick={() => {
                      if (!activeProject) return;
                      void navigate(
                        resolveErrorNavigationTarget(
                          err,
                          activeProject.id,
                          entities,
                          spriteNodes,
                          rooms,
                        ),
                      );
                    }}
                    className="flex w-full items-start justify-between gap-2 rounded border border-rose-500/35 bg-rose-950/25 px-2.5 py-1.5 text-left font-mono text-[11px] text-rose-200 hover:bg-rose-950/45"
                  >
                    <span className="truncate">
                      [{err.source}] {err.filePath}:{err.line} — {err.message}
                    </span>
                    <span className="shrink-0 text-[10px] text-amber-300 underline">Open →</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
