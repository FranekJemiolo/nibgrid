import type { GameGenre } from '../domain/genre';
import {
  ArtBibleSchema,
  DEFAULT_NEGATIVE_PROMPT,
  SpriteNodeSchema,
  type ArtBible,
} from '../domain/schemas';
import { buildArtBibleVaultItem, buildSpriteVaultItem } from '../domain/vaultSchema';
import { sha256Bytes } from '../processing/hash';
import { encodeRgbaToPngBytes } from '../processing/png';
import { buildNibgridPackZip } from './packFeedClient';
import { encodeRecipeToHash } from './recipeUrlCodec';

export interface StylePresetPackSpec {
  readonly id: string;
  readonly version: string;
  readonly title: string;
  readonly genre: GameGenre;
  readonly author: string;
  readonly license: string;
  readonly description: string;
  readonly tags: readonly string[];
  readonly artBible: ArtBible;
}

const PACK_ITEM_TIMESTAMP = '2026-12-04T00:00:00.000Z';
const PACK_CREATED_AT_MS = 1796342400000;

function parseHexRgb(hex: string): readonly [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function deterministicUuid(seedText: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seedText.length; i += 1) {
    const ch = seedText.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch * 31), 0x85ebca6b) >>> 0;
  }
  const a = h1.toString(16).padStart(8, '0');
  const b = (h2 >>> 16).toString(16).padStart(4, '0');
  const c = (0x4000 | (h2 & 0x0fff)).toString(16).padStart(4, '0');
  const d = (0x8000 | ((h1 ^ h2) & 0x3fff)).toString(16).padStart(4, '0');
  const e = `${h1.toString(16).padStart(6, '0')}${h2.toString(16).padStart(6, '0')}`.slice(0, 12);
  return `${a}-${b}-${c}-${d}-${e}`;
}

/**
 * 5 versioned genre + art-style preset packs shipped with Nibgrid Starter Catalog & `#share=`.
 */
export const STYLE_PRESET_PACKS: readonly StylePresetPackSpec[] = [
  {
    id: 'preset-16bit-metroidvania',
    version: '1.0.0',
    title: '16-Bit Metroidvania',
    genre: 'metroidvania',
    author: 'Nibgrid',
    license: 'CC0-1.0',
    description:
      'Gothic cavern SNES-era pixel art Bible (48x48, top-left lighting, deep slate & ember steel palette).',
    tags: ['preset', 'metroidvania', '16-bit', 'pixel-art'],
    artBible: ArtBibleSchema.parse({
      projection: 'side-scroller',
      lighting: 'top-left',
      artMode: 'pixel-art',
      targetWidth: 48,
      targetHeight: 48,
      palette: [
        '#141020',
        '#2B2240',
        '#5A4E7C',
        '#9E90C2',
        '#E8E0F0',
        '#D95763',
        '#F5A623',
        '#49B6A8',
      ],
      goldenReferenceBlobIds: [],
      stylePrompt:
        '16-bit SNES metroidvania sprite art, crisp 1px dark plum outline, moody cavern rim highlights, zero anti-aliasing',
      negativePrompt: DEFAULT_NEGATIVE_PROMPT,
    }),
  },
  {
    id: 'preset-cozy-pastel-farm',
    version: '1.0.0',
    title: 'Cozy Pastel Farm',
    genre: 'cozy-rpg',
    author: 'Nibgrid',
    license: 'CC0-1.0',
    description:
      'Warm storybook top-down farming RPG style (32x32, overhead daylight, sage moss & buttercream palette).',
    tags: ['preset', 'cozy-rpg', 'pastel', 'pixel-art'],
    artBible: ArtBibleSchema.parse({
      projection: 'top-down',
      lighting: 'overhead',
      artMode: 'pixel-art',
      targetWidth: 32,
      targetHeight: 32,
      palette: [
        '#3E2F3D',
        '#6D545E',
        '#8FC070',
        '#C4E19A',
        '#F7E7CE',
        '#F2A679',
        '#E06D7E',
        '#7AB7D9',
      ],
      goldenReferenceBlobIds: [],
      stylePrompt:
        'cozy top-down pastel pixel art RPG, soft warm brown outlines, gentle overhead sunlight, lush meadow hues',
      negativePrompt: DEFAULT_NEGATIVE_PROMPT,
    }),
  },
  {
    id: 'preset-1bit-dungeon',
    version: '1.0.0',
    title: '1-Bit Dungeon',
    genre: 'roguelite',
    author: 'Nibgrid',
    license: 'CC0-1.0',
    description:
      'High-contrast monochrome ink-and-bone roguelite dungeon style (32x32, flat lighting, strict 2-color palette).',
    tags: ['preset', 'roguelite', '1-bit', 'monochrome'],
    artBible: ArtBibleSchema.parse({
      projection: 'top-down',
      lighting: 'flat',
      artMode: 'pixel-art',
      targetWidth: 32,
      targetHeight: 32,
      palette: ['#101214', '#F2EFE9'],
      goldenReferenceBlobIds: [],
      stylePrompt:
        'crisp 1-bit monochrome roguelite pixel art, stark silhouettes, zero grayscale antialiasing, flat lighting',
      negativePrompt: DEFAULT_NEGATIVE_PROMPT,
    }),
  },
  {
    id: 'preset-neon-cyber-shmup',
    version: '1.0.0',
    title: 'Neon Cyber Shmup',
    genre: 'shmup',
    author: 'Nibgrid',
    license: 'CC0-1.0',
    description:
      'Arcade bullet-hell cyber aesthetic (48x48, top-right key light, midnight indigo & cyan/magenta neon palette).',
    tags: ['preset', 'shmup', 'cyberpunk', 'neon'],
    artBible: ArtBibleSchema.parse({
      projection: 'side-scroller',
      lighting: 'top-right',
      artMode: 'pixel-art',
      targetWidth: 48,
      targetHeight: 48,
      palette: [
        '#0B0A1A',
        '#1E1B4B',
        '#38BDF8',
        '#E0F2FE',
        '#F43F5E',
        '#FDA4AF',
        '#A855F7',
        '#FACC15',
      ],
      goldenReferenceBlobIds: [],
      stylePrompt:
        'arcade pixel art cyber shmup craft, crisp metallic hull panels, cyan plasma thrusters, high-contrast visor silhouette',
      negativePrompt: DEFAULT_NEGATIVE_PROMPT,
    }),
  },
  {
    id: 'preset-hd-storybook-platformer',
    version: '1.0.0',
    title: 'HD Storybook Platformer',
    genre: 'side-platformer',
    author: 'Nibgrid',
    license: 'CC0-1.0',
    description:
      'Hand-painted HD-2D side-platformer Art Bible (128x128, top-left sunlit rim, forest canopy & ochre palette).',
    tags: ['preset', 'side-platformer', 'hd-2d', 'painterly'],
    artBible: ArtBibleSchema.parse({
      projection: 'side-scroller',
      lighting: 'top-left',
      artMode: 'hd-2d',
      targetWidth: 128,
      targetHeight: 128,
      palette: [
        '#1F2421',
        '#3B5249',
        '#6B9080',
        '#CCE3DE',
        '#D4A373',
        '#FAEDCD',
        '#BC4749',
        '#FFB703',
      ],
      goldenReferenceBlobIds: [],
      stylePrompt:
        'hand-painted HD-2D platformer illustration, clean inked contours, sunlit cel shading from upper left, warm storybook contrast',
      negativePrompt: DEFAULT_NEGATIVE_PROMPT,
    }),
  },
];

export function getStylePresetPack(id: string): StylePresetPackSpec | undefined {
  return STYLE_PRESET_PACKS.find((preset) => preset.id === id);
}

/**
 * Generates the compact zero-server `#share=v1.` hash applying this preset pack's Art Bible.
 */
export function buildPresetPackShareHash(preset: StylePresetPackSpec): string {
  return encodeRecipeToHash({
    kind: 'art-bible',
    name: `${preset.title} (v${preset.version})`,
    artBible: preset.artBible,
  });
}

function buildPresetSampleSpritePng(preset: StylePresetPackSpec): Uint8Array {
  const width = Math.min(64, preset.artBible.targetWidth);
  const height = Math.min(64, preset.artBible.targetHeight);
  const rgba = new Uint8ClampedArray(width * height * 4);
  const outline = parseHexRgb(preset.artBible.palette[0] ?? '#101214');
  const body = parseHexRgb(
    preset.artBible.palette[Math.min(2, preset.artBible.palette.length - 1)] ?? '#7AB7D9',
  );
  const highlight = parseHexRgb(
    preset.artBible.palette[preset.artBible.palette.length - 1] ?? '#F2EFE9',
  );
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.max(4, Math.min(width, height) * 0.34);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (dist > radius) continue;
      const idx = (y * width + x) * 4;
      const isEdge = dist >= radius - 1.25;
      const isLit = x < cx && y < cy;
      const [r, g, b] = isEdge ? outline : isLit ? highlight : body;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
    }
  }
  return encodeRgbaToPngBytes(rgba, width, height);
}

/**
 * Builds a deterministic `.nibgrid-pack.zip` containing the versioned preset's Art Bible
 * plus a palette-locked sample emblem sprite so importing applies both style rules and preview art.
 */
export async function buildPresetPackZipBytes(preset: StylePresetPackSpec): Promise<Uint8Array> {
  const spritePng = buildPresetSampleSpritePng(preset);
  const spriteSha = await sha256Bytes(spritePng);
  const spriteBlobId = deterministicUuid(`${preset.id}:blob`);

  const artBibleVaultItem = buildArtBibleVaultItem({
    id: deterministicUuid(`${preset.id}:vault:bible`),
    name: `${preset.title} Art Bible`,
    artBible: preset.artBible,
    tags: preset.tags,
    sourceProjectName: `${preset.title} v${preset.version}`,
    createdAt: PACK_CREATED_AT_MS,
  });

  const sampleNode = SpriteNodeSchema.parse({
    id: deterministicUuid(`${preset.id}:node:emblem`),
    projectId: deterministicUuid(`${preset.id}:project`),
    parentId: null,
    kind: 'generation',
    assetClass: 'prop',
    imageBlobId: spriteBlobId,
    processedBlobId: spriteBlobId,
    sketchSha256: spriteSha,
    generationMeta: {
      providerId: 'offline-mock',
      modelId: 'preset-pack-emblem',
      seed: 101,
      adherence: 'strict',
      promptDelta: `${preset.title} Emblem`,
      compiledPrompt: preset.artBible.stylePrompt,
      createdAt: PACK_ITEM_TIMESTAMP,
    },
  });

  const spriteVaultItem = buildSpriteVaultItem({
    id: deterministicUuid(`${preset.id}:vault:sprite`),
    name: `${preset.title} Emblem`,
    node: sampleNode,
    tags: preset.tags,
    sourceProjectName: `${preset.title} v${preset.version}`,
    createdAt: PACK_CREATED_AT_MS + 1,
  });

  return buildNibgridPackZip({
    packId: preset.id,
    version: preset.version,
    title: preset.title,
    author: preset.author,
    license: preset.license,
    items: [
      {
        vaultItem: artBibleVaultItem,
      },
      {
        vaultItem: spriteVaultItem,
        blobPayloads: new Map([[spriteBlobId, { bytes: spritePng, mimeType: 'image/png' }]]),
      },
    ],
  });
}
