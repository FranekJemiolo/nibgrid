import { useMemo, useState } from 'react';
import { Copy, Globe, Play, RotateCw, X } from 'lucide-react';
import { buildGodotWebExportCommand } from '../../export/godotWebExport';

export interface WebPlayPreviewPanelProps {
  readonly projectName: string;
}

function isAllowedPreviewUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('./') || trimmed.startsWith('/')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'blob:') return true;
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * In-studio "Play here" iframe preview for single-threaded Godot 4.3 Web exports
 * (requires no SharedArrayBuffer and preserves Nibgrid's no-COEP policy).
 */
export function WebPlayPreviewPanel({ projectName }: WebPlayPreviewPanelProps) {
  const [urlInput, setUrlInput] = useState('./builds/web/index.html');
  const [activeUrl, setActiveUrl] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const exportCli = useMemo(
    () =>
      buildGodotWebExportCommand({
        projectDir: '.',
        outputHtmlPath: 'builds/web/index.html',
      }).join(' '),
    [],
  );

  const handleLaunch = () => {
    const trimmed = urlInput.trim();
    if (!isAllowedPreviewUrl(trimmed)) {
      setErrorMsg(
        'Invalid preview URL. Use a relative path (./builds/web/index.html), localhost HTTP, HTTPS, or blob: URL.',
      );
      return;
    }
    setErrorMsg(null);
    setActiveUrl(trimmed);
    setReloadNonce((n) => n + 1);
  };

  const handleReload = () => {
    if (!activeUrl) return;
    setReloadNonce((n) => n + 1);
  };

  const handleClose = () => {
    setActiveUrl(null);
    setErrorMsg(null);
  };

  const handleCopyCli = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(exportCli);
    }
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1800);
  };

  return (
    <section
      data-testid="web-play-preview-panel"
      className="space-y-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Globe className="h-4 w-4 text-emerald-400" />
          <h3 className="text-xs font-semibold tracking-wider text-slate-200 uppercase">
            In-Studio Web Play Preview
          </h3>
        </div>
        <span className="rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-200">
          Single-Threaded Web · No COEP / SharedArrayBuffer
        </span>
      </div>

      <p className="text-[11px] text-slate-400">
        Boots single-threaded Godot `4.3+` Web exports for <strong>{projectName}</strong> inside
        this studio panel without requiring cross-origin isolation headers.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          data-testid="web-play-url-input"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          placeholder="./builds/web/index.html or http://127.0.0.1:41799/index.html"
          className="min-w-[220px] flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
        />
        <button
          type="button"
          data-testid="web-play-launch-btn"
          onClick={handleLaunch}
          className="inline-flex items-center gap-1.5 rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
        >
          <Play className="h-3.5 w-3.5" />
          Play here
        </button>
        {activeUrl && (
          <>
            <button
              type="button"
              data-testid="web-play-reload-btn"
              onClick={handleReload}
              className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 hover:border-slate-500"
            >
              <RotateCw className="h-3.5 w-3.5" />
              Reload
            </button>
            <button
              type="button"
              data-testid="web-play-close-btn"
              onClick={handleClose}
              className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:border-slate-500"
            >
              <X className="h-3.5 w-3.5" />
              Close
            </button>
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
        <code className="truncate font-mono text-[10px] text-emerald-300">{exportCli}</code>
        <button
          type="button"
          data-testid="web-play-copy-cli-btn"
          onClick={handleCopyCli}
          className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-300 hover:text-white"
        >
          <Copy className="h-3 w-3" />
          {copiedCmd ? 'Copied' : 'Copy Export CLI'}
        </button>
      </div>

      {errorMsg && (
        <p
          data-testid="web-play-error"
          className="rounded border border-rose-500/40 bg-rose-950/30 px-2.5 py-1.5 text-[11px] text-rose-200"
        >
          {errorMsg}
        </p>
      )}

      {activeUrl && (
        <div className="space-y-1.5">
          <p data-testid="web-play-status" className="font-mono text-[11px] text-emerald-300">
            Playing embedded Web export: {activeUrl}
          </p>
          <iframe
            key={reloadNonce}
            data-testid="web-play-iframe"
            src={activeUrl}
            title={`Play here — ${projectName}`}
            allow="autoplay; gamepad"
            className="h-[360px] w-full rounded border border-slate-700 bg-slate-950"
          />
        </div>
      )}
    </section>
  );
}
