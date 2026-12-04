#!/usr/bin/env node
// One-shot setup/doctor for the demo-capture toolchain (scripts/capture-demo-video.mjs).
// Usage: npm run setup:demo            (check + install what is safe to install)
//        npm run setup:demo -- --check (check only, never installs)
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { platform } from 'node:process';

const checkOnly = process.argv.includes('--check');
const results = [];

function has(cmd, args = ['--version']) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  return r.status === 0 ? (r.stdout || r.stderr).split('\n')[0].trim() : null;
}

function record(name, ok, detail, required = true) {
  results.push({ name, ok, detail, required });
  console.log(`${ok ? '✔' : required ? '✖' : '•'} ${name}: ${detail}`);
}

function installFfmpeg() {
  const plans = {
    darwin: [['brew', ['install', 'ffmpeg']]],
    linux: [
      ['apt-get', ['install', '-y', 'ffmpeg']],
      ['dnf', ['install', '-y', 'ffmpeg']],
    ],
    win32: [
      ['winget', ['install', '--id', 'Gyan.FFmpeg', '-e']],
      ['choco', ['install', 'ffmpeg', '-y']],
    ],
  }[platform];
  for (const [cmd, args] of plans ?? []) {
    if (!has(cmd, ['--version'])) continue;
    const full = platform === 'linux' && process.getuid?.() !== 0 ? ['sudo', [cmd, ...args]] : [cmd, args];
    console.log(`→ ${full[0]} ${full[1].join(' ')}`);
    const r = spawnSync(full[0], full[1], { stdio: 'inherit' });
    if (r.status === 0) return true;
  }
  return false;
}

// Node
const major = Number(process.versions.node.split('.')[0]);
record('node', major >= 20, `v${process.versions.node} (need >= 20)`);

// Python (nibgrid_bridge.py)
const py = has('python3');
record('python3', Boolean(py), py ?? 'not found — install Python 3.9+ (needed for nibgrid_bridge.py)');

// Playwright Chromium
let chromiumOk = false;
try {
  const { chromium } = await import('playwright');
  chromiumOk = existsSync(chromium.executablePath());
} catch {
  chromiumOk = false;
}
if (!chromiumOk && !checkOnly) {
  console.log('→ npx playwright install chromium');
  chromiumOk = spawnSync('npx', ['playwright', 'install', 'chromium'], { stdio: 'inherit' }).status === 0;
}
record('playwright chromium', chromiumOk, chromiumOk ? 'installed' : 'run: npx playwright install chromium');

// ffmpeg — the Playwright-bundled build cannot decode PNG, so a full ffmpeg is recommended.
let ff = has('ffmpeg', ['-version']);
if (!ff && !checkOnly) {
  console.log('ffmpeg not found; attempting install via system package manager…');
  if (installFfmpeg()) ff = has('ffmpeg', ['-version']);
}
record(
  'ffmpeg',
  Boolean(ff),
  ff ??
    (platform === 'darwin'
      ? 'not found — brew install ffmpeg (macOS falls back to sips+MJPEG without it)'
      : 'not found — install ffmpeg and put it on PATH'),
  platform !== 'darwin',
);

// swift (macOS-only MP4/GIF encoder)
if (platform === 'darwin') {
  const sw = has('swift', ['--version']);
  record('swift', Boolean(sw), sw ?? 'not found — xcode-select --install (needed for MP4/GIF encode)');
} else {
  record('swift', false, 'macOS only; MP4/GIF encode in capture-demo-video.mjs is currently macOS-only', false);
}

const failed = results.filter((r) => r.required && !r.ok);
console.log(failed.length ? `\n${failed.length} required tool(s) missing.` : '\nDemo toolchain ready: npm run capture:demo');
process.exit(failed.length ? 1 : 0);
