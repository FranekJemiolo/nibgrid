import type { ModelTaskKind } from '../../packages/model-router/src/routerCore';
import { encodeWav16 } from '../audio/pcmPostProcess';
import { synthesizeProceduralSfx } from '../audio/proceduralSynth';
import { generateGodotPngImport, type VirtualSyncFile } from '../export/godotPrefabAssembler';
import type { ProjectNarrativeBundle } from '../narrative/dialogueSchemas';
import { parseHexRgb } from '../processing/backgroundKey';
import { encodeRgbaToPngBytes } from '../processing/png';
import type { StoredRoomRecord } from '../processing/roomLayoutCore';
import type { InspectorTab } from '../store/useAppStore';
import type { WorldGraph } from '../world/worldGraphCore';
import { sanitizeEntitySlug, type EntityDefinition } from './entitySchema';
import type { GameDesignSpec } from './gameDesignSpec';
import type { AudioAsset, SpriteNode } from './schemas';

export const ASSET_MANIFEST_CATEGORIES = [
  'character-clip',
  'tile',
  'parallax',
  'ui',
  'sfx',
  'music-stem',
  'font',
] as const;

export type AssetManifestCategory = (typeof ASSET_MANIFEST_CATEGORIES)[number];

export type AssetManifestStatus = 'ready' | 'placeholder' | 'missing';

export interface AssetManifestWorkshopLink {
  readonly screen: 'studio' | 'entities' | 'audio' | 'inspector' | 'world' | 'dialogue';
  readonly inspectorTab?: InspectorTab;
  readonly nodeId?: string;
  readonly entityId?: string;
  readonly label: string;
}

export interface AssetManifestItem {
  readonly id: string;
  readonly category: AssetManifestCategory;
  readonly label: string;
  readonly prompt: string;
  readonly task: ModelTaskKind;
  readonly targetResPath: string;
  readonly placeholderResPath: string;
  readonly status: AssetManifestStatus;
  readonly matchedAssetId?: string;
  readonly entitySlug?: string;
  readonly clipName?: string;
  readonly roomId?: string;
  readonly parallaxRole?: 'sky' | 'midground' | 'foreground';
  readonly musicStemId?: 'explore' | 'combat' | 'boss';
  readonly workshopLink: AssetManifestWorkshopLink;
}

export interface AssetManifestCategoryCount {
  readonly total: number;
  readonly ready: number;
  readonly placeholder: number;
  readonly missing: number;
}

export interface AssetManifestSummary {
  readonly total: number;
  readonly ready: number;
  readonly placeholder: number;
  readonly missing: number;
  readonly coverageRatio: number;
  readonly coveragePercent: number;
  readonly byCategory: Readonly<Record<AssetManifestCategory, AssetManifestCategoryCount>>;
}

export interface AssetManifest {
  readonly projectId: string;
  readonly items: readonly AssetManifestItem[];
  readonly summary: AssetManifestSummary;
}

export interface AssetManifestProjectState {
  readonly entities?: readonly EntityDefinition[];
  readonly spriteNodes?: readonly SpriteNode[];
  readonly audioAssets?: readonly AudioAsset[];
  readonly rooms?: readonly StoredRoomRecord[];
  readonly narrativeBundle?: ProjectNarrativeBundle | null;
  readonly emittedPlaceholderPaths?: readonly string[];
}

export const ASSET_MANIFEST_CATEGORY_LABELS: Readonly<Record<AssetManifestCategory, string>> = {
  'character-clip': 'Character Clips',
  tile: 'Tilesets',
  parallax: 'Parallax',
  ui: 'UI Kits',
  sfx: 'SFX',
  'music-stem': 'Music Stems',
  font: 'Fonts',
};

const REQUIRED_CHARACTER_CLIPS = ['idle', 'run', 'attack', 'hurt'] as const;
const PARALLAX_ROLES = ['sky', 'midground', 'foreground'] as const;
const CORE_SFX_CUES = [
  { slug: 'jump', label: 'Jump SFX', prompt: 'Crisp upward arcade jump swoosh SFX' },
  { slug: 'hit', label: 'Hit Impact SFX', prompt: 'Punchy melee slash and shield hit impact SFX' },
  {
    slug: 'pickup',
    label: 'Pickup Chime SFX',
    prompt: 'Bright collectible pickup crystal chime SFX',
  },
  { slug: 'ui_confirm', label: 'UI Confirm SFX', prompt: 'Clean tactile menu confirm click SFX' },
] as const;

function toSafePlaceholderId(id: string): string {
  return id
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function isPlaceholderTagged(raw: string | undefined): boolean {
  if (!raw) return false;
  return raw.trim().toLowerCase().startsWith('placeholder_');
}

function deterministicHash(seedText: string): number {
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function resolveStatusWithPlaceholderCheck(
  isReady: boolean,
  id: string,
  placeholderResPath: string,
  spriteNodes: readonly SpriteNode[],
  audioAssets: readonly AudioAsset[],
  emittedSet: ReadonlySet<string>,
): AssetManifestStatus {
  if (isReady) return 'ready';
  const expectedTag = `placeholder_${toSafePlaceholderId(id)}`;
  const hasSpritePlaceholder = spriteNodes.some(
    (n) => n.generationMeta.promptDelta.trim().toLowerCase() === expectedTag,
  );
  const hasAudioPlaceholder = audioAssets.some((a) => a.name.trim().toLowerCase() === expectedTag);
  if (hasSpritePlaceholder || hasAudioPlaceholder || emittedSet.has(placeholderResPath)) {
    return 'placeholder';
  }
  return 'missing';
}

/**
 * Pure-TS deterministic derivation of every visual & audio asset required by a project's
 * `GameDesignSpec`, `WorldGraph`, and current Dexie state, with coverage stats & workshop deep-links.
 */
export function deriveAssetManifest(
  spec: GameDesignSpec | null,
  worldGraph: WorldGraph | null,
  projectState: AssetManifestProjectState = {},
): AssetManifest {
  const projectId = spec?.projectId ?? worldGraph?.projectId ?? 'default';
  const entities = projectState.entities ?? [];
  const spriteNodes = projectState.spriteNodes ?? [];
  const audioAssets = projectState.audioAssets ?? [];
  const rooms = projectState.rooms ?? [];
  const narrativeBundle = projectState.narrativeBundle ?? null;
  const emittedSet = new Set(
    (projectState.emittedPlaceholderPaths ?? []).map((p) => p.replace(/^res:\/\//i, '').trim()),
  );

  const nonPlaceholderSprites = spriteNodes.filter(
    (n) => !isPlaceholderTagged(n.generationMeta.promptDelta),
  );
  const spriteById = new Map(nonPlaceholderSprites.map((n) => [n.id, n]));
  const nonPlaceholderAudio = audioAssets.filter((a) => !isPlaceholderTagged(a.name));

  const firstAutoTileNode = nonPlaceholderSprites.find((n) => Boolean(n.autoTile));
  const firstParallaxNode = nonPlaceholderSprites.find((n) => Boolean(n.parallaxScene));
  const firstUiKitNode = nonPlaceholderSprites.find((n) => Boolean(n.uiKitConfig));
  const fontNodes = nonPlaceholderSprites.filter((n) => Boolean(n.bitmapFont));

  const items: AssetManifestItem[] = [];

  // 1. Character Roster x 4 Clips (Hero, GDD enemies, GDD bosses, existing entities)
  const characterOrder: {
    readonly slug: string;
    readonly displayName: string;
    readonly rolePrompt: string;
    readonly entity?: EntityDefinition;
  }[] = [];
  const seenCharSlugs = new Set<string>();

  const heroEntity = entities.find((e) => {
    const slug = sanitizeEntitySlug(e.slug);
    return slug.includes('hero') || slug.includes('player') || slug.includes('cat');
  });
  const heroSlug = heroEntity ? sanitizeEntitySlug(heroEntity.slug) : 'hero';
  seenCharSlugs.add(heroSlug);
  characterOrder.push({
    slug: heroSlug,
    displayName: heroEntity?.displayName ?? 'Hero',
    rolePrompt: spec?.pitch
      ? `Playable hero character sprite for "${spec.title}"`
      : 'Playable hero character sprite',
    ...(heroEntity ? { entity: heroEntity } : {}),
  });

  for (const enemy of spec?.enemies ?? []) {
    const slug = sanitizeEntitySlug(enemy.id || enemy.displayName);
    if (seenCharSlugs.has(slug)) continue;
    seenCharSlugs.add(slug);
    const matchedEntity = entities.find((e) => sanitizeEntitySlug(e.slug) === slug);
    characterOrder.push({
      slug,
      displayName: enemy.displayName,
      rolePrompt: `${enemy.displayName} (${enemy.archetype}) enemy sprite`,
      ...(matchedEntity ? { entity: matchedEntity } : {}),
    });
  }

  for (const boss of spec?.bossEncounters ?? []) {
    const slug = sanitizeEntitySlug(boss.id || boss.displayName);
    if (seenCharSlugs.has(slug)) continue;
    seenCharSlugs.add(slug);
    const matchedEntity = entities.find((e) => sanitizeEntitySlug(e.slug) === slug);
    characterOrder.push({
      slug,
      displayName: boss.displayName,
      rolePrompt: `${boss.displayName} boss sprite (${boss.phases.length} phases)`,
      ...(matchedEntity ? { entity: matchedEntity } : {}),
    });
  }

  const remainingEntities = [...entities]
    .filter((e) => !seenCharSlugs.has(sanitizeEntitySlug(e.slug)))
    .sort((a, b) => a.slug.localeCompare(b.slug));
  for (const ent of remainingEntities) {
    const slug = sanitizeEntitySlug(ent.slug);
    seenCharSlugs.add(slug);
    characterOrder.push({
      slug,
      displayName: ent.displayName,
      rolePrompt: `${ent.displayName} character sprite`,
      entity: ent,
    });
  }

  for (const char of characterOrder) {
    const subDir = char.entity?.resSubpath
      ? char.entity.resSubpath.replace(/^res:\/\//i, '').replace(/^\/+|\/+$/g, '')
      : 'entities';
    for (const clipName of REQUIRED_CHARACTER_CLIPS) {
      const id = `character-clip:${char.slug}:${clipName}`;
      const matchedClip = char.entity?.clips.find(
        (c) => c.name.trim().toLowerCase() === clipName && spriteById.has(c.spriteNodeId),
      );
      const taggedSprite = nonPlaceholderSprites.find(
        (n) => n.generationMeta.promptDelta.trim() === `manifest:${id}`,
      );
      const matchedId = matchedClip?.spriteNodeId ?? taggedSprite?.id;
      const targetResPath = `res://${subDir}/${char.slug}/${clipName}.png`;
      const placeholderRel = `placeholders/placeholder_${toSafePlaceholderId(id)}.png`;
      const status = resolveStatusWithPlaceholderCheck(
        Boolean(matchedId),
        id,
        placeholderRel,
        spriteNodes,
        audioAssets,
        emittedSet,
      );
      items.push({
        id,
        category: 'character-clip',
        label: `${char.displayName} · ${clipName}`,
        prompt: `${char.rolePrompt} — ${clipName} animation clip`,
        task: 'sprite-inpaint',
        targetResPath,
        placeholderResPath: `res://${placeholderRel}`,
        status,
        ...(matchedId ? { matchedAssetId: matchedId } : {}),
        entitySlug: char.slug,
        clipName,
        workshopLink: char.entity
          ? {
              screen: 'entities',
              entityId: char.entity.id,
              label: 'Entity Hub',
            }
          : {
              screen: 'studio',
              label: 'Sprite Studio',
            },
      });
    }
  }

  // 2. Room / Biome Tilesets
  const tileTargets: { readonly slug: string; readonly label: string; readonly roomId?: string }[] =
    [];
  const seenTileSlugs = new Set<string>();
  for (const room of worldGraph?.rooms ?? []) {
    const matchedRoom = rooms.find((r) => r.id === room.roomId);
    const slug = sanitizeEntitySlug(matchedRoom?.slug ?? (room.label || room.roomId));
    if (seenTileSlugs.has(slug)) continue;
    seenTileSlugs.add(slug);
    tileTargets.push({ slug, label: room.label || slug, roomId: room.roomId });
  }
  if (tileTargets.length === 0) {
    tileTargets.push({ slug: 'primary_tileset', label: 'Primary World Tileset' });
  }

  for (const tile of tileTargets) {
    const id = `tile:${tile.slug}`;
    const matchedRoom = rooms.find(
      (r) =>
        (tile.roomId && r.id === tile.roomId) ||
        sanitizeEntitySlug(r.slug) === tile.slug ||
        sanitizeEntitySlug(r.blueprint.slug) === tile.slug,
    );
    const roomTileNode =
      matchedRoom?.tileSetNodeId && spriteById.get(matchedRoom.tileSetNodeId)?.autoTile
        ? spriteById.get(matchedRoom.tileSetNodeId)
        : undefined;
    const taggedSprite = nonPlaceholderSprites.find(
      (n) => n.generationMeta.promptDelta.trim() === `manifest:${id}`,
    );
    const fallbackAutoTile = tile.slug === 'primary_tileset' ? firstAutoTileNode : undefined;
    const matchedNode = roomTileNode ?? taggedSprite ?? fallbackAutoTile;
    const placeholderRel = `placeholders/placeholder_${toSafePlaceholderId(id)}.png`;
    const status = resolveStatusWithPlaceholderCheck(
      Boolean(matchedNode),
      id,
      placeholderRel,
      spriteNodes,
      audioAssets,
      emittedSet,
    );
    items.push({
      id,
      category: 'tile',
      label: `Tileset · ${tile.label}`,
      prompt: `Seamless 16-bit auto-tile ground and wall tileset for ${tile.label}`,
      task: 'sprite-inpaint',
      targetResPath: `res://tiles/${tile.slug}_tileset.tres`,
      placeholderResPath: `res://${placeholderRel}`,
      status,
      ...(matchedNode ? { matchedAssetId: matchedNode.id } : {}),
      ...(tile.roomId ? { roomId: tile.roomId } : {}),
      workshopLink:
        (matchedNode ?? firstAutoTileNode)
          ? {
              screen: 'inspector',
              nodeId: (matchedNode ?? firstAutoTileNode)!.id,
              inspectorTab: 'autotile',
              label: 'Auto-Tile Workshop',
            }
          : {
              screen: 'studio',
              label: 'Sprite Studio',
            },
    });
  }

  // 3. Parallax Layers (sky, midground, foreground)
  for (const role of PARALLAX_ROLES) {
    const id = `parallax:${role}`;
    const expectedBandRole =
      role === 'sky' ? 'sky-far' : role === 'foreground' ? 'foreground-silhouette' : 'midground';
    const layerNode = nonPlaceholderSprites.find(
      (n) =>
        n.parallaxScene?.layers.some(
          (layer) =>
            (layer.role === expectedBandRole || layer.name.toLowerCase().includes(role)) &&
            Boolean(layer.blobId),
        ) ?? false,
    );
    const taggedNode = nonPlaceholderSprites.find(
      (n) => n.generationMeta.promptDelta.trim() === `manifest:${id}`,
    );
    const matchedNode = layerNode ?? taggedNode;
    const placeholderRel = `placeholders/placeholder_${toSafePlaceholderId(id)}.png`;
    const status = resolveStatusWithPlaceholderCheck(
      Boolean(matchedNode),
      id,
      placeholderRel,
      spriteNodes,
      audioAssets,
      emittedSet,
    );
    items.push({
      id,
      category: 'parallax',
      label: `Parallax · ${role}`,
      prompt: `Seamless horizontal parallax ${role} backdrop layer matching ${spec?.genre ?? 'platformer'} mood`,
      task: 'sprite-inpaint',
      targetResPath: `res://parallax/${role}.png`,
      placeholderResPath: `res://${placeholderRel}`,
      status,
      ...(matchedNode ? { matchedAssetId: matchedNode.id } : {}),
      parallaxRole: role,
      workshopLink:
        (matchedNode ?? firstParallaxNode)
          ? {
              screen: 'inspector',
              nodeId: (matchedNode ?? firstParallaxNode)!.id,
              inspectorTab: 'parallax',
              label: 'Parallax Workshop',
            }
          : {
              screen: 'studio',
              label: 'Sprite Studio',
            },
    });
  }

  // 4. UI Kit Widgets
  const uiSpecs: readonly {
    readonly slug: string;
    readonly label: string;
    readonly prompt: string;
  }[] = [
    {
      slug: 'hud_frame',
      label: 'UI · HUD Frame',
      prompt: '9-slice HUD frame and health bar UI kit',
    },
    {
      slug: 'button_set',
      label: 'UI · Button States',
      prompt: '9-slice interactive button states (normal/hover/pressed)',
    },
    {
      slug: 'dialogue_box',
      label: 'UI · Dialogue Box',
      prompt: '9-slice dialogue panel container for narrative UI',
    },
  ];
  const hasNarrativeNodes = Boolean(narrativeBundle && narrativeBundle.graph.nodes.length > 0);
  for (const uiSpec of uiSpecs) {
    const id = `ui:${uiSpec.slug}`;
    const taggedNode = nonPlaceholderSprites.find(
      (n) => n.generationMeta.promptDelta.trim() === `manifest:${id}`,
    );
    const matchedNode =
      taggedNode ??
      (uiSpec.slug === 'dialogue_box'
        ? hasNarrativeNodes
          ? firstUiKitNode
          : undefined
        : firstUiKitNode);
    const placeholderRel = `placeholders/placeholder_${toSafePlaceholderId(id)}.png`;
    const status = resolveStatusWithPlaceholderCheck(
      Boolean(matchedNode),
      id,
      placeholderRel,
      spriteNodes,
      audioAssets,
      emittedSet,
    );
    items.push({
      id,
      category: 'ui',
      label: uiSpec.label,
      prompt: uiSpec.prompt,
      task: 'sprite-inpaint',
      targetResPath: `res://ui/${uiSpec.slug}.tres`,
      placeholderResPath: `res://${placeholderRel}`,
      status,
      ...(matchedNode ? { matchedAssetId: matchedNode.id } : {}),
      workshopLink:
        (matchedNode ?? firstUiKitNode)
          ? {
              screen: 'inspector',
              nodeId: (matchedNode ?? firstUiKitNode)!.id,
              inspectorTab: 'uikit',
              label: 'UI Kit Workshop',
            }
          : {
              screen: 'studio',
              label: 'Sprite Studio',
            },
    });
  }

  // 5. SFX (Core cues + enabled GDD ability cues)
  const sfxCues: { readonly slug: string; readonly label: string; readonly prompt: string }[] = [
    ...CORE_SFX_CUES,
  ];
  const seenSfx = new Set<string>(sfxCues.map((c) => c.slug));
  for (const ab of spec?.abilities ?? []) {
    if (!ab.enabled) continue;
    const abSlug = `ability_${sanitizeEntitySlug(ab.kind || ab.id)}`;
    if (seenSfx.has(abSlug)) continue;
    seenSfx.add(abSlug);
    sfxCues.push({
      slug: abSlug,
      label: `Ability SFX · ${ab.name}`,
      prompt: `${ab.name} (${ab.kind}) ability activation sound effect`,
    });
  }

  for (const cue of sfxCues) {
    const id = `sfx:${cue.slug}`;
    const matchedAudio =
      nonPlaceholderAudio.find((a) => {
        const lower = a.name.trim().toLowerCase();
        const slug = sanitizeEntitySlug(lower);
        return lower === id || slug === cue.slug || slug === `sfx_${cue.slug}`;
      }) ??
      nonPlaceholderAudio.find((a) => {
        const lower = a.name.trim().toLowerCase();
        if (lower.startsWith('sfx:') && lower !== id) return false;
        return sanitizeEntitySlug(lower).includes(cue.slug);
      });
    const placeholderRel = `placeholders/placeholder_${toSafePlaceholderId(id)}.wav`;
    const status = resolveStatusWithPlaceholderCheck(
      Boolean(matchedAudio),
      id,
      placeholderRel,
      spriteNodes,
      audioAssets,
      emittedSet,
    );
    items.push({
      id,
      category: 'sfx',
      label: cue.label,
      prompt: cue.prompt,
      task: 'audio',
      targetResPath: `res://audio/sfx_${cue.slug}.wav`,
      placeholderResPath: `res://${placeholderRel}`,
      status,
      ...(matchedAudio ? { matchedAssetId: matchedAudio.id } : {}),
      workshopLink: {
        screen: 'audio',
        label: 'Audio Foundry',
      },
    });
  }

  // 6. Adaptive Music Stems
  const stemIds: readonly ('explore' | 'combat' | 'boss')[] =
    spec && spec.musicStems.length > 0
      ? spec.musicStems.map((s) => s.id)
      : (['explore', 'combat', 'boss'] as const);
  for (const stemId of stemIds) {
    const stemMeta = spec?.musicStems.find((s) => s.id === stemId);
    const id = `music-stem:${stemId}`;
    const matchedStem = nonPlaceholderAudio.find((a) => {
      const lower = a.name.trim().toLowerCase();
      return lower === id || lower.includes(`music_${stemId}`) || lower.includes(`stem_${stemId}`);
    });
    const placeholderRel = `placeholders/placeholder_${toSafePlaceholderId(id)}.wav`;
    const status = resolveStatusWithPlaceholderCheck(
      Boolean(matchedStem),
      id,
      placeholderRel,
      spriteNodes,
      audioAssets,
      emittedSet,
    );
    items.push({
      id,
      category: 'music-stem',
      label: `Music Stem · ${stemId}`,
      prompt: `Loopable ${stemId} adaptive music stem (${stemMeta?.bpm ?? 120} BPM, ${stemMeta?.scale ?? 'minor'})`,
      task: 'music-composer',
      targetResPath: `res://audio/music_${stemId}.wav`,
      placeholderResPath: `res://${placeholderRel}`,
      status,
      ...(matchedStem ? { matchedAssetId: matchedStem.id } : {}),
      musicStemId: stemId,
      workshopLink: {
        screen: 'audio',
        label: 'Audio Foundry',
      },
    });
  }

  // 7. Bitmap Fonts
  const needsDialogueFont = (spec?.introCutscene.length ?? 0) > 0 || hasNarrativeNodes;
  const fontSpecs: readonly {
    readonly slug: string;
    readonly label: string;
    readonly prompt: string;
  }[] = [
    {
      slug: 'hud_bitmap_font',
      label: 'Font · HUD Bitmap',
      prompt: 'Crisp pixel bitmap font for HUD counters and damage popups',
    },
    ...(needsDialogueFont
      ? [
          {
            slug: 'dialogue_bitmap_font',
            label: 'Font · Dialogue Bitmap',
            prompt: 'Readable pixel bitmap font for localized dialogue cards',
          },
        ]
      : []),
  ];

  for (let i = 0; i < fontSpecs.length; i++) {
    const fSpec = fontSpecs[i]!;
    const id = `font:${fSpec.slug}`;
    const taggedNode = nonPlaceholderSprites.find(
      (n) => n.generationMeta.promptDelta.trim() === `manifest:${id}`,
    );
    const matchedNode =
      taggedNode ?? (i === 0 ? fontNodes[0] : fontNodes.length > 1 ? fontNodes[1] : undefined);
    const placeholderRel = `placeholders/placeholder_${toSafePlaceholderId(id)}.png`;
    const status = resolveStatusWithPlaceholderCheck(
      Boolean(matchedNode),
      id,
      placeholderRel,
      spriteNodes,
      audioAssets,
      emittedSet,
    );
    items.push({
      id,
      category: 'font',
      label: fSpec.label,
      prompt: fSpec.prompt,
      task: 'sprite-inpaint',
      targetResPath: `res://fonts/${fSpec.slug}.fnt`,
      placeholderResPath: `res://${placeholderRel}`,
      status,
      ...(matchedNode ? { matchedAssetId: matchedNode.id } : {}),
      workshopLink:
        (matchedNode ?? fontNodes[0])
          ? {
              screen: 'inspector',
              nodeId: (matchedNode ?? fontNodes[0])!.id,
              inspectorTab: 'bmfont',
              label: 'Bitmap Font Workshop',
            }
          : {
              screen: 'studio',
              label: 'Sprite Studio',
            },
    });
  }

  // Summarize deterministically across all 7 categories
  const emptyCounts = (): {
    total: number;
    ready: number;
    placeholder: number;
    missing: number;
  } => ({
    total: 0,
    ready: 0,
    placeholder: 0,
    missing: 0,
  });
  const byCategoryMutable: Record<AssetManifestCategory, ReturnType<typeof emptyCounts>> = {
    'character-clip': emptyCounts(),
    tile: emptyCounts(),
    parallax: emptyCounts(),
    ui: emptyCounts(),
    sfx: emptyCounts(),
    'music-stem': emptyCounts(),
    font: emptyCounts(),
  };

  let ready = 0;
  let placeholder = 0;
  let missing = 0;
  for (const item of items) {
    const bucket = byCategoryMutable[item.category];
    bucket.total++;
    if (item.status === 'ready') {
      ready++;
      bucket.ready++;
    } else if (item.status === 'placeholder') {
      placeholder++;
      bucket.placeholder++;
    } else {
      missing++;
      bucket.missing++;
    }
  }

  const total = items.length;
  const coverageRatio = total > 0 ? ready / total : 1;
  const coveragePercent = Math.round(coverageRatio * 100);

  return {
    projectId,
    items,
    summary: {
      total,
      ready,
      placeholder,
      missing,
      coverageRatio,
      coveragePercent,
      byCategory: byCategoryMutable,
    },
  };
}

function toRgbTriplet(
  hex: string | undefined,
  fallback: readonly [number, number, number],
): readonly [number, number, number] {
  if (!hex) return fallback;
  const c = parseHexRgb(hex);
  return [c.r, c.g, c.b];
}

function buildPlaceholderPngBytes(
  id: string,
  paletteHex: readonly string[],
  width = 32,
  height = 32,
): Uint8Array {
  const fallbackA: readonly [number, number, number] = [255, 0, 255];
  const fallbackB: readonly [number, number, number] = [24, 24, 34];
  const primary = toRgbTriplet(paletteHex[0], fallbackA);
  const secondary = toRgbTriplet(paletteHex[1], fallbackB);
  const h = deterministicHash(id);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const border = x === 0 || y === 0 || x === width - 1 || y === height - 1;
      const checker = (((x + (h & 3)) >> 2) + ((y + ((h >> 2) & 3)) >> 2)) % 2 === 0;
      const rgb = border ? fallbackA : checker ? primary : secondary;
      rgba[idx] = rgb[0];
      rgba[idx + 1] = rgb[1];
      rgba[idx + 2] = rgb[2];
      rgba[idx + 3] = 255;
    }
  }
  return encodeRgbaToPngBytes(rgba, width, height);
}

/**
 * Emits deterministic placeholder assets under `placeholders/placeholder_*` for every non-ready
 * item in `manifest`. Returns `[]` once coverage reaches 100%.
 */
export function buildPlaceholderSubstitutionFiles(
  manifest: AssetManifest,
  paletteHex: readonly string[] = [],
): VirtualSyncFile[] {
  const unfinished = manifest.items.filter((item) => item.status !== 'ready');
  if (unfinished.length === 0) {
    return [];
  }

  const files: VirtualSyncFile[] = [];
  const placeholderPaths: string[] = [];

  for (const item of unfinished) {
    const relPath = item.placeholderResPath.replace(/^res:\/\//i, '');
    placeholderPaths.push(item.placeholderResPath);
    if (item.category === 'sfx' || item.category === 'music-stem') {
      const pcm = synthesizeProceduralSfx({
        seed: deterministicHash(item.id),
        durationSec: item.category === 'music-stem' ? 0.5 : 0.18,
        sampleRate: 22050,
        transientGain: 0.25,
        transientDecayMs: 8,
        transientFreqHz: 600,
        bodyGain: 0.45,
        bodyShape: 'sine',
        bodyStartHz: 260,
        bodyEndHz: 180,
        bodyAttackMs: 4,
        bodyDecayMs: 120,
        fmRatio: 0,
        fmDepth: 0,
        noiseGain: 0.05,
        noiseDecayMs: 40,
        filterStartHz: 1800,
        filterEndHz: 700,
        filterQ: 1.2,
        bitDepth: 16,
        drive: 1.0,
      });
      files.push({
        relativePath: relPath,
        content: encodeWav16(pcm),
      });
    } else {
      const pngBytes = buildPlaceholderPngBytes(item.id, paletteHex);
      files.push({
        relativePath: relPath,
        content: pngBytes,
      });
      files.push({
        relativePath: `${relPath}.import`,
        content: generateGodotPngImport(item.placeholderResPath, true),
      });
    }
  }

  files.push({
    relativePath: 'placeholders/placeholder_manifest.json',
    content: `${JSON.stringify(
      {
        projectId: manifest.projectId,
        placeholderCount: unfinished.length,
        placeholders: placeholderPaths,
      },
      null,
      2,
    )}\n`,
  });

  return files;
}
