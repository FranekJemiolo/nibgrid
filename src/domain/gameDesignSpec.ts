import { z } from 'zod';
import { sha256HexSync } from '../processing/projectAudit';
import { GenreSchema, type GameGenre } from './genre';

export const BUILTIN_ABILITY_KINDS = [
  'dash',
  'double-jump',
  'wall-jump',
  'deflect',
  'grapple',
  'charge-slash',
] as const;

export const BUILTIN_BOSS_ATTACK_PATTERNS = [
  'charge',
  'radial-barrage',
  'laser-sweep',
  'summon-drones',
] as const;

export const AbilityKindSchema = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^[a-z0-9][a-z0-9_-]*$/i, 'Ability kind must be a slug identifier');
export type AbilityKind = z.infer<typeof AbilityKindSchema>;

export const AbilityRecipeArchetypeSchema = z.enum([
  'movement-burst',
  'vertical-lift',
  'projectile',
  'melee-arc',
  'defensive-ward',
  'area-control',
  'tether',
  'summon',
]);
export type AbilityRecipeArchetype = z.infer<typeof AbilityRecipeArchetypeSchema>;

export const AbilityRecipeSchema = z.object({
  archetype: AbilityRecipeArchetypeSchema,
  triggerInput: z.string().trim().min(1).max(48).default('action_special'),
  durationSec: z.number().min(0.05).max(30).default(0.4),
  statusEffect: z.string().trim().min(1).max(64).optional(),
  parameters: z.record(z.union([z.number().finite(), z.string(), z.boolean()])).default({}),
});
export type AbilityRecipe = z.infer<typeof AbilityRecipeSchema>;

export const AbilitySpecSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: AbilityKindSchema,
  cooldownSec: z.number().min(0.05).max(30),
  strength: z.number().positive(),
  enabled: z.boolean().default(true),
  unlockFlag: z.string().optional(),
  description: z.string().min(1),
  recipe: AbilityRecipeSchema.optional(),
});
export type AbilitySpec = z.infer<typeof AbilitySpecSchema>;

export const EnemySpecSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  archetype: z.string().trim().min(1).max(48).default('patrol-melee'),
  maxHp: z.number().positive(),
  moveSpeed: z.number().positive(),
  attackDamage: z.number().nonnegative(),
  behaviorRecipe: z.string().trim().min(1).max(200).default('patrol-and-pursue'),
  dropItemId: z.string().optional(),
});
export type EnemySpec = z.infer<typeof EnemySpecSchema>;

export const BossAttackPatternSchema = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^[a-z0-9][a-z0-9_-]*$/i, 'Boss attack pattern must be a slug identifier');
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
  archetype: z.string().trim().min(1).max(64).optional(),
  description: z.string().trim().min(1).optional(),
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
  gateMechanism: z
    .enum(['ability-check', 'boss-defeat', 'key-item', 'switch-puzzle', 'narrative-flag'])
    .optional(),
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

export const CustomMechanicModuleSchema = z.object({
  abilityId: z.string().min(1),
  abilityKind: z.string().min(1),
  abilityName: z.string().min(1),
  scriptRelativePath: z.string().min(1),
  selfTestSceneRelativePath: z.string().min(1),
  scriptContent: z.string().min(1),
  attempts: z.number().int().min(1).default(1),
  usedFallback: z.boolean().default(false),
  providerIdUsed: z.string().min(1).default('offline-mock'),
  repairLog: z.array(z.string()).default([]),
  verifiedByGodot: z.boolean().default(false),
});
export type CustomMechanicModule = z.infer<typeof CustomMechanicModuleSchema>;

export const GameDesignSpecSchema = z.object({
  version: z.literal(1).default(1),
  projectId: z.string().min(1),
  title: z.string().min(1),
  genre: GenreSchema.default('side-platformer'),
  pitch: z.string().min(1),
  coreLoop: z.string().min(1),
  abilities: z.array(AbilitySpecSchema).min(1),
  customMechanics: z.array(CustomMechanicModuleSchema).default([]),
  enemies: z.array(EnemySpecSchema).default([]),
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

export interface GameDesignSectionHashes {
  readonly specHash: string;
  readonly bossHash: string;
  readonly abilitiesHash: string;
  readonly enemiesHash: string;
  readonly gatesHash: string;
  readonly musicHash: string;
  readonly cutsceneHash: string;
}

/**
 * Resolves an explicit or synthesized composable `AbilityRecipe` for any open-ended ability.
 */
export function resolveAbilityRecipe(ability: AbilitySpec): AbilityRecipe {
  if (ability.recipe) {
    return ability.recipe;
  }
  const lower = `${ability.kind} ${ability.name} ${ability.description}`.toLowerCase();
  if (lower.includes('dash') || lower.includes('jet') || lower.includes('blink')) {
    return {
      archetype: 'movement-burst',
      triggerInput: 'dash',
      durationSec: 0.18,
      parameters: { speed: ability.strength },
    };
  }
  if (lower.includes('jump') || lower.includes('hover') || lower.includes('levit')) {
    return {
      archetype: 'vertical-lift',
      triggerInput: 'jump',
      durationSec: 0.25,
      parameters: { impulse: ability.strength },
    };
  }
  if (lower.includes('deflect') || lower.includes('shield') || lower.includes('parry')) {
    return {
      archetype: 'defensive-ward',
      triggerInput: 'action_secondary',
      durationSec: 0.35,
      parameters: { reflectScale: ability.strength },
    };
  }
  if (lower.includes('grapple') || lower.includes('tentacle') || lower.includes('hook')) {
    return {
      archetype: 'tether',
      triggerInput: 'action_special',
      durationSec: 0.45,
      parameters: { pullForce: ability.strength },
    };
  }
  if (lower.includes('ink') || lower.includes('nova') || lower.includes('cloud')) {
    return {
      archetype: 'area-control',
      triggerInput: 'action_special',
      durationSec: 1.5,
      statusEffect: 'blind',
      parameters: { radiusPx: ability.strength },
    };
  }
  if (lower.includes('projectile') || lower.includes('bolt') || lower.includes('shot')) {
    return {
      archetype: 'projectile',
      triggerInput: 'action_primary',
      durationSec: 0.5,
      parameters: { damage: ability.strength },
    };
  }
  return {
    archetype: 'melee-arc',
    triggerInput: 'action_special',
    durationSec: 0.3,
    parameters: { power: ability.strength },
  };
}

/**
 * Generates a byte-deterministic, genre-aware GDD-as-Code specification (`GameDesignSpec`)
 * from a natural-language studio pitch (`$0.00` offline architect or fallback path).
 */
export function draftGameDesignSpec(params: {
  readonly projectId: string;
  readonly title: string;
  readonly prompt: string;
  readonly genre?: GameGenre;
  readonly updatedAt?: number;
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
      : lower.includes('shmup') ||
          lower.includes('shoot-em-up') ||
          lower.includes('bullet hell') ||
          lower.includes('starfighter')
        ? 'shmup'
        : lower.includes('roguelite') ||
            lower.includes('roguelike') ||
            lower.includes('procedural dungeon')
          ? 'roguelite'
          : lower.includes('metroidvania') ||
              lower.includes('backtrack') ||
              lower.includes('interconnected')
            ? 'metroidvania'
            : lower.includes('cozy') || lower.includes('town')
              ? 'cozy-rpg'
              : lower.includes('top-down')
                ? 'top-down-action'
                : 'side-platformer');

  const isSide = genre === 'side-platformer' || genre === 'metroidvania';

  const abilities: AbilitySpec[] = [
    {
      id: isLunarSciFi ? 'plasma_dash' : 'shadow_dash',
      name: isLunarSciFi ? 'Plasma Dash' : 'Quick Dash',
      kind: 'dash',
      cooldownSec: 0.75,
      strength: 320,
      enabled: true,
      description: 'Burst horizontal velocity with brief i-frames across hazard gaps.',
      recipe: {
        archetype: 'movement-burst',
        triggerInput: 'dash',
        durationSec: 0.16,
        parameters: { speed: 320, invulnerable: true },
      },
    },
    ...(isSide
      ? [
          {
            id: isLunarSciFi ? 'lunar_double_jump' : 'air_double_jump',
            name: isLunarSciFi ? 'Low-G Double Jump' : 'Double Jump',
            kind: 'double-jump',
            cooldownSec: 0.1,
            strength: 295,
            enabled: true,
            description: 'Mid-air secondary thruster jump reaching high catwalk platforms.',
            recipe: {
              archetype: 'vertical-lift' as const,
              triggerInput: 'jump',
              durationSec: 0.15,
              parameters: { impulse: 295, maxAirCharges: 1 },
            },
          },
          {
            id: 'wall_kick',
            name: 'Bulkhead Wall Jump',
            kind: 'wall-jump',
            cooldownSec: 0.15,
            strength: 280,
            enabled: true,
            description: 'Kick off vertical metallic bulkheads to scale vertical shafts.',
            recipe: {
              archetype: 'vertical-lift' as const,
              triggerInput: 'jump',
              durationSec: 0.18,
              parameters: { kickHorizontal: 240, kickVertical: 280 },
            },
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
      recipe: {
        archetype: 'defensive-ward',
        triggerInput: 'attack_secondary',
        durationSec: 0.25,
        parameters: { speedMultiplier: 1.5 },
      },
    },
  ];

  const enemies: EnemySpec[] = isLunarSciFi
    ? [
        {
          id: 'security_drone',
          displayName: 'Security Drone',
          archetype: 'hover-ranged',
          maxHp: 55,
          moveSpeed: 95,
          attackDamage: 10,
          behaviorRecipe: 'hover-patrol-and-fire-plasma-bolt',
        },
        {
          id: 'riot_bot',
          displayName: 'Riot Bot',
          archetype: 'heavy-melee',
          maxHp: 90,
          moveSpeed: 72,
          attackDamage: 16,
          behaviorRecipe: 'shield-advance-and-shock-slam',
        },
      ]
    : [
        {
          id: 'sector_stalker',
          displayName: 'Sector Stalker',
          archetype: 'patrol-melee',
          maxHp: 60,
          moveSpeed: 90,
          attackDamage: 12,
          behaviorRecipe: 'patrol-ledge-and-lunge',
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
      archetype: isLunarSciFi ? 'shielded-mech' : 'warden-juggernaut',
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
      gateMechanism: 'ability-check',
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
    enemies,
    bossEncounters,
    progressionGates,
    musicStems,
    introCutscene,
    targetPlaytimeMinutes: 12,
    maxAcceptableDeathRate: 0.35,
    updatedAt: params.updatedAt ?? 0,
  });
}

/**
 * Computes content-addressed SHA-256 hashes per GDD domain section (excluding `updatedAt`)
 * so Change Requests can selectively invalidate only affected Director DAG nodes.
 */
export function computeGameDesignSectionHashes(spec: GameDesignSpec): GameDesignSectionHashes {
  const { updatedAt: _ignored, ...canonicalWithoutTimestamp } = spec;
  return {
    specHash: sha256HexSync(JSON.stringify(canonicalWithoutTimestamp)),
    bossHash: sha256HexSync(JSON.stringify(spec.bossEncounters)),
    abilitiesHash: sha256HexSync(JSON.stringify(spec.abilities)),
    enemiesHash: sha256HexSync(JSON.stringify(spec.enemies)),
    gatesHash: sha256HexSync(JSON.stringify(spec.progressionGates)),
    musicHash: sha256HexSync(JSON.stringify(spec.musicStems)),
    cutsceneHash: sha256HexSync(JSON.stringify(spec.introCutscene)),
  };
}

export function computeGameDesignSpecHash(spec: GameDesignSpec): string {
  return computeGameDesignSectionHashes(spec).specHash;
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
