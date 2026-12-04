import type { MutableRefObject } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  Gamepad2,
  PanelRightClose,
  PanelRightOpen,
  Scissors,
  Sun,
} from 'lucide-react';
import type { AssetClass, Project, SpriteNode } from '../../domain/schemas';
import type { InspectorTab } from '../../store/useAppStore';
import {
  ASSET_CLASS_OPTIONS,
  CREATOR_ESSENTIAL_INSPECTOR_TABS,
  INSPECTOR_TAB_META,
} from './workspaceTabs';

export interface PostProcessHeaderBarProps {
  readonly activeProject: Project;
  readonly targetNode: SpriteNode;
  readonly assetClass: AssetClass;
  readonly resolvedTabs: {
    readonly primary: readonly InspectorTab[];
    readonly overflow: readonly InspectorTab[];
    readonly hiddenSpecialistTabs: readonly InspectorTab[];
  };
  readonly inspectorTab: InspectorTab;
  readonly overflowOpen: boolean;
  readonly overflowMenuRef: MutableRefObject<HTMLDivElement | null>;
  readonly activeTabInOverflow: boolean;
  readonly processedSize: { readonly width: number; readonly height: number };
  readonly uxMode: 'creator' | 'pro';
  readonly deepLinkedSpecialistTab: InspectorTab | undefined;
  readonly hasSpriteBuffer: boolean;
  readonly drawerCollapsed: boolean;
  readonly isProcessing: boolean;
  readonly workerError: string | null;
  readonly tabButtonStyle: (tab: InspectorTab, active: boolean) => string;
  readonly onBackToStudio: () => void;
  readonly onAssetClassChange: (nextClass: AssetClass) => Promise<void>;
  readonly onSelectTab: (tab: InspectorTab) => void;
  readonly onToggleOverflow: () => void;
  readonly onSetUxMode: (mode: 'creator' | 'pro') => void;
  readonly onReturnCreatorHome: (tab: InspectorTab) => void;
  readonly onOpenLightingBaker: () => void;
  readonly onToggleDrawer: () => void;
}

export function PostProcessHeaderBar({
  activeProject,
  targetNode,
  assetClass,
  resolvedTabs,
  inspectorTab,
  overflowOpen,
  overflowMenuRef,
  activeTabInOverflow,
  processedSize,
  uxMode,
  deepLinkedSpecialistTab,
  hasSpriteBuffer,
  drawerCollapsed,
  isProcessing,
  workerError,
  tabButtonStyle,
  onBackToStudio,
  onAssetClassChange,
  onSelectTab,
  onToggleOverflow,
  onSetUxMode,
  onReturnCreatorHome,
  onOpenLightingBaker,
  onToggleDrawer,
}: PostProcessHeaderBarProps) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] px-4 py-2">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            data-testid="back-to-studio-btn"
            onClick={onBackToStudio}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Sprite Studio
          </button>
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Post-Process &amp; Export Inspector
            </h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              Node {targetNode.kind} · seed #{targetNode.generationMeta.seed}
            </p>
          </div>
          <label className="ml-1 flex items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-slate-300">
            <span className="text-[10px] tracking-wide text-[var(--text-muted)] uppercase">
              Class
            </span>
            <select
              data-testid="inspector-asset-class-select"
              value={assetClass}
              onChange={(e) => void onAssetClassChange(e.target.value as AssetClass)}
              className="bg-transparent font-medium text-[#F5B82E] outline-none"
            >
              {ASSET_CLASS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} className="bg-[#18181B] text-[#E4E4E7]">
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-0.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-well)] p-0.5 text-xs">
            {resolvedTabs.primary.map((tabId) => {
              const meta = INSPECTOR_TAB_META[tabId];
              return (
                <button
                  key={tabId}
                  type="button"
                  data-testid={meta.testId}
                  title={meta.label}
                  onClick={() => onSelectTab(tabId)}
                  className={`inline-flex items-center gap-1 rounded px-2 py-1 font-medium whitespace-nowrap transition-colors ${tabButtonStyle(
                    tabId,
                    inspectorTab === tabId,
                  )}`}
                >
                  {tabId === 'sandbox' && <Gamepad2 className="h-3.5 w-3.5" />}
                  {tabId === 'turnaround' && <Scissors className="h-3.5 w-3.5" />}
                  {meta.shortLabel}
                </button>
              );
            })}

            {resolvedTabs.overflow.length > 0 && (
              <div ref={overflowMenuRef} className="relative">
                <button
                  type="button"
                  data-testid="inspector-more-tools-btn"
                  aria-expanded={overflowOpen}
                  onClick={onToggleOverflow}
                  className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition-colors ${
                    activeTabInOverflow
                      ? 'bg-[var(--accent-primary)]/20 text-[#F5B82E] ring-1 ring-[var(--accent-primary)]/40'
                      : 'text-[var(--text-muted)] hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <span>
                    {activeTabInOverflow
                      ? `+ Tools (${INSPECTOR_TAB_META[inspectorTab].shortLabel})`
                      : '+ Tools'}
                  </span>
                  <ChevronDown className="h-3 w-3" />
                </button>

                {overflowOpen && (
                  <div
                    data-testid="inspector-overflow-menu"
                    className="absolute right-0 z-40 mt-1.5 w-52 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-1 shadow-2xl"
                  >
                    {resolvedTabs.overflow.map((tabId) => {
                      const meta = INSPECTOR_TAB_META[tabId];
                      const active = inspectorTab === tabId;
                      return (
                        <button
                          key={tabId}
                          type="button"
                          data-testid={meta.testId}
                          onClick={() => onSelectTab(tabId)}
                          className={`flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors ${
                            active
                              ? 'bg-[var(--accent-primary)]/20 font-semibold text-[#F5B82E]'
                              : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                          }`}
                        >
                          {tabId === 'sandbox' && <Gamepad2 className="h-3.5 w-3.5" />}
                          {tabId === 'turnaround' && <Scissors className="h-3.5 w-3.5" />}
                          <span>{meta.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <span
            data-testid="processed-dimensions-badge"
            className="tabular-nums rounded border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/15 px-2.5 py-1 font-mono text-xs font-semibold text-[#F5B82E]"
          >
            {processedSize.width}×{processedSize.height}
          </span>
          {uxMode === 'creator' && resolvedTabs.hiddenSpecialistTabs.length > 0 && (
            <div
              data-testid="creator-hidden-workshops-badge"
              className="inline-flex items-center gap-1.5 rounded border border-indigo-500/35 bg-indigo-500/10 px-2 py-1 text-[11px] text-indigo-200"
            >
              <span>
                {resolvedTabs.hiddenSpecialistTabs.length} specialist workshops hidden in Creator
                Mode
              </span>
              <button
                type="button"
                data-testid="inspector-switch-to-pro-btn"
                onClick={() => onSetUxMode('pro')}
                className="underline hover:text-white"
              >
                Show All (Pro)
              </button>
            </div>
          )}
          {uxMode === 'creator' && deepLinkedSpecialistTab && (
            <div
              data-testid="creator-deeplink-workshop-banner"
              className="inline-flex items-center gap-1.5 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[11px] text-amber-200"
            >
              <span>Fix-It Deep Link: {INSPECTOR_TAB_META[deepLinkedSpecialistTab].label}</span>
              <button
                type="button"
                onClick={() =>
                  onReturnCreatorHome(CREATOR_ESSENTIAL_INSPECTOR_TABS[0] ?? 'postprocess')
                }
                className="underline hover:text-white"
              >
                Done
              </button>
            </div>
          )}
          {hasSpriteBuffer && (
            <button
              type="button"
              data-testid="open-lighting-baker-btn"
              onClick={onOpenLightingBaker}
              className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-500/25"
            >
              <Sun className="h-3.5 w-3.5" />
              Lighting Baker
            </button>
          )}
          {inspectorTab === 'postprocess' && (
            <button
              type="button"
              data-testid="inspector-drawer-toggle"
              onClick={onToggleDrawer}
              className="hidden items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-1 text-xs text-slate-300 hover:bg-slate-700 lg:inline-flex"
              aria-label={drawerCollapsed ? 'Show inspector drawer' : 'Hide inspector drawer'}
              title={drawerCollapsed ? 'Show inspector drawer' : 'Hide inspector drawer'}
            >
              {drawerCollapsed ? (
                <PanelRightOpen className="h-3.5 w-3.5" />
              ) : (
                <PanelRightClose className="h-3.5 w-3.5" />
              )}
            </button>
          )}
          {isProcessing && (
            <span className="text-xs text-amber-300" data-project-id={activeProject.id}>
              Processing in Worker...
            </span>
          )}
        </div>
      </div>

      {workerError && (
        <div className="border-b border-rose-500/40 bg-rose-950/70 px-4 py-2 text-xs text-rose-200">
          {workerError}
        </div>
      )}
    </>
  );
}
