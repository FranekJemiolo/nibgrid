import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { sha256Bytes } from '../src/processing/hash';
import { PackCatalogSchema, type PackEntry } from '../src/share/packFeedClient';
import {
  buildPresetPackShareHash,
  buildPresetPackZipBytes,
  STYLE_PRESET_PACKS,
} from '../src/share/presetPackLibrary';

async function main(): Promise<void> {
  const packsDir = resolve(process.cwd(), 'public/packs');
  const catalogPath = join(packsDir, 'starter-catalog.json');
  const existingCatalog = PackCatalogSchema.parse(JSON.parse(await readFile(catalogPath, 'utf8')));

  const existingNonPresets = existingCatalog.packs.filter(
    (entry) => !STYLE_PRESET_PACKS.some((p) => p.id === entry.id),
  );

  const presetEntries: PackEntry[] = [];
  for (const preset of STYLE_PRESET_PACKS) {
    const zipBytes = await buildPresetPackZipBytes(preset);
    const sha256 = await sha256Bytes(zipBytes);
    const zipFileName = `${preset.id}.nibgrid-pack.zip`;
    await writeFile(join(packsDir, zipFileName), zipBytes);

    presetEntries.push({
      id: preset.id,
      title: preset.title,
      version: preset.version,
      genre: preset.genre,
      author: preset.author,
      license: preset.license,
      description: preset.description,
      tags: [...preset.tags],
      assetCount: 2,
      zipUrl: `./${zipFileName}`,
      sha256,
      shareHash: buildPresetPackShareHash(preset),
    });
  }

  const nextCatalog = PackCatalogSchema.parse({
    feedTitle: existingCatalog.feedTitle,
    description:
      'Static CC0 starter assets and 5 versioned genre/art-style preset packs ready for 1-click import or #share= links.',
    packs: [...existingNonPresets, ...presetEntries],
  });

  await writeFile(catalogPath, `${JSON.stringify(nextCatalog, null, 2)}\n`, 'utf8');
  console.log(
    JSON.stringify({
      ok: true,
      totalPacks: nextCatalog.packs.length,
      presetPackIds: presetEntries.map((p) => p.id),
    }),
  );
}

void main();
