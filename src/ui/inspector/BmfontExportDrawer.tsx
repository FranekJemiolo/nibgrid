import { Check, Copy, FileArchive, Save } from 'lucide-react';
import type { BakedBitmapFont } from '../../processing/bitmapFont';

export interface BmfontExportDrawerProps {
  readonly exportTab: 'fnt' | 'xml';
  readonly onChangeExportTab: (tab: 'fnt' | 'xml') => void;
  readonly exportPreview: string;
  readonly copied: boolean;
  readonly saving: boolean;
  readonly bakedFont: BakedBitmapFont | null;
  readonly saveNotice: string | null;
  readonly onCopyPreview: () => Promise<void>;
  readonly onSave: () => Promise<void>;
  readonly onDownloadZip: () => void;
}

export function BmfontExportDrawer({
  exportTab,
  onChangeExportTab,
  exportPreview,
  copied,
  saving,
  bakedFont,
  saveNotice,
  onCopyPreview,
  onSave,
  onDownloadZip,
}: BmfontExportDrawerProps) {
  return (
    <aside className="w-full shrink-0 space-y-3 overflow-y-auto border-t border-[var(--border-hairline)] bg-[var(--bg-panel)] p-3.5 lg:w-80 lg:border-t-0 lg:border-l">
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold tracking-wider text-slate-200 uppercase">
            AngelCode BMFont
          </h3>
          <button
            type="button"
            data-testid="bmfont-copy-btn"
            onClick={() => void onCopyPreview()}
            className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                Copy
              </>
            )}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] p-0.5 text-[11px]">
          <button
            type="button"
            data-testid="bmfont-export-tab-fnt"
            onClick={() => onChangeExportTab('fnt')}
            className={`rounded px-2 py-1 font-medium ${
              exportTab === 'fnt'
                ? 'bg-[#F5B82E] font-semibold text-zinc-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Godot 4 (.fnt)
          </button>
          <button
            type="button"
            data-testid="bmfont-export-tab-xml"
            onClick={() => onChangeExportTab('xml')}
            className={`rounded px-2 py-1 font-medium ${
              exportTab === 'xml'
                ? 'bg-[#F5B82E] font-semibold text-zinc-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Phaser / Pixi (.xml)
          </button>
        </div>

        <pre
          data-testid="bmfont-export-preview"
          className="max-h-60 overflow-auto rounded-md border border-[var(--border-hairline)] bg-[var(--bg-well)] p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre text-slate-200"
        >
          {exportPreview}
        </pre>
      </div>

      <div className="space-y-2 border-t border-[var(--border-hairline)] pt-3">
        <button
          type="button"
          data-testid="bmfont-save-btn"
          disabled={saving}
          onClick={() => void onSave()}
          className="flex w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? 'Saving Font...' : 'Save Font to Project'}
        </button>

        <button
          type="button"
          data-testid="bmfont-download-zip-btn"
          disabled={!bakedFont}
          onClick={onDownloadZip}
          className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[#F5B82E] px-3 py-2 text-xs font-semibold text-zinc-950 hover:bg-[#fbcb57] disabled:opacity-50"
        >
          <FileArchive className="h-3.5 w-3.5" />
          Download BMFont ZIP
        </button>

        {saveNotice && (
          <p data-testid="bmfont-save-notice" className="text-[11px] text-emerald-300">
            {saveNotice}
          </p>
        )}
      </div>
    </aside>
  );
}
