import type { AssetClass, SpriteNode } from '../../domain/schemas';
import type { UxMode } from '../../state/uxModeStore';
import type { InspectorTab } from '../../store/useAppStore';

export interface InspectorTabMeta {
  readonly id: InspectorTab;
  readonly label: string;
  readonly shortLabel: string;
  readonly testId: string;
}

export const INSPECTOR_TAB_META: Record<InspectorTab, InspectorTabMeta> = {
  postprocess: {
    id: 'postprocess',
    label: 'Post-Process',
    shortLabel: 'Polish',
    testId: 'inspector-tab-postprocess',
  },
  turnaround: {
    id: 'turnaround',
    label: 'Turnaround Slicer',
    shortLabel: 'Turnaround',
    testId: 'inspector-tab-turnaround',
  },
  normal: {
    id: 'normal',
    label: '2D Lighting & Normal Map',
    shortLabel: 'Normal',
    testId: 'inspector-tab-normal',
  },
  puppet: {
    id: 'puppet',
    label: 'Puppet Warp Animator',
    shortLabel: 'Animate',
    testId: 'inspector-tab-puppet',
  },
  pose: {
    id: 'pose',
    label: 'Pose Keyframer (AI)',
    shortLabel: 'Pose Rig',
    testId: 'inspector-tab-pose',
  },
  sockets: {
    id: 'sockets',
    label: 'Attachment Sockets',
    shortLabel: 'Sockets',
    testId: 'inspector-tab-sockets',
  },
  'vfx-baker': {
    id: 'vfx-baker',
    label: 'VFX Baker',
    shortLabel: 'VFX',
    testId: 'inspector-tab-vfx-baker',
  },
  'tile-slice': {
    id: 'tile-slice',
    label: 'Tile & 9-Slice',
    shortLabel: 'Tile & 9-Slice',
    testId: 'inspector-tab-tile-slice',
  },
  autotile: {
    id: 'autotile',
    label: 'Auto-Tile',
    shortLabel: 'Auto-Tile',
    testId: 'inspector-tab-autotile',
  },
  parallax: {
    id: 'parallax',
    label: 'Parallax BG',
    shortLabel: 'Parallax',
    testId: 'inspector-tab-parallax',
  },
  room: {
    id: 'room',
    label: 'Room & Encounter Prototyper',
    shortLabel: 'Room Builder',
    testId: 'inspector-tab-room',
  },
  'world-map': {
    id: 'world-map',
    label: 'World Map & Softlock Auditor',
    shortLabel: 'World Map',
    testId: 'inspector-tab-world-map',
  },
  'data-foundry': {
    id: 'data-foundry',
    label: 'Game Data Foundry & Balance Lab',
    shortLabel: 'Data Foundry',
    testId: 'inspector-tab-data-foundry',
  },
  'dialogue-l10n': {
    id: 'dialogue-l10n',
    label: 'Dialogue & Localization Studio',
    shortLabel: 'Dialogue & L10n',
    testId: 'inspector-tab-dialogue-l10n',
  },
  'ship-godot': {
    id: 'ship-godot',
    label: 'Ship to Godot (GameKit)',
    shortLabel: 'Ship to Godot',
    testId: 'inspector-tab-ship-godot',
  },
  bmfont: {
    id: 'bmfont',
    label: 'Bitmap Font',
    shortLabel: 'BMFont',
    testId: 'inspector-tab-bmfont',
  },
  uikit: {
    id: 'uikit',
    label: 'Godot 4 UI Kit & Theme',
    shortLabel: 'UI Kit',
    testId: 'inspector-tab-uikit',
  },
  'palette-lut': {
    id: 'palette-lut',
    label: 'Palette-Swap & LUT',
    shortLabel: 'Palette LUT',
    testId: 'inspector-tab-palette-lut',
  },
  collider: {
    id: 'collider',
    label: 'Collider & Hitbox',
    shortLabel: 'Collider',
    testId: 'inspector-tab-collider',
  },
  sandbox: {
    id: 'sandbox',
    label: 'Game Sandbox',
    shortLabel: 'Sandbox',
    testId: 'inspector-tab-sandbox',
  },
  shader: {
    id: 'shader',
    label: 'Godot 4 Shader Studio',
    shortLabel: 'Shader Studio',
    testId: 'inspector-tab-shader',
  },
};

export const ALL_INSPECTOR_TABS: readonly InspectorTab[] = [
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
];

export const CREATOR_ESSENTIAL_INSPECTOR_TABS: readonly InspectorTab[] = [
  'postprocess',
  'room',
  'ship-godot',
];

export const SPECIALIST_WORKSHOP_TABS: readonly InspectorTab[] = ALL_INSPECTOR_TABS.filter(
  (tab) => !CREATOR_ESSENTIAL_INSPECTOR_TABS.includes(tab),
);

export interface SpecialistWorkshopFixItLink {
  readonly tab: InspectorTab;
  readonly testId: string;
  readonly workshopLabel: string;
  readonly fixLabel: string;
  readonly reason: string;
}

export const SPECIALIST_WORKSHOP_FIXIT_LINKS: readonly SpecialistWorkshopFixItLink[] = [
  {
    tab: 'normal',
    testId: 'fixit-workshop-link-normal',
    workshopLabel: '2D Lighting & Normal Map',
    fixLabel: 'Fix it: 2D Lighting & Normal Map',
    reason: 'Adjust Sobel bevel depth or inspect Godot PointLight2D normal baking.',
  },
  {
    tab: 'puppet',
    testId: 'fixit-workshop-link-puppet',
    workshopLabel: 'Puppet Warp Animator',
    fixLabel: 'Fix it: Puppet Warp Animator',
    reason: 'Refine pin-deformed MLS animation frames and loop timing.',
  },
  {
    tab: 'pose',
    testId: 'fixit-workshop-link-pose',
    workshopLabel: 'Pose Keyframer (AI)',
    fixLabel: 'Fix it: Pose Keyframer (AI)',
    reason: 'Adjust OpenPose skeleton rigs for multi-frame character poses.',
  },
  {
    tab: 'sockets',
    testId: 'fixit-workshop-link-sockets',
    workshopLabel: 'Attachment Sockets',
    fixLabel: 'Fix it: Attachment Sockets',
    reason: 'Align weapon_hand, muzzle, or lantern Marker2D attachment points.',
  },
  {
    tab: 'vfx-baker',
    testId: 'fixit-workshop-link-vfx-baker',
    workshopLabel: 'VFX Baker',
    fixLabel: 'Fix it: VFX Baker',
    reason: 'Tune procedural explosion, dash dust, and spark flipbooks.',
  },
  {
    tab: 'tile-slice',
    testId: 'fixit-workshop-link-tile-slice',
    workshopLabel: 'Tile & 9-Slice',
    fixLabel: 'Fix it: Tile & 9-Slice',
    reason: 'Fix 9-slice HUD borders or slice sprite sheets.',
  },
  {
    tab: 'autotile',
    testId: 'fixit-workshop-link-autotile',
    workshopLabel: 'Auto-Tile',
    fixLabel: 'Fix it: Auto-Tile',
    reason: 'Repair 16-tile or 47-tile Godot 4 TerrainSet bitmasks.',
  },
  {
    tab: 'parallax',
    testId: 'fixit-workshop-link-parallax',
    workshopLabel: 'Parallax BG',
    fixLabel: 'Fix it: Parallax BG',
    reason: 'Layer sky, midground, and foreground horizontal wrap speeds.',
  },
  {
    tab: 'world-map',
    testId: 'fixit-workshop-link-world-map',
    workshopLabel: 'World Map & Softlock Auditor',
    fixLabel: 'Fix it: World Map & Softlock Auditor',
    reason: 'Resolve one-way room softlock traps and progression gates.',
  },
  {
    tab: 'data-foundry',
    testId: 'fixit-workshop-link-data-foundry',
    workshopLabel: 'Game Data Foundry & Balance Lab',
    fixLabel: 'Fix it: Game Data Foundry & Balance Lab',
    reason: 'Balance enemy HP/DPS curves via Monte Carlo simulation.',
  },
  {
    tab: 'dialogue-l10n',
    testId: 'fixit-workshop-link-dialogue-l10n',
    workshopLabel: 'Dialogue & Localization Studio',
    fixLabel: 'Fix it: Dialogue & Localization Studio',
    reason: 'Fix missing translations or inspect branching NPC trees.',
  },
  {
    tab: 'bmfont',
    testId: 'fixit-workshop-link-bmfont',
    workshopLabel: 'Bitmap Font',
    fixLabel: 'Fix it: Bitmap Font',
    reason: 'Bake missing Unicode glyphs into the Godot .fnt atlas.',
  },
  {
    tab: 'uikit',
    testId: 'fixit-workshop-link-uikit',
    workshopLabel: 'Godot 4 UI Kit & Theme',
    fixLabel: 'Fix it: Godot 4 UI Kit & Theme',
    reason: 'Customize StyleBoxTexture themes for buttons and panels.',
  },
  {
    tab: 'palette-lut',
    testId: 'fixit-workshop-link-palette-lut',
    workshopLabel: 'Palette-Swap & LUT',
    fixLabel: 'Fix it: Palette-Swap & LUT',
    reason: 'Snap off-palette pixels or author 4x4 Godot color LUT variants.',
  },
  {
    tab: 'collider',
    testId: 'fixit-workshop-link-collider',
    workshopLabel: 'Collider & Hitbox',
    fixLabel: 'Fix it: Collider & Hitbox',
    reason: 'Tune RDP collision hull simplify epsilon and Hitbox2D bounds.',
  },
  {
    tab: 'sandbox',
    testId: 'fixit-workshop-link-sandbox',
    workshopLabel: 'Game Sandbox',
    fixLabel: 'Fix it: Game Sandbox',
    reason: 'Playtest physics, coyote jump timing, and hitboxes in Canvas2D.',
  },
  {
    tab: 'shader',
    testId: 'fixit-workshop-link-shader',
    workshopLabel: 'Godot 4 Shader Studio',
    fixLabel: 'Fix it: Godot 4 Shader Studio',
    reason: 'Edit visual post-process shaders and export .gdshader uniforms.',
  },
  {
    tab: 'turnaround',
    testId: 'fixit-workshop-link-turnaround',
    workshopLabel: 'Turnaround Slicer',
    fixLabel: 'Fix it: Turnaround Slicer',
    reason: 'Split multi-view character sheets into front/side/back frames.',
  },
];

export const ASSET_CLASS_OPTIONS: readonly { value: AssetClass; label: string }[] = [
  { value: 'character', label: 'Character' },
  { value: 'prop', label: 'Prop' },
  { value: 'tile', label: 'Tile / Terrain' },
  { value: 'ui-panel', label: 'UI Panel' },
  { value: 'vfx', label: 'VFX' },
];

export function inferAssetClass(
  node?: Pick<SpriteNode, 'assetClass' | 'nineSlice' | 'seamlessTile'>,
): AssetClass {
  if (node?.assetClass) return node.assetClass;
  if (node?.nineSlice?.enabled) return 'ui-panel';
  if (node?.seamlessTile?.isSeamlessTile) return 'tile';
  return 'character';
}

export function resolveInspectorTabs(
  assetClass: AssetClass,
  isTurnaroundSheet: boolean,
  uxMode: UxMode = 'pro',
  activeDeepLinkTab?: InspectorTab,
): {
  primary: InspectorTab[];
  overflow: InspectorTab[];
  hiddenSpecialistTabs: InspectorTab[];
} {
  if (uxMode === 'creator') {
    const deepLinkedSpecialist =
      activeDeepLinkTab && SPECIALIST_WORKSHOP_TABS.includes(activeDeepLinkTab)
        ? activeDeepLinkTab
        : undefined;
    const primary: InspectorTab[] = deepLinkedSpecialist
      ? [...CREATOR_ESSENTIAL_INSPECTOR_TABS, deepLinkedSpecialist]
      : [...CREATOR_ESSENTIAL_INSPECTOR_TABS];
    const hiddenSpecialistTabs = SPECIALIST_WORKSHOP_TABS.filter(
      (tab) => tab !== deepLinkedSpecialist,
    );
    return {
      primary,
      overflow: [],
      hiddenSpecialistTabs,
    };
  }

  let primary: InspectorTab[];
  switch (assetClass) {
    case 'prop':
      primary = ['postprocess', 'normal', 'sockets', 'collider', 'palette-lut', 'sandbox'];
      break;
    case 'tile':
      primary = [
        'postprocess',
        'tile-slice',
        'autotile',
        'parallax',
        'room',
        'normal',
        'palette-lut',
      ];
      break;
    case 'ui-panel':
      primary = ['postprocess', 'tile-slice', 'bmfont', 'uikit', 'palette-lut'];
      break;
    case 'vfx':
      primary = [
        'postprocess',
        'vfx-baker',
        'shader',
        'puppet',
        'sockets',
        'palette-lut',
        'sandbox',
      ];
      break;
    case 'character':
    default:
      primary = [
        'postprocess',
        'normal',
        'puppet',
        'pose',
        'sockets',
        'collider',
        'palette-lut',
        'sandbox',
        'shader',
      ];
      break;
  }

  if (isTurnaroundSheet && !primary.includes('turnaround')) {
    primary = ['postprocess', 'turnaround', ...primary.slice(1)];
  }

  const primarySet = new Set(primary);
  const overflow = ALL_INSPECTOR_TABS.filter((tab) => !primarySet.has(tab));
  return { primary, overflow, hiddenSpecialistTabs: [] };
}
