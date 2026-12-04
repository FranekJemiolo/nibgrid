import type { MutableRefObject } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FolderSync,
  GitBranch,
  KeyRound,
  MapPin,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type { WorldAuditReport, WorldGraph, WorldRoomNode } from '../../world/worldGraphCore';

export interface WorldMapSidebarProps {
  readonly errorMsg: string | null;
  readonly statusNotice: string | null;
  readonly auditReport: WorldAuditReport;
  readonly auditRunCount: number;
  readonly effectiveGraph: WorldGraph;
  readonly selectedRoom: WorldRoomNode | null;
  readonly grantsInput: string;
  readonly edgeFromId: string;
  readonly edgeToId: string;
  readonly edgeBidirectional: boolean;
  readonly edgeFlagsInput: string;
  readonly minimapCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  readonly isBaking: boolean;
  readonly isSyncing: boolean;
  readonly biomeCampaignSummary: string | null;
  readonly onExpandMultiBiomeCampaign: () => Promise<void>;
  readonly onRunAudit: () => Promise<void>;
  readonly openRoomInBuilder: (roomId: string) => void;
  readonly onToggleStart: (roomId: string) => Promise<void>;
  readonly onToggleGoal: (roomId: string) => Promise<void>;
  readonly onChangeGrantsInput: (v: string) => void;
  readonly onApplyRoomGrants: () => Promise<void>;
  readonly onChangeEdgeFromId: (v: string) => void;
  readonly onChangeEdgeToId: (v: string) => void;
  readonly onChangeEdgeBidirectional: (v: boolean) => void;
  readonly onChangeEdgeFlagsInput: (v: string) => void;
  readonly onAddEdge: () => Promise<void>;
  readonly onDeleteEdge: (edgeId: string) => Promise<void>;
  readonly onBakeMinimap: () => Promise<void>;
  readonly onSyncWorldToGodot: () => Promise<void>;
}

export function WorldMapSidebar({
  errorMsg,
  statusNotice,
  auditReport,
  auditRunCount,
  effectiveGraph,
  selectedRoom,
  grantsInput,
  edgeFromId,
  edgeToId,
  edgeBidirectional,
  edgeFlagsInput,
  minimapCanvasRef,
  isBaking,
  isSyncing,
  biomeCampaignSummary,
  onExpandMultiBiomeCampaign,
  onRunAudit,
  openRoomInBuilder,
  onToggleStart,
  onToggleGoal,
  onChangeGrantsInput,
  onApplyRoomGrants,
  onChangeEdgeFromId,
  onChangeEdgeToId,
  onChangeEdgeBidirectional,
  onChangeEdgeFlagsInput,
  onAddEdge,
  onDeleteEdge,
  onBakeMinimap,
  onSyncWorldToGodot,
}: WorldMapSidebarProps) {
  return (
    <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
      {errorMsg && (
        <div className="rounded border border-rose-500/40 bg-rose-950/60 px-2.5 py-1.5 text-[11px] text-rose-200">
          {errorMsg}
        </div>
      )}
      {statusNotice && (
        <div
          data-testid="world-status-notice"
          className="rounded border border-emerald-500/40 bg-emerald-950/40 px-2.5 py-1.5 text-[11px] text-emerald-200"
        >
          {statusNotice}
        </div>
      )}

      {/* 1-Click Softlock Audit Panel */}
      <section
        data-testid="world-audit-panel"
        className="space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-white uppercase">
            {auditReport.ok ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
            )}
            Softlock Audit
          </h3>
          <span
            data-testid="world-audit-status"
            data-audit-runs={auditRunCount}
            className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
              auditReport.ok
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-amber-500/20 text-amber-200'
            }`}
          >
            {auditReport.ok ? 'OK' : 'Issues Found'}
          </span>
        </div>

        <button
          type="button"
          data-testid="world-run-audit-btn"
          onClick={() => void onRunAudit()}
          className="flex w-full items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Run Softlock Audit
        </button>

        <button
          type="button"
          data-testid="expand-multibiome-btn"
          onClick={() => void onExpandMultiBiomeCampaign()}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-teal-500/45 bg-teal-500/15 px-3 py-1.5 text-xs font-semibold text-teal-200 hover:bg-teal-500/25"
        >
          <GitBranch className="h-3.5 w-3.5" />
          Expand 3-Biome Campaign (6 Rooms)
        </button>

        {biomeCampaignSummary && (
          <div
            data-testid="biome-campaign-summary"
            className="rounded border border-teal-500/35 bg-teal-950/30 px-2.5 py-1.5 text-[11px] text-teal-200"
          >
            {biomeCampaignSummary}
          </div>
        )}

        <div className="space-y-1 text-[11px] text-slate-300">
          <div className="flex justify-between gap-2">
            <span className="text-slate-400">Progression</span>
            <span
              data-testid="world-audit-progression"
              className="truncate font-mono text-emerald-300"
            >
              {auditReport.progressionOrder.length > 0
                ? auditReport.progressionOrder.join(' → ')
                : 'None'}
            </span>
          </div>

          <div data-testid="world-audit-unreachable" className="space-y-1">
            {auditReport.unreachableRoomIds.map((rid) => {
              const label = effectiveGraph.rooms.find((r) => r.roomId === rid)?.label ?? rid;
              return (
                <button
                  key={rid}
                  type="button"
                  onClick={() => openRoomInBuilder(rid)}
                  className="flex w-full items-center justify-between rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-left text-[11px] text-amber-200 hover:bg-amber-500/20"
                >
                  <span>Unreachable: {label}</span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </button>
              );
            })}
          </div>

          <div data-testid="world-audit-traps" className="space-y-1">
            {auditReport.softlockTrapRoomIds.map((rid) => {
              const label = effectiveGraph.rooms.find((r) => r.roomId === rid)?.label ?? rid;
              return (
                <button
                  key={rid}
                  type="button"
                  onClick={() => openRoomInBuilder(rid)}
                  className="flex w-full items-center justify-between rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-left text-[11px] text-rose-200 hover:bg-rose-500/20"
                >
                  <span>
                    <AlertTriangle className="mr-1 inline h-3 w-3" />
                    Softlock Trap: {label}
                  </span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Selected Room Editor */}
      {selectedRoom && (
        <section className="space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-white uppercase">
              <MapPin className="h-3.5 w-3.5 text-[#F5B82E]" />
              {selectedRoom.label}
            </h3>
            <button
              type="button"
              data-testid="world-open-room-btn"
              onClick={() => openRoomInBuilder(selectedRoom.roomId)}
              className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] px-2 py-0.5 text-[10px] text-slate-300 hover:text-white"
            >
              <ExternalLink className="h-3 w-3" />
              Room Builder
            </button>
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-200">
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                data-testid="world-room-start-toggle"
                checked={Boolean(selectedRoom.isStart)}
                onChange={() => void onToggleStart(selectedRoom.roomId)}
                className="accent-emerald-400"
              />
              Start Hub
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                data-testid="world-room-goal-toggle"
                checked={Boolean(selectedRoom.isGoal)}
                onChange={() => void onToggleGoal(selectedRoom.roomId)}
                className="accent-rose-400"
              />
              Goal Room
            </label>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] text-slate-300">
              <KeyRound className="mr-1 inline h-3 w-3 text-[#F5B82E]" />
              Grants Flags / Keys (comma-separated)
            </label>
            <div className="flex gap-1.5">
              <input
                type="text"
                data-testid="world-room-grants-input"
                value={grantsInput}
                onChange={(e) => onChangeGrantsInput(e.target.value)}
                placeholder="e.g. red_key, double_jump"
                className="min-w-0 flex-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2 py-1 font-mono text-xs text-white focus:border-[#F5B82E] focus:outline-none"
              />
              <button
                type="button"
                data-testid="world-room-grants-apply"
                onClick={() => void onApplyRoomGrants()}
                className="rounded bg-[#F5B82E] px-2.5 py-1 text-xs font-semibold text-zinc-950 hover:bg-[#fbcb57]"
              >
                Apply
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Portal Link Composer */}
      <section className="space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-3">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold text-white uppercase">
          <GitBranch className="h-3.5 w-3.5 text-sky-400" />
          Portal Transitions
        </h3>

        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-0.5 text-[10px] text-slate-400">
            <span>From Room</span>
            <select
              data-testid="world-edge-from-select"
              value={edgeFromId}
              onChange={(e) => onChangeEdgeFromId(e.target.value)}
              className="w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-1.5 py-1 text-xs text-white"
            >
              {effectiveGraph.rooms.map((r) => (
                <option key={r.roomId} value={r.roomId}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-0.5 text-[10px] text-slate-400">
            <span>To Room</span>
            <select
              data-testid="world-edge-to-select"
              value={edgeToId}
              onChange={(e) => onChangeEdgeToId(e.target.value)}
              className="w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-1.5 py-1 text-xs text-white"
            >
              {effectiveGraph.rooms.map((r) => (
                <option key={r.roomId} value={r.roomId}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex items-center justify-between gap-2 text-xs text-slate-200">
          <label className="inline-flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              data-testid="world-edge-bidirectional-toggle"
              checked={edgeBidirectional}
              onChange={(e) => onChangeEdgeBidirectional(e.target.checked)}
              className="accent-[#F5B82E]"
            />
            Bidirectional
          </label>
          <input
            type="text"
            data-testid="world-edge-flags-input"
            value={edgeFlagsInput}
            onChange={(e) => onChangeEdgeFlagsInput(e.target.value)}
            placeholder="Requires: red_key"
            className="w-36 rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2 py-1 font-mono text-[11px] text-white"
          />
        </div>

        <button
          type="button"
          data-testid="world-add-edge-btn"
          disabled={effectiveGraph.rooms.length < 2}
          onClick={() => void onAddEdge()}
          className="flex w-full items-center justify-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Portal Link
        </button>

        {effectiveGraph.edges.length > 0 && (
          <div className="max-h-28 space-y-1 overflow-y-auto pt-1">
            {effectiveGraph.edges.map((edge) => {
              const fromLabel =
                effectiveGraph.rooms.find((r) => r.roomId === edge.fromRoomId)?.label ??
                edge.fromRoomId;
              const toLabel =
                effectiveGraph.rooms.find((r) => r.roomId === edge.toRoomId)?.label ??
                edge.toRoomId;
              return (
                <div
                  key={edge.id}
                  className="flex items-center justify-between gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2 py-1 text-[10px] text-slate-300"
                >
                  <span className="truncate font-mono">
                    {fromLabel} {edge.bidirectional ? '↔' : '→'} {toLabel}
                    {edge.requiredFlags.length > 0 ? ` [${edge.requiredFlags.join(',')}]` : ''}
                  </span>
                  <button
                    type="button"
                    data-testid={`world-edge-delete-${edge.id}`}
                    onClick={() => void onDeleteEdge(edge.id)}
                    className="text-slate-400 hover:text-rose-400"
                    aria-label={`Delete portal ${edge.id}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Baked Pixel-Art Minimap & Godot Sync */}
      <section className="space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-3">
        <h3 className="text-xs font-semibold text-white uppercase">Pixel-Art Minimap &amp; Sync</h3>
        <div className="flex min-h-[112px] items-center justify-center rounded border border-[var(--border-hairline)] bg-[#0b0d14] p-2">
          <canvas
            ref={minimapCanvasRef}
            data-testid="world-minimap-canvas"
            style={{ imageRendering: 'pixelated' }}
            className="max-h-36 max-w-full"
          />
        </div>
        <div className="grid grid-cols-1 gap-2">
          <button
            type="button"
            data-testid="world-bake-minimap-btn"
            disabled={isBaking || effectiveGraph.rooms.length === 0}
            onClick={() => void onBakeMinimap()}
            className="flex w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-45"
          >
            {isBaking ? 'Baking Minimap...' : 'Bake Minimap & Save'}
          </button>
          <button
            type="button"
            data-testid="world-sync-godot-btn"
            disabled={isSyncing || effectiveGraph.rooms.length === 0}
            onClick={() => void onSyncWorldToGodot()}
            className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[#F5B82E]/50 bg-[#F5B82E]/15 px-3 py-1.5 text-xs font-semibold text-[#F5B82E] hover:bg-[#F5B82E]/25 disabled:opacity-45"
          >
            <FolderSync className="h-3.5 w-3.5" />
            {isSyncing ? 'Syncing World...' : 'Sync World & Portals to Godot'}
          </button>
        </div>
      </section>
    </aside>
  );
}
