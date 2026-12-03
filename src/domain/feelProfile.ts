import { z } from 'zod';

export const FeelPresetIdSchema = z.enum(['tight', 'floaty', 'heavy', 'mario', 'custom']);

export type FeelPresetId = z.infer<typeof FeelPresetIdSchema>;

export const BuiltinFeelPresetIdSchema = z.enum(['tight', 'floaty', 'heavy', 'mario']);

export type BuiltinFeelPresetId = z.infer<typeof BuiltinFeelPresetIdSchema>;

/**
 * Shared gameplay-feel tuning model mirrored identically across:
 * 1. The browser playtest sandbox (`stepPlaytestSimulation`),
 * 2. Reachability physics envelopes (`computePlayerJumpEnvelope`), and
 * 3. Exported Godot 4 `PlayerController.gd` + Live Link tweaks.
 */
export const FeelProfileSchema = z.object({
  preset: FeelPresetIdSchema.default('tight'),
  move_speed: z.number().min(20).max(600).default(170),
  jump_velocity: z.number().min(-900).max(-40).default(-340),
  coyote_time: z.number().min(0).max(0.5).default(0.1),
  jump_buffer: z.number().min(0).max(0.5).default(0.12),
  variable_jump_height: z.number().min(0).max(1).default(0.5),
  gravity_up: z.number().min(100).max(3000).default(800),
  gravity_down: z.number().min(100).max(3600).default(1150),
  acceleration: z.number().min(50).max(6000).default(1800),
  friction: z.number().min(50).max(6000).default(2000),
  hitstop: z.number().min(0).max(0.3).default(0.05),
  camera_smoothing: z.number().min(0).max(30).default(10),
});

export type FeelProfile = z.infer<typeof FeelProfileSchema>;

export const BUILTIN_FEEL_PRESET_IDS: readonly BuiltinFeelPresetId[] = [
  'tight',
  'floaty',
  'heavy',
  'mario',
];

export const FEEL_PRESET_LABELS: Readonly<Record<FeelPresetId, string>> = {
  tight: 'Tight (Celeste-like)',
  floaty: 'Floaty (Airy)',
  heavy: 'Heavy (Tanky)',
  mario: 'Mario-esque (Momentum)',
  custom: 'Custom',
};

export const FEEL_PRESETS: Readonly<Record<BuiltinFeelPresetId, FeelProfile>> = {
  tight: FeelProfileSchema.parse({
    preset: 'tight',
    move_speed: 170,
    jump_velocity: -340,
    coyote_time: 0.1,
    jump_buffer: 0.12,
    variable_jump_height: 0.5,
    gravity_up: 800,
    gravity_down: 1150,
    acceleration: 1800,
    friction: 2000,
    hitstop: 0.05,
    camera_smoothing: 10,
  }),
  floaty: FeelProfileSchema.parse({
    preset: 'floaty',
    move_speed: 155,
    jump_velocity: -330,
    coyote_time: 0.16,
    jump_buffer: 0.16,
    variable_jump_height: 0.35,
    gravity_up: 495,
    gravity_down: 620,
    acceleration: 900,
    friction: 700,
    hitstop: 0.04,
    camera_smoothing: 6,
  }),
  heavy: FeelProfileSchema.parse({
    preset: 'heavy',
    move_speed: 120,
    jump_velocity: -260,
    coyote_time: 0.07,
    jump_buffer: 0.08,
    variable_jump_height: 0.6,
    gravity_up: 845,
    gravity_down: 1350,
    acceleration: 1400,
    friction: 2200,
    hitstop: 0.09,
    camera_smoothing: 12,
  }),
  mario: FeelProfileSchema.parse({
    preset: 'mario',
    move_speed: 165,
    jump_velocity: -360,
    coyote_time: 0.12,
    jump_buffer: 0.14,
    variable_jump_height: 0.45,
    gravity_up: 720,
    gravity_down: 1180,
    acceleration: 1200,
    friction: 1100,
    hitstop: 0.055,
    camera_smoothing: 8,
  }),
};

export function getFeelPreset(id: BuiltinFeelPresetId): FeelProfile {
  return { ...FEEL_PRESETS[id] };
}

/**
 * Analytic full-hold jump apex in pixels under constant upward gravity:
 * H = v0^2 / (2 * gravity_up).
 */
export function computeAnalyticJumpApexPx(
  profile: Pick<FeelProfile, 'jump_velocity' | 'gravity_up'>,
): number {
  const gUp = Math.max(100, profile.gravity_up);
  const vJump = Math.max(40, Math.abs(profile.jump_velocity));
  return Number(((vJump * vJump) / (2 * gUp)).toFixed(3));
}

/**
 * Analytic total jump air time (ascent under gravity_up + descent under gravity_down):
 * t_up = v0 / g_up, t_down = sqrt(2 * H / g_down).
 */
export function computeAnalyticJumpAirTimeSec(
  profile: Pick<FeelProfile, 'jump_velocity' | 'gravity_up' | 'gravity_down'>,
): number {
  const gUp = Math.max(100, profile.gravity_up);
  const gDown = Math.max(100, profile.gravity_down);
  const vJump = Math.max(40, Math.abs(profile.jump_velocity));
  const tUp = vJump / gUp;
  const apex = (vJump * vJump) / (2 * gUp);
  const tDown = Math.sqrt((2 * apex) / gDown);
  return Number((tUp + tDown).toFixed(4));
}

export function feelProfileFromLegacyPhysics(params: {
  moveSpeedPx: number;
  jumpVelocityPx: number;
  gravityPx: number;
  hitstopMs?: number;
}): FeelProfile {
  return FeelProfileSchema.parse({
    preset: 'custom',
    move_speed: Math.min(600, Math.max(20, params.moveSpeedPx)),
    jump_velocity: Math.min(-40, Math.max(-900, params.jumpVelocityPx)),
    gravity_up: Math.min(3000, Math.max(100, params.gravityPx)),
    gravity_down: Math.min(3600, Math.max(100, Math.round(params.gravityPx * 1.35))),
    hitstop:
      params.hitstopMs !== undefined ? Math.min(0.3, Math.max(0, params.hitstopMs / 1000)) : 0.05,
  });
}
