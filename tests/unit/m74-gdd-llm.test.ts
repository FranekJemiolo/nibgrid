import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultTaskRoutingTable } from '../../packages/model-router/src/routerCore';
import {
  BUILTIN_ABILITY_KINDS,
  GameDesignSpecSchema,
  computeGameDesignSpecHash,
  draftGameDesignSpec,
  resolveAbilityRecipe,
} from '../../src/domain/gameDesignSpec';
import type { ProviderConfig } from '../../src/domain/schemas';
import { exportBossControllerGd } from '../../src/export/godotMechanicsExporter';
import {
  applyGddHashesToBlueprint,
  createSliceJobRecord,
  invalidateStaleDagNodes,
  runSliceDag,
} from '../../src/processing/sliceDagRunner';
import {
  draftGameDesignSpecWithArchitect,
  proposeGddChangeRequest,
} from '../../src/providers/gddArchitectAdapter';
import { buildMockVerticalSliceBlueprint } from '../../src/providers/verticalSliceDirector';

function makeGeminiConfig(apiKey = 'AIzaSyM74ArchitectSecret'): ProviderConfig {
  return {
    id: 'gemini-cloud',
    kind: 'gemini',
    displayName: 'Gemini Cloud',
    modelId: 'gemini-2.5-flash',
    endpointUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey,
    enabled: true,
    capabilities: {
      supportsInpaint: true,
      supportsMultiRef: true,
      supportsSeed: false,
      isLocal: false,
    },
    updatedAt: new Date().toISOString(),
  };
}

function makeOllamaConfig(): ProviderConfig {
  return {
    id: 'ollama-local',
    kind: 'openai-compatible',
    displayName: 'Ollama Local',
    modelId: 'qwen2.5-coder:14b',
    endpointUrl: 'http://127.0.0.1:11434/v1',
    apiKey: '',
    enabled: true,
    capabilities: {
      supportsInpaint: false,
      supportsMultiRef: false,
      supportsSeed: true,
      isLocal: true,
    },
    updatedAt: new Date().toISOString(),
  };
}

const UNDERWATER_SQUID_SPEC_JSON = {
  title: 'Abyssal Cephalopod',
  genre: 'top-down-action',
  pitch: 'Underwater squid roguelite descending through bioluminescent trenches',
  coreLoop:
    'Jet through thermal vents -> blind predators with ink clouds -> whip tentacles -> defeat Trench Leviathan -> unlock deeper abyss.',
  abilities: [
    {
      id: 'ink_cloud',
      name: 'Bioluminescent Ink Cloud',
      kind: 'ink-blast',
      cooldownSec: 2.5,
      strength: 180,
      enabled: true,
      description: 'Releases a blinding pigment burst that confuses pursuing sea creatures.',
      recipe: {
        archetype: 'area-control',
        triggerInput: 'action_special',
        durationSec: 2.0,
        statusEffect: 'blind',
        parameters: { radiusPx: 180, slowPct: 40 },
      },
    },
    {
      id: 'tentacle_whip',
      name: 'Tentacle Lash',
      kind: 'tentacle-tether',
      cooldownSec: 0.9,
      strength: 260,
      enabled: true,
      description: 'Extends a razor-tipped tentacle to yank kelp anchors or stun prey.',
      recipe: {
        archetype: 'tether',
        triggerInput: 'attack_secondary',
        durationSec: 0.35,
        parameters: { rangePx: 260 },
      },
    },
  ],
  enemies: [
    {
      id: 'angler_stalker',
      displayName: 'Angler Stalker',
      archetype: 'ambush-lure',
      maxHp: 85,
      moveSpeed: 105,
      attackDamage: 18,
      behaviorRecipe: 'dangle-lure-then-snap-jaws',
    },
    {
      id: 'urchin_turret',
      displayName: 'Thermal Urchin',
      archetype: 'radial-spiker',
      maxHp: 50,
      moveSpeed: 30,
      attackDamage: 12,
      behaviorRecipe: 'expand-spines-every-3s',
    },
  ],
  bossEncounters: [
    {
      id: 'trench_leviathan',
      displayName: 'Trench Leviathan',
      archetype: 'abyssal-serpent',
      roomSlug: 'abyssal_trench',
      maxHp: 520,
      arenaMusicStem: 'boss',
      phases: [
        {
          phaseIndex: 1,
          hpThresholdRatio: 1.0,
          moveSpeedMultiplier: 1.0,
          attackPattern: 'vortex-suction',
          telegraphSec: 0.65,
          damage: 20,
        },
        {
          phaseIndex: 2,
          hpThresholdRatio: 0.5,
          moveSpeedMultiplier: 1.45,
          attackPattern: 'tidal-slam',
          telegraphSec: 0.45,
          damage: 30,
        },
      ],
    },
  ],
  progressionGates: [
    {
      id: 'gate_hadal_vent',
      fromRoomSlug: 'kelp_nursery',
      toRoomSlug: 'abyssal_trench',
      gateMechanism: 'ability-check',
      requiredAbilityId: 'tentacle_whip',
      hintText: 'Grapple the sunken dive-bell latch with Tentacle Lash.',
    },
  ],
  musicStems: [
    { id: 'explore', bpm: 92, rootMidi: 48, scale: 'dorian', energy: 0.4 },
    { id: 'combat', bpm: 128, rootMidi: 48, scale: 'minor', energy: 0.78 },
    { id: 'boss', bpm: 152, rootMidi: 45, scale: 'minor', energy: 0.95 },
  ],
  introCutscene: [
    {
      id: 'beat_dive',
      kind: 'camera_pan',
      durationSec: 1.0,
      targetOffsetPx: { x: 0, y: 64 },
    },
  ],
  targetPlaytimeMinutes: 18,
  maxAcceptableDeathRate: 0.4,
};

describe('M74: LLM-Authored GDD + Diff-Based Change Requests', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('authors open-ended GameDesignSpec for underwater squid roguelite via routed Gemini without ?key=', async () => {
    const observedCalls: Array<{ url: string; headerKey: string | null }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      observedCalls.push({ url, headerKey: headers.get('x-goog-api-key') });
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify(UNDERWATER_SQUID_SPEC_JSON) }],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', mockFetch);

    const routingTable = createDefaultTaskRoutingTable();
    routingTable['game-design-architect'] = {
      primaryId: 'gemini-cloud',
      fallbacks: ['offline-mock'],
    };

    const result = await draftGameDesignSpecWithArchitect({
      projectId: 'proj-squid',
      title: 'Abyssal Cephalopod',
      prompt: 'underwater squid roguelite',
      providers: [makeGeminiConfig('AIzaSyM74HeaderOnlySecret')],
      routingTable,
      availability: { 'gemini-cloud': true, 'offline-mock': true },
    });

    expect(result.usedFallback).toBe(false);
    expect(() => GameDesignSpecSchema.parse(result.spec)).not.toThrow();

    // Abilities must exist outside the legacy fixed 4
    const fixedFour = new Set<string>(BUILTIN_ABILITY_KINDS.slice(0, 4));
    expect(result.spec.abilities.some((ab) => !fixedFour.has(ab.kind))).toBe(true);
    expect(result.spec.abilities[0]?.kind).toBe('ink-blast');
    expect(resolveAbilityRecipe(result.spec.abilities[0]!).archetype).toBe('area-control');
    expect(result.spec.enemies).toHaveLength(2);
    expect(result.spec.bossEncounters[0]?.phases[0]?.attackPattern).toBe('vortex-suction');

    expect(observedCalls).toHaveLength(1);
    expect(observedCalls[0]?.url).not.toContain('?key=');
    expect(observedCalls[0]?.headerKey).toBe('AIzaSyM74HeaderOnlySecret');
  });

  it('supports OpenAI-compatible GDD authoring and falls back with usedFallback=true + redacted notice on malformed JSON', async () => {
    const ollamaFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          id: 'oai-gdd-1',
          model: 'qwen2.5-coder:14b',
          choices: [
            {
              index: 0,
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content: JSON.stringify(UNDERWATER_SQUID_SPEC_JSON),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', ollamaFetch);

    const routingTable = createDefaultTaskRoutingTable();
    routingTable['game-design-architect'] = {
      primaryId: 'ollama-local',
      fallbacks: ['offline-mock'],
    };

    const okResult = await draftGameDesignSpecWithArchitect({
      projectId: 'proj-squid-oai',
      title: 'Abyssal Cephalopod',
      prompt: 'underwater squid roguelite',
      providers: [makeOllamaConfig()],
      routingTable,
      availability: { 'ollama-local': true, 'offline-mock': true },
    });
    expect(okResult.usedFallback).toBe(false);
    expect(okResult.spec.abilities.map((a) => a.kind)).toContain('tentacle-tether');

    // Now return malformed JSON from Gemini and ensure deterministic fallback + secret redaction
    const brokenFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: '{ broken json leaked SecretTokenXYZ123' }],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', brokenFetch);

    routingTable['game-design-architect'] = {
      primaryId: 'gemini-cloud',
      fallbacks: ['offline-mock'],
    };

    const fallbackResult = await draftGameDesignSpecWithArchitect({
      projectId: 'proj-fallback',
      title: 'Fallback Game',
      prompt: 'underwater squid roguelite',
      providers: [makeGeminiConfig('SecretTokenXYZ123')],
      routingTable,
      availability: { 'gemini-cloud': true, 'offline-mock': true },
    });

    expect(fallbackResult.usedFallback).toBe(true);
    expect(() => GameDesignSpecSchema.parse(fallbackResult.spec)).not.toThrow();
    expect(fallbackResult.fallbackNotice).toBeTruthy();
    expect(fallbackResult.fallbackNotice).not.toContain('SecretTokenXYZ123');
  });

  it('keeps the $0 instant-draft path byte-deterministic across repeated runs', async () => {
    const aSync = draftGameDesignSpec({
      projectId: 'det-proj',
      title: 'Determinism Test',
      prompt: 'Red cat hero battling rogue droids in a lunar starbase',
      genre: 'side-platformer',
    });
    const bSync = draftGameDesignSpec({
      projectId: 'det-proj',
      title: 'Determinism Test',
      prompt: 'Red cat hero battling rogue droids in a lunar starbase',
      genre: 'side-platformer',
    });

    expect(JSON.stringify(aSync)).toBe(JSON.stringify(bSync));
    expect(computeGameDesignSpecHash(aSync)).toBe(computeGameDesignSpecHash(bSync));

    const aAsync = await draftGameDesignSpecWithArchitect({
      projectId: 'det-proj',
      title: 'Determinism Test',
      prompt: 'Red cat hero battling rogue droids in a lunar starbase',
      genre: 'side-platformer',
      forceMock: true,
    });
    const bAsync = await draftGameDesignSpecWithArchitect({
      projectId: 'det-proj',
      title: 'Determinism Test',
      prompt: 'Red cat hero battling rogue droids in a lunar starbase',
      genre: 'side-platformer',
      forceMock: true,
    });

    expect(aAsync.usedFallback).toBe(true);
    expect(aAsync.specHash).toBe(bAsync.specHash);
    expect(JSON.stringify(aAsync.spec)).toBe(JSON.stringify(bAsync.spec));
  });

  it('diffs "boss has 2 phases instead of 3" to boss.* only and selectively re-runs ONLY boss_encounter and gamekit_bundle', async () => {
    const baseSpec = draftGameDesignSpec({
      projectId: 'proj-dag-diff',
      title: 'Lunar Starbase',
      prompt: 'Red cat with lightsaber battling rogue robots in a lunar starbase',
      genre: 'side-platformer',
    });
    expect(baseSpec.bossEncounters[0]?.phases).toHaveLength(3);

    const baseBlueprint = applyGddHashesToBlueprint(
      {
        ...buildMockVerticalSliceBlueprint('Red cat lunar starbase', 'side-platformer'),
        scope: 'multi-room-dungeon',
        includeFullGameKit: true,
      },
      baseSpec,
    );
    const initialJob = createSliceJobRecord('proj-dag-diff', baseBlueprint, 'instant-draft');
    const completedJob = {
      ...initialJob,
      status: 'completed' as const,
      nodes: initialJob.nodes.map((n) => ({ ...n, status: 'done' as const })),
    };

    const proposal = await proposeGddChangeRequest({
      baseSpec,
      requestText: 'boss has 2 phases instead of 3',
      forceMock: true,
    });

    expect(proposal.proposedSpec.bossEncounters[0]?.phases).toHaveLength(2);
    expect(proposal.diff.length).toBeGreaterThanOrEqual(1);
    expect(proposal.diff.every((entry) => entry.path.startsWith('boss.'))).toBe(true);
    expect(proposal.affectedNodeKinds).toEqual(['boss-encounter', 'gamekit-bundle']);

    const nextBlueprint = applyGddHashesToBlueprint(baseBlueprint, proposal.proposedSpec);
    const invalidatedJob = invalidateStaleDagNodes(completedJob, nextBlueprint);

    const prevHashById = new Map(completedJob.nodes.map((n) => [n.id, n.inputHash]));
    for (const node of invalidatedJob.nodes) {
      if (node.id === 'boss_encounter' || node.id === 'gamekit_bundle') {
        expect(node.status).toBe('pending');
      } else {
        expect(node.status).toBe('done');
        expect(node.inputHash).toBe(prevHashById.get(node.id));
      }
    }

    const executionCounts = new Map<string, number>();
    const rerunJob = await runSliceDag(
      invalidatedJob,
      async (node) => {
        executionCounts.set(node.id, (executionCounts.get(node.id) ?? 0) + 1);
        return { artifactId: `art_${node.id}` };
      },
      { approvedAnchor: true, maxConcurrency: 2 },
    );

    expect(rerunJob.status).toBe('completed');
    expect(Array.from(executionCounts.entries()).sort()).toEqual([
      ['boss_encounter', 1],
      ['gamekit_bundle', 1],
    ]);

    const bossScript = exportBossControllerGd(proposal.proposedSpec.bossEncounters[0]);
    expect(bossScript).toContain('@export var phase_count: int = 2');
    expect(bossScript).toContain('PackedFloat32Array([1.00, 0.53])');
  });
});
