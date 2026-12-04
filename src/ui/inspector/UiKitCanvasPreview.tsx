import { useEffect, useRef } from 'react';
import { Check, Copy, FileArchive, FolderSync, Save } from 'lucide-react';
import type { ArtMode } from '../../domain/schemas';
import type { BakedBitmapFont, PackedGlyphMetric } from '../../processing/bitmapFont';
import type { RgbaBuffer } from '../../processing/types';
import { clampNineSliceMargins, type NineSliceMargins } from '../../processing/uiKitCore';

function drawBitmapFontTextOnCanvas(
  ctx: CanvasRenderingContext2D,
  font: BakedBitmapFont,
  text: string,
  centerX: number,
  centerY: number,
  scaleFactor: number,
): void {
  const atlasCanvas = document.createElement('canvas');
  atlasCanvas.width = font.atlas.width;
  atlasCanvas.height = font.atlas.height;
  const atlasCtx = atlasCanvas.getContext('2d');
  if (!atlasCtx) return;
  atlasCtx.putImageData(
    new ImageData(new Uint8ClampedArray(font.atlas.data), font.atlas.width, font.atlas.height),
    0,
    0,
  );

  const glyphMap = new Map<number, PackedGlyphMetric>();
  for (const glyph of font.glyphs) {
    glyphMap.set(glyph.id, glyph);
  }
  const spaceAdv = Math.max(4, Math.round(font.base * 0.45));
  const chars = Array.from(text);
  let totalW = 0;
  for (const ch of chars) {
    const code = ch.charCodeAt(0);
    const glyph = glyphMap.get(code) ?? glyphMap.get(63);
    if (code === 32) {
      totalW += spaceAdv * scaleFactor;
    } else if (glyph) {
      totalW += glyph.xadvance * scaleFactor;
    }
  }

  let cursorX = Math.round(centerX - totalW / 2);
  const startY = Math.round(centerY - (font.lineHeight * scaleFactor) / 2);
  for (const ch of chars) {
    const code = ch.charCodeAt(0);
    if (code === 32) {
      cursorX += spaceAdv * scaleFactor;
      continue;
    }
    const glyph = glyphMap.get(code) ?? glyphMap.get(63);
    if (!glyph) continue;
    if (glyph.width > 0 && glyph.height > 0) {
      ctx.drawImage(
        atlasCanvas,
        glyph.x,
        glyph.y,
        glyph.width,
        glyph.height,
        Math.round(cursorX + glyph.xoffset * scaleFactor),
        Math.round(startY + glyph.yoffset * scaleFactor),
        glyph.width * scaleFactor,
        glyph.height * scaleFactor,
      );
    }
    cursorX += glyph.xadvance * scaleFactor;
  }
}

export interface RgbaCanvasProps {
  readonly buffer: RgbaBuffer;
  readonly artMode: ArtMode;
  readonly className?: string;
  readonly testId?: string;
  readonly guideMargins?: NineSliceMargins;
  readonly overlayFont?: BakedBitmapFont;
  readonly overlayLabel?: string;
}

export function RgbaBufferCanvas({
  buffer,
  artMode,
  className,
  testId,
  guideMargins,
  overlayFont,
  overlayLabel,
}: RgbaCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = Math.max(1, buffer.width);
    canvas.height = Math.max(1, buffer.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = artMode !== 'pixel-art';
    ctx.putImageData(
      new ImageData(new Uint8ClampedArray(buffer.data), buffer.width, buffer.height),
      0,
      0,
    );

    if (overlayFont && overlayLabel) {
      drawBitmapFontTextOnCanvas(
        ctx,
        overlayFont,
        overlayLabel,
        Math.round(buffer.width / 2),
        Math.round(buffer.height / 2),
        1,
      );
    }

    if (guideMargins) {
      const m = clampNineSliceMargins(guideMargins, buffer.width, buffer.height);
      ctx.save();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(m.left + 0.5, 0);
      ctx.lineTo(m.left + 0.5, buffer.height);
      ctx.moveTo(buffer.width - m.right + 0.5, 0);
      ctx.lineTo(buffer.width - m.right + 0.5, buffer.height);
      ctx.moveTo(0, m.top + 0.5);
      ctx.lineTo(buffer.width, m.top + 0.5);
      ctx.moveTo(0, buffer.height - m.bottom + 0.5);
      ctx.lineTo(buffer.width, buffer.height - m.bottom + 0.5);
      ctx.stroke();
      ctx.restore();
    }
  }, [artMode, buffer, guideMargins, overlayFont, overlayLabel]);

  return (
    <canvas
      ref={canvasRef}
      data-testid={testId}
      className={className}
      style={{ imageRendering: artMode === 'pixel-art' ? 'pixelated' : 'auto' }}
    />
  );
}

export interface UiKitExportDrawerProps {
  readonly safeSlug: string;
  readonly copiedTres: boolean;
  readonly tresPreview: string;
  readonly saving: boolean;
  readonly syncing: boolean;
  readonly statusNotice: string | null;
  readonly errorNotice: string | null;
  readonly onCopyTres: () => Promise<void>;
  readonly onSave: () => Promise<void>;
  readonly onSyncToGodot: () => Promise<void>;
  readonly onDownloadZip: () => void;
}

export function UiKitExportDrawer({
  safeSlug,
  copiedTres,
  tresPreview,
  saving,
  syncing,
  statusNotice,
  errorNotice,
  onCopyTres,
  onSave,
  onSyncToGodot,
  onDownloadZip,
}: UiKitExportDrawerProps) {
  return (
    <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
      <div className="flex items-center justify-between">
        <h4 className="font-mono text-xs font-semibold text-slate-200">{safeSlug}_theme.tres</h4>
        <button
          type="button"
          data-testid="uikit-copy-tres-btn"
          onClick={() => void onCopyTres()}
          className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2 py-1 text-[11px] font-medium text-slate-200 hover:border-[#F5B82E]/50"
        >
          {copiedTres ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              Copy .tres
            </>
          )}
        </button>
      </div>

      <pre
        data-testid="uikit-tres-preview"
        className="min-h-0 flex-1 overflow-auto rounded-md border border-[var(--border-hairline)] bg-[var(--bg-well)] p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre text-slate-200"
      >
        {tresPreview}
      </pre>

      <div className="space-y-2 border-t border-[var(--border-hairline)] pt-3">
        <button
          type="button"
          data-testid="uikit-save-btn"
          disabled={saving}
          onClick={() => void onSave()}
          className="flex w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? 'Saving Theme...' : 'Save UI Kit to Project'}
        </button>

        <button
          type="button"
          data-testid="uikit-sync-godot-btn"
          disabled={syncing}
          onClick={() => void onSyncToGodot()}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[#F5B82E]/45 bg-[#F5B82E]/10 px-3 py-2 text-xs font-semibold text-[#F5B82E] hover:bg-[#F5B82E]/20 disabled:opacity-50"
        >
          <FolderSync className="h-3.5 w-3.5" />
          {syncing ? 'Syncing...' : 'Sync to Godot (res://)'}
        </button>

        <button
          type="button"
          data-testid="uikit-download-zip-btn"
          onClick={onDownloadZip}
          className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[#F5B82E] px-3 py-2 text-xs font-semibold text-zinc-950 hover:bg-[#fbcb57]"
        >
          <FileArchive className="h-3.5 w-3.5" />
          Download Theme Bundle (.zip)
        </button>

        {statusNotice && (
          <p data-testid="uikit-status-notice" className="text-[11px] text-emerald-300">
            {statusNotice}
          </p>
        )}
        {errorNotice && (
          <p data-testid="uikit-error-notice" className="text-[11px] text-rose-300">
            {errorNotice}
          </p>
        )}
      </div>
    </aside>
  );
}
