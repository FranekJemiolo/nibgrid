import { repository } from '../db/database';
import type { PixelTool } from '../processing/pixelEditorCore';
import { PlaytestReportSchema, type PlaytestReport } from '../processing/playtestTriage';

export type InspectorTab =
  | 'postprocess'
  | 'normal'
  | 'puppet'
  | 'pose'
  | 'sockets'
  | 'vfx-baker'
  | 'tile-slice'
  | 'autotile'
  | 'parallax'
  | 'room'
  | 'world-map'
  | 'data-foundry'
  | 'dialogue-l10n'
  | 'ship-godot'
  | 'bmfont'
  | 'uikit'
  | 'palette-lut'
  | 'collider'
  | 'sandbox'
  | 'shader'
  | 'turnaround';

export type ScreenRoute =
  | { screen: 'hub' }
  | { screen: 'bible'; projectId: string }
  | { screen: 'studio'; projectId: string }
  | {
      screen: 'inspector';
      projectId: string;
      nodeId: string;
      initialTab?: InspectorTab;
      initialPixelTool?: PixelTool;
    }
  | { screen: 'atlas'; projectId: string }
  | {
      screen: 'audio';
      projectId: string;
      initialSourceTab?: 'presets' | 'mic-sketch';
      cueSlug?: string;
      cuePrompt?: string;
    }
  | { screen: 'audit'; projectId: string }
  | { screen: 'entities'; projectId: string; playtestEntityId?: string }
  | { screen: 'world'; projectId: string }
  | { screen: 'data'; projectId: string }
  | { screen: 'dialogue'; projectId: string }
  | { screen: 'ship'; projectId: string }
  | { screen: 'director'; projectId: string }
  | { screen: 'vault'; projectId?: string };

export interface InlineAgentTarget {
  readonly kind: 'sprite' | 'entity' | 'room';
  readonly id: string;
  readonly slug: string;
}

const VALID_PIXEL_TOOLS = new Set<PixelTool>([
  'pencil',
  'eraser',
  'eyedropper',
  'fill',
  'mask-brush',
  'mask-eraser',
]);

const VALID_INSPECTOR_TABS = new Set<InspectorTab>([
  'postprocess',
  'normal',
  'puppet',
  'pose',
  'sockets',
  'vfx-baker',
  'tile-slice',
  'autotile',
  'parallax',
  'room',
  'world-map',
  'data-foundry',
  'dialogue-l10n',
  'ship-godot',
  'bmfont',
  'uikit',
  'palette-lut',
  'collider',
  'sandbox',
  'shader',
  'turnaround',
]);

export function parseHashRoute(hash: string): ScreenRoute {
  const raw = hash.replace(/^#/, '');
  const [cleaned, query] = raw.split('?');
  const path = cleaned ?? '';
  const bibleMatch = /^\/project\/([^/]+)\/bible$/.exec(path);
  if (bibleMatch?.[1]) {
    return { screen: 'bible', projectId: bibleMatch[1] };
  }
  const studioMatch = /^\/project\/([^/]+)\/studio$/.exec(path);
  if (studioMatch?.[1]) {
    return { screen: 'studio', projectId: studioMatch[1] };
  }
  const inspectorMatch = /^\/project\/([^/]+)\/inspector\/([^/]+)$/.exec(path);
  if (inspectorMatch?.[1] && inspectorMatch[2]) {
    const params = query ? new URLSearchParams(query) : null;
    const rawTab = params?.get('tab') as InspectorTab | null;
    const initialTab = rawTab && VALID_INSPECTOR_TABS.has(rawTab) ? rawTab : undefined;
    const rawTool = params?.get('tool') as PixelTool | null;
    const initialPixelTool = rawTool && VALID_PIXEL_TOOLS.has(rawTool) ? rawTool : undefined;
    return {
      screen: 'inspector',
      projectId: inspectorMatch[1],
      nodeId: inspectorMatch[2],
      ...(initialTab ? { initialTab } : {}),
      ...(initialPixelTool ? { initialPixelTool } : {}),
    };
  }
  const atlasMatch = /^\/project\/([^/]+)\/atlas$/.exec(path);
  if (atlasMatch?.[1]) {
    return { screen: 'atlas', projectId: atlasMatch[1] };
  }
  const audioMatch = /^\/project\/([^/]+)\/audio$/.exec(path);
  if (audioMatch?.[1]) {
    const params = query ? new URLSearchParams(query) : null;
    const rawMode = params?.get('mode');
    const initialSourceTab =
      rawMode === 'hum' || rawMode === 'mic-sketch' ? 'mic-sketch' : undefined;
    const cueSlug = params?.get('cue')?.trim() || undefined;
    const cuePrompt = params?.get('prompt')?.trim() || undefined;
    return {
      screen: 'audio',
      projectId: audioMatch[1],
      ...(initialSourceTab ? { initialSourceTab } : {}),
      ...(cueSlug ? { cueSlug } : {}),
      ...(cuePrompt ? { cuePrompt } : {}),
    };
  }
  const auditMatch = /^\/project\/([^/]+)\/audit$/.exec(path);
  if (auditMatch?.[1]) {
    return { screen: 'audit', projectId: auditMatch[1] };
  }
  const entitiesMatch = /^\/project\/([^/]+)\/entities$/.exec(path);
  if (entitiesMatch?.[1]) {
    const params = query ? new URLSearchParams(query) : null;
    const playtestEntityId = params?.get('playtest')?.trim() || undefined;
    return {
      screen: 'entities',
      projectId: entitiesMatch[1],
      ...(playtestEntityId ? { playtestEntityId } : {}),
    };
  }
  const projectVaultMatch = /^\/project\/([^/]+)\/vault$/.exec(path);
  if (projectVaultMatch?.[1]) {
    return { screen: 'vault', projectId: projectVaultMatch[1] };
  }
  const worldMatch = /^\/project\/([^/]+)\/world$/.exec(path);
  if (worldMatch?.[1]) {
    return { screen: 'world', projectId: worldMatch[1] };
  }
  const dataMatch = /^\/project\/([^/]+)\/data$/.exec(path);
  if (dataMatch?.[1]) {
    return { screen: 'data', projectId: dataMatch[1] };
  }
  const dialogueMatch = /^\/project\/([^/]+)\/dialogue$/.exec(path);
  if (dialogueMatch?.[1]) {
    return { screen: 'dialogue', projectId: dialogueMatch[1] };
  }
  const shipMatch = /^\/project\/([^/]+)\/ship$/.exec(path);
  if (shipMatch?.[1]) {
    return { screen: 'ship', projectId: shipMatch[1] };
  }
  const directorMatch = /^\/project\/([^/]+)\/director$/.exec(path);
  if (directorMatch?.[1]) {
    return { screen: 'director', projectId: directorMatch[1] };
  }
  if (path === '/vault') {
    return { screen: 'vault' };
  }
  return { screen: 'hub' };
}

export function formatHashRoute(route: ScreenRoute): string {
  if (route.screen === 'bible') {
    return `#/project/${route.projectId}/bible`;
  }
  if (route.screen === 'studio') {
    return `#/project/${route.projectId}/studio`;
  }
  if (route.screen === 'inspector') {
    const base = `#/project/${route.projectId}/inspector/${route.nodeId}`;
    const sp = new URLSearchParams();
    if (route.initialTab) sp.set('tab', route.initialTab);
    if (route.initialPixelTool) sp.set('tool', route.initialPixelTool);
    const qs = sp.toString();
    return qs ? `${base}?${qs}` : base;
  }
  if (route.screen === 'atlas') {
    return `#/project/${route.projectId}/atlas`;
  }
  if (route.screen === 'audio') {
    const base = `#/project/${route.projectId}/audio`;
    const sp = new URLSearchParams();
    if (route.initialSourceTab === 'mic-sketch') sp.set('mode', 'hum');
    if (route.cueSlug) sp.set('cue', route.cueSlug);
    if (route.cuePrompt) sp.set('prompt', route.cuePrompt);
    const qs = sp.toString();
    return qs ? `${base}?${qs}` : base;
  }
  if (route.screen === 'audit') {
    return `#/project/${route.projectId}/audit`;
  }
  if (route.screen === 'entities') {
    const base = `#/project/${route.projectId}/entities`;
    return route.playtestEntityId
      ? `${base}?playtest=${encodeURIComponent(route.playtestEntityId)}`
      : base;
  }
  if (route.screen === 'world') {
    return `#/project/${route.projectId}/world`;
  }
  if (route.screen === 'data') {
    return `#/project/${route.projectId}/data`;
  }
  if (route.screen === 'dialogue') {
    return `#/project/${route.projectId}/dialogue`;
  }
  if (route.screen === 'ship') {
    return `#/project/${route.projectId}/ship`;
  }
  if (route.screen === 'director') {
    return `#/project/${route.projectId}/director`;
  }
  if (route.screen === 'vault') {
    return route.projectId ? `#/project/${route.projectId}/vault` : '#/vault';
  }
  return '#/';
}

export const BUDGET_CAP_STORAGE_KEY = 'nibgrid.budgetCapUsd.v1';
const PLAYTEST_REPORT_STORAGE_PREFIX = 'nibgrid.playtestReport.';

export function loadPersistedPlaytestReport(projectId: string): PlaytestReport | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${PLAYTEST_REPORT_STORAGE_PREFIX}${projectId}`);
    if (!raw) return null;
    const parsed = PlaytestReportSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function persistPlaytestReport(
  projectId: string | undefined,
  report: PlaytestReport | null,
): void {
  if (typeof window === 'undefined' || !projectId) return;
  try {
    const key = `${PLAYTEST_REPORT_STORAGE_PREFIX}${projectId}`;
    if (report === null) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(report));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function loadPersistedBudgetCap(): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(BUDGET_CAP_STORAGE_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

export async function loadEmptyProjectWorkspaceSlice() {
  return {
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
  };
}

export async function loadProjectWorkspaceSlice(projectId: string) {
  const [
    spriteNodes,
    audioAssets,
    entities,
    rooms,
    sliceJobs,
    agentCheckpoints,
    syncTarget,
    worldGraph,
    gameDataRegistry,
    narrativeBundle,
  ] = await Promise.all([
    repository.listSpriteNodes(projectId),
    repository.listAudioAssets(projectId),
    repository.listEntities(projectId),
    repository.listRooms(projectId),
    repository.listSliceJobs(projectId),
    repository.listAgentCheckpoints(projectId),
    repository.getSyncTarget(projectId),
    repository.getWorldGraph(projectId),
    repository.getGameDataRegistry(projectId),
    repository.getNarrativeBundle(projectId),
  ]);
  return {
    spriteNodes,
    audioAssets,
    entities,
    rooms,
    worldGraph: worldGraph ?? null,
    gameDataRegistry: gameDataRegistry ?? null,
    narrativeBundle: narrativeBundle ?? null,
    sliceJobs,
    agentCheckpoints,
    syncTarget: syncTarget ?? null,
  };
}
