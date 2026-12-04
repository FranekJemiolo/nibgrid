import type { ArtBible } from '../domain/schemas';
import { type CampaignExpansion, type LootTable } from '../domain/biomeExpansion';
import { encodeRgbaToPngBytes } from '../processing/png';
import { synthesizeRichShadedSprite } from '../processing/richPixelArt';
import { generateGodotPngImport, type VirtualSyncFile } from './godotPrefabAssembler';

/**
 * Serializes the M90 weighted loot table into `res://data/loot_table.json`.
 */
export function exportLootTableJson(lootTable: LootTable): string {
  return `${JSON.stringify(lootTable, null, 2)}\n`;
}

/**
 * Serializes the multi-biome campaign manifest (biomes, weather, torches, crates)
 * into `res://data/biomes.json`.
 */
export function exportBiomeManifestJson(expansion: CampaignExpansion): string {
  return `${JSON.stringify(
    {
      version: '1.0',
      campaignId: expansion.id,
      title: expansion.title,
      seed: expansion.seed,
      biomes: expansion.biomes,
      rooms: expansion.rooms,
    },
    null,
    2,
  )}\n`;
}

/**
 * Generates Godot 4.3+ typed GDScript for breakable crates dropping `loot_table.json` rewards.
 */
export function exportBreakableCrateComponentGd(): string {
  return [
    'extends Node2D',
    'class_name BreakableCrateComponent',
    '',
    '@export var max_hp: int = 2',
    '@export var loot_table_path: String = "res://data/loot_table.json"',
    'var hp: int = 2',
    'var broken: bool = false',
    '',
    'func _ready() -> void:',
    '\thp = max_hp',
    '',
    'func take_hit(amount: int = 1) -> bool:',
    '\tif broken:',
    '\t\treturn false',
    '\thp -= maxi(1, amount)',
    '\tif hp <= 0:',
    '\t\tbroken = true',
    '\t\treturn true',
    '\treturn false',
    '',
    'func run_self_test() -> Dictionary:',
    '\thp = max_hp',
    '\tbroken = false',
    '\tvar first_break: bool = take_hit(1)',
    '\tvar second_break: bool = take_hit(1)',
    '\tvar ok: bool = (not first_break) and second_break and broken',
    '\treturn { "ok": ok, "component": "BreakableCrateComponent" }',
    '',
  ].join('\n');
}

/**
 * Generates Godot 4.3+ typed GDScript managing biome weather presets (`rain`, `spores`, `embers`)
 * and flickering ambient torch intensity.
 */
export function exportWeatherAmbienceControllerGd(): string {
  return [
    'extends Node2D',
    'class_name WeatherAmbienceController',
    '',
    '@export var active_biome_id: String = "biome-sunken-courtyard"',
    '@export var active_weather: String = "rain"',
    '@export var flicker_speed: float = 4.2',
    'var _elapsed_sec: float = 0.0',
    'var current_torch_energy: float = 1.0',
    '',
    'func set_biome(biome_id: String, weather_kind: String) -> void:',
    '\tactive_biome_id = biome_id',
    '\tactive_weather = weather_kind',
    '',
    'func _process(delta: float) -> void:',
    '\t_elapsed_sec += delta',
    '\tcurrent_torch_energy = 0.9 + 0.1 * sin(_elapsed_sec * flicker_speed)',
    '',
    'func run_self_test() -> Dictionary:',
    '\tset_biome("biome-bioluminescent-grotto", "spores")',
    '\t_process(0.16)',
    '\tvar ok: bool = active_biome_id == "biome-bioluminescent-grotto" and active_weather == "spores" and current_torch_energy > 0.0',
    '\treturn { "ok": ok, "component": "WeatherAmbienceController", "weather": active_weather }',
    '',
  ].join('\n');
}

/**
 * Emits all M90 Godot 4.3+ multi-biome campaign files (`data/loot_table.json`, `data/biomes.json`,
 * `BreakableCrateComponent.gd`, `WeatherAmbienceController.gd`, and shaded biome tiles/crate PNGs
 * paired with `.import` sidecars) with zero broken `res://` references.
 */
export function exportBiomeCampaignFiles(
  expansion: CampaignExpansion,
  artBible: Pick<ArtBible, 'lighting' | 'artMode'>,
): VirtualSyncFile[] {
  const isPixelArt = artBible.artMode === 'pixel-art';
  const files: VirtualSyncFile[] = [
    {
      relativePath: 'data/loot_table.json',
      content: exportLootTableJson(expansion.lootTable),
    },
    {
      relativePath: 'data/biomes.json',
      content: exportBiomeManifestJson(expansion),
    },
    {
      relativePath: 'scripts/components/BreakableCrateComponent.gd',
      content: exportBreakableCrateComponentGd(),
    },
    {
      relativePath: 'scripts/systems/WeatherAmbienceController.gd',
      content: exportWeatherAmbienceControllerGd(),
    },
  ];

  // Emit shaded 32x32 biome tile & breakable crate textures so Godot scenes have zero missing art
  for (let i = 0; i < expansion.biomes.length; i += 1) {
    const biome = expansion.biomes[i]!;
    const tileBuf = synthesizeRichShadedSprite({
      width: 32,
      height: 32,
      subject: 'biome-tile',
      palette: biome.paletteHex,
      lighting: artBible.lighting,
      seed: expansion.seed + i * 17,
    });
    const tileRel = `tiles/biome_${biome.slug}.png`;
    files.push({
      relativePath: tileRel,
      content: encodeRgbaToPngBytes(tileBuf.data, tileBuf.width, tileBuf.height),
    });
    files.push({
      relativePath: `${tileRel}.import`,
      content: generateGodotPngImport(`res://${tileRel}`, isPixelArt),
    });
  }

  const crateBuf = synthesizeRichShadedSprite({
    width: 32,
    height: 32,
    subject: 'breakable-crate',
    palette: expansion.biomes[0]?.paletteHex ?? ['#1A1C2C', '#4A252D', '#8C3B32', '#E5A93C'],
    lighting: artBible.lighting,
    seed: expansion.seed + 99,
  });
  const crateRel = 'entities/breakable_crate.png';
  files.push({
    relativePath: crateRel,
    content: encodeRgbaToPngBytes(crateBuf.data, crateBuf.width, crateBuf.height),
  });
  files.push({
    relativePath: `${crateRel}.import`,
    content: generateGodotPngImport(`res://${crateRel}`, isPixelArt),
  });

  return files;
}
