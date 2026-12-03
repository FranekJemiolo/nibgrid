#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const scriptRel = process.argv[2]?.trim();
if (!scriptRel) {
  console.error('Usage: node scripts/run-ts-script.mjs <script.ts> [...args]');
  process.exit(1);
}

const tmpOut = resolve(process.cwd(), `.nibgrid-ts-runner-${process.pid}.mjs`);
try {
  await build({
    entryPoints: [resolve(process.cwd(), scriptRel)],
    outfile: tmpOut,
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
  });
  execFileSync(process.execPath, [tmpOut, ...process.argv.slice(3)], { stdio: 'inherit' });
} catch (err) {
  const status =
    err && typeof err === 'object' && 'status' in err && typeof err.status === 'number'
      ? err.status
      : 1;
  process.exitCode = status;
} finally {
  try {
    unlinkSync(tmpOut);
  } catch {
    // ignore cleanup errors
  }
}
