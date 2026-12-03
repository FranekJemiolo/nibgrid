import type { GameDesignSpec } from '../domain/gameDesignSpec';
import type { GameGenre } from '../domain/genre';
import type { HostAdapter, HostSyncFile } from '../platform/hostAdapter';
import type { PlaytestReport } from '../processing/playtestTriage';
import type { VirtualSyncFile } from './godotPrefabAssembler';
import { validateWebExportPresetCfg } from './godotWebExport';

export interface ReleasePlatformSpec {
  readonly id: 'web' | 'windows' | 'macos' | 'linux';
  readonly presetName: string;
  readonly itchChannel: 'html5' | 'windows' | 'macos' | 'linux';
  readonly buildSubdir: string;
  readonly targetFilename: (slug: string) => string;
}

export const RELEASE_PLATFORMS: readonly ReleasePlatformSpec[] = [
  {
    id: 'web',
    presetName: 'Web',
    itchChannel: 'html5',
    buildSubdir: 'web',
    targetFilename: () => 'index.html',
  },
  {
    id: 'windows',
    presetName: 'Windows Desktop',
    itchChannel: 'windows',
    buildSubdir: 'windows',
    targetFilename: (slug) => `${slug}.exe`,
  },
  {
    id: 'macos',
    presetName: 'macOS',
    itchChannel: 'macos',
    buildSubdir: 'macos',
    targetFilename: (slug) => `${slug}.zip`,
  },
  {
    id: 'linux',
    presetName: 'Linux/X11',
    itchChannel: 'linux',
    buildSubdir: 'linux',
    targetFilename: (slug) => `${slug}.x86_64`,
  },
] as const;

export interface FourPlatformPresetsReport {
  readonly ok: boolean;
  readonly platformsPresent: readonly ReleasePlatformSpec['id'][];
  readonly missingPresets: readonly string[];
  readonly errors: readonly string[];
}

/**
 * Verifies that `export_presets.cfg` contains all 4 release platforms (`Web` single-threaded
 * no-COEP, `Windows Desktop`, `macOS`, `Linux/X11`).
 */
export function validateFourPlatformExportPresets(cfgText: string): FourPlatformPresetsReport {
  const errors: string[] = [];
  const webCheck = validateWebExportPresetCfg(cfgText);
  if (!webCheck.ok) {
    errors.push(...webCheck.errors);
  }

  const platformsPresent: ReleasePlatformSpec['id'][] = [];
  const missingPresets: string[] = [];
  for (const spec of RELEASE_PLATFORMS) {
    const escapedPreset = spec.presetName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`name\\s*=\\s*"${escapedPreset}"`);
    if (re.test(cfgText)) {
      platformsPresent.push(spec.id);
    } else {
      missingPresets.push(spec.presetName);
      errors.push(`Missing export preset "${spec.presetName}".`);
    }
  }

  return {
    ok: errors.length === 0 && platformsPresent.length === 4,
    platformsPresent,
    missingPresets,
    errors,
  };
}

/**
 * Validates and normalizes an itch.io project target of the form `user/game`.
 */
export function parseItchTarget(raw: string): { readonly user: string; readonly game: string } {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('?') || trimmed.includes('#') || /\s/.test(trimmed)) {
    throw new Error('itch.io target must follow "<username>/<game-slug>" without whitespace.');
  }
  const parts = trimmed.split('/').filter(Boolean);
  if (parts.length !== 2) {
    throw new Error('itch.io target must follow "<username>/<game-slug>".');
  }
  const [user, game] = parts as [string, string];
  if (!/^[a-z0-9._-]+$/i.test(user) || !/^[a-z0-9._-]+$/i.test(game)) {
    throw new Error(
      'itch.io username and game slug may only contain letters, numbers, ., _, and -.',
    );
  }
  return { user, game };
}

/**
 * Constructs an argv array for itch.io `butler push`, placing flags before positional
 * arguments and keeping credentials strictly in `BUTLER_API_KEY` env rather than argv.
 */
export function buildButlerPushCommand(opts: {
  readonly buildDir: string;
  readonly itchTarget: string;
  readonly channel: ReleasePlatformSpec['itchChannel'];
  readonly dryRun?: boolean;
  readonly userVersion?: string;
  readonly address?: string;
  readonly butlerBin?: string;
}): readonly string[] {
  const bin = opts.butlerBin?.trim() || 'butler';
  const buildDir = opts.buildDir.trim();
  if (!buildDir) {
    throw new Error('Butler build directory path is required.');
  }
  const parsed = parseItchTarget(opts.itchTarget);
  const args: string[] = [bin];
  if (opts.address?.trim()) {
    args.push('--address', opts.address.trim());
  }
  args.push('push');
  if (opts.dryRun !== false) {
    args.push('--dry-run');
  }
  if (opts.userVersion?.trim()) {
    args.push('--userversion', opts.userVersion.trim());
  }
  args.push(buildDir, `${parsed.user}/${parsed.game}:${opts.channel}`);
  return args;
}

/**
 * Auto-generates a release `CHANGELOG.md` from project GDD, entities/rooms summary,
 * and headless Godot `4.3` playtest verification telemetry.
 */
export function generateReleaseChangelogMarkdown(opts: {
  readonly projectName: string;
  readonly releaseVersion: string;
  readonly template: GameGenre;
  readonly gameDesignSpec?: GameDesignSpec | null;
  readonly roomsCount?: number;
  readonly entitiesCount?: number;
  readonly playtestReport?: PlaytestReport | null;
  readonly releasedAtIso?: string;
}): string {
  const title = opts.gameDesignSpec?.title || opts.projectName || 'Nibgrid Game';
  const version = opts.releaseVersion.trim() || '0.1.0';
  const dateStr = (opts.releasedAtIso ?? new Date().toISOString()).slice(0, 10);

  const abilities = opts.gameDesignSpec?.abilities.filter((a) => a.enabled) ?? [];
  const bosses = opts.gameDesignSpec?.bossEncounters ?? [];
  const uniqueAudio = Array.from(new Set(opts.playtestReport?.audio_events ?? []));
  const musicOrder = opts.playtestReport?.music_transitions ?? [];

  const lines: string[] = [
    `# Release v${version} — ${title}`,
    '',
    `- **Released:** ${dateStr}`,
    `- **Genre Template:** \`${opts.template}\``,
    `- **Engine Target:** Godot 4.3-stable (Web, Windows, macOS, Linux)`,
  ];

  if (opts.gameDesignSpec?.pitch) {
    lines.push(`- **Pitch:** ${opts.gameDesignSpec.pitch}`);
  }

  lines.push('', '## Included Build Artifacts', '');
  for (const plat of RELEASE_PLATFORMS) {
    lines.push(`- **${plat.presetName}** (itch.io channel: \`${plat.itchChannel}\`)`);
  }
  lines.push(
    '- **Storefront Kit** (`steam_header_capsule_920x430.png`, `steam_small_capsule_462x174.png`, `itch_cover_630x500.png`, `STOREFRONT_METADATA.json`)',
  );

  lines.push('', '## Gameplay & Content Summary', '');
  lines.push(`- **Rooms:** ${opts.roomsCount ?? opts.playtestReport?.rooms_total ?? 0}`);
  if (opts.entitiesCount !== undefined) {
    lines.push(`- **Entities:** ${opts.entitiesCount}`);
  }
  if (abilities.length > 0) {
    lines.push(`- **Enabled Abilities:** ${abilities.map((a) => a.name).join(', ')}`);
  }
  if (bosses.length > 0) {
    lines.push(
      `- **Boss Encounters:** ${bosses.map((b) => `${b.displayName} (${b.phases.length} phases)`).join(', ')}`,
    );
  }

  if (opts.playtestReport) {
    lines.push('', '## Automated Headless Playtest Verification', '');
    lines.push(
      `- **Status:** ${opts.playtestReport.ok ? 'PASSED (`ok: true`)' : 'NEEDS ATTENTION'}`,
    );
    lines.push(
      `- **Rooms Completed:** ${opts.playtestReport.rooms_completed ?? opts.playtestReport.roomsChecked}/${opts.playtestReport.rooms_total ?? opts.playtestReport.roomsChecked}`,
    );
    if (uniqueAudio.length > 0) {
      lines.push(`- **EventBus SFX Fired:** ${uniqueAudio.map((s) => `\`${s}\``).join(', ')}`);
    }
    if (musicOrder.length > 0) {
      lines.push(`- **MusicManager Transitions:** ${musicOrder.join(' -> ')}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

export interface LocalDesktopReleaseResult {
  readonly ok: boolean;
  readonly mode: 'desktop-launched' | 'browser-fallback';
  readonly writtenCount: number;
  readonly message: string;
}

/**
 * Syncs the compiled GameKit to the desktop host workspace and launches local Godot
 * when running inside the Electron/VS Code host (`supportsLocalProcessLaunch: true`).
 */
export async function runLocalDesktopRelease(
  host: HostAdapter,
  opts: {
    readonly projectId: string;
    readonly files: readonly VirtualSyncFile[];
    readonly scenePath?: string;
  },
): Promise<LocalDesktopReleaseResult> {
  if (!host.capabilities.supportsLocalProcessLaunch) {
    return {
      ok: false,
      mode: 'browser-fallback',
      writtenCount: 0,
      message:
        'Local Godot binary launch requires the standalone desktop workbench or VS Code extension; use GitHub Actions workflow dispatch from the browser PWA.',
    };
  }

  const hostFiles: HostSyncFile[] = opts.files.map((f) => ({
    relativePath: f.relativePath,
    data: f.content,
  }));
  const syncRes = await host.sync.syncResFiles(opts.projectId, hostFiles);
  if (!syncRes.ok) {
    return {
      ok: false,
      mode: 'desktop-launched',
      writtenCount: syncRes.writtenCount,
      message: syncRes.message || 'Failed syncing project files to local host before release.',
    };
  }

  const launchRes = await host.sync.launchGodot({
    workspacePath: syncRes.targetLabel,
    scenePath: opts.scenePath ?? 'res://main.tscn',
  });
  return {
    ok: launchRes.launched,
    mode: 'desktop-launched',
    writtenCount: syncRes.writtenCount,
    message:
      launchRes.message ||
      (launchRes.launched
        ? `Synced ${syncRes.writtenCount} files and launched local Godot (${syncRes.targetLabel}).`
        : 'Local Godot binary was not found in PATH.'),
  };
}
