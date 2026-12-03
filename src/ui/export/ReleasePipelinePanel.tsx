import { useEffect, useMemo, useState } from 'react';
import { Download, KeyRound, PackageCheck, Rocket, Terminal } from 'lucide-react';
import { db, repository } from '../../db/database';
import type { GameDesignSpec } from '../../domain/gameDesignSpec';
import type { GameGenre } from '../../domain/genre';
import {
  RELEASE_PLATFORMS,
  generateReleaseChangelogMarkdown,
  runLocalDesktopRelease,
} from '../../export/releasePipeline';
import { toAssetSlug, triggerBlobDownload } from '../../export/zipPackager';
import { getActiveHostAdapter } from '../../platform/browserHostAdapter';
import {
  GITHUB_RELEASE_VAULT_ID,
  createGitHubReleaseVaultProviderConfig,
  dispatchGitHubReleaseWorkflow,
  sanitizeReleaseLog,
} from '../../providers/githubReleaseTransport';
import { useAppStore } from '../../store/useAppStore';
import { collectAndValidateProjectGodotSyncFiles } from '../../sync/fsaaSyncEngine';

export interface ReleasePipelinePanelProps {
  readonly selectedTemplate: GameGenre;
}

export function ReleasePipelinePanel({ selectedTemplate }: ReleasePipelinePanelProps) {
  const {
    activeProject,
    entities,
    spriteNodes,
    audioAssets,
    rooms,
    providers,
    saveProvider,
    setVaultOpen,
    importedPlaytestReport,
  } = useAppStore();

  const vaultEntry = useMemo(
    () =>
      providers.find(
        (p) => p.id === GITHUB_RELEASE_VAULT_ID || p.modelId === 'github-actions-release',
      ),
    [providers],
  );
  const vaultToken = vaultEntry?.apiKey ?? '';

  const [tokenInput, setTokenInput] = useState('');
  const [repoSlug, setRepoSlug] = useState('FranekJemiolo/nibgrid');
  const [gitRef, setGitRef] = useState('main');
  const [releaseVersion, setReleaseVersion] = useState('0.1.0');
  const [itchTarget, setItchTarget] = useState('nibgrid-demo/crimson-whisker');
  const [itchDryRun, setItchDryRun] = useState(true);
  const [spec, setSpec] = useState<GameDesignSpec | null>(null);
  const [dispatching, setDispatching] = useState(false);
  const [localReleasing, setLocalReleasing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [statusOk, setStatusOk] = useState<boolean>(true);

  useEffect(() => {
    if (!activeProject) {
      setSpec(null);
      return;
    }
    let cancelled = false;
    void repository.getGameDesignSpec(activeProject.id).then((found) => {
      if (!cancelled) {
        setSpec(found ?? null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeProject]);

  const effectiveRooms = useMemo(
    () => rooms.filter((r) => (activeProject ? r.projectId === activeProject.id : false)),
    [rooms, activeProject],
  );

  const changelogMarkdown = useMemo(
    () =>
      generateReleaseChangelogMarkdown({
        projectName: activeProject?.name ?? 'Nibgrid Game',
        releaseVersion,
        template: selectedTemplate,
        gameDesignSpec: spec,
        roomsCount: effectiveRooms.length,
        entitiesCount: entities.length,
        playtestReport: importedPlaytestReport,
      }),
    [
      activeProject?.name,
      releaseVersion,
      selectedTemplate,
      spec,
      effectiveRooms.length,
      entities.length,
      importedPlaytestReport,
    ],
  );

  const handleSaveVaultToken = async () => {
    const trimmed = tokenInput.trim();
    if (!trimmed) {
      setStatusOk(false);
      setStatusMessage('Enter a GitHub Personal Access Token before saving to Vault.');
      return;
    }
    const cfg = createGitHubReleaseVaultProviderConfig(trimmed);
    await saveProvider(cfg);
    setTokenInput('');
    setStatusOk(true);
    setStatusMessage('Saved GitHub Release token securely into local Provider Vault.');
  };

  const handleDispatchRelease = async () => {
    if (!activeProject || dispatching) return;
    const effectiveToken = tokenInput.trim() || vaultToken.trim();
    const [ownerRaw, repoRaw] = repoSlug.trim().split('/');
    if (!ownerRaw || !repoRaw) {
      setStatusOk(false);
      setStatusMessage('Repository must be formatted as "<owner>/<repo>".');
      return;
    }

    setDispatching(true);
    try {
      const result = await dispatchGitHubReleaseWorkflow({
        owner: ownerRaw,
        repo: repoRaw,
        ref: gitRef.trim() || 'main',
        workflowFile: 'export-game.yml',
        projectLabel: toAssetSlug(activeProject.name || 'nibgrid-game'),
        template: selectedTemplate,
        releaseVersion: releaseVersion.trim() || '0.1.0',
        itchTarget: itchTarget.trim(),
        itchDryRun,
        token: effectiveToken,
      });
      setStatusOk(true);
      setStatusMessage(
        sanitizeReleaseLog(
          `Dispatched export-game.yml (${result.inputs.project_label} v${result.inputs.release_version}, itch dry-run=${result.inputs.itch_dry_run}) on ${ownerRaw}/${repoRaw}.`,
          [effectiveToken],
        ),
      );
    } catch (err) {
      setStatusOk(false);
      setStatusMessage(
        sanitizeReleaseLog(
          err instanceof Error ? err.message : 'GitHub workflow dispatch failed.',
          [effectiveToken],
        ),
      );
    } finally {
      setDispatching(false);
    }
  };

  const handleLocalDesktopRelease = async () => {
    if (!activeProject || localReleasing) return;
    setLocalReleasing(true);
    try {
      const { files } = await collectAndValidateProjectGodotSyncFiles(
        db,
        activeProject,
        entities,
        spriteNodes,
        audioAssets,
        effectiveRooms,
        { gameKitTemplate: selectedTemplate },
      );
      const res = await runLocalDesktopRelease(getActiveHostAdapter(), {
        projectId: activeProject.id,
        files,
      });
      setStatusOk(res.ok);
      setStatusMessage(res.message);
    } catch (err) {
      setStatusOk(false);
      setStatusMessage(err instanceof Error ? err.message : 'Local desktop release failed.');
    } finally {
      setLocalReleasing(false);
    }
  };

  const handleDownloadChangelog = () => {
    const slug = toAssetSlug(activeProject?.name || 'nibgrid-game');
    triggerBlobDownload(
      new Blob([changelogMarkdown], { type: 'text/markdown;charset=utf-8' }),
      `${slug}_CHANGELOG.md`,
    );
  };

  return (
    <section
      data-testid="ship-release-panel"
      className="space-y-3 rounded-lg border border-indigo-500/35 bg-[var(--bg-surface)] p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <PackageCheck className="h-3.5 w-3.5 text-indigo-400" />
          <h3 className="text-xs font-semibold tracking-wider text-slate-200 uppercase">
            One-Click 4-Platform Release &amp; itch.io
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {RELEASE_PLATFORMS.map((plat) => (
            <span
              key={plat.id}
              data-testid={`release-platform-badge-${plat.id}`}
              className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
            >
              {plat.presetName}
            </span>
          ))}
        </div>
      </div>

      {/* Vault GitHub Token Configuration */}
      <div className="flex flex-wrap items-center gap-2 rounded border border-slate-800 bg-slate-950/60 p-2 text-[11px]">
        <KeyRound className="h-3.5 w-3.5 shrink-0 text-amber-400" />
        <input
          type="password"
          data-testid="release-vault-token-input"
          value={tokenInput}
          onChange={(e) => setTokenInput(e.target.value)}
          placeholder={
            vaultToken
              ? 'Vault token stored (enter replacement PAT to update)'
              : 'GitHub Release PAT (workflow scope)'
          }
          className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
        />
        <button
          type="button"
          data-testid="release-save-vault-token-btn"
          onClick={() => void handleSaveVaultToken()}
          className="rounded border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 font-medium text-amber-200 hover:bg-amber-500/25"
        >
          Save PAT in Vault
        </button>
        <button
          type="button"
          onClick={() => setVaultOpen(true)}
          className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-300 hover:text-white"
        >
          Open Vault
        </button>
      </div>

      {/* Release Dispatch Inputs */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <label className="space-y-1 text-[11px]">
          <span className="text-slate-400">GitHub Owner/Repo</span>
          <input
            type="text"
            data-testid="release-github-repo-input"
            value={repoSlug}
            onChange={(e) => setRepoSlug(e.target.value)}
            className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          />
        </label>
        <label className="space-y-1 text-[11px]">
          <span className="text-slate-400">Branch / Ref</span>
          <input
            type="text"
            data-testid="release-github-ref-input"
            value={gitRef}
            onChange={(e) => setGitRef(e.target.value)}
            className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          />
        </label>
        <label className="space-y-1 text-[11px]">
          <span className="text-slate-400">Version</span>
          <input
            type="text"
            data-testid="release-version-input"
            value={releaseVersion}
            onChange={(e) => setReleaseVersion(e.target.value)}
            className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          />
        </label>
        <label className="space-y-1 text-[11px]">
          <span className="text-slate-400">itch.io Target (user/game)</span>
          <input
            type="text"
            data-testid="release-itch-target-input"
            value={itchTarget}
            onChange={(e) => setItchTarget(e.target.value)}
            className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
          <input
            type="checkbox"
            data-testid="release-itch-dryrun-checkbox"
            checked={itchDryRun}
            onChange={(e) => setItchDryRun(e.target.checked)}
            className="accent-indigo-500"
          />
          Run butler push --dry-run on itch.io channel
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="release-download-changelog-btn"
            onClick={handleDownloadChangelog}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-slate-500"
          >
            <Download className="h-3 w-3" />
            CHANGELOG.md
          </button>
          <button
            type="button"
            data-testid="ship-release-local-btn"
            disabled={localReleasing || !activeProject}
            onClick={() => void handleLocalDesktopRelease()}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-slate-500 disabled:opacity-50"
          >
            <Terminal className="h-3 w-3" />
            {localReleasing ? 'Launching...' : 'Local Desktop Release'}
          </button>
          <button
            type="button"
            data-testid="ship-release-dispatch-btn"
            disabled={dispatching || !activeProject}
            onClick={() => void handleDispatchRelease()}
            className="inline-flex items-center gap-1.5 rounded bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <Rocket className="h-3.5 w-3.5" />
            {dispatching ? 'Dispatching...' : 'Release (export-game.yml)'}
          </button>
        </div>
      </div>

      {statusMessage && (
        <div
          data-testid="ship-release-status"
          className={`rounded border px-2.5 py-1.5 text-[11px] ${
            statusOk
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
          }`}
        >
          {statusMessage}
        </div>
      )}

      <details className="rounded border border-slate-800 bg-slate-950/60 p-2 text-[11px]">
        <summary className="cursor-pointer font-medium text-slate-300">
          Auto-Generated Release Changelog Preview (v{releaseVersion})
        </summary>
        <pre
          data-testid="release-changelog-preview"
          className="mt-2 max-h-40 overflow-y-auto font-mono text-[10px] whitespace-pre-wrap text-slate-300"
        >
          {changelogMarkdown}
        </pre>
      </details>
    </section>
  );
}
