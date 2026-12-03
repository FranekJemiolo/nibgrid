import type {
  ModelProviderProfile,
  TaskRoutingTable,
} from '../../packages/model-router/src/routerCore';
import type { CustomMechanicModule, GameDesignSpec } from '../domain/gameDesignSpec';
import type { ProviderConfig } from '../domain/schemas';
import type { LiveGodotLinkClient } from '../sync/liveLinkClient';
import {
  createLiveLinkCompileVerifier,
  isCustomAbilityNeedingSynthesis,
  resolveCustomAbilityPaths,
  synthesizeAndRepairMechanicModule,
  type HeadlessCompileVerifier,
} from './mechanicsCoderAdapter';

export interface DirectorMechanicsSynthesisResult {
  readonly spec: GameDesignSpec;
  readonly synthesizedModules: readonly CustomMechanicModule[];
  readonly totalAttempts: number;
  readonly usedAnyFallback: boolean;
  readonly fallbackNotice: string | null;
}

/**
 * Pipeline Step (Milestone 84): Runs bounded 3-attempt Godot 4.3+ GDScript synthesis and
 * compile-repair via `synthesizeAndRepairMechanicModule()` for every open-ended custom ability
 * outside the 4 built-in templates (`dash`, `double-jump`, `wall-jump`, `deflect`).
 */
export async function synthesizeCustomMechanicsForSpec(params: {
  readonly spec: GameDesignSpec;
  readonly providers?: readonly ProviderConfig[];
  readonly routingTable?: TaskRoutingTable;
  readonly profiles?: readonly ModelProviderProfile[];
  readonly availability?: Readonly<Record<string, boolean>>;
  readonly overrideProviderId?: string;
  readonly forceMock?: boolean;
  readonly maxAttempts?: number;
  readonly forceResynthesize?: boolean;
  readonly liveLinkClient?: LiveGodotLinkClient | null;
  readonly verifyHeadlessForAbility?: (
    scriptRelativePath: string,
  ) => HeadlessCompileVerifier | undefined;
  readonly generateCandidateForAbility?: (
    abilityId: string,
  ) => ((attempt: number, lastError: string | null) => Promise<string>) | undefined;
}): Promise<DirectorMechanicsSynthesisResult> {
  const customAbilities = params.spec.abilities.filter(isCustomAbilityNeedingSynthesis);
  const existingById = new Map((params.spec.customMechanics ?? []).map((m) => [m.abilityId, m]));

  const synthesizedModules: CustomMechanicModule[] = [];
  let totalAttempts = 0;
  let usedAnyFallback = false;
  let fallbackNotice: string | null = null;

  for (const ability of customAbilities) {
    const existing = existingById.get(ability.id);
    if (
      existing &&
      !params.forceResynthesize &&
      !params.generateCandidateForAbility &&
      !params.verifyHeadlessForAbility &&
      !params.liveLinkClient
    ) {
      synthesizedModules.push(existing);
      continue;
    }

    const paths = resolveCustomAbilityPaths(ability);
    const verifier =
      params.verifyHeadlessForAbility?.(paths.scriptRelativePath) ??
      (params.liveLinkClient
        ? createLiveLinkCompileVerifier(params.liveLinkClient, paths.scriptRelativePath)
        : undefined);
    const candidateGen = params.generateCandidateForAbility?.(ability.id);

    const res = await synthesizeAndRepairMechanicModule({
      ability,
      providers: params.providers,
      routingTable: params.routingTable,
      profiles: params.profiles,
      availability: params.availability,
      overrideProviderId: params.overrideProviderId,
      forceMock: params.forceMock,
      maxAttempts: params.maxAttempts ?? 3,
      ...(candidateGen ? { generateCandidate: candidateGen } : {}),
      ...(verifier ? { verifyHeadless: verifier } : {}),
    });

    totalAttempts += res.attempts;
    if (res.usedFallback) usedAnyFallback = true;
    if (res.fallbackNotice && !fallbackNotice) {
      fallbackNotice = res.fallbackNotice;
    }

    synthesizedModules.push({
      abilityId: ability.id,
      abilityKind: ability.kind,
      abilityName: ability.name,
      scriptRelativePath: paths.scriptRelativePath,
      selfTestSceneRelativePath: paths.selfTestSceneRelativePath,
      scriptContent: res.script,
      attempts: res.attempts,
      usedFallback: res.usedFallback,
      providerIdUsed: res.providerIdUsed,
      repairLog: [...res.repairLog],
      verifiedByGodot: Boolean(verifier),
    });
  }

  return {
    spec: {
      ...params.spec,
      customMechanics: synthesizedModules,
      updatedAt: Date.now(),
    },
    synthesizedModules,
    totalAttempts,
    usedAnyFallback,
    fallbackNotice,
  };
}
