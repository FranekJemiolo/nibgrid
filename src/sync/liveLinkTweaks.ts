import { NibgridRepository, type NibgridDatabase } from '../db/database';
import {
  EntityDefinitionSchema,
  sanitizeEntitySlug,
  type EntityDefinition,
} from '../domain/entitySchema';
import type { GameDesignSpec } from '../domain/gameDesignSpec';
import type { SpriteNode } from '../domain/schemas';
import type { GodotGraphValidationReport } from '../export/godotProjectCompiler';
import { applyPlaytestStatsToGdScript } from '../export/playtestStatSync';
import {
  runLocalPreFlightPlaytestAudit,
  type LocalPlaytestAuditSummary,
} from '../processing/playtestTriage';
import type { StoredRoomRecord } from '../processing/roomLayoutCore';
import type { ScreenRoute } from '../store/useAppStore';
import type { LiveLinkPropertyChangedEvent, LiveLinkScriptErrorEvent } from './liveLinkProtocol';

export interface AppliedLivePropertyChange {
  readonly entities: readonly EntityDefinition[];
  readonly updatedEntity: EntityDefinition | null;
  readonly isPhysicsTweak: boolean;
}

export interface ReconcileLiveTweakResult {
  readonly updatedEntity: EntityDefinition | null;
  readonly auditSummary: LocalPlaytestAuditSummary | null;
  readonly isPhysicsTweak: boolean;
}

const DEFAULT_PLAYTEST_CONFIG = {
  mode: 'side-platformer' as const,
  moveSpeedPx: 140,
  jumpVelocityPx: -310,
  gravityPx: 980,
  hitstopMs: 45,
  screenShakePx: 4,
  knockbackPx: 18,
  flashDurationMs: 120,
  attackDamage: 15,
};

function isPlayerAliasSlug(slug: string): boolean {
  const clean = sanitizeEntitySlug(slug);
  return (
    clean === 'player' ||
    clean === 'hero' ||
    clean === 'playercontroller' ||
    clean === 'player_controller'
  );
}

/**
 * Merges a streamed `property_changed` event from Godot Live Link into the matching
 * `EntityDefinition` (`playtestConfig` + `scriptContent`) without clobbering unrelated fields.
 */
export function applyLivePropertyChangeToEntities(
  entities: readonly EntityDefinition[],
  event: LiveLinkPropertyChangedEvent,
): AppliedLivePropertyChange {
  if (entities.length === 0 || typeof event.value !== 'number' || !Number.isFinite(event.value)) {
    return { entities, updatedEntity: null, isPhysicsTweak: false };
  }

  const targetSlug = sanitizeEntitySlug(event.entitySlug);
  let targetEntity = entities.find((e) => sanitizeEntitySlug(e.slug) === targetSlug);
  if (!targetEntity && isPlayerAliasSlug(targetSlug)) {
    targetEntity =
      entities.find((e) => {
        const s = sanitizeEntitySlug(e.slug);
        return s.includes('hero') || s.includes('player') || s.includes('cat');
      }) ?? entities[0];
  }
  if (!targetEntity) {
    return { entities, updatedEntity: null, isPhysicsTweak: false };
  }

  const baseCfg = targetEntity.playtestConfig ?? DEFAULT_PLAYTEST_CONFIG;
  const prop = event.propertyName.trim();
  const nextCfg = { ...baseCfg };
  let matched = false;
  let isPhysicsTweak = false;

  if (prop === 'jump_velocity' || prop === 'jumpVelocityPx') {
    const signedJump = event.value > 0 ? -event.value : event.value;
    nextCfg.jumpVelocityPx = Math.max(-1200, Math.min(-50, Math.round(signedJump)));
    matched = true;
    isPhysicsTweak = true;
  } else if (prop === 'move_speed' || prop === 'moveSpeedPx') {
    nextCfg.moveSpeedPx = Math.max(10, Math.min(2000, Math.round(event.value)));
    matched = true;
    isPhysicsTweak = true;
  } else if (prop === 'gravity' || prop === 'gravityPx') {
    nextCfg.gravityPx = Math.max(100, Math.min(4000, Math.round(event.value)));
    matched = true;
    isPhysicsTweak = true;
  } else if (prop === 'attack_damage' || prop === 'attackDamage') {
    nextCfg.attackDamage = Math.max(0, Math.min(9999, Math.round(event.value)));
    matched = true;
  }

  if (!matched) {
    return { entities, updatedEntity: null, isPhysicsTweak: false };
  }

  const nextScript = targetEntity.scriptContent
    ? applyPlaytestStatsToGdScript(targetEntity.scriptContent, {
        moveSpeedPx: nextCfg.moveSpeedPx,
        attackDamage: nextCfg.attackDamage,
      })
    : undefined;

  const updatedEntity = EntityDefinitionSchema.parse({
    ...targetEntity,
    playtestConfig: nextCfg,
    ...(nextScript ? { scriptContent: nextScript } : {}),
    updatedAt: Date.now(),
  });

  return {
    entities: entities.map((e) => (e.id === updatedEntity.id ? updatedEntity : e)),
    updatedEntity,
    isPhysicsTweak,
  };
}

/**
 * Persists a streamed Godot property tweak into IndexedDB and automatically re-runs the
 * kinematic jump-arc reachability audit whenever player movement/jump physics changed.
 */
export async function reconcileLivePropertyTweakAndAudit(params: {
  readonly database: NibgridDatabase;
  readonly entities: readonly EntityDefinition[];
  readonly rooms: readonly StoredRoomRecord[];
  readonly gameDesignSpec: GameDesignSpec | null;
  readonly graphValidation: GodotGraphValidationReport;
  readonly event: LiveLinkPropertyChangedEvent;
}): Promise<ReconcileLiveTweakResult> {
  const applied = applyLivePropertyChangeToEntities(params.entities, params.event);
  if (!applied.updatedEntity) {
    return { updatedEntity: null, auditSummary: null, isPhysicsTweak: false };
  }

  const repo = new NibgridRepository(params.database);
  await repo.saveEntity(applied.updatedEntity);

  const playerEntity =
    applied.entities.find((e) => {
      const s = sanitizeEntitySlug(e.slug);
      return s.includes('hero') || s.includes('player') || s.includes('cat');
    }) ?? applied.updatedEntity;

  const auditSummary =
    applied.isPhysicsTweak || params.rooms.length > 0
      ? runLocalPreFlightPlaytestAudit({
          rooms: params.rooms,
          gameDesignSpec: params.gameDesignSpec,
          graphValidation: params.graphValidation,
          playerPhysics: {
            moveSpeedPx: playerEntity.playtestConfig?.moveSpeedPx ?? 140,
            jumpVelocityPx: playerEntity.playtestConfig?.jumpVelocityPx ?? -310,
            gravityPx: playerEntity.playtestConfig?.gravityPx ?? 980,
          },
        })
      : null;

  return {
    updatedEntity: applied.updatedEntity,
    auditSummary,
    isPhysicsTweak: applied.isPhysicsTweak,
  };
}

/**
 * Maps a streamed Godot `script_error` file path (`res://...`) directly to the owning Nibgrid view.
 */
export function resolveErrorNavigationTarget(
  errorEvent: Pick<LiveLinkScriptErrorEvent, 'filePath'>,
  projectId: string,
  entities: readonly EntityDefinition[],
  spriteNodes: readonly SpriteNode[],
  rooms: readonly StoredRoomRecord[],
): ScreenRoute {
  const lower = errorEvent.filePath.toLowerCase();

  if (lower.includes('.gdshader')) {
    const shaderNode = spriteNodes.find((n) => Boolean(n.shaderConfig)) ?? spriteNodes[0];
    if (shaderNode) {
      return { screen: 'inspector', projectId, nodeId: shaderNode.id, initialTab: 'shader' };
    }
  }

  if (lower.includes('/levels/') || lower.includes('/world/')) {
    const roomNode = spriteNodes.find((n) => Boolean(n.autoTile)) ?? spriteNodes[0];
    if (rooms.length > 0 && roomNode) {
      return { screen: 'inspector', projectId, nodeId: roomNode.id, initialTab: 'room' };
    }
    return { screen: 'world', projectId };
  }

  if (lower.includes('/narrative/') || lower.includes('dialogue')) {
    return { screen: 'dialogue', projectId };
  }

  if (lower.includes('/data/')) {
    return { screen: 'data', projectId };
  }

  const matchedEntity = entities.find((e) => {
    const slug = sanitizeEntitySlug(e.slug);
    return lower.includes(`/${slug}/`) || lower.includes(`/${slug}.`);
  });
  if (matchedEntity) {
    return { screen: 'entities', projectId, playtestEntityId: matchedEntity.id };
  }

  if (lower.includes('/entities/') || lower.includes('/scripts/') || entities.length > 0) {
    const fallbackHero =
      entities.find((e) => {
        const s = sanitizeEntitySlug(e.slug);
        return s.includes('hero') || s.includes('player') || s.includes('cat');
      }) ?? entities[0];
    return {
      screen: 'entities',
      projectId,
      ...(fallbackHero ? { playtestEntityId: fallbackHero.id } : {}),
    };
  }

  return { screen: 'studio', projectId };
}
