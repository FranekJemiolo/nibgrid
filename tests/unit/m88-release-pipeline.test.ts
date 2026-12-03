import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { draftGameDesignSpec } from '../../src/domain/gameDesignSpec';
import { exportGodotExportPresetsCfg } from '../../src/export/godotGameKitExporter';
import {
  RELEASE_PLATFORMS,
  buildButlerPushCommand,
  generateReleaseChangelogMarkdown,
  parseItchTarget,
  runLocalDesktopRelease,
  validateFourPlatformExportPresets,
} from '../../src/export/releasePipeline';
import { createBrowserHostAdapter } from '../../src/platform/browserHostAdapter';
import type { HostAdapter } from '../../src/platform/hostAdapter';
import { PlaytestReportSchema } from '../../src/processing/playtestTriage';
import {
  GITHUB_RELEASE_VAULT_ID,
  createGitHubReleaseVaultProviderConfig,
  dispatchGitHubReleaseWorkflow,
  sanitizeReleaseLog,
} from '../../src/providers/githubReleaseTransport';

describe('M88: One-Click Release Pipeline & itch.io', () => {
  it('validates 4-platform export_presets.cfg (Web no-COEP, Windows Desktop, macOS, Linux/X11)', () => {
    const cfg = exportGodotExportPresetsCfg({ projectName: 'Frog Knight' });
    const report = validateFourPlatformExportPresets(cfg);
    expect(report.ok).toBe(true);
    expect(report.platformsPresent).toEqual(['web', 'windows', 'macos', 'linux']);
    expect(report.missingPresets).toEqual([]);
    expect(cfg).toContain('variant/thread_support=false');
    expect(cfg).toContain('codesign/codesign=0');
    expect(cfg).toContain('platform="Linux"');
    expect(RELEASE_PLATFORMS.map((p) => p.itchChannel)).toEqual([
      'html5',
      'windows',
      'macos',
      'linux',
    ]);

    const brokenCfg = cfg.replace('name="macOS"', 'name="RemovedMac"');
    const brokenReport = validateFourPlatformExportPresets(brokenCfg);
    expect(brokenReport.ok).toBe(false);
    expect(brokenReport.missingPresets).toContain('macOS');
  });

  it('auto-generates release CHANGELOG.md and validates butler push --dry-run commands', () => {
    const spec = draftGameDesignSpec({
      projectId: 'p-m88',
      title: 'Frog Knight',
      prompt: '16-bit metroidvania frog knight vs giant crab king',
      genre: 'metroidvania',
    });
    const report = PlaytestReportSchema.parse({
      ok: true,
      roomsChecked: 3,
      rooms_total: 3,
      rooms_completed: 3,
      entitiesChecked: 4,
      audio_events: ['jump', 'hit', 'pickup', 'boss_phase'],
      music_transitions: ['explore', 'combat', 'boss'],
    });

    const changelog = generateReleaseChangelogMarkdown({
      projectName: 'Frog Knight',
      releaseVersion: '1.2.3',
      template: 'metroidvania',
      gameDesignSpec: spec,
      roomsCount: 3,
      entitiesCount: 4,
      playtestReport: report,
      releasedAtIso: '2026-12-03T12:00:00Z',
    });
    expect(changelog).toContain('# Release v1.2.3 — Frog Knight');
    expect(changelog).toContain('`metroidvania`');
    expect(changelog).toContain('Windows Desktop');
    expect(changelog).toContain('macOS');
    expect(changelog).toContain('Linux/X11');
    expect(changelog).toContain('PASSED (`ok: true`)');
    expect(changelog).toContain('explore -> combat -> boss');
    expect(changelog).toContain('`jump`, `hit`, `pickup`, `boss_phase`');

    expect(parseItchTarget('nibgrid-ci/frog-knight')).toEqual({
      user: 'nibgrid-ci',
      game: 'frog-knight',
    });
    expect(() => parseItchTarget('invalid target?key=secret')).toThrow();

    const cmd = buildButlerPushCommand({
      buildDir: '/tmp/release/web',
      itchTarget: 'nibgrid-ci/frog-knight',
      channel: 'html5',
      dryRun: true,
      userVersion: '1.2.3',
    });
    expect(cmd).toEqual([
      'butler',
      'push',
      '--dry-run',
      '--userversion',
      '1.2.3',
      '/tmp/release/web',
      'nibgrid-ci/frog-knight:html5',
    ]);
  });

  it('dispatches export-game.yml with Bearer auth header and redacts GitHub tokens from all errors & logs', async () => {
    const secretPat = 'ghp_m88_super_secret_release_token_999';
    const vaultCfg = createGitHubReleaseVaultProviderConfig(secretPat);
    expect(vaultCfg.id).toBe(GITHUB_RELEASE_VAULT_ID);
    expect(vaultCfg.apiKey).toBe(secretPat);
    expect(vaultCfg.enabled).toBe(false);

    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const result = await dispatchGitHubReleaseWorkflow({
        owner: 'FranekJemiolo',
        repo: 'nibgrid',
        ref: 'main',
        projectLabel: 'frog-knight',
        template: 'metroidvania',
        releaseVersion: '1.0.0',
        itchTarget: 'nibgrid-ci/frog-knight',
        itchDryRun: true,
        token: secretPat,
      });

      expect(result.ok).toBe(true);
      expect(result.statusCode).toBe(204);
      expect(result.inputs).toEqual({
        project_label: 'frog-knight',
        template: 'metroidvania',
        release_version: '1.0.0',
        itch_target: 'nibgrid-ci/frog-knight',
        itch_dry_run: 'true',
      });

      const [calledUrl, calledInit] = fetchMock.mock.calls[0]!;
      expect(String(calledUrl)).toBe(
        'https://api.github.com/repos/FranekJemiolo/nibgrid/actions/workflows/export-game.yml/dispatches',
      );
      expect(String(calledUrl)).not.toContain(secretPat);
      expect(String(calledUrl)).not.toContain('token=');
      const headers = calledInit?.headers as Record<string, string>;
      expect(headers.Authorization).toBe(`Bearer ${secretPat}`);

      // Error redaction check when server echoes token back
      fetchMock.mockResolvedValueOnce(
        new Response(`Bad credentials for ${secretPat}`, { status: 401 }),
      );
      await expect(
        dispatchGitHubReleaseWorkflow({
          owner: 'FranekJemiolo',
          repo: 'nibgrid',
          projectLabel: 'frog-knight',
          template: 'side-platformer',
          releaseVersion: '1.0.0',
          token: secretPat,
        }),
      ).rejects.toThrow(/\[REDACTED_KEY\]/);

      try {
        fetchMock.mockResolvedValueOnce(
          new Response(`Rejected token=${secretPat}`, { status: 403 }),
        );
        await dispatchGitHubReleaseWorkflow({
          owner: 'FranekJemiolo',
          repo: 'nibgrid',
          projectLabel: 'frog-knight',
          template: 'side-platformer',
          releaseVersion: '1.0.0',
          token: secretPat,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        expect(msg).not.toContain(secretPat);
        expect(msg).toContain('[REDACTED_KEY]');
      }

      expect(sanitizeReleaseLog(`Log with ${secretPat}`, [secretPat])).not.toContain(secretPat);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('supports desktop host local Godot release and returns clean browser fallback notice', async () => {
    const browserRes = await runLocalDesktopRelease(createBrowserHostAdapter(), {
      projectId: 'p1',
      files: [{ relativePath: 'project.godot', content: '; test' }],
    });
    expect(browserRes.ok).toBe(false);
    expect(browserRes.mode).toBe('browser-fallback');

    const baseHost = createBrowserHostAdapter();
    const launchSpy = vi.fn(async () => ({
      launched: true,
      pid: 4242,
      message: 'Launched Godot',
    }));
    const desktopHost: HostAdapter = {
      ...baseHost,
      kind: 'nibgrid-desktop',
      capabilities: {
        ...baseHost.capabilities,
        supportsDirectDiskSync: true,
        supportsLocalProcessLaunch: true,
      },
      sync: {
        syncResFiles: async (_projId, files) => ({
          ok: true,
          writtenCount: files.length,
          skippedCount: 0,
          targetLabel: '/tmp/desktop-release',
          writtenPaths: files.map((f) => f.relativePath),
        }),
        openEditor: async () => undefined,
        launchGodot: launchSpy,
      },
    };

    const desktopRes = await runLocalDesktopRelease(desktopHost, {
      projectId: 'p1',
      files: [{ relativePath: 'project.godot', content: '; test' }],
    });
    expect(desktopRes.ok).toBe(true);
    expect(desktopRes.mode).toBe('desktop-launched');
    expect(desktopRes.writtenCount).toBe(1);
    expect(launchSpy).toHaveBeenCalledTimes(1);
  });

  it('configures .github/workflows/export-game.yml for 4 platform artifacts, playtest_report.json, and butler', () => {
    const workflowPath = resolve(process.cwd(), '.github/workflows/export-game.yml');
    expect(existsSync(workflowPath)).toBe(true);
    const yml = readFileSync(workflowPath, 'utf8');
    expect(yml).toContain('release-web');
    expect(yml).toContain('release-windows');
    expect(yml).toContain('release-macos');
    expect(yml).toContain('release-linux');
    expect(yml).toContain('playtest_report.json');
    expect(yml).toContain('scripts/build-release-bundle.ts');
    expect(yml).toContain('scripts/verify-butler-dry-run.ts');
    expect(yml).toContain('BUTLER_API_KEY');
  });
});
