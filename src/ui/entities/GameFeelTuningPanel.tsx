import { Gauge, Sparkles } from 'lucide-react';
import {
  BUILTIN_FEEL_PRESET_IDS,
  FEEL_PRESET_LABELS,
  computeAnalyticJumpAirTimeSec,
  computeAnalyticJumpApexPx,
  getFeelPreset,
  type BuiltinFeelPresetId,
  type FeelProfile,
} from '../../domain/feelProfile';

export interface GameFeelTuningPanelProps {
  readonly value: FeelProfile;
  readonly onChange: (next: FeelProfile) => void;
  readonly testIdPrefix?: string;
  readonly disabled?: boolean;
  readonly compact?: boolean;
  readonly extraActionLabel?: string;
  readonly onExtraAction?: (profile: FeelProfile) => void;
}

interface FeelParamField {
  readonly key: keyof Omit<FeelProfile, 'preset'>;
  readonly label: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

const FEEL_PARAM_FIELDS: readonly FeelParamField[] = [
  { key: 'move_speed', label: 'Move Speed', unit: 'px/s', min: 20, max: 600, step: 5 },
  { key: 'jump_velocity', label: 'Jump Velocity', unit: 'px/s', min: -900, max: -40, step: 10 },
  { key: 'gravity_up', label: 'Gravity Up', unit: 'px/s²', min: 100, max: 3000, step: 25 },
  { key: 'gravity_down', label: 'Gravity Down', unit: 'px/s²', min: 100, max: 3600, step: 25 },
  { key: 'coyote_time', label: 'Coyote Time', unit: 's', min: 0, max: 0.5, step: 0.01 },
  { key: 'jump_buffer', label: 'Jump Buffer', unit: 's', min: 0, max: 0.5, step: 0.01 },
  { key: 'variable_jump_height', label: 'Var Jump Cut', unit: '0..1', min: 0, max: 1, step: 0.05 },
  { key: 'acceleration', label: 'Acceleration', unit: 'px/s²', min: 50, max: 6000, step: 50 },
  { key: 'friction', label: 'Friction', unit: 'px/s²', min: 50, max: 6000, step: 50 },
  { key: 'hitstop', label: 'Hitstop', unit: 's', min: 0, max: 0.3, step: 0.005 },
  { key: 'camera_smoothing', label: 'Cam Smooth', unit: 'spd', min: 0, max: 30, step: 0.5 },
];

export function GameFeelTuningPanel({
  value,
  onChange,
  testIdPrefix = 'feel',
  disabled = false,
  compact = false,
  extraActionLabel,
  onExtraAction,
}: GameFeelTuningPanelProps) {
  const apexPx = computeAnalyticJumpApexPx(value);
  const airTimeSec = computeAnalyticJumpAirTimeSec(value);
  const maxDistPx = Math.round(value.move_speed * airTimeSec);

  const handleSelectPreset = (presetId: BuiltinFeelPresetId) => {
    onChange(getFeelPreset(presetId));
  };

  const handleParamChange = (field: FeelParamField, raw: number) => {
    if (!Number.isFinite(raw)) return;
    const clamped = Math.min(field.max, Math.max(field.min, raw));
    onChange({
      ...value,
      preset: 'custom',
      [field.key]: clamped,
    });
  };

  return (
    <div
      data-testid={`${testIdPrefix}-tuning-panel`}
      className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-300 uppercase">
          <Gauge className="h-3.5 w-3.5 text-amber-400" />
          Game-Feel Presets
        </div>
        <span
          data-testid={`${testIdPrefix}-active-preset-badge`}
          className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-200"
        >
          {FEEL_PRESET_LABELS[value.preset]}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {BUILTIN_FEEL_PRESET_IDS.map((presetId) => {
          const active = value.preset === presetId;
          return (
            <button
              key={presetId}
              type="button"
              disabled={disabled}
              data-testid={`${testIdPrefix}-preset-${presetId}`}
              onClick={() => handleSelectPreset(presetId)}
              className={`rounded border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                active
                  ? 'border-amber-400 bg-amber-500/20 text-amber-100'
                  : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-slate-500'
              }`}
            >
              {presetId.charAt(0).toUpperCase() + presetId.slice(1)}
            </button>
          );
        })}
      </div>

      <div
        data-testid={`${testIdPrefix}-apex-readout`}
        className="flex flex-wrap items-center justify-between gap-2 rounded border border-sky-500/30 bg-sky-950/25 px-2.5 py-1 font-mono text-[11px] text-sky-200"
      >
        <span>Apex: {apexPx.toFixed(1)} px</span>
        <span>Air: {airTimeSec.toFixed(2)} s</span>
        <span>Dist: {maxDistPx} px</span>
      </div>

      <div className={`grid gap-1.5 ${compact ? 'grid-cols-1' : 'grid-cols-2 sm:grid-cols-3'}`}>
        {FEEL_PARAM_FIELDS.map((field) => (
          <label
            key={field.key}
            className="flex items-center justify-between gap-2 rounded border border-slate-800/80 bg-slate-900/50 px-2 py-1 text-[11px] text-slate-300"
          >
            <span className="truncate text-slate-400" title={`${field.label} (${field.unit})`}>
              {field.label}
            </span>
            <input
              type="number"
              disabled={disabled}
              data-testid={`${testIdPrefix}-input-${field.key}`}
              min={field.min}
              max={field.max}
              step={field.step}
              value={value[field.key]}
              onChange={(e) => handleParamChange(field, Number(e.target.value))}
              className="w-20 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-right font-mono text-[11px] text-slate-100 focus:border-amber-400 focus:outline-none"
            />
          </label>
        ))}
      </div>

      {extraActionLabel && onExtraAction && (
        <button
          type="button"
          disabled={disabled}
          data-testid={`${testIdPrefix}-apply-action-btn`}
          onClick={() => onExtraAction(value)}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-amber-400/50 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
        >
          <Sparkles className="h-3.5 w-3.5" />
          {extraActionLabel}
        </button>
      )}
    </div>
  );
}
