import { create } from 'zustand';
import { OFFLINE_MOCK_PROVIDER_ID, repository } from '../db/database';
import {
  CostLedgerEntrySchema,
  formatBudgetCapBanner,
  roundUsd,
  wouldExceedBudget,
} from '../providers/costLedger';
import {
  AUTO_ROUTE_PROVIDER_ID,
  loadPersistedRoutingTable,
  savePersistedRoutingTable,
} from '../providers/taskRouter';
import type { ArtBible, AudioBindings, Project, SfxSignalBinding } from '../domain/schemas';
import { probeAndRequestPersistentStorage } from '../sync/storageHealth';
import {
  BUDGET_CAP_STORAGE_KEY,
  formatHashRoute,
  loadEmptyProjectWorkspaceSlice,
  loadPersistedBudgetCap,
  loadPersistedPlaytestReport,
  loadProjectWorkspaceSlice,
  parseHashRoute,
  persistPlaytestReport,
  type InlineAgentTarget,
  type InspectorTab,
  type ScreenRoute,
} from './appStoreRoutes';
import type { AppState } from './appStoreTypes';

export {
  parseHashRoute,
  formatHashRoute,
  type InlineAgentTarget,
  type InspectorTab,
  type ScreenRoute,
  type AppState,
};

let projectWriteQueue: Promise<void> = Promise.resolve();

function enqueueProjectWrite<T>(fn: () => Promise<T>): Promise<T> {
  const next = projectWriteQueue.then(fn, fn);
  projectWriteQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export const useAppStore = create<AppState>((set, get) => ({
  route: typeof window !== 'undefined' ? parseHashRoute(window.location.hash) : { screen: 'hub' },
  projects: [],
  activeProject: null,
  spriteNodes: [],
  audioAssets: [],
  entities: [],
  rooms: [],
  worldGraph: null,
  gameDataRegistry: null,
  narrativeBundle: null,
  focusedRoomId: null,
  importedPlaytestReport: null,
  sliceJobs: [],
  agentCheckpoints: [],
  syncTarget: null,
  vaultItems: [],
  outgoingShareRecipe: null,
  p2pOpen: false,
  autopilotOpen: false,
  wizardOpen: false,
  composerOpen: false,
  modelSettingsOpen: false,
  installDesktopOpen: false,
  lightingBakerOpen: false,
  inlineCommandTarget: null,
  workspaceRulesText: '',
  providers: [],
  selectedProviderId: OFFLINE_MOCK_PROVIDER_ID,
  routingTable: loadPersistedRoutingTable(),
  providerAvailability: {},
  lastRoutingNotice: null,
  budgetCapUsd: loadPersistedBudgetCap(),
  costLedgerEntries: [],
  budgetBanner: null,
  storageHealth: null,
  storageWarningDismissed: false,
  vaultEncryptionEnabled: false,
  vaultUnlocked: false,
  studioAdherence: 'balanced',
  studioVariantCount: 2,
  vaultOpen: false,
  isLoading: true,
  errorMessage: null,

  initialize: async () => {
    set({ isLoading: true, errorMessage: null });
    void get().refreshStorageHealth(true);
    try {
      await repository.cleanupOrphanedBlobs();
      const [projects, providers, vaultItems, vaultStatus] = await Promise.all([
        repository.listProjectsWithCounts(),
        repository.listProviderConfigs(),
        repository.listVaultItems(),
        repository.getVaultStatus(),
      ]);

      const initialRoute: ScreenRoute =
        typeof window !== 'undefined' ? parseHashRoute(window.location.hash) : { screen: 'hub' };

      if (initialRoute.screen === 'vault') {
        const project = initialRoute.projectId
          ? await repository.getProject(initialRoute.projectId)
          : undefined;
        if (project) {
          const workspaceSlice = await loadProjectWorkspaceSlice(project.id);
          set({
            route: initialRoute,
            projects,
            providers,
            vaultItems,
            vaultEncryptionEnabled: vaultStatus.encrypted,
            vaultUnlocked: vaultStatus.unlocked,
            activeProject: project,
            ...workspaceSlice,
            isLoading: false,
          });
          return;
        }
        const emptySlice = await loadEmptyProjectWorkspaceSlice();
        set({
          route: { screen: 'vault' },
          projects,
          providers,
          vaultItems,
          vaultEncryptionEnabled: vaultStatus.encrypted,
          vaultUnlocked: vaultStatus.unlocked,
          ...emptySlice,
          isLoading: false,
        });
        return;
      }

      if (initialRoute.screen !== 'hub') {
        const project = await repository.getProject(initialRoute.projectId);
        if (project) {
          const workspaceSlice = await loadProjectWorkspaceSlice(project.id);
          set({
            route: initialRoute,
            projects,
            providers,
            vaultItems,
            vaultEncryptionEnabled: vaultStatus.encrypted,
            vaultUnlocked: vaultStatus.unlocked,
            activeProject: project,
            ...workspaceSlice,
            isLoading: false,
          });
          return;
        }
        if (typeof window !== 'undefined' && !window.location.hash.startsWith('#share=')) {
          window.location.hash = '#/';
        }
      }

      const emptySlice = await loadEmptyProjectWorkspaceSlice();
      set({
        route: { screen: 'hub' },
        projects,
        providers,
        vaultItems,
        vaultEncryptionEnabled: vaultStatus.encrypted,
        vaultUnlocked: vaultStatus.unlocked,
        ...emptySlice,
        isLoading: false,
      });
    } catch (error) {
      set({
        isLoading: false,
        errorMessage: error instanceof Error ? error.message : 'Failed to initialize store',
      });
    }
  },

  navigate: async (route) => {
    if (typeof window !== 'undefined') {
      const targetHash = formatHashRoute(route);
      if (window.location.hash !== targetHash && !window.location.hash.startsWith('#share=')) {
        window.location.hash = targetHash;
      }
    }

    if (route.screen === 'vault') {
      const [projects, vaultItems] = await Promise.all([
        repository.listProjectsWithCounts(),
        repository.listVaultItems(),
      ]);
      const targetProjectId = route.projectId ?? get().activeProject?.id;
      const project = targetProjectId ? await repository.getProject(targetProjectId) : undefined;
      if (project) {
        const workspaceSlice = await loadProjectWorkspaceSlice(project.id);
        set({
          route: { screen: 'vault', projectId: project.id },
          projects,
          vaultItems,
          activeProject: project,
          ...workspaceSlice,
          errorMessage: null,
        });
      } else {
        const emptySlice = await loadEmptyProjectWorkspaceSlice();
        set({
          route: { screen: 'vault' },
          projects,
          vaultItems,
          ...emptySlice,
          errorMessage: null,
        });
      }
      return;
    }

    if (route.screen === 'hub') {
      const projects = await repository.listProjectsWithCounts();
      const emptySlice = await loadEmptyProjectWorkspaceSlice();
      set({
        route,
        projects,
        ...emptySlice,
        errorMessage: null,
      });
      return;
    }

    const project = await repository.getProject(route.projectId);
    if (!project) {
      if (typeof window !== 'undefined') {
        window.location.hash = '#/';
      }
      const projects = await repository.listProjectsWithCounts();
      const emptySlice = await loadEmptyProjectWorkspaceSlice();
      set({
        route: { screen: 'hub' },
        projects,
        ...emptySlice,
        errorMessage: `Project "${route.projectId}" was not found.`,
      });
      return;
    }

    const prevProjectId = get().activeProject?.id;
    const isSwitchingProject = prevProjectId !== project.id;
    const workspaceSlice = await loadProjectWorkspaceSlice(project.id);
    set({
      route,
      activeProject: project,
      ...workspaceSlice,
      importedPlaytestReport: loadPersistedPlaytestReport(project.id),
      errorMessage: null,
      ...(isSwitchingProject ? { studioAdherence: 'balanced', studioVariantCount: 2 } : {}),
    });
  },

  setVaultOpen: (open) => set({ vaultOpen: open }),
  setP2pOpen: (open) => set({ p2pOpen: open }),
  setAutopilotOpen: (open) => set({ autopilotOpen: open }),
  setWizardOpen: (open) => set({ wizardOpen: open }),
  setComposerOpen: (open) => set({ composerOpen: open }),
  setModelSettingsOpen: (open) => set({ modelSettingsOpen: open }),
  setInstallDesktopOpen: (open) => set({ installDesktopOpen: open }),
  setLightingBakerOpen: (open) => set({ lightingBakerOpen: open }),
  setInlineCommandTarget: (target) => set({ inlineCommandTarget: target }),
  setWorkspaceRulesText: (text) => set({ workspaceRulesText: text }),
  openShareModal: (recipe) => set({ outgoingShareRecipe: recipe }),
  closeShareModal: () => set({ outgoingShareRecipe: null }),
  clearError: () => set({ errorMessage: null }),

  refreshProjects: async () => {
    const projects = await repository.listProjectsWithCounts();
    set({ projects });
  },

  createProject: async (name) => {
    const trimmed = name.trim();
    const project = await repository.createProject(trimmed);
    const projects = await repository.listProjectsWithCounts();
    set({ projects, errorMessage: null });
    return project;
  },

  deleteProject: async (projectId) => {
    await repository.deleteProjectCascade(projectId);
    const projects = await repository.listProjectsWithCounts();
    const { activeProject } = get();
    if (activeProject?.id === projectId) {
      if (typeof window !== 'undefined') {
        window.location.hash = '#/';
      }
      set({
        route: { screen: 'hub' },
        activeProject: null,
        spriteNodes: [],
        audioAssets: [],
        entities: [],
        rooms: [],
        worldGraph: null,
        gameDataRegistry: null,
        narrativeBundle: null,
        sliceJobs: [],
        agentCheckpoints: [],
        syncTarget: null,
        projects,
      });
    } else {
      set({ projects });
    }
  },

  patchActiveArtBible: async (patch) => {
    const activeProject = get().activeProject;
    if (!activeProject) return;
    const projectId = activeProject.id;
    const merged: ArtBible = { ...activeProject.artBible, ...patch };
    const optimistic: Project = {
      ...activeProject,
      artBible: merged,
      updatedAt: new Date().toISOString(),
    };
    set({ activeProject: optimistic, errorMessage: null });

    await enqueueProjectWrite(async () => {
      const dbLatest = await repository.getProject(projectId);
      const nextArtBible: ArtBible = { ...(dbLatest?.artBible ?? merged), ...patch };
      const updated = await repository.updateProjectArtBible(projectId, nextArtBible);
      const projects = await repository.listProjectsWithCounts();
      const postWriteLatest = get().activeProject;
      if (postWriteLatest && postWriteLatest.id === updated.id) {
        set({
          activeProject: {
            ...postWriteLatest,
            artBible: nextArtBible,
            updatedAt: updated.updatedAt,
          },
          projects,
          errorMessage: null,
        });
      } else {
        set({ projects, errorMessage: null });
      }
    });
  },

  updateActiveArtBible: async (artBible) => {
    await get().patchActiveArtBible(artBible);
  },

  updateActiveProjectName: async (name) => {
    const activeProject = get().activeProject;
    if (!activeProject) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    await enqueueProjectWrite(async () => {
      const updated = await repository.updateProjectMeta(activeProject.id, { name: trimmed });
      const projects = await repository.listProjectsWithCounts();
      set({ activeProject: updated, projects, errorMessage: null });
    });
  },

  saveProjectReadinessSnapshot: async (projectId, snapshot) => {
    await enqueueProjectWrite(async () => {
      const updated = await repository.updateProjectMeta(projectId, {
        readinessSnapshot: snapshot,
      });
      const projects = await repository.listProjectsWithCounts();
      const current = get().activeProject;
      if (current && current.id === updated.id) {
        set({
          activeProject: {
            ...current,
            readinessSnapshot: updated.readinessSnapshot,
            updatedAt: updated.updatedAt,
          },
          projects,
          errorMessage: null,
        });
      } else {
        set({ projects, errorMessage: null });
      }
    });
  },

  addGoldenReference: async (file) => {
    const activeProject = get().activeProject;
    if (!activeProject) return;
    await enqueueProjectWrite(async () => {
      const updated = await repository.addGoldenReference(activeProject.id, file);
      const projects = await repository.listProjectsWithCounts();
      set({ activeProject: updated, projects, errorMessage: null });
    });
  },

  removeGoldenReference: async (blobId) => {
    const activeProject = get().activeProject;
    if (!activeProject) return;
    await enqueueProjectWrite(async () => {
      const updated = await repository.removeGoldenReference(activeProject.id, blobId);
      const projects = await repository.listProjectsWithCounts();
      set({ activeProject: updated, projects, errorMessage: null });
    });
  },

  refreshProviders: async () => {
    const [providers, vaultStatus] = await Promise.all([
      repository.listProviderConfigs(),
      repository.getVaultStatus(),
    ]);
    set({
      providers,
      vaultEncryptionEnabled: vaultStatus.encrypted,
      vaultUnlocked: vaultStatus.unlocked,
    });
  },

  saveProvider: async (config) => {
    await repository.saveProviderConfig(config);
    const [providers, vaultStatus] = await Promise.all([
      repository.listProviderConfigs(),
      repository.getVaultStatus(),
    ]);
    set({
      providers,
      vaultEncryptionEnabled: vaultStatus.encrypted,
      vaultUnlocked: vaultStatus.unlocked,
    });
  },

  deleteProvider: async (id) => {
    await repository.deleteProviderConfig(id);
    const providers = await repository.listProviderConfigs();
    const nextSelected =
      get().selectedProviderId === id ? OFFLINE_MOCK_PROVIDER_ID : get().selectedProviderId;
    set({ providers, selectedProviderId: nextSelected });
  },

  enableVaultEncryption: async (passphrase) => {
    const providers = await repository.enableVaultEncryption(passphrase);
    const vaultStatus = await repository.getVaultStatus();
    set({
      providers,
      vaultEncryptionEnabled: vaultStatus.encrypted,
      vaultUnlocked: vaultStatus.unlocked,
    });
  },

  unlockVault: async (passphrase) => {
    const providers = await repository.unlockVault(passphrase);
    const vaultStatus = await repository.getVaultStatus();
    set({
      providers,
      vaultEncryptionEnabled: vaultStatus.encrypted,
      vaultUnlocked: vaultStatus.unlocked,
    });
  },

  lockVault: async () => {
    repository.lockVault();
    const [providers, vaultStatus] = await Promise.all([
      repository.listProviderConfigs(),
      repository.getVaultStatus(),
    ]);
    set({
      providers,
      vaultEncryptionEnabled: vaultStatus.encrypted,
      vaultUnlocked: vaultStatus.unlocked,
    });
  },

  disableVaultEncryption: async (passphrase) => {
    const providers = await repository.disableVaultEncryption(passphrase);
    const vaultStatus = await repository.getVaultStatus();
    set({
      providers,
      vaultEncryptionEnabled: vaultStatus.encrypted,
      vaultUnlocked: vaultStatus.unlocked,
    });
  },

  setSelectedProviderId: (id) => set({ selectedProviderId: id }),
  setRoutingTable: (routingTable, activateAutoRoute = true) => {
    savePersistedRoutingTable(routingTable);
    set({
      routingTable,
      ...(activateAutoRoute ? { selectedProviderId: AUTO_ROUTE_PROVIDER_ID } : {}),
    });
  },
  setProviderAvailability: (providerAvailability) => set({ providerAvailability }),
  setLastRoutingNotice: (lastRoutingNotice) => set({ lastRoutingNotice }),
  setBudgetCapUsd: (capUsd) => {
    const normalized =
      capUsd !== null && Number.isFinite(capUsd) && capUsd >= 0 ? roundUsd(capUsd) : null;
    if (typeof window !== 'undefined') {
      try {
        if (normalized === null) {
          window.localStorage.removeItem(BUDGET_CAP_STORAGE_KEY);
        } else {
          window.localStorage.setItem(BUDGET_CAP_STORAGE_KEY, String(normalized));
        }
      } catch {
        // Ignore storage restrictions
      }
    }
    set({ budgetCapUsd: normalized, budgetBanner: null });
  },
  setBudgetBanner: (budgetBanner) => set({ budgetBanner }),
  refreshStorageHealth: async (requestPersist = false) => {
    const status = await probeAndRequestPersistentStorage({ requestPersist });
    set({
      storageHealth: status,
      ...(status.nearCapacity ? {} : { storageWarningDismissed: false }),
    });
  },
  dismissStorageWarning: () => set({ storageWarningDismissed: true }),
  recordCostLedgerEntry: (entry) => {
    const parsed = CostLedgerEntrySchema.parse({
      ...entry,
      id: globalThis.crypto.randomUUID(),
      projectId: entry.projectId ?? get().activeProject?.id ?? 'global',
      createdAt: new Date().toISOString(),
    });
    set((state) => ({
      costLedgerEntries: [...state.costLedgerEntries, parsed],
    }));
  },
  clearCostLedger: () => set({ costLedgerEntries: [], budgetBanner: null }),
  checkAndReserveBudget: (estimatedUsd, task = 'sprite-inpaint') => {
    const { budgetCapUsd, costLedgerEntries, activeProject } = get();
    const spent = roundUsd(
      costLedgerEntries
        .filter((e) => e.status === 'completed')
        .reduce((sum, e) => sum + e.actualUsd, 0),
    );
    if (wouldExceedBudget(spent, estimatedUsd, budgetCapUsd)) {
      const cap = budgetCapUsd ?? spent;
      const banner = formatBudgetCapBanner(spent, estimatedUsd, cap);
      const halted = CostLedgerEntrySchema.parse({
        id: globalThis.crypto.randomUUID(),
        projectId: activeProject?.id ?? 'global',
        task,
        providerId: 'budget-guard',
        modelId: 'budget-cap',
        estimatedUsd,
        actualUsd: 0,
        latencyMs: 0,
        status: 'halted-budget',
        createdAt: new Date().toISOString(),
      });
      set((state) => ({
        budgetBanner: banner,
        costLedgerEntries: [...state.costLedgerEntries, halted],
      }));
      return false;
    }
    return true;
  },
  setStudioAdherence: (studioAdherence) => set({ studioAdherence }),
  setStudioVariantCount: (studioVariantCount) => set({ studioVariantCount }),

  refreshSpriteNodes: async (projectId) => {
    const [spriteNodes, projects] = await Promise.all([
      repository.listSpriteNodes(projectId),
      repository.listProjectsWithCounts(),
    ]);
    set({ spriteNodes, projects });
  },

  refreshAudioAssets: async (projectId) => {
    const audioAssets = await repository.listAudioAssets(projectId);
    set({ audioAssets });
  },

  saveAudioAssetRecord: async (asset) => {
    const saved = await repository.saveAudioAsset(asset);
    const audioAssets = await repository.listAudioAssets(saved.projectId);
    set({ audioAssets });
    return saved;
  },

  updateAudioAssetSignal: async (assetId, projectId, eventSignal) => {
    await repository.updateAudioAssetSignal(assetId, eventSignal);
    const audioAssets = await repository.listAudioAssets(projectId);
    set({ audioAssets });
  },

  deleteAudioAssetRecord: async (assetId, projectId) => {
    await repository.deleteAudioAsset(assetId);
    const audioAssets = await repository.listAudioAssets(projectId);
    set({ audioAssets });
  },

  setManifestSfxDisposition: async (projectId, manifestItemId, disposition) => {
    await enqueueProjectWrite(async () => {
      const dbProject = await repository.getProject(projectId);
      if (!dbProject) return;
      const nextDispositions: Record<string, SfxSignalBinding> = {
        ...(dbProject.manifestSfxDispositions ?? {}),
      };
      if (disposition === null) {
        delete nextDispositions[manifestItemId];
      } else {
        nextDispositions[manifestItemId] = disposition;
      }
      const updated = await repository.updateProjectManifestSfxDispositions(
        projectId,
        nextDispositions,
      );
      const currentActive = get().activeProject;
      if (currentActive && currentActive.id === projectId) {
        set({
          activeProject: {
            ...currentActive,
            manifestSfxDispositions: updated.manifestSfxDispositions,
            updatedAt: updated.updatedAt,
          },
        });
      }
    });
  },

  patchProjectAudioBindings: async (patch) => {
    const activeProject = get().activeProject;
    if (!activeProject) return;
    const merged: AudioBindings = { ...(activeProject.audioBindings ?? {}), ...patch };
    const optimistic: Project = {
      ...activeProject,
      audioBindings: merged,
      updatedAt: new Date().toISOString(),
    };
    set({ activeProject: optimistic, errorMessage: null });

    await enqueueProjectWrite(async () => {
      const latest = get().activeProject;
      if (!latest || latest.id !== activeProject.id) return;
      const updated = await repository.updateProjectMeta(latest.id, {
        audioBindings: latest.audioBindings ?? merged,
      });
      const projects = await repository.listProjectsWithCounts();
      const postWriteLatest = get().activeProject;
      if (postWriteLatest && postWriteLatest.id === updated.id) {
        set({
          activeProject: {
            ...updated,
            audioBindings: postWriteLatest.audioBindings,
          },
          projects,
          errorMessage: null,
        });
      } else {
        set({ projects, errorMessage: null });
      }
    });
  },

  refreshEntities: async (projectId) => {
    const entities = await repository.listEntities(projectId);
    set({ entities });
  },

  saveEntityRecord: async (entity) => {
    const saved = await repository.saveEntity(entity);
    const entities = await repository.listEntities(saved.projectId);
    set({ entities });
    return saved;
  },

  deleteEntityRecord: async (entityId, projectId) => {
    await repository.deleteEntity(entityId);
    const entities = await repository.listEntities(projectId);
    set({ entities });
  },

  refreshRooms: async (projectId) => {
    const rooms = await repository.listRooms(projectId);
    set({ rooms });
  },

  saveRoomRecord: async (room) => {
    const saved = await repository.saveRoom(room);
    const rooms = await repository.listRooms(saved.projectId);
    set({ rooms });
    return saved;
  },

  deleteRoomRecord: async (roomId, projectId) => {
    await repository.deleteRoom(roomId);
    const rooms = await repository.listRooms(projectId);
    set({ rooms });
  },

  setFocusedRoomId: (roomId) => set({ focusedRoomId: roomId }),

  setImportedPlaytestReport: (report) => {
    persistPlaytestReport(get().activeProject?.id, report);
    set({ importedPlaytestReport: report });
  },

  refreshWorldGraph: async (projectId) => {
    const worldGraph = await repository.getWorldGraph(projectId);
    set({ worldGraph: worldGraph ?? null });
  },

  saveWorldGraphRecord: async (graph) => {
    const saved = await repository.saveWorldGraph(graph);
    set({ worldGraph: saved });
    return saved;
  },

  commitWorldGraphMinimap: async (graph, pngBlob, atlasJson) => {
    const committed = await repository.commitWorldGraphWithMinimap(graph, pngBlob, atlasJson);
    set({ worldGraph: committed });
    return committed;
  },

  refreshGameDataRegistry: async (projectId) => {
    const gameDataRegistry = await repository.getGameDataRegistry(projectId);
    set({ gameDataRegistry: gameDataRegistry ?? null });
  },

  saveGameDataRegistryRecord: async (registry) => {
    const saved = await repository.saveGameDataRegistry(registry);
    set({ gameDataRegistry: saved });
    return saved;
  },

  refreshNarrativeBundle: async (projectId) => {
    const narrativeBundle = await repository.getNarrativeBundle(projectId);
    set({ narrativeBundle: narrativeBundle ?? null });
  },

  saveNarrativeBundleRecord: async (bundle) => {
    const saved = await repository.saveNarrativeBundle(bundle);
    set({ narrativeBundle: saved });
    return saved;
  },

  appendNarrativeFontGlyphs: async (projectId, missingChars) => {
    const updated = await repository.appendNarrativeFontGlyphs(projectId, missingChars);
    const spriteNodes = await repository.listSpriteNodes(projectId);
    set({ narrativeBundle: updated, spriteNodes });
    return updated;
  },

  refreshSliceJobs: async (projectId) => {
    const sliceJobs = await repository.listSliceJobs(projectId);
    set({ sliceJobs });
  },

  saveSliceJobRecord: async (job) => {
    const saved = await repository.saveSliceJob(job);
    const sliceJobs = await repository.listSliceJobs(saved.projectId);
    set({ sliceJobs });
    return saved;
  },

  deleteSliceJobRecord: async (jobId, projectId) => {
    await repository.deleteSliceJob(jobId);
    const sliceJobs = await repository.listSliceJobs(projectId);
    set({ sliceJobs });
  },

  refreshAgentCheckpoints: async (projectId) => {
    const agentCheckpoints = await repository.listAgentCheckpoints(projectId);
    set({ agentCheckpoints });
  },

  refreshSyncTarget: async (projectId) => {
    const target = await repository.getSyncTarget(projectId);
    set({ syncTarget: target ?? null });
  },

  refreshVaultItems: async () => {
    const vaultItems = await repository.listVaultItems();
    set({ vaultItems });
  },

  deleteVaultItemRecord: async (vaultItemId) => {
    await repository.deleteVaultItem(vaultItemId);
    const vaultItems = await repository.listVaultItems();
    set({ vaultItems });
  },

  promoteSpriteToVault: async (node, options) => {
    const saved = await repository.promoteSpriteNodeToVault(node, {
      ...options,
      sourceProjectName: options?.sourceProjectName ?? get().activeProject?.name,
    });
    const vaultItems = await repository.listVaultItems();
    set({ vaultItems });
    return saved;
  },

  promoteShaderToVault: async (name, shaderConfig, options) => {
    const saved = await repository.promoteShaderToVault(name, shaderConfig, {
      ...options,
      sourceProjectName: options?.sourceProjectName ?? get().activeProject?.name,
    });
    const vaultItems = await repository.listVaultItems();
    set({ vaultItems });
    return saved;
  },

  importVaultItemToActiveProject: async (vaultItemId, options) => {
    const activeProject = get().activeProject;
    if (!activeProject) {
      throw new Error('Select or open a project before importing from the Global Vault.');
    }
    const result = await repository.importVaultItemToProject(
      vaultItemId,
      activeProject.id,
      options,
    );
    const [spriteNodes, audioAssets, projects, updatedProject] = await Promise.all([
      repository.listSpriteNodes(activeProject.id),
      repository.listAudioAssets(activeProject.id),
      repository.listProjectsWithCounts(),
      repository.getProject(activeProject.id),
    ]);
    set({
      spriteNodes,
      audioAssets,
      projects,
      ...(updatedProject ? { activeProject: updatedProject } : {}),
    });
    return result;
  },
}));
