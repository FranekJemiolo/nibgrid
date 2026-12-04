import { z } from 'zod';
import type { GameDesignSpec } from './gameDesignSpec';

export const QuestStepSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['talk', 'collect', 'defeat', 'reach']),
  targetId: z.string().min(1),
  summary: z.string().min(1),
  requiredCount: z.number().int().min(1),
  dialogueNodeId: z.string().optional(),
});
export type QuestStep = z.infer<typeof QuestStepSchema>;

export const QuestChainSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  giverNpcSlug: z.string().min(1),
  roomSlug: z.string().min(1),
  rewardItemId: z.string().min(1),
  rewardLabel: z.string().min(1),
  steps: z.array(QuestStepSchema).min(2),
});
export type QuestChain = z.infer<typeof QuestChainSchema>;

export const BossTelegraphStepSchema = z.object({
  stepIndex: z.number().int().min(1),
  phaseIndex: z.number().int().min(1).max(5),
  label: z.string().min(1),
  telegraphDurationSec: z.number().min(0.1).max(3.0),
  attackShape: z.enum(['line-dash', 'radial-ring', 'arc-slam', 'tide-wave']),
  warningColorHex: z.string().regex(/^#[0-9A-F]{6}$/),
  damage: z.number().positive(),
  safeZoneHint: z.string().min(1),
});
export type BossTelegraphStep = z.infer<typeof BossTelegraphStepSchema>;

export const BossTelegraphPatternSchema = z.object({
  bossId: z.string().min(1),
  bossDisplayName: z.string().min(1),
  roomSlug: z.string().min(1),
  phaseThresholds: z.array(z.number().min(0.05).max(1.0)).min(2),
  telegraphs: z.array(BossTelegraphStepSchema).min(2),
});
export type BossTelegraphPattern = z.infer<typeof BossTelegraphPatternSchema>;

export const QuestBossPackSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  quests: z.array(QuestChainSchema).min(2),
  bossTelegraphs: z.array(BossTelegraphPatternSchema).min(1),
  updatedAt: z.string().min(1),
});
export type QuestBossPack = z.infer<typeof QuestBossPackSchema>;

const ATTACK_SHAPES: readonly BossTelegraphStep['attackShape'][] = [
  'arc-slam',
  'radial-ring',
  'tide-wave',
  'line-dash',
];

const WARNING_COLORS = ['#F59E0B', '#EF4444', '#EC4899', '#A855F7'] as const;

/**
 * Generates deterministic multi-step NPC quest chains and multi-phase boss telegraph patterns
 * aligned with the project's `GameDesignSpec` (or sensible default encounters).
 */
export function buildQuestAndBossTelegraphPack(
  projectId: string,
  spec: GameDesignSpec | null = null,
): QuestBossPack {
  const primaryEnemy = spec?.enemies[0]?.id || 'sentry_patrol';
  const primaryBoss = spec?.bossEncounters[0];
  const bossId = primaryBoss?.id || 'overseer_boss';
  const bossName = primaryBoss?.displayName || 'Overseer Guardian';
  const bossRoomSlug = primaryBoss?.roomSlug || 'spire_throne';

  const quests: QuestChain[] = [
    {
      id: 'quest_floodgate_seal',
      title: 'Unseal the Flooded Gates',
      giverNpcSlug: 'comms_officer',
      roomSlug: 'courtyard_gate',
      rewardItemId: 'courtyard_key',
      rewardLabel: 'Courtyard Gate Key + 50 Gold',
      steps: [
        {
          id: 'step_scout',
          kind: 'talk',
          targetId: 'comms_officer',
          summary: 'Brief with the Comms Officer at the entry parapet.',
          requiredCount: 1,
          dialogueNodeId: 'start',
        },
        {
          id: 'step_clear_sentries',
          kind: 'defeat',
          targetId: primaryEnemy,
          summary: `Defeat 2 ${primaryEnemy.replace(/_/g, ' ')} patrols guarding the sluice.`,
          requiredCount: 2,
        },
        {
          id: 'step_reach_sanctum',
          kind: 'reach',
          targetId: 'spore_sanctum',
          summary: 'Traverse to the Bioluminescent Grotto Sanctum.',
          requiredCount: 1,
        },
      ],
    },
    {
      id: 'quest_citadel_relics',
      title: 'Recover Citadel Relics',
      giverNpcSlug: 'quartermaster_npc',
      roomSlug: 'rainy_cloister',
      rewardItemId: 'sovereign_crest',
      rewardLabel: 'Sovereign Crown Crest',
      steps: [
        {
          id: 'step_collect_spores',
          kind: 'collect',
          targetId: 'grotto_spore_vial',
          summary: 'Gather 2 Bioluminescent Spore Vials from grotto crates.',
          requiredCount: 2,
        },
        {
          id: 'step_defeat_boss',
          kind: 'defeat',
          targetId: bossId,
          summary: `Challenge and defeat ${bossName} inside ${bossRoomSlug.replace(/_/g, ' ')}.`,
          requiredCount: 1,
        },
      ],
    },
  ];

  const sourcePhases =
    primaryBoss && primaryBoss.phases.length >= 2
      ? primaryBoss.phases
      : [
          {
            phaseIndex: 1,
            hpThresholdRatio: 1.0,
            moveSpeedMultiplier: 1.0,
            attackPattern: 'pincer-slam',
            telegraphSec: 0.7,
            damage: 18,
          },
          {
            phaseIndex: 2,
            hpThresholdRatio: 0.6,
            moveSpeedMultiplier: 1.25,
            attackPattern: 'radial-barrage',
            telegraphSec: 0.55,
            damage: 24,
          },
          {
            phaseIndex: 3,
            hpThresholdRatio: 0.3,
            moveSpeedMultiplier: 1.45,
            attackPattern: 'surge-dash',
            telegraphSec: 0.4,
            damage: 30,
          },
        ];

  const telegraphs: BossTelegraphStep[] = sourcePhases.map((phase, idx) => {
    const shape = ATTACK_SHAPES[idx % ATTACK_SHAPES.length]!;
    return {
      stepIndex: idx + 1,
      phaseIndex: phase.phaseIndex,
      label: `Phase ${phase.phaseIndex}: ${phase.attackPattern.replace(/-/g, ' ')}`,
      telegraphDurationSec: phase.telegraphSec,
      attackShape: shape,
      warningColorHex: WARNING_COLORS[idx % WARNING_COLORS.length]!,
      damage: phase.damage,
      safeZoneHint:
        shape === 'arc-slam'
          ? 'Jump onto the upper one-way ledge before impact.'
          : shape === 'radial-ring'
            ? 'Hold the outer room alcove until pulse fades.'
            : 'Dash/grapple above arena floor shockwave.',
    };
  });

  return QuestBossPackSchema.parse({
    id: `quest-boss-${projectId}`,
    projectId,
    quests,
    bossTelegraphs: [
      {
        bossId,
        bossDisplayName: bossName,
        roomSlug: bossRoomSlug,
        phaseThresholds: sourcePhases.map((p) => p.hpThresholdRatio),
        telegraphs,
      },
    ],
    updatedAt: new Date().toISOString(),
  });
}
