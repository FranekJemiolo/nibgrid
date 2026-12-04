import { AlertTriangle, CheckCircle2, Code2 } from 'lucide-react';

export interface ShaderCodeDockProps {
  readonly codeTab: 'gdshader' | 'tres';
  readonly onChangeCodeTab: (tab: 'gdshader' | 'tres') => void;
  readonly uxMode: string;
  readonly isCodeCollapsed: boolean;
  readonly onToggleCodeCollapsed: () => void;
  readonly allErrors: readonly string[];
  readonly warnings: readonly string[];
  readonly gdshaderSource: string;
  readonly tresPreviewText: string;
  readonly onSourceChange: (src: string) => void;
}

export function ShaderCodeDock({
  codeTab,
  onChangeCodeTab,
  uxMode,
  isCodeCollapsed,
  onToggleCodeCollapsed,
  allErrors,
  warnings,
  gdshaderSource,
  tresPreviewText,
  onSourceChange,
}: ShaderCodeDockProps) {
  return (
    <aside className="flex min-h-0 flex-col rounded border border-[#2A2A2E] bg-[#1A1A1D]">
      <div className="flex items-center justify-between border-b border-[#2A2A2E] px-3 py-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="shader-code-tab-gdshader"
            onClick={() => onChangeCodeTab('gdshader')}
            className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${
              codeTab === 'gdshader'
                ? 'bg-[#2A2A2E] text-zinc-100'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            .gdshader Source
          </button>
          <button
            type="button"
            data-testid="shader-code-tab-tres"
            onClick={() => onChangeCodeTab('tres')}
            className={`rounded px-2.5 py-1 text-xs font-medium ${
              codeTab === 'tres'
                ? 'bg-[#2A2A2E] text-zinc-100'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            ShaderMaterial .tres
          </button>
        </div>

        <div className="flex items-center gap-2">
          {uxMode === 'creator' && (
            <button
              type="button"
              data-testid="shader-toggle-code-btn"
              onClick={onToggleCodeCollapsed}
              className="rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:border-slate-500 hover:text-white"
            >
              {isCodeCollapsed ? 'Show Code' : 'Tuck Code'}
            </button>
          )}
          <span className="inline-flex items-center gap-1 text-[11px]">
            {allErrors.length === 0 ? (
              <span
                data-testid="shader-compile-ok"
                className="inline-flex items-center gap-1 text-emerald-400"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Valid
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-rose-400">
                <AlertTriangle className="h-3.5 w-3.5" />
                {allErrors.length} error{allErrors.length > 1 ? 's' : ''}
              </span>
            )}
          </span>
        </div>
      </div>

      {(allErrors.length > 0 || warnings.length > 0) && (
        <div
          data-testid="shader-diagnostics"
          className={`space-y-1 border-b px-3 py-2 text-[11px] ${
            allErrors.length > 0
              ? 'border-rose-500/40 bg-rose-950/35 text-rose-200'
              : 'border-amber-500/40 bg-amber-950/35 text-amber-200'
          }`}
        >
          {allErrors.map((err, i) => (
            <p key={`err-${i}`} className="font-mono">
              Error: {err}
            </p>
          ))}
          {warnings.map((warn, i) => (
            <p key={`warn-${i}`} className="font-mono text-amber-200">
              Warning: {warn}
            </p>
          ))}
        </div>
      )}

      {isCodeCollapsed ? (
        <div className="flex flex-1 items-center justify-center p-4 text-center text-xs text-slate-400">
          Raw shader source tucked away in Creator Mode. Click <strong>Show Code</strong> or switch
          to <strong>Pro Mode</strong> to edit `.gdshader` source directly.
        </div>
      ) : (
        <div className="min-h-0 flex-1 p-2.5">
          {codeTab === 'gdshader' ? (
            <textarea
              data-testid="shader-code-editor"
              spellCheck={false}
              value={gdshaderSource}
              onChange={(e) => onSourceChange(e.target.value)}
              className="h-full min-h-[260px] w-full resize-none rounded border border-[#2A2A2E] bg-[#121214] p-2.5 font-mono text-[11px] leading-relaxed text-zinc-100 focus:border-amber-400 focus:outline-none"
            />
          ) : (
            <pre
              data-testid="shader-tres-preview"
              className="h-full min-h-[260px] overflow-auto rounded border border-[#2A2A2E] bg-[#121214] p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-zinc-200"
            >
              {tresPreviewText}
            </pre>
          )}
        </div>
      )}
    </aside>
  );
}
