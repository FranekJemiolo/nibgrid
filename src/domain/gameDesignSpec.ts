import { z } from 'zod';
import { GenreSchema, type GameGenre } from './genre';

export const AbilityKindSchema = z.enum([
  'dash',
  'double-jump',
  'wall-jump',
  'deflect',
  'grapple',
  'charge-slash',
]);
export type AbilityKind = z.infer<typeof AbilityKindSchema>;

export const AbilitySpecSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: AbilityKindSchema,
  cooldownSec: z.number().min(0.05).max(30),
  strength: z.number().positive(),
  enabled: z.boolean().default(true),
  unlockFlag: z.string().optional(),
  description: z.string().min(1),
});
export type AbilitySpec = z.infer<typeof AbilitySpecSchema>;

export const BossAttackPatternSchema = z.enum([
  'charge',
  'radial-barrage',
  'laser-sweep',
  'summon-drones',
]);
export type BossAttackPattern = z.infer<typeof BossAttackPatternSchema>;

export const BossPhaseSpecSchema = z.object({
  phaseIndex: z.number().int().min(1).max(5),
  hpThresholdRatio: z.number().min(0.05).max(1),
  moveSpeedMultiplier: z.number().min(0.5).max(4),
  attackPattern: BossAttackPatternSchema,
  telegraphSec: z.number().min(0.1).max(3),
  damage: z.number().positive(),
});
export type BossPhaseSpec = z.infer<typeof BossPhaseSpecSchema>;

export const BossEncounterSpecSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  roomSlug: z.string().min(1),
  maxHp: z.number().positive(),
  arenaMusicStem: z.string().default('boss'),
  phases: z.array(BossPhaseSpecSchema).min(1),
});
export type BossEncounterSpec = z.infer<typeof BossEncounterSpecSchema>;

export const ProgressionGateSpecSchema = z.object({
  id: z.string().min(1),
  fromRoomSlug: z.string().min(1),
  toRoomSlug: z.string().min(1),
  requiredAbilityId: z.string().optional(),
  requiredFlag: z.string().optional(),
  hintText: z.string().min(1),
});
export type ProgressionGateSpec = z.infer<typeof ProgressionGateSpecSchema>;

export const CutsceneBeatSpecSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['camera_pan', 'dialogue', 'screen_shake', 'sfx']),
  durationSec: z.number().min(0.05).max(15),
  speakerId: z.string().optional(),
  text: z.string().optional(),
  targetOffsetPx: z
    .object({
      x: z.number().finite(),
      y: z.number().finite(),
    })
    .optional(),
  intensity: z.number().min(0).max(20).optional(),
});
export type CutsceneBeatSpec = z.infer<typeof CutsceneBeatSpecSchema>;

export const MusicStemSpecSchema = z.object({
  id: z.enum(['explore', 'combat', 'boss']),
  bpm: z.number().int().min(60).max(200),
  rootMidi: z.number().int().min(36).max(84),
  scale: z.enum(['minor', 'dorian', 'pentatonic']),
  energy: z.number().min(0.1).max(1),
});
export type MusicStemSpec = z.infer<typeof MusicStemSpecSchema>;

export const GameDesignSpecSchema = z.object({
  version: z.literal(1).default(1),
  projectId: z.string().min(1),
  title: z.string().min(1),
  genre: GenreSchema.default('side-platformer'),
  pitch: z.string().min(1),
  coreLoop: z.string().min(1),
  abilities: z.array(AbilitySpecSchema).min(1),
  bossEncounters: z.array(BossEncounterSpecSchema),
  progressionGates: z.array(ProgressionGateSpecSchema),
  musicStems: z.array(MusicStemSpecSchema).min(1),
  introCutscene: z.array(CutsceneBeatSpecSchema),
  targetPlaytimeMinutes: z.number().int().min(1).max(600).default(12),
  maxAcceptableDeathRate: z.number().min(0.05).max(0.95).default(0.35),
  updatedAt: z.number().int().nonnegative(),
});
export type GameDesignSpec = z.infer<typeof GameDesignSpecSchema>;

export interface GameDesignCoherenceResult {
  readonly ok: boolean;
  readonly warnings: readonly string[];
}

/**
 * Generates a deterministic, genre-aware GDD-as-Code specification (`GameDesignSpec`)
 * from a natural-language studio pitch (`$0.00` offline architect or model-routed baseline).
 */
export function draftGameDesignSpec(params: {
  readonly projectId: string;
  readonly title: string;
  readonly prompt: string;
  readonly genre?: GameGenre;
}): GameDesignSpec {
  const lower = params.prompt.toLowerCase();
  const isLunarSciFi =
    lower.includes('cat') ||
    lower.includes('lightsaber') ||
    lower.includes('lunar') ||
    lower.includes('robot') ||
    lower.includes('starbase');
  const genre: GameGenre =
    params.genre ??
    (lower.includes('twin-stick') || lower.includes('twin stick') || lower.includes('arena shooter')
      ? 'twin-stick'
      : lower.includes('cozy') || lower.includes('town')
        ? 'cozy-rpg'
        : lower.includes('top-down')
          ? 'top-down-action'
          : 'side-platformer');

  const isSide = genre === 'side-platformer';

  const abilities: AbilitySpec[] = [
    {
      id: isLunarSciFi ? 'plasma_dash' : 'shadow_dash',
      name: isLunarSciFi ? 'Plasma Dash' : 'Quick Dash',
      kind: 'dash',
      cooldownSec: 0.75,
      strength: 320,
      enabled: true,
      description: 'Burst horizontal velocity with brief i-frames across hazard gaps.',
    },
    ...(isSide
      ? [
          {
            id: isLunarSciFi ? 'lunar_double_jump' : 'air_double_jump',
            name: isLunarSciFi ? 'Low-G Double Jump' : 'Double Jump',
            kind: 'double-jump' as const,
            cooldownSec: 0.1,
            strength: 295,
            enabled: true,
            description: 'Mid-air secondary thruster jump reaching high catwalk platforms.',
          },
          {
            id: 'wall_kick',
            name: 'Bulkhead Wall Jump',
            kind: 'wall-jump' as const,
            cooldownSec: 0.15,
            strength: 280,
            enabled: true,
            description: 'Kick off vertical metallic bulkheads to scale vertical shafts.',
          },
        ]
      : []),
    {
      id: isLunarSciFi ? 'saber_deflect' : 'parry_deflect',
      name: isLunarSciFi ? 'Lightsaber Deflect' : 'Parry Deflect',
      kind: 'deflect',
      cooldownSec: 0.9,
      strength: 1.5,
      enabled: true,
      description: 'Reflect incoming enemy projectiles when timed with attack.',
    },
  ];

  const bossName = isLunarSciFi
    ? 'Overseer Mech-9'
    : lower.includes('crypt') || lower.includes('gothic')
      ? 'Crypt Warden'
      : 'Core Guardian';

  const bossEncounters: BossEncounterSpec[] = [
    {
      id: bossName.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
      displayName: bossName,
      roomSlug: 'boss_sanctum',
      maxHp: 320,
      arenaMusicStem: 'boss',
      phases: [
        {
          phaseIndex: 1,
          hpThresholdRatio: 1.0,
          moveSpeedMultiplier: 1.0,
          attackPattern: 'charge',
          telegraphSec: 0.55,
          damage: 16,
        },
        {
          phaseIndex: 2,
          hpThresholdRatio: 0.65,
          moveSpeedMultiplier: 1.35,
          attackPattern: 'laser-sweep',
          telegraphSec: 0.45,
          damage: 22,
        },
        {
          phaseIndex: 3,
          hpThresholdRatio: 0.3,
          moveSpeedMultiplier: 1.65,
          attackPattern: 'radial-barrage',
          telegraphSec: 0.35,
          damage: 28,
        },
      ],
    },
  ];

  const progressionGates: ProgressionGateSpec[] = [
    {
      id: 'gate_airlock_override',
      fromRoomSlug: 'airlock_entry',
      toRoomSlug: 'boss_sanctum',
      requiredAbilityId: abilities[0]!.id,
      requiredFlag: 'airlock_override_unlocked',
      hintText:
        'Activate the security console or dash past the reactor bridge to enter Boss Sanctum.',
    },
  ];

  const musicStems: MusicStemSpec[] = [
    { id: 'explore', bpm: 108, rootMidi: 50, scale: 'dorian', energy: 0.42 },
    { id: 'combat', bpm: 136, rootMidi: 50, scale: 'minor', energy: 0.74 },
    { id: 'boss', bpm: 158, rootMidi: 48, scale: 'minor', energy: 0.96 },
  ];

  const introCutscene: CutsceneBeatSpec[] = [
    {
      id: 'beat_pan_airlock',
      kind: 'camera_pan',
      durationSec: 0.8,
      targetOffsetPx: { x: 48, y: -12 },
    },
    {
      id: 'beat_briefing_line',
      kind: 'dialogue',
      durationSec: 2.4,
      speakerId: 'comms_officer',
      text: isLunarSciFi
        ? 'Commander Whisker, rogue droids seized Lunar Sector 7! Clear the hangar and shut down Overseer Mech-9.'
        : 'Stay sharp! Defeat the sentries ahead and unlock the inner sanctum gate.',
    },
    {
      id: 'beat_alarm_shake',
      kind: 'screen_shake',
      durationSec: 0.4,
      intensity: 4.5,
    },
  ];

  return GameDesignSpecSchema.parse({
    version: 1,
    projectId: params.projectId,
    title: params.title.trim() || 'Untitled Nibgrid Game',
    genre,
    pitch: params.prompt.trim() || 'Action-platformer vertical slice.',
    coreLoop: isSide
      ? 'Explore sector rooms -> chain dashes & slashes -> flip security gates -> defeat multi-phase Boss -> save & advance.'
      : 'Traverse connected zones -> weave dodges & strikes -> converse with NPCs & complete quests -> vanquish Boss.',
    abilities,
    bossEncounters,
    progressionGates,
    musicStems,
    introCutscene,
    targetPlaytimeMinutes: 12,
    maxAcceptableDeathRate: 0.35,
    updatedAt: Date.now(),
  });
}

/**
 * Validates internal game-design invariants (monotonically decreasing boss phase HP thresholds,
 * unique ability IDs, and required explore/combat/boss adaptive music stems).
 */
export function validateGameDesignSpecCoherence(spec: GameDesignSpec): GameDesignCoherenceResult {
  const warnings: string[] = [];

  const seenAbilities = new Set<string>();
  for (const ab of spec.abilities) {
    if (seenAbilities.has(ab.id)) {
      warnings.push(`Duplicate ability id "${ab.id}" in GameDesignSpec.`);
    }
    seenAbilities.add(ab.id);
  }

  for (const boss of spec.bossEncounters) {
    let prevThreshold = 1.01;
    for (const phase of boss.phases) {
      if (phase.hpThresholdRatio >= prevThreshold) {
        warnings.push(
          `Boss "${boss.displayName}" phase ${phase.phaseIndex} hpThresholdRatio (${phase.hpThresholdRatio}) should decrease monotonically.`,
        );
      }
      prevThreshold = phase.hpThresholdRatio;
    }
  }

  const stemIds = new Set(spec.musicStems.map((s) => s.id));
  for (const required of ['explore', 'combat', 'boss'] as const) {
    if (!stemIds.has(required)) {
      warnings.push(`Adaptive music score is missing the "${required}" stem.`);
    }
  }

  return {
    ok: warnings.length === 0,
    warnings,
  };
}
