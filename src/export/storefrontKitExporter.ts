import { strToU8, zipSync } from 'fflate';
import type { GameDesignSpec } from '../domain/gameDesignSpec';
import type { ArtBible } from '../domain/schemas';
import { encodeRgbaToPngBytes } from '../processing/png';
import { getBuiltInGlyphMask } from '../processing/pixelGlyphTable';
import { toAssetSlug, triggerBlobDownload } from './zipPackager';

export interface StorefrontAssetFile {
  readonly relativePath: string;
  readonly bytes: Uint8Array;
  readonly width?: number;
  readonly height?: number;
}

function hexToRgbTuple(hex: string): readonly [number, number, number] {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return [32, 36, 64];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function drawCapsuleBannerRgba(params: {
  readonly width: number;
  readonly height: number;
  readonly title: string;
  readonly subtitle: string;
  readonly palette: readonly string[];
  readonly heroRgba?: {
    readonly width: number;
    readonly height: number;
    readonly data: Uint8ClampedArray;
  } | null;
}): Uint8ClampedArray {
  const { width, height, title, subtitle, palette, heroRgba } = params;
  const rgba = new Uint8ClampedArray(width * height * 4);

  const bgDark = hexToRgbTuple(palette[0] ?? '#0F1021');
  const bgMid = hexToRgbTuple(palette[1] ?? '#1F244B');
  const accentPrimary = hexToRgbTuple(palette[3] ?? '#4CC9F0');
  const accentHot = hexToRgbTuple(palette[4] ?? '#F72585');
  const gold = hexToRgbTuple(palette[5] ?? '#FFE066');

  for (let y = 0; y < height; y++) {
    const t = y / Math.max(1, height - 1);
    const rBase = Math.round(bgDark[0] * (1 - t) + bgMid[0] * t);
    const gBase = Math.round(bgDark[1] * (1 - t) + bgMid[1] * t);
    const bBase = Math.round(bgDark[2] * (1 - t) + bgMid[2] * t);

    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const border = x < 4 || y < 4 || x >= width - 4 || y >= height - 4;
      if (border) {
        rgba[idx] = accentPrimary[0];
        rgba[idx + 1] = accentPrimary[1];
        rgba[idx + 2] = accentPrimary[2];
        rgba[idx + 3] = 255;
        continue;
      }

      // Subtle diagonal sci-fi energy stripe on right side
      const diag = Math.abs(x - width * 0.72 + (y - height * 0.5) * 0.45);
      const stripe = diag < 6 ? 1 : 0;
      rgba[idx] = stripe ? accentHot[0] : rBase;
      rgba[idx + 1] = stripe ? accentHot[1] : gBase;
      rgba[idx + 2] = stripe ? accentHot[2] : bBase;
      rgba[idx + 3] = 255;
    }
  }

  // Blit hero sprite scaled up cleanly with nearest-neighbor pixel fidelity
  if (heroRgba && heroRgba.width > 0 && heroRgba.height > 0) {
    const targetSpriteH = Math.floor(height * 0.72);
    const scale = Math.max(1, Math.floor(targetSpriteH / heroRgba.height));
    const drawW = heroRgba.width * scale;
    const drawH = heroRgba.height * scale;
    const offsetX = Math.max(16, Math.floor(width * 0.78 - drawW * 0.5));
    const offsetY = Math.max(12, Math.floor((height - drawH) * 0.5));

    for (let sy = 0; sy < heroRgba.height; sy++) {
      for (let sx = 0; sx < heroRgba.width; sx++) {
        const sIdx = (sy * heroRgba.width + sx) * 4;
        const alpha = heroRgba.data[sIdx + 3] ?? 0;
        if (alpha < 128) continue;
        const sr = heroRgba.data[sIdx] ?? 255;
        const sg = heroRgba.data[sIdx + 1] ?? 255;
        const sb = heroRgba.data[sIdx + 2] ?? 255;
        for (let dy = 0; dy < scale; dy++) {
          const py = offsetY + sy * scale + dy;
          if (py < 0 || py >= height) continue;
          for (let dx = 0; dx < scale; dx++) {
            const px = offsetX + sx * scale + dx;
            if (px < 0 || px >= width) continue;
            const pIdx = (py * width + px) * 4;
            rgba[pIdx] = sr;
            rgba[pIdx + 1] = sg;
            rgba[pIdx + 2] = sb;
            rgba[pIdx + 3] = 255;
          }
        }
      }
    }
  }

  // Crisp pixel title + subtitle using M24 bitmap glyph masks
  const drawTextLine = (
    text: string,
    startX: number,
    startY: number,
    scale: number,
    color: readonly [number, number, number],
  ) => {
    let cursorX = startX;
    for (const ch of text.toUpperCase().slice(0, 26)) {
      const mask = getBuiltInGlyphMask(ch);
      for (let gy = 0; gy < mask.height; gy++) {
        for (let gx = 0; gx < mask.width; gx++) {
          if ((mask.alpha[gy * mask.width + gx] ?? 0) < 128) continue;
          for (let sy = 0; sy < scale; sy++) {
            const py = startY + gy * scale + sy;
            if (py < 0 || py >= height) continue;
            for (let sx = 0; sx < scale; sx++) {
              const px = cursorX + gx * scale + sx;
              if (px < 0 || px >= width) continue;
              const pIdx = (py * width + px) * 4;
              rgba[pIdx] = color[0];
              rgba[pIdx + 1] = color[1];
              rgba[pIdx + 2] = color[2];
              rgba[pIdx + 3] = 255;
            }
          }
        }
      }
      cursorX += mask.xadvance * scale;
      if (cursorX > width * 0.68) break;
    }
  };

  const titleScale = Math.max(3, Math.round(height / 76));
  const subScale = Math.max(2, Math.round(height / 140));
  drawTextLine(title, 28, Math.floor(height * 0.34), titleScale, gold);
  drawTextLine(subtitle, 28, Math.floor(height * 0.56), subScale, accentPrimary);

  return rgba;
}

/**
 * Generates palette-locked Steam / itch.io storefront capsules (`920x430`, `462x174`, `630x500`)
 * plus structured `STOREFRONT_METADATA.json` derived from `GameDesignSpec` and `ArtBible`.
 */
export function generateStorefrontKitFiles(params: {
  readonly projectName: string;
  readonly artBible: ArtBible;
  readonly gameDesignSpec?: GameDesignSpec | null;
  readonly heroRgba?: {
    readonly width: number;
    readonly height: number;
    readonly data: Uint8ClampedArray;
  } | null;
}): readonly StorefrontAssetFile[] {
  const title = params.gameDesignSpec?.title ?? params.projectName;
  const subtitle =
    params.gameDesignSpec?.abilities
      .slice(0, 2)
      .map((a) => a.name)
      .join(' · ') || 'TURNKEY GODOT 4 ACTION SLICE';

  const specs = [
    { path: 'steam_header_capsule_920x430.png', width: 920, height: 430 },
    { path: 'steam_small_capsule_462x174.png', width: 462, height: 174 },
    { path: 'itch_cover_630x500.png', width: 630, height: 500 },
  ] as const;

  const files: StorefrontAssetFile[] = specs.map((cap) => {
    const rgba = drawCapsuleBannerRgba({
      width: cap.width,
      height: cap.height,
      title,
      subtitle,
      palette: params.artBible.palette,
      heroRgba: params.heroRgba,
    });
    return {
      relativePath: cap.path,
      bytes: encodeRgbaToPngBytes(rgba, cap.width, cap.height),
      width: cap.width,
      height: cap.height,
    };
  });

  const metadata = {
    title,
    genre: params.gameDesignSpec?.genre ?? 'side-platformer',
    pitch: params.gameDesignSpec?.pitch ?? params.artBible.stylePrompt,
    coreLoop:
      params.gameDesignSpec?.coreLoop ??
      'Explore, battle rogue enemies, unlock gates, defeat the boss.',
    palette: params.artBible.palette,
    abilities: params.gameDesignSpec?.abilities.map((a) => `${a.name}: ${a.description}`) ?? [],
    bossEncounters:
      params.gameDesignSpec?.bossEncounters.map(
        (b) => `${b.displayName} (${b.phases.length} phases)`,
      ) ?? [],
    capsules: specs.map((s) => `${s.path} (${s.width}x${s.height})`),
  };

  files.push({
    relativePath: 'STOREFRONT_METADATA.json',
    bytes: strToU8(`${JSON.stringify(metadata, null, 2)}\n`),
  });

  return files;
}

/**
 * Packages storefront capsule PNGs and metadata JSON into a ZIP archive and optionally
 * triggers a browser download.
 */
export function packageStorefrontKitZip(params: {
  readonly projectName: string;
  readonly artBible: ArtBible;
  readonly gameDesignSpec?: GameDesignSpec | null;
  readonly heroRgba?: {
    readonly width: number;
    readonly height: number;
    readonly data: Uint8ClampedArray;
  } | null;
  readonly download?: boolean;
}): Uint8Array {
  const files = generateStorefrontKitFiles(params);
  const zipInput: Record<string, Uint8Array> = {};
  for (const f of files) {
    zipInput[f.relativePath] = f.bytes;
  }
  const zipBytes = zipSync(zipInput, { level: 6 });

  if (params.download !== false) {
    const slug = toAssetSlug(params.projectName || 'nibgrid-game');
    const copy = new Uint8Array(zipBytes.byteLength);
    copy.set(zipBytes);
    triggerBlobDownload(
      new Blob([copy.buffer], { type: 'application/zip' }),
      `${slug}_storefront_kit.zip`,
    );
  }

  return zipBytes;
}
