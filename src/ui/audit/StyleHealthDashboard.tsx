import { useMemo, useState } from 'react';
import { Palette, Sparkles, Sun, Grid3x3, ShieldCheck } from 'lucide-react';
import { db } from '../../db/database';
import type { Project, SpriteNode } from '../../domain/schemas';
import {
  evaluateSpriteStyleHealth,
  summarizeProjectStyleHealth,
} from '../../processing/styleHealth';
import { runStyleHealthBatchFix, type StyleHealthFixKind } from '../../processing/styleHealthFixes';
import type { RgbaBuffer } from '../../processing/types';

export interface StyleHealthDashboardProps {
  readonly project: Project;
  readonly sprites: readonly SpriteNode[];
  readonly decodedSprites: Readonly<Record<string, RgbaBuffer>>;
  readonly onFixed: () => Promise<void>;
}

export function StyleHealthDashboard({
  project,
  sprites,
  decodedSprites,
  onFixed,
}: StyleHealthDashboardProps) {
  const [busyFix, setBusyFix] = useState<StyleHealthFixKind | null>(null);
  const [fixNotice, setFixNotice] = useState<string | null>(null);

  const summary = useMemo(() => {
    const reports = sprites.flatMap((node) => {
      const buf = decodedSprites[node.processedBlobId ?? node.imageBlobId];
      if (!buf) return [];
      return [
        evaluateSpriteStyleHealth({
          spriteId: node.id,
          name: node.generationMeta.promptDelta || `${node.kind} #${node.generationMeta.seed}`,
          buffer: buf,
          paletteHex: project.artBible.palette,
          artMode: project.artBible.artMode,
          expectedLighting: project.artBible.lighting,
        }),
      ];
    });
    return summarizeProjectStyleHealth(reports);
  }, [decodedSprites, project.artBible, sprites]);

  const handleBatchFix = async (fixKind: StyleHealthFixKind, label: string) => {
    if (busyFix || summary.spriteCount === 0) return;
    setBusyFix(fixKind);
    setFixNotice(null);
    try {
      const res = await runStyleHealthBatchFix(db, project.id, fixKind);
      await onFixed();
      setFixNotice(
        `${label} applied to ${res.updatedSpriteCount} sprite(s) ($0.00 deterministic, ${res.orphanBlobsCleaned} orphan blob(s) cleaned).`,
      );
    } finally {
      setBusyFix(null);
    }
  };

  return (
    <section
      data-testid="style-health-dashboard"
      className="border-b border-slate-800 bg-slate-900/60 px-4 py-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-4 w-4 text-emerald-400" />
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-semibold text-slate-100">
                Style Health Deterministic Guardrails
              </h3>
              <span
                data-testid="style-health-score"
                className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-emerald-300"
              >
                {summary.overallScore}/100
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Evaluates palette lock, perimeter outline variance, normal light alignment (
              {project.artBible.lighting}), and pixel grid integrity across {summary.spriteCount}{' '}
              sprite(s).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <button
            type="button"
            data-testid="style-fix-palette-snap"
            disabled={busyFix !== null || summary.spriteCount === 0}
            onClick={() => void handleBatchFix('palette-snap', 'Palette Snap')}
            className="inline-flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
          >
            <Palette className="h-3 w-3" />
            {busyFix === 'palette-snap' ? 'Snapping…' : 'Batch Palette Snap'}
          </button>
          <button
            type="button"
            data-testid="style-fix-demixel"
            disabled={busyFix !== null || summary.spriteCount === 0}
            onClick={() => void handleBatchFix('demixel', 'De-Mixel')}
            className="inline-flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 font-medium text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50"
          >
            <Grid3x3 className="h-3 w-3" />
            {busyFix === 'demixel' ? 'De-Mixeling…' : 'Batch De-Mixel'}
          </button>
          <button
            type="button"
            data-testid="style-fix-relight"
            disabled={busyFix !== null || summary.spriteCount === 0}
            onClick={() => void handleBatchFix('relight', 'Re-Light')}
            className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
          >
            <Sun className="h-3 w-3" />
            {busyFix === 'relight' ? 'Re-Lighting…' : 'Batch Re-Light'}
          </button>
        </div>
      </div>

      <div className="mt-2.5 grid grid-cols-2 gap-2 lg:grid-cols-4">
        <div
          data-testid="style-metric-palette"
          className="rounded border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-[11px]"
        >
          <div className="flex items-center justify-between text-slate-400">
            <span>Palette Lock</span>
            <Palette className="h-3 w-3 text-indigo-400" />
          </div>
          <div className="font-mono font-semibold text-slate-100">
            {summary.palettePassCount}/{summary.spriteCount} passing
          </div>
        </div>

        <div
          data-testid="style-metric-outline"
          className="rounded border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-[11px]"
        >
          <div className="flex items-center justify-between text-slate-400">
            <span>Outline Width</span>
            <Sparkles className="h-3 w-3 text-emerald-400" />
          </div>
          <div className="font-mono font-semibold text-slate-100">
            {summary.outlinePassCount}/{summary.spriteCount} consistent
          </div>
        </div>

        <div
          data-testid="style-metric-lighting"
          className="rounded border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-[11px]"
        >
          <div className="flex items-center justify-between text-slate-400">
            <span>Normal Light Angle</span>
            <Sun className="h-3 w-3 text-amber-400" />
          </div>
          <div className="font-mono font-semibold text-slate-100">
            {summary.lightingPassCount}/{summary.spriteCount} aligned
          </div>
        </div>

        <div
          data-testid="style-metric-grid"
          className="rounded border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-[11px]"
        >
          <div className="flex items-center justify-between text-slate-400">
            <span>Pixel Grid</span>
            <Grid3x3 className="h-3 w-3 text-cyan-400" />
          </div>
          <div className="font-mono font-semibold text-slate-100">
            {summary.pixelGridPassCount}/{summary.spriteCount} aligned
          </div>
        </div>
      </div>

      {fixNotice && (
        <p
          data-testid="style-health-fix-notice"
          className="mt-2 rounded border border-emerald-500/35 bg-emerald-950/35 px-2.5 py-1 text-[11px] text-emerald-200"
        >
          {fixNotice}
        </p>
      )}
    </section>
  );
}
