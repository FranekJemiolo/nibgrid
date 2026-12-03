import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { zipSync } from 'fflate';
import { draftGameDesignSpec } from '../src/domain/gameDesignSpec.ts';
import { GenreSchema, type GameGenre } from '../src/domain/genre.ts';
import { createDefaultArtBible } from '../src/domain/schemas.ts';
import {
  RELEASE_PLATFORMS,
  generateReleaseChangelogMarkdown,
  validateFourPlatformExportPresets,
} from '../src/export/releasePipeline.ts';
import { generateStorefrontKitFiles } from '../src/export/storefrontKitExporter.ts';
import { PlaytestReportSchema, type PlaytestReport } from '../src/processing/playtestTriage.ts';

function sha256File(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function zipDirectory(dirPath: string): Uint8Array {
  const entries: Record<string, Uint8Array> = {};
  const walk = (curr: string) => {
    for (const entry of readdirSync(curr, { withFileTypes: true })) {
      const full = join(curr, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        const rel = relative(dirPath, full).replace(/\\/g, '/');
        entries[rel] = new Uint8Array(readFileSync(full));
      }
    }
  };
  walk(dirPath);
  return zipSync(entries, { level: 6 });
}

function main() {
  const godotBinArg = process.argv[2]?.trim();
  const projectDirArg = process.argv[3]?.trim();
  const outDirArg = process.argv[4]?.trim();
  const labelArg =
    process.argv[5]
      ?.trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'crimson-whisker';
  const versionArg = process.argv[6]?.trim() || '0.1.0';
  const templateRaw = process.argv[7]?.trim();
  const template: GameGenre = templateRaw ? GenreSchema.parse(templateRaw) : 'side-platformer';

  if (!godotBinArg || !projectDirArg || !outDirArg) {
    console.error(
      'Usage: node --experimental-strip-types scripts/build-release-bundle.ts <godotBin> <projectDir> <outDir> [label] [version] [template]',
    );
    process.exit(1);
  }

  const godotBin = resolve(godotBinArg);
  const projectDir = resolve(projectDirArg);
  const outDir = resolve(outDirArg);
  mkdirSync(outDir, { recursive: true });

  const presetsPath = join(projectDir, 'export_presets.cfg');
  if (!existsSync(presetsPath)) {
    throw new Error(`Missing export_presets.cfg at ${presetsPath}`);
  }
  const presetsReport = validateFourPlatformExportPresets(readFileSync(presetsPath, 'utf8'));
  if (!presetsReport.ok) {
    throw new Error(`Invalid 4-platform export_presets.cfg: ${presetsReport.errors.join('; ')}`);
  }

  const reportPath = join(projectDir, 'playtest_report.json');
  if (!existsSync(reportPath)) {
    throw new Error(`Missing playtest_report.json at ${reportPath}; run run_bot.gd first.`);
  }
  const playtestReport: PlaytestReport = PlaytestReportSchema.parse(
    JSON.parse(readFileSync(reportPath, 'utf8')) as unknown,
  );
  if (!playtestReport.ok) {
    throw new Error('Refusing release bundle because playtest_report.json has ok: false.');
  }
  copyFileSync(reportPath, join(outDir, 'playtest_report.json'));

  const platformArtifacts: Array<{
    readonly id: string;
    readonly presetName: string;
    readonly itchChannel: string;
    readonly rawDir: string;
    readonly archivePath: string;
    readonly bytes: number;
    readonly sha256: string;
  }> = [];

  for (const plat of RELEASE_PLATFORMS) {
    const rawPlatDir = join(outDir, 'raw', plat.id);
    mkdirSync(rawPlatDir, { recursive: true });
    const targetFile = join(rawPlatDir, plat.targetFilename(labelArg));

    console.log(`[release-bundle] Exporting ${plat.presetName} -> ${targetFile}`);
    const exportRes = spawnSync(
      godotBin,
      ['--headless', '--path', projectDir, '--export-release', plat.presetName, targetFile],
      {
        stdio: 'inherit',
        encoding: 'utf8',
        timeout: 240_000,
      },
    );

    if (exportRes.status !== 0) {
      throw new Error(
        `Godot export failed for preset "${plat.presetName}" (exit ${String(exportRes.status)}).`,
      );
    }
    if (!existsSync(targetFile) || statSync(targetFile).size <= 0) {
      throw new Error(
        `Exported target file missing or empty for "${plat.presetName}": ${targetFile}`,
      );
    }

    const archivePath = join(outDir, `${labelArg}-${plat.id}.zip`);
    if (plat.id === 'macos') {
      copyFileSync(targetFile, archivePath);
    } else {
      const zipBytes = zipDirectory(rawPlatDir);
      writeFileSync(archivePath, zipBytes);
    }

    const archiveBytes = new Uint8Array(readFileSync(archivePath));
    if (archiveBytes.byteLength <= 0) {
      throw new Error(`Packaged archive empty for ${plat.id}: ${archivePath}`);
    }

    platformArtifacts.push({
      id: plat.id,
      presetName: plat.presetName,
      itchChannel: plat.itchChannel,
      rawDir: rawPlatDir,
      archivePath,
      bytes: archiveBytes.byteLength,
      sha256: sha256File(archiveBytes),
    });
  }

  // Generate Storefront Kit
  const spec = draftGameDesignSpec({
    projectId: labelArg,
    title: labelArg
      .split('-')
      .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
      .join(' '),
    prompt: '16-bit sci-fi action platformer with modular abilities and boss encounter',
    genre: template,
  });
  const artBible = createDefaultArtBible();
  const storefrontDir = join(outDir, 'storefront-kit');
  mkdirSync(storefrontDir, { recursive: true });
  const storefrontFiles = generateStorefrontKitFiles({
    projectName: spec.title,
    artBible,
    gameDesignSpec: spec,
  });
  const storefrontZipMap: Record<string, Uint8Array> = {};
  for (const sf of storefrontFiles) {
    writeFileSync(join(storefrontDir, sf.relativePath), sf.bytes);
    storefrontZipMap[sf.relativePath] = sf.bytes;
  }
  const storefrontZipPath = join(outDir, `${labelArg}-storefront-kit.zip`);
  writeFileSync(storefrontZipPath, zipSync(storefrontZipMap, { level: 6 }));

  // Generate Changelog
  const changelogMd = generateReleaseChangelogMarkdown({
    projectName: spec.title,
    releaseVersion: versionArg,
    template,
    gameDesignSpec: spec,
    roomsCount: playtestReport.rooms_total ?? playtestReport.roomsChecked,
    entitiesCount: playtestReport.entitiesChecked,
    playtestReport,
  });
  const changelogPath = join(outDir, 'CHANGELOG.md');
  writeFileSync(changelogPath, changelogMd, 'utf8');

  const manifest = {
    ok: true,
    projectLabel: labelArg,
    releaseVersion: versionArg,
    template,
    generatedAt: new Date().toISOString(),
    platformCount: platformArtifacts.length,
    platforms: platformArtifacts,
    storefrontKitZip: storefrontZipPath,
    changelogPath,
    playtestReportOk: playtestReport.ok,
  };
  writeFileSync(join(outDir, 'release_manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(JSON.stringify(manifest, null, 2));
}

main();
