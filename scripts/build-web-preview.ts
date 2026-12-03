import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  buildGodotWebExportCommand,
  validateWebExportPresetCfg,
} from '../src/export/godotWebExport.ts';

function main() {
  const godotBinArg = process.argv[2]?.trim();
  const projectDirArg = process.argv[3]?.trim();
  const outDirArg = process.argv[4]?.trim();

  if (!godotBinArg || !projectDirArg || !outDirArg) {
    console.error(
      'Usage: node --experimental-strip-types scripts/build-web-preview.ts <godotBin> <projectDir> <outDir>',
    );
    process.exit(1);
  }

  const godotBin = resolve(godotBinArg);
  const projectDir = resolve(projectDirArg);
  const outDir = resolve(outDirArg);
  const presetsPath = join(projectDir, 'export_presets.cfg');

  if (!existsSync(presetsPath)) {
    throw new Error(`Missing export_presets.cfg at ${presetsPath}`);
  }

  const cfgText = readFileSync(presetsPath, 'utf8');
  const validation = validateWebExportPresetCfg(cfgText);
  if (!validation.ok) {
    throw new Error(`Invalid single-threaded Web preset: ${validation.errors.join('; ')}`);
  }

  mkdirSync(outDir, { recursive: true });
  const outputHtml = join(outDir, 'index.html');
  const cmd = buildGodotWebExportCommand({
    godotBin,
    projectDir,
    outputHtmlPath: outputHtml,
    presetName: 'Web',
  });

  const [bin, ...args] = cmd;
  console.log(`[web-preview] Exporting single-threaded Web build: ${cmd.join(' ')}`);
  const res = spawnSync(bin!, args, {
    stdio: 'inherit',
    encoding: 'utf8',
    timeout: 180_000,
  });

  if (res.status !== 0) {
    throw new Error(`Godot Web export exited with status ${String(res.status)}`);
  }

  const expectedArtifacts = ['index.html', 'index.js', 'index.wasm', 'index.pck'];
  const fileSizes: Record<string, number> = {};
  for (const name of expectedArtifacts) {
    const filePath = join(outDir, name);
    if (!existsSync(filePath)) {
      throw new Error(`Missing exported Web artifact: ${filePath}`);
    }
    const size = statSync(filePath).size;
    if (size <= 0) {
      throw new Error(`Exported Web artifact is empty: ${filePath}`);
    }
    fileSizes[name] = size;
  }

  const indexHtml = readFileSync(outputHtml, 'utf8');
  if (
    indexHtml.includes('coi-serviceworker') ||
    indexHtml.includes('Cross-Origin-Embedder-Policy')
  ) {
    throw new Error('Exported Web index.html unexpectedly references COEP / coi-serviceworker.');
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        outDir,
        threadsDisabled: validation.threadsDisabled,
        coepDisabled: validation.coepDisabled,
        fileSizes,
      },
      null,
      2,
    ),
  );
}

main();
