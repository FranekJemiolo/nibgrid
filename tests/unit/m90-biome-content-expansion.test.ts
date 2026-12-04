import { describe, expect, it } from 'vitest';
import {
  CampaignExpansionSchema,
  generateMultiBiomeCampaign,
  LootTableSchema,
} from '../../src/domain/biomeExpansion';
import { exportBiomeCampaignFiles } from '../../src/export/godotBiomeContentExporter';
import {
  synthesizeRichShadedSprite,
  type RichPixelSubjectKind,
} from '../../src/processing/richPixelArt';
import { evaluateSpriteStyleHealth } from '../../src/processing/styleHealth';
import { auditWorldReachability } from '../../src/world/worldGraphCore';

describe('M90 Multi-Biome Campaign Expansion & Rich Shaded Procedural Art', () => {
  it('synthesizes multi-ramp directional shaded pixel art with 100% palette lock and >= 85 Style Health score', () => {
    const palette = ['#141020', '#2B2240', '#5A4E7C', '#9E90C2', '#D95763', '#FFCD75', '#F4F4F4'];
    const subjects: readonly RichPixelSubjectKind[] = [
      'hero',
      'enemy',
      'boss',
      'prop',
      'breakable-crate',
      'biome-tile',
    ];

    for (const subject of subjects) {
      const buf = synthesizeRichShadedSprite({
        width: 48,
        height: 48,
        subject,
        palette,
        lighting: 'top-left',
        seed: 90,
      });

      const report = evaluateSpriteStyleHealth({
        spriteId: `rich-${subject}`,
        name: `Rich ${subject}`,
        buffer: buf,
        paletteHex: palette,
        artMode: 'pixel-art',
        expectedLighting: 'top-left',
      });

      expect(report.palette.complianceRatio).toBe(1);
      expect(report.palette.severity).toBe('pass');
      expect(report.pixelGrid.severity, `${subject}: ${JSON.stringify(report.pixelGrid)}`).not.toBe(
        'fail',
      );
      expect(report.lighting.alignmentDot).toBeGreaterThan(0.1);
      expect(
        report.score,
        `${subject} -> outline=${report.outline.severity}(${report.outline.detail}) light=${report.lighting.severity}(${report.lighting.alignmentDot}) grid=${report.pixelGrid.severity}`,
      ).toBeGreaterThanOrEqual(85);
    }

    // Lighting vector flips cleanly for top-right
    const rightHero = synthesizeRichShadedSprite({
      width: 48,
      height: 48,
      subject: 'hero',
      palette,
      lighting: 'top-right',
      seed: 91,
    });
    const rightReport = evaluateSpriteStyleHealth({
      spriteId: 'rich-hero-right',
      name: 'Right-Lit Hero',
      buffer: rightHero,
      paletteHex: palette,
      artMode: 'pixel-art',
      expectedLighting: 'top-right',
    });
    expect(rightReport.lighting.alignmentDot).toBeGreaterThan(0.1);
    expect(rightReport.score).toBeGreaterThanOrEqual(85);
  });

  it('generates a reachable 3-biome, 6-room campaign with weather, breakable crates, and weighted loot_table.json', () => {
    const bundle = generateMultiBiomeCampaign({
      projectId: 'proj-m90',
      title: 'Flooded Citadel Expansion',
      seed: 90,
    });

    const parsedExpansion = CampaignExpansionSchema.parse(bundle.expansion);
    expect(parsedExpansion.biomes).toHaveLength(3);
    expect(parsedExpansion.biomes.map((b) => b.weather)).toEqual(['rain', 'spores', 'embers']);
    expect(parsedExpansion.rooms).toHaveLength(6);
    expect(bundle.rooms).toHaveLength(6);

    const parsedLoot = LootTableSchema.parse(parsedExpansion.lootTable);
    const sources = new Set(parsedLoot.entries.map((e) => e.dropSource));
    expect(sources.has('crate')).toBe(true);
    expect(sources.has('enemy')).toBe(true);
    expect(sources.has('boss')).toBe(true);

    const audit = auditWorldReachability(bundle.worldGraph);
    expect(audit.ok).toBe(true);
    expect(audit.reachableRoomIds).toHaveLength(6);
    expect(audit.unreachableRoomIds).toEqual([]);
    expect(audit.softlockTrapRoomIds).toEqual([]);
  });

  it('exports valid Godot 4.3+ campaign scripts, JSON manifests, and PNG + .import assets', () => {
    const bundle = generateMultiBiomeCampaign({ projectId: 'proj-m90-export', seed: 90 });
    const files = exportBiomeCampaignFiles(bundle.expansion, {
      lighting: 'top-left',
      artMode: 'pixel-art',
    });
    const byPath = new Map(files.map((f) => [f.relativePath, f]));

    expect(byPath.has('data/loot_table.json')).toBe(true);
    expect(byPath.has('data/biomes.json')).toBe(true);
    expect(byPath.has('scripts/components/BreakableCrateComponent.gd')).toBe(true);
    expect(byPath.has('scripts/systems/WeatherAmbienceController.gd')).toBe(true);
    expect(byPath.has('entities/breakable_crate.png')).toBe(true);
    expect(byPath.has('entities/breakable_crate.png.import')).toBe(true);

    for (const biome of bundle.expansion.biomes) {
      expect(byPath.has(`tiles/biome_${biome.slug}.png`)).toBe(true);
      expect(byPath.has(`tiles/biome_${biome.slug}.png.import`)).toBe(true);
    }

    for (const gdPath of [
      'scripts/components/BreakableCrateComponent.gd',
      'scripts/systems/WeatherAmbienceController.gd',
    ]) {
      const code = String(byPath.get(gdPath)!.content);
      expect(code).toContain('@export var');
      expect(code).toContain('func run_self_test() -> Dictionary:');
      expect(code).not.toMatch(/^\s*export var /m);
      expect(code).not.toContain('yield(');
    }
  });
});
