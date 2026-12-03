import { useEffect, useState } from 'react';
import {
  Archive,
  BookOpen,
  Bot,
  Boxes,
  Clapperboard,
  ClipboardCheck,
  Command,
  Compass,
  Cpu,
  Database,
  Download,
  FolderKanban,
  Grid2X2,
  KeyRound,
  Languages,
  Layers,
  Music,
  Paintbrush,
  Rocket,
  ShieldCheck,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { useUxModeStore } from './state/uxModeStore';
import { WORKSPACE_SHELL_ITEMS, resolveWorkspaceForScreen } from './ui/layout/workspaceShell';
import { getActiveHostAdapter } from './platform/browserHostAdapter';
import { parseHashRoute, useAppStore } from './store/useAppStore';
import { AtlasWorkshop } from './ui/atlas/AtlasWorkshop';
import { AudioFoundry } from './ui/audio/AudioFoundry';
import { AuditMatrixView } from './ui/audit/AuditMatrixView';
import { AssetComposerRail } from './ui/agent/AssetComposerRail';
import { InlineCanvasCommand } from './ui/agent/InlineCanvasCommand';
import { VerticalSliceWizard } from './ui/autopilot/VerticalSliceWizard';
import { ArtBibleEditor } from './ui/bible/ArtBibleEditor';
import { CommandPalette } from './ui/command/CommandPalette';
import { UniversalDropOverlay } from './ui/command/UniversalDropOverlay';
import { EntityHubView } from './ui/entities/EntityHubView';
import { GodotSyncPill } from './ui/entities/GodotSyncPill';
import { ProjectHub } from './ui/hub/ProjectHub';
import { ProviderVaultModal } from './ui/hub/ProviderVaultModal';
import { PostProcessInspector } from './ui/inspector/PostProcessInspector';
import { P2pTransferModal } from './ui/share/P2pTransferModal';
import { InstallDesktopModal } from './ui/desktop/InstallDesktopModal';
import { ModelProvidersPanel } from './ui/settings/ModelProvidersPanel';
import { ShareRecipeModal } from './ui/share/ShareRecipeModal';
import { SpriteStudio } from './ui/studio/SpriteStudio';
import { VaultAndBrowserView } from './ui/vault/VaultAndBrowserView';
import { WorldMapPanel } from './ui/world/WorldMapPanel';
import { DataFoundryPanel } from './ui/data/DataFoundryPanel';
import { DirectorStudioView } from './ui/director/DirectorStudioView';
import { DialogueLocalizationPanel } from './ui/narrative/DialogueLocalizationPanel';
import { ShipToGodotPanel } from './ui/export/ShipToGodotPanel';
import { GuidedGameWizard } from './ui/wizard/GuidedGameWizard';

export function App() {
  const {
    route,
    activeProject,
    vaultOpen,
    p2pOpen,
    composerOpen,
    modelSettingsOpen,
    installDesktopOpen,
    outgoingShareRecipe,
    isLoading,
    errorMessage,
    lastRoutingNotice,
    budgetBanner,
    storageHealth,
    storageWarningDismissed,
    initialize,
    navigate,
    setVaultOpen,
    setP2pOpen,
    setAutopilotOpen,
    setWizardOpen,
    setComposerOpen,
    setModelSettingsOpen,
    setInstallDesktopOpen,
    setInlineCommandTarget,
    closeShareModal,
    clearError,
    setLastRoutingNotice,
    setBudgetBanner,
    dismissStorageWarning,
  } = useAppStore();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const { mode: uxMode, setMode: setUxMode } = useUxModeStore();
  const activeWorkspace = resolveWorkspaceForScreen(route.screen);

  useEffect(() => {
    void initialize();
    const handleHashChange = () => {
      void navigate(parseHashRoute(window.location.hash));
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, [initialize, navigate]);

  // Global Cmd/Ctrl+L (Composer) & focused-target Cmd/Ctrl+K (Inline Canvas Command)
  useEffect(() => {
    const isEditable = (el: Element | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const lower = e.key.toLowerCase();

      if (lower === 'l' && !e.shiftKey) {
        if (isEditable(document.activeElement)) return;
        e.preventDefault();
        setComposerOpen(!useAppStore.getState().composerOpen);
        return;
      }

      if (lower === 'k' && !e.shiftKey) {
        const inlineEl = document.activeElement?.closest('[data-inline-agent-target]');
        if (inlineEl instanceof HTMLElement) {
          const kind = inlineEl.dataset.inlineAgentTarget as 'sprite' | 'entity' | 'room';
          const id = inlineEl.dataset.inlineAgentId;
          const slug = inlineEl.dataset.inlineAgentSlug;
          if (id && slug) {
            e.preventDefault();
            setInlineCommandTarget({ kind, id, slug });
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setComposerOpen, setInlineCommandTarget]);

  const navButtonClass = (active: boolean) =>
    `inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
      active
        ? 'bg-[var(--accent-primary)]/15 text-[#F5B82E] ring-1 ring-[var(--accent-primary)]/45'
        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
    }`;

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-[var(--bg-well)] text-[var(--text-primary)]">
      <header
        data-testid="app-header"
        className="flex h-12 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] px-3 sm:px-4"
      >
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => void navigate({ screen: 'hub' })}
            className="flex items-center gap-2.5 text-left"
          >
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]/40">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-wide text-[var(--text-primary)]">
                Nibgrid
              </h1>
              <p className="hidden text-[10px] text-[var(--text-muted)] xl:block">
                Local-First 2D Asset Foundry
              </p>
            </div>
          </button>
        </div>

        <nav
          className="flex min-w-0 items-center gap-1 overflow-x-auto"
          aria-label="Primary navigation"
        >
          <button
            type="button"
            data-testid="nav-projects"
            onClick={() => void navigate({ screen: 'hub' })}
            className={navButtonClass(route.screen === 'hub')}
          >
            <FolderKanban className="h-3.5 w-3.5" />
            Projects
          </button>

          {activeProject && (
            <>
              <button
                type="button"
                data-testid="nav-art-bible"
                onClick={() => void navigate({ screen: 'bible', projectId: activeProject.id })}
                className={navButtonClass(route.screen === 'bible')}
              >
                <BookOpen className="h-3.5 w-3.5" />
                Art Bible
              </button>
              <button
                type="button"
                data-testid="nav-sprite-studio"
                onClick={() => void navigate({ screen: 'studio', projectId: activeProject.id })}
                className={navButtonClass(
                  route.screen === 'studio' || route.screen === 'inspector',
                )}
              >
                <Paintbrush className="h-3.5 w-3.5" />
                Sprite Studio
              </button>
              <button
                type="button"
                data-testid="nav-atlas-workshop"
                onClick={() => void navigate({ screen: 'atlas', projectId: activeProject.id })}
                className={navButtonClass(route.screen === 'atlas')}
              >
                <Grid2X2 className="h-3.5 w-3.5" />
                Atlas Packer
              </button>
              <button
                type="button"
                data-testid="nav-audio-foundry"
                onClick={() => void navigate({ screen: 'audio', projectId: activeProject.id })}
                className={navButtonClass(route.screen === 'audio')}
              >
                <Music className="h-3.5 w-3.5" />
                Audio Foundry
              </button>
              <button
                type="button"
                data-testid="nav-audit-matrix"
                onClick={() => void navigate({ screen: 'audit', projectId: activeProject.id })}
                className={navButtonClass(route.screen === 'audit')}
              >
                <ClipboardCheck className="h-3.5 w-3.5" />
                Audit
              </button>
              <button
                type="button"
                data-testid="nav-entities"
                onClick={() => void navigate({ screen: 'entities', projectId: activeProject.id })}
                className={navButtonClass(route.screen === 'entities')}
              >
                <Boxes className="h-3.5 w-3.5" />
                Entities
              </button>
              <button
                type="button"
                data-testid="nav-world-map"
                onClick={() => void navigate({ screen: 'world', projectId: activeProject.id })}
                className={navButtonClass(route.screen === 'world')}
              >
                <Compass className="h-3.5 w-3.5" />
                World Map
              </button>
              <button
                type="button"
                data-testid="nav-data-foundry"
                onClick={() => void navigate({ screen: 'data', projectId: activeProject.id })}
                className={navButtonClass(route.screen === 'data')}
              >
                <Database className="h-3.5 w-3.5" />
                Data Foundry
              </button>
              <button
                type="button"
                data-testid="nav-dialogue-l10n"
                onClick={() => void navigate({ screen: 'dialogue', projectId: activeProject.id })}
                className={navButtonClass(route.screen === 'dialogue')}
              >
                <Languages className="h-3.5 w-3.5" />
                Dialogue &amp; L10n
              </button>
              <button
                type="button"
                data-testid="nav-ship-godot"
                onClick={() => void navigate({ screen: 'ship', projectId: activeProject.id })}
                className={navButtonClass(route.screen === 'ship')}
              >
                <Rocket className="h-3.5 w-3.5" />
                Ship to Godot
              </button>
              <button
                type="button"
                data-testid="nav-director-studio"
                onClick={() => void navigate({ screen: 'director', projectId: activeProject.id })}
                className={navButtonClass(route.screen === 'director')}
                title="Full-Game Director Studio Autopilot"
              >
                <Clapperboard className="h-3.5 w-3.5" />
                Director
              </button>
            </>
          )}

          <button
            type="button"
            data-testid="nav-composer-btn"
            onClick={() => setComposerOpen(!composerOpen)}
            className={navButtonClass(composerOpen)}
            title="Agentic Asset Composer (Cmd/Ctrl+L)"
          >
            <Bot className="h-3.5 w-3.5" />
            Composer
          </button>

          <button
            type="button"
            data-testid="nav-guided-wizard-btn"
            onClick={() => setWizardOpen(true)}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/25"
            title="Guided Game Wizard (Pitch -> Style -> Hero -> World -> Playtest -> Ship)"
          >
            <Wand2 className="h-3.5 w-3.5" />
            Game Wizard
          </button>

          <button
            type="button"
            data-testid="nav-vertical-slice-btn"
            onClick={() => setAutopilotOpen(true)}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-300 hover:bg-amber-500/20"
            title="Vertical Slice Autopilot (Single-Prompt Game Builder)"
          >
            <Sparkles className="h-3.5 w-3.5" />+ Vertical Slice
          </button>

          <button
            type="button"
            data-testid="nav-asset-vault"
            onClick={() =>
              void navigate({
                screen: 'vault',
                ...(activeProject ? { projectId: activeProject.id } : {}),
              })
            }
            className={navButtonClass(route.screen === 'vault')}
          >
            <Archive className="h-3.5 w-3.5" />
            Vault
          </button>

          <button
            type="button"
            data-testid="nav-models-btn"
            onClick={() => setModelSettingsOpen(!modelSettingsOpen)}
            className={navButtonClass(modelSettingsOpen)}
            title="Pluggable ModelRouter & Google Antigravity Auto-Linker"
          >
            <Cpu className="h-3.5 w-3.5" />
            Models
          </button>

          <button
            type="button"
            data-testid="nav-provider-vault"
            onClick={() => setVaultOpen(!vaultOpen)}
            className={navButtonClass(vaultOpen)}
          >
            <KeyRound className="h-3.5 w-3.5" />
            Provider Vault
          </button>

          {!getActiveHostAdapter().capabilities.supportsLocalProcessLaunch && (
            <button
              type="button"
              data-testid="nav-get-desktop-btn"
              onClick={() => setInstallDesktopOpen(!installDesktopOpen)}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
              title="Download standalone Nibgrid Studio Desktop App"
            >
              <Download className="h-3.5 w-3.5" />
              Get Desktop App
            </button>
          )}

          <button
            type="button"
            data-testid="nav-command-palette-btn"
            onClick={() => setPaletteOpen(true)}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] font-medium text-slate-300 hover:border-slate-500 hover:text-white"
            title="Command Palette (Cmd/Ctrl+K)"
          >
            <Command className="h-3 w-3 text-[var(--accent-primary)]" />
            <span className="font-mono text-[10px]">⌘K</span>
          </button>
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          <div
            data-testid="ux-mode-toggle"
            className="inline-flex items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-0.5 text-[11px]"
          >
            <button
              type="button"
              data-testid="ux-mode-creator"
              onClick={() => setUxMode('creator')}
              className={`rounded px-2 py-0.5 font-semibold transition-colors ${
                uxMode === 'creator'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Creator
            </button>
            <button
              type="button"
              data-testid="ux-mode-pro"
              onClick={() => setUxMode('pro')}
              className={`rounded px-2 py-0.5 font-semibold transition-colors ${
                uxMode === 'pro' ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              Pro
            </button>
          </div>
          {activeProject && <GodotSyncPill />}
          <div className="hidden shrink-0 items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 2xl:inline-flex">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>100% Client-Side</span>
          </div>
        </div>
      </header>

      {activeProject && (
        <div
          data-testid="workspace-shell-bar"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 sm:px-4"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {WORKSPACE_SHELL_ITEMS.map((ws) => {
              const selected = activeWorkspace === ws.id;
              return (
                <button
                  key={ws.id}
                  type="button"
                  data-testid={`workspace-tab-${ws.id}`}
                  onClick={() =>
                    void navigate({ screen: ws.defaultScreen, projectId: activeProject.id })
                  }
                  title={ws.description}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                    selected
                      ? 'bg-indigo-600/25 text-indigo-200 ring-1 ring-indigo-400/50'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  }`}
                >
                  {ws.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            {activeProject.readinessSnapshot && (
              <button
                type="button"
                data-testid="header-readiness-badge"
                onClick={() => void navigate({ screen: 'ship', projectId: activeProject.id })}
                className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${
                  activeProject.readinessSnapshot.isShipReady
                    ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                    : 'bg-indigo-500/15 text-indigo-200 ring-1 ring-indigo-500/35'
                }`}
                title="View Game Readiness Score breakdown in Ship to Godot"
              >
                Readiness: {activeProject.readinessSnapshot.score}%
              </button>
            )}
            <span className="text-[11px] text-slate-400">
              {uxMode === 'creator'
                ? 'Creator Mode · Curated Presets Active'
                : 'Pro Mode · Full M0–M55 Controls Visible'}
            </span>
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="mx-auto mt-4 flex w-full max-w-6xl items-center justify-between rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-200">
          <span>{errorMessage}</span>
          <button type="button" onClick={clearError} className="underline hover:text-white">
            Dismiss
          </button>
        </div>
      )}

      {lastRoutingNotice && (
        <div
          data-testid="routing-fallback-notice"
          className="mx-auto mt-3 flex w-full max-w-6xl items-center justify-between rounded-lg border border-sky-500/35 bg-sky-500/10 px-4 py-2 text-xs text-sky-200"
        >
          <span>{lastRoutingNotice}</span>
          <button
            type="button"
            onClick={() => setLastRoutingNotice(null)}
            className="underline hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {storageHealth?.nearCapacity && storageHealth.warningMessage && !storageWarningDismissed && (
        <div
          data-testid="storage-quota-warning-banner"
          className="mx-auto mt-3 flex w-full max-w-6xl items-center justify-between gap-3 rounded-lg border border-rose-500/45 bg-rose-950/35 px-4 py-2 text-xs text-rose-200"
        >
          <span>{storageHealth.warningMessage}</span>
          <div className="flex shrink-0 items-center gap-3">
            <button
              type="button"
              data-testid="storage-warning-open-backup-btn"
              onClick={() => setModelSettingsOpen(true)}
              className="font-semibold text-amber-300 underline hover:text-white"
            >
              Open Storage &amp; Backup
            </button>
            <button
              type="button"
              onClick={dismissStorageWarning}
              className="underline hover:text-white"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {budgetBanner && (
        <div
          data-testid="budget-cap-banner"
          className="mx-auto mt-3 flex w-full max-w-6xl items-center justify-between rounded-lg border border-amber-500/45 bg-amber-500/15 px-4 py-2 text-xs text-amber-200"
        >
          <span>{budgetBanner}</span>
          <button
            type="button"
            onClick={() => setBudgetBanner(null)}
            className="underline hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      <main className="flex min-w-0 flex-1 flex-col">
        {isLoading ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-400">
            Loading local IndexedDB workspace...
          </div>
        ) : route.screen === 'hub' ? (
          <ProjectHub />
        ) : route.screen === 'bible' ? (
          <ArtBibleEditor />
        ) : route.screen === 'inspector' ? (
          <PostProcessInspector
            nodeId={route.nodeId}
            initialTab={route.initialTab}
            initialPixelTool={route.initialPixelTool}
          />
        ) : route.screen === 'atlas' ? (
          <AtlasWorkshop />
        ) : route.screen === 'audio' ? (
          <AudioFoundry />
        ) : route.screen === 'audit' ? (
          <AuditMatrixView />
        ) : route.screen === 'entities' ? (
          <EntityHubView />
        ) : route.screen === 'world' ? (
          <WorldMapPanel />
        ) : route.screen === 'data' ? (
          <DataFoundryPanel />
        ) : route.screen === 'dialogue' ? (
          <DialogueLocalizationPanel />
        ) : route.screen === 'ship' ? (
          <ShipToGodotPanel />
        ) : route.screen === 'director' ? (
          <DirectorStudioView />
        ) : route.screen === 'vault' ? (
          <VaultAndBrowserView />
        ) : (
          <SpriteStudio />
        )}
      </main>

      <ProviderVaultModal />
      <ModelProvidersPanel />
      <InstallDesktopModal />
      <P2pTransferModal open={p2pOpen} onClose={() => setP2pOpen(false)} />
      <GuidedGameWizard />
      <VerticalSliceWizard />
      <AssetComposerRail />
      <InlineCanvasCommand />
      <ShareRecipeModal outgoingRecipe={outgoingShareRecipe} onCloseOutgoing={closeShareModal} />
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <UniversalDropOverlay />
    </div>
  );
}
