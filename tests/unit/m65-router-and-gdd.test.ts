import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  TaskRoutingTableSchema,
  createDefaultModelProfiles,
  createDefaultTaskRoutingTable,
  resolveModelRoute,
} from '../../packages/model-router/src/routerCore';
import { NibgridDatabase, NibgridRepository } from '../../src/db/database';
import {
  draftGameDesignSpec,
  validateGameDesignSpecCoherence,
} from '../../src/domain/gameDesignSpec';

describe('M65: 10-Task Pluggable ModelRouter & GDD-as-Code Persistence', () => {
  it('supports all 10 specialized game-factory tasks and backward-compatible 4-key routing tables', () => {
    const table = createDefaultTaskRoutingTable();
    const keys = Object.keys(table);
    expect(keys).toHaveLength(10);
    expect(keys).toContain('game-design-architect');
    expect(keys).toContain('mechanics-coder');
    expect(keys).toContain('level-architect');
    expect(keys).toContain('narrative-writer');
    expect(keys).toContain('music-composer');
    expect(keys).toContain('playtest-agent');

    // Legacy 4-key configs saved prior to M65 must parse cleanly with safe defaults
    const legacyParsed = TaskRoutingTableSchema.parse({
      'planning-composer': { primaryId: 'ollama-local', fallbacks: ['offline-mock'] },
      'sprite-inpaint': { primaryId: 'comfyui-local', fallbacks: ['offline-mock'] },
      'vision-qa': { primaryId: 'gemini-cloud', fallbacks: ['offline-mock'] },
      audio: { primaryId: 'offline-mock', fallbacks: ['offline-mock'] },
    });
    expect(legacyParsed['mechanics-coder'].primaryId).toBe('ollama-local');
    expect(legacyParsed['playtest-agent'].fallbacks).toContain('offline-mock');

    const profiles = createDefaultModelProfiles();
    const resolved = resolveModelRoute('mechanics-coder', legacyParsed, profiles, {});
    expect(resolved.profile.kind).toBe('offline-mock');
    expect(resolved.usedFallback).toBe(true);
  });

  it('drafts coherent GameDesignSpec and round-trips it in Dexie v12 with cascade cleanup', async () => {
    const db = new NibgridDatabase(`nibgrid-m65-${Date.now()}`);
    try {
      const repo = new NibgridRepository(db);
      const project = await repo.createProject('Crimson Whisker Spec Test');

      const spec = draftGameDesignSpec({
        projectId: project.id,
        title: project.name,
        prompt: 'Red cat hero with cyan lightsaber battling rogue robots in a lunar starbase',
        genre: 'side-platformer',
      });

      expect(spec.abilities.map((a) => a.kind)).toEqual(
        expect.arrayContaining(['dash', 'double-jump', 'wall-jump', 'deflect']),
      );
      expect(spec.bossEncounters[0]?.displayName).toBe('Overseer Mech-9');
      expect(spec.bossEncounters[0]?.phases).toHaveLength(3);
      expect(validateGameDesignSpecCoherence(spec)).toEqual({ ok: true, warnings: [] });

      await repo.saveGameDesignSpec(spec);
      const loaded = await repo.getGameDesignSpec(project.id);
      expect(loaded?.bossEncounters[0]?.id).toBe('overseer_mech_9');

      await repo.deleteProjectCascade(project.id);
      expect(await repo.getGameDesignSpec(project.id)).toBeUndefined();
    } finally {
      await db.delete();
    }
  });
});
