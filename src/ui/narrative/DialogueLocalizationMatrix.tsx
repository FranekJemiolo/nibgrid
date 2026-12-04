import type { MutableRefObject } from 'react';
import { Sparkles } from 'lucide-react';
import type { ProjectNarrativeBundle } from '../../narrative/dialogueSchemas';
import {
  buildCharsetCodepointSet,
  type GlyphAuditReport,
  type OverflowAuditReport,
} from '../../narrative/localizationAuditor';

export interface DialogueLocalizationMatrixProps {
  readonly activeBundle: ProjectNarrativeBundle;
  readonly visibleKeys: readonly string[];
  readonly missingOnly: boolean;
  readonly newLocaleInput: string;
  readonly highlightedCellKey: string | null;
  readonly glyphAudit: GlyphAuditReport;
  readonly overflowAudit: OverflowAuditReport;
  readonly effectiveFontCharset: string;
  readonly constraintsCount: number;
  readonly cellRefs: MutableRefObject<Record<string, HTMLInputElement | null>>;
  readonly onChangeMissingOnly: (v: boolean) => void;
  readonly onChangeNewLocaleInput: (v: string) => void;
  readonly onAddLocale: () => Promise<void>;
  readonly onUpdateCell: (key: string, locale: string, value: string) => Promise<void>;
  readonly onAddMissingGlyphs: () => Promise<void>;
  readonly onFocusCell: (cellId: string) => void;
}

export function DialogueLocalizationMatrix({
  activeBundle,
  visibleKeys,
  missingOnly,
  newLocaleInput,
  highlightedCellKey,
  glyphAudit,
  overflowAudit,
  effectiveFontCharset,
  constraintsCount,
  cellRefs,
  onChangeMissingOnly,
  onChangeNewLocaleInput,
  onAddLocale,
  onUpdateCell,
  onAddMissingGlyphs,
  onFocusCell,
}: DialogueLocalizationMatrixProps) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 xl:col-span-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold tracking-wider text-slate-300 uppercase">
          Localization Matrix ({visibleKeys.length} keys ×{' '}
          {activeBundle.localization.locales.length} locales)
        </h2>
        <div className="flex items-center gap-2 text-xs">
          <label className="flex items-center gap-1 text-slate-300">
            <input
              type="checkbox"
              checked={missingOnly}
              onChange={(e) => onChangeMissingOnly(e.target.checked)}
            />
            Missing only
          </label>
          <input
            placeholder="Add locale (e.g. fr)"
            value={newLocaleInput}
            onChange={(e) => onChangeNewLocaleInput(e.target.value)}
            className="w-28 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
          />
          <button
            type="button"
            onClick={() => void onAddLocale()}
            className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs hover:border-slate-500"
          >
            + Locale
          </button>
        </div>
      </div>

      <div className="max-h-64 overflow-auto rounded border border-slate-800">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 bg-slate-900 text-[11px] text-slate-400 uppercase">
            <tr>
              <th className="border-b border-slate-800 px-2 py-1.5">Key</th>
              {activeBundle.localization.locales.map((loc) => (
                <th key={loc} className="border-b border-slate-800 px-2 py-1.5">
                  {loc}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleKeys.map((key) => {
              const row = activeBundle.localization.strings[key] ?? {};
              return (
                <tr key={key} className="border-b border-slate-800/60">
                  <td className="px-2 py-1 font-mono text-[11px] text-indigo-300">{key}</td>
                  {activeBundle.localization.locales.map((loc) => {
                    const cellId = `${key}:${loc}`;
                    const isFocused = highlightedCellKey === cellId;
                    return (
                      <td key={loc} className="px-1.5 py-1">
                        <input
                          ref={(el) => {
                            cellRefs.current[cellId] = el;
                          }}
                          data-testid={`l10n-cell-${key}-${loc}`}
                          value={row[loc] ?? ''}
                          onChange={(e) => void onUpdateCell(key, loc, e.target.value)}
                          className={`w-full rounded border bg-slate-950 px-1.5 py-1 text-xs text-slate-100 ${
                            isFocused
                              ? 'border-amber-400 ring-1 ring-amber-400'
                              : 'border-slate-800 focus:border-indigo-500'
                          }`}
                        />
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Live M24 Glyph-Coverage & M33 Overflow Audit Drawer */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div
          data-testid="audit-glyph-status"
          className={`flex flex-col gap-2 rounded border p-3 text-xs ${
            glyphAudit.ok
              ? 'border-emerald-500/30 bg-emerald-500/10'
              : 'border-amber-500/40 bg-amber-500/10'
          }`}
        >
          <div className="flex items-center justify-between font-semibold">
            <span>M24 Bitmap Font Glyph Audit</span>
            <span>
              {glyphAudit.ok
                ? 'All glyphs covered'
                : `${glyphAudit.missingChars.length} Missing Glyph(s)`}
            </span>
          </div>
          {!glyphAudit.ok ? (
            <>
              <div className="flex flex-col gap-1 text-[11px] text-amber-200">
                {Object.entries(glyphAudit.missingByLocale).map(([loc, chars]) => (
                  <div key={loc}>
                    <code>{loc}</code> missing: <code>{chars.join(', ')}</code>
                  </div>
                ))}
              </div>
              <button
                type="button"
                data-testid="audit-add-missing-glyphs-btn"
                onClick={() => void onAddMissingGlyphs()}
                className="inline-flex items-center justify-center gap-1.5 rounded bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Add Missing Glyphs to M24 Font
              </button>
            </>
          ) : (
            <div className="text-[11px] text-emerald-200">
              Zero missing codepoints across {activeBundle.localization.locales.join(', ')} (
              {buildCharsetCodepointSet(effectiveFontCharset).size} baked glyphs).
            </div>
          )}
        </div>

        <div
          data-testid="audit-overflow-status"
          className={`flex flex-col gap-2 rounded border p-3 text-xs ${
            overflowAudit.ok
              ? 'border-emerald-500/30 bg-emerald-500/10'
              : 'border-rose-500/40 bg-rose-500/10'
          }`}
        >
          <div className="flex items-center justify-between font-semibold">
            <span>M33 UI Text-Overflow Audit</span>
            <span>
              {overflowAudit.ok ? 'Zero Overflows' : `${overflowAudit.findings.length} Overflow(s)`}
            </span>
          </div>
          {overflowAudit.ok ? (
            <div className="text-[11px] text-emerald-200">
              All {constraintsCount} constrained dialogue/choice strings fit within M33 9-slice box
              limits.
            </div>
          ) : (
            <div className="flex max-h-24 flex-col gap-1 overflow-y-auto text-[11px] text-rose-200">
              {overflowAudit.findings.map((finding) => {
                const cellId = `${finding.key}:${finding.locale}`;
                return (
                  <button
                    key={cellId}
                    type="button"
                    onClick={() => onFocusCell(cellId)}
                    className="rounded border border-rose-500/30 bg-rose-950/50 px-2 py-1 text-left hover:bg-rose-900/50"
                  >
                    <code>{finding.key}</code> [{finding.locale}]: {finding.measuredWidthPx}px /{' '}
                    {finding.maxWidthPx}px ({finding.lineCount}/{finding.maxLines} lines)
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
