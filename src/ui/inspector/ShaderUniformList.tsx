import type { ShaderConfig, ShaderUniformValue } from '../../domain/schemas';
import type { GdShaderUniform } from '../../processing/gdshaderTranspiler';
import { ScrubInput } from '../primitives/ScrubInput';

function rgbArrayToHex(val: readonly number[]): string {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  const r = clampByte(val[0] ?? 1)
    .toString(16)
    .padStart(2, '0');
  const g = clampByte(val[1] ?? 1)
    .toString(16)
    .padStart(2, '0');
  const b = clampByte(val[2] ?? 1)
    .toString(16)
    .padStart(2, '0');
  return `#${r}${g}${b}`.toUpperCase();
}

function hexToRgbNorm(hex: string): readonly [number, number, number] {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2) || 'ff', 16) / 255;
  const g = parseInt(clean.slice(2, 4) || 'ff', 16) / 255;
  const b = parseInt(clean.slice(4, 6) || 'ff', 16) / 255;
  return [Number(r.toFixed(3)), Number(g.toFixed(3)), Number(b.toFixed(3))];
}

export interface ShaderUniformListProps {
  readonly uniforms: readonly GdShaderUniform[];
  readonly uniformValues: ShaderConfig['uniformValues'];
  readonly onUniformChange: (name: string, value: ShaderUniformValue) => void;
}

export function ShaderUniformList({
  uniforms,
  uniformValues,
  onUniformChange,
}: ShaderUniformListProps) {
  return (
    <div className="flex-1 space-y-2.5 border-t border-[#2A2A2E] pt-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          Shader Uniforms ({uniforms.length})
        </span>
      </div>

      {uniforms.length === 0 ? (
        <p className="text-xs text-zinc-500">No `uniform` parameters detected in shader source.</p>
      ) : (
        uniforms.map((uniform) => {
          const rawVal = uniformValues[uniform.name] ?? uniform.defaultValue;
          if (uniform.isColor && (uniform.type === 'vec4' || uniform.type === 'vec3')) {
            const arr = Array.isArray(rawVal) ? rawVal : [1, 1, 1, 1];
            const hex = rgbArrayToHex(arr);
            const alpha = arr[3] ?? 1;
            return (
              <div
                key={uniform.name}
                className="space-y-1.5 rounded border border-[#2A2A2E] bg-[#121214] p-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-zinc-200">{uniform.name}</span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[10px] text-zinc-400">{hex}</span>
                    <input
                      type="color"
                      aria-label={`${uniform.name} color`}
                      data-testid={`shader-uniform-color-${uniform.name}`}
                      value={hex}
                      onChange={(e) => {
                        const [r, g, b] = hexToRgbNorm(e.target.value);
                        if (uniform.type === 'vec3') {
                          onUniformChange(uniform.name, [r, g, b]);
                        } else {
                          onUniformChange(uniform.name, [r, g, b, alpha]);
                        }
                      }}
                      className="h-6 w-8 cursor-pointer rounded border border-[#2A2A2E] bg-transparent"
                    />
                  </div>
                </div>
                {uniform.type === 'vec4' && (
                  <ScrubInput
                    label={`${uniform.name} alpha`}
                    value={alpha}
                    min={0}
                    max={1}
                    step={0.01}
                    decimals={2}
                    testId={`shader-uniform-alpha-${uniform.name}`}
                    onChange={(nextAlpha) =>
                      onUniformChange(uniform.name, [
                        arr[0] ?? 1,
                        arr[1] ?? 1,
                        arr[2] ?? 1,
                        nextAlpha,
                      ])
                    }
                  />
                )}
              </div>
            );
          }

          if (uniform.type === 'bool') {
            return (
              <label
                key={uniform.name}
                className="flex cursor-pointer items-center justify-between rounded border border-[#2A2A2E] bg-[#121214] px-2.5 py-1.5 text-xs text-zinc-200"
              >
                <span className="font-mono text-[11px]">{uniform.name}</span>
                <input
                  type="checkbox"
                  data-testid={`shader-uniform-bool-${uniform.name}`}
                  checked={Boolean(rawVal)}
                  onChange={(e) => onUniformChange(uniform.name, e.target.checked)}
                  className="accent-amber-400"
                />
              </label>
            );
          }

          if (uniform.type === 'float' || uniform.type === 'int') {
            const numVal = typeof rawVal === 'number' ? rawVal : Number(rawVal) || 0;
            const step =
              uniform.type === 'int' ? Math.max(1, uniform.step ?? 1) : (uniform.step ?? 0.01);
            return (
              <ScrubInput
                key={uniform.name}
                label={uniform.name}
                value={numVal}
                min={uniform.min ?? 0}
                max={uniform.max ?? 2}
                step={step}
                decimals={uniform.type === 'int' ? 0 : 2}
                testId={`shader-uniform-${uniform.name}`}
                onChange={(v) => onUniformChange(uniform.name, v)}
              />
            );
          }

          const arr = Array.isArray(rawVal) ? rawVal : [0, 0, 0, 0];
          const axes =
            uniform.type === 'vec2'
              ? ['x', 'y']
              : uniform.type === 'vec3'
                ? ['x', 'y', 'z']
                : ['x', 'y', 'z', 'w'];
          return (
            <div
              key={uniform.name}
              className="space-y-1 rounded border border-[#2A2A2E] bg-[#121214] p-2"
            >
              <span className="block font-mono text-[11px] text-zinc-300">{uniform.name}</span>
              <div className="grid grid-cols-2 gap-1.5">
                {axes.map((axis, idx) => (
                  <ScrubInput
                    key={axis}
                    label={axis}
                    value={arr[idx] ?? 0}
                    min={-16}
                    max={16}
                    step={0.05}
                    decimals={2}
                    testId={`shader-uniform-${uniform.name}-${axis}`}
                    onChange={(v) => {
                      const nextArr = [...arr];
                      nextArr[idx] = v;
                      onUniformChange(uniform.name, nextArr);
                    }}
                  />
                ))}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
