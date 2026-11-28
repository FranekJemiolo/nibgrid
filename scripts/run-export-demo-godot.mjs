#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const tmpOut = resolve(process.cwd(), `.nibgrid-export-demo-${process.pid}.mjs`);
try {
  await build({
    entryPoints: [resolve(process.cwd(), 'scripts/export-demo-godot.ts')],
    outfile: tmpOut,
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
  });
  execFileSync(process.execPath, [tmpOut, ...process.argv.slice(2)], { stdio: 'inherit' });
} finally {
  try {
    unlinkSync(tmpOut);
  } catch {
    // ignore cleanup errors
  }
}
