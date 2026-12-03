import 'fake-indexeddb/auto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NibgridDatabase, NibgridRepository } from '../../src/db/database';
import { draftGameDesignSpec, type AbilitySpec } from '../../src/domain/gameDesignSpec';
import { assembleGodotMechanicsFiles } from '../../src/export/godotMechanicsExporter';
import { validateGodotSceneGraph } from '../../src/export/godotProjectCompiler';
import { validateGdScript } from '../../src/export/gdscriptGenerator';
import { synthesizeCustomMechanicsForSpec } from '../../src/providers/directorMechanicsPipeline';
import {
  createLiveLinkCompileVerifier,
  createRecordedGrapplingHookCandidateGenerator,
  isCustomAbilityNeedingSynthesis,
  synthesizeAndRepairMechanicModule,
} from '../../src/providers/mechanicsCoderAdapter';
import { seedCrimsonWhiskerDemoProject } from '../../src/sync/demoProjectSeeder';
import { collectAndValidateProjectGodotSyncFiles } from '../../src/sync/fsaaSyncEngine';
import type { LiveGodotLinkClient } from '../../src/sync/liveLinkClient';
import type { LiveLinkScriptErrorEvent } from '../../src/sync/liveLinkProtocol';

function collectNonTestTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (entry === 'node_modules' || entry === 'dist') continue;
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectNonTestTsFiles(full));
    } else if (full.endsWith('.ts') || full.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

const GRAPPLE_ABILITY: AbilitySpec = {
  id: 'grappling_hook',
  name: 'Grappling Hook',
  kind: 'grapple',
  cooldownSec: 0.65,
  strength: 340,
  enabled: true,
  description: 'Tether grapple that latches onto anchors and pulls hero in.',
  recipe: {
    archetype: 'tether',
    triggerInput: 'dash',
    durationSec: 0.45,
    parameters: { maxRangePx: 240, pullSpeedPx: 340 },
  },
};

describe('M84: Mechanics-Coder Compile-Repair Loop (Wired Into Director)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calls synthesizeAndRepairMechanicModule from non-test production code in src/', () => {
    const srcFiles = collectNonTestTsFiles(resolve(process.cwd(), 'src'));
    const callers = srcFiles.filter((filePath) => {
      if (filePath.endsWith('mechanicsCoderAdapter.ts')) return false;
      return readFileSync(filePath, 'utf8').includes('synthesizeAndRepairMechanicModule');
    });
    expect(callers.length).toBeGreaterThanOrEqual(1);
    expect(callers.some((c) => c.endsWith('directorMechanicsPipeline.ts'))).toBe(true);
  });

  it('repairs Godot 3 syntax on attempt 1 -> converges on attempt 2 (ok: true, attempts: 2, repairLog)', async () => {
    const res = await synthesizeAndRepairMechanicModule({
      ability: GRAPPLE_ABILITY,
      maxAttempts: 3,
      generateCandidate: async (attempt) => {
        if (attempt === 1) {
          return 'extends KinematicBody2D\nexport var range_px = 240.0\nfunc _ready():\n\tyield(get_tree(), "idle_frame")\n';
        }
        return [
          'extends NibgridAbilityModule',
          'class_name NibgridGrapplingHookAbility',
          '@export var max_range_px: float = 240.0',
          'func run_self_test() -> Dictionary:',
          '\treturn { "ok": true, "ability": "grappling_hook", "detail": "ok" }',
        ].join('\n');
      },
    });

    expect(res.ok).toBe(true);
    expect(res.attempts).toBe(2);
    expect(res.usedFallback).toBe(false);
    expect(res.repairLog.length).toBe(1);
    expect(res.repairLog[0]).toContain('Attempt 1');
    expect(res.script).toContain('extends NibgridAbilityModule');
  });

  it('falls back cleanly to valid deterministic Godot 4.3+ code after 3 failed attempts without shipping broken syntax', async () => {
    const res = await synthesizeAndRepairMechanicModule({
      ability: GRAPPLE_ABILITY,
      maxAttempts: 3,
      generateCandidate: async () =>
        'extends KinematicBody2D\nexport var broken = 1\nyield(get_tree(), "timeout")\n',
    });

    expect(res.ok).toBe(true);
    expect(res.attempts).toBe(3);
    expect(res.usedFallback).toBe(true);
    expect(res.repairLog.length).toBe(4);
    expect(res.repairLog[3]).toContain('deterministic Godot 4.3+ fallback');

    const normalized = res.script.replace(
      /^\s*extends\s+NibgridAbilityModule\b/m,
      'extends Node2D',
    );
    expect(validateGdScript(normalized, 'Node2D').valid).toBe(true);
    expect(res.script).toContain('func run_self_test() -> Dictionary:');
  });

  it('integrates with LiveGodotLinkClient script_error streaming to catch real Godot compile errors and converge on retry', async () => {
    let errorListener: ((ev: LiveLinkScriptErrorEvent) => void) | null = null;
    const pushedContents: string[] = [];

    const mockClient = {
      onScriptError: (cb: (ev: LiveLinkScriptErrorEvent) => void) => {
        errorListener = cb;
        return () => {
          errorListener = null;
        };
      },
      pushFiles: async (
        files: readonly { relativePath: string; content: string | Uint8Array }[],
      ) => {
        const code = String(files[0]?.content ?? '');
        pushedContents.push(code);
        if (code.includes('UNDEFINED_SYMBOL')) {
          errorListener?.({
            version: 1,
            type: 'script_error',
            filePath: 'res://scripts/abilities/GrapplingHookAbility.gd',
            line: 4,
            column: 1,
            message: 'Identifier "UNDEFINED_SYMBOL" not declared in the current scope.',
            source: 'editor',
          });
        }
        return {
          version: 1,
          id: 'msg-1',
          type: 'push_files_ack',
          ok: true,
          writtenPaths: ['scripts/abilities/GrapplingHookAbility.gd'],
          importedCount: 1,
          elapsedMs: 5,
        };
      },
    } as unknown as LiveGodotLinkClient;

    const verifier = createLiveLinkCompileVerifier(
      mockClient,
      'scripts/abilities/GrapplingHookAbility.gd',
      1,
    );

    const res = await synthesizeAndRepairMechanicModule({
      ability: GRAPPLE_ABILITY,
      maxAttempts: 3,
      verifyHeadless: verifier,
      generateCandidate: async (attempt, lastError) => {
        if (attempt === 1) {
          return 'extends NibgridAbilityModule\nfunc trigger() -> void:\n\tvar x = UNDEFINED_SYMBOL\n';
        }
        expect(lastError).toContain('UNDEFINED_SYMBOL');
        return 'extends NibgridAbilityModule\nfunc run_self_test() -> Dictionary:\n\treturn { "ok": true, "ability": "grappling_hook" }\n';
      },
    });

    expect(pushedContents).toHaveLength(2);
    expect(res.ok).toBe(true);
    expect(res.attempts).toBe(2);
    expect(res.usedFallback).toBe(false);
    expect(res.repairLog[0]).toContain('Attempt 1 Godot compile failure');
  });

  it('wires synthesizeCustomMechanicsForSpec with recorded grappling-hook fixture and exports 0 broken res:// refs', async () => {
    expect(isCustomAbilityNeedingSynthesis(GRAPPLE_ABILITY)).toBe(true);
    expect(
      isCustomAbilityNeedingSynthesis({
        id: 'plasma_dash',
        name: 'Plasma Dash',
        kind: 'dash',
        cooldownSec: 0.75,
        strength: 320,
        enabled: true,
        description: 'Built-in dash.',
      }),
    ).toBe(false);

    const db = new NibgridDatabase(`nibgrid-m84-${Date.now()}`);
    try {
      const { project } = await seedCrimsonWhiskerDemoProject(db);
      const repo = new NibgridRepository(db);
      const baseSpec =
        (await repo.getGameDesignSpec(project.id)) ??
        draftGameDesignSpec({
          projectId: project.id,
          title: project.name,
          prompt: 'Red cat hero',
        });

      const synth = await synthesizeCustomMechanicsForSpec({
        spec: {
          ...baseSpec,
          abilities: [...baseSpec.abilities, GRAPPLE_ABILITY],
          updatedAt: Date.now(),
        },
        forceResynthesize: true,
        generateCandidateForAbility: (id) =>
          id === 'grappling_hook' ? createRecordedGrapplingHookCandidateGenerator() : undefined,
      });

      expect(synth.synthesizedModules).toHaveLength(1);
      const mod = synth.synthesizedModules[0]!;
      expect(mod.attempts).toBe(2);
      expect(mod.usedFallback).toBe(false);
      expect(mod.scriptRelativePath).toBe('scripts/abilities/GrapplingHookAbility.gd');
      expect(mod.selfTestSceneRelativePath).toBe('tests/abilities/test_grappling_hook.tscn');
      await repo.saveGameDesignSpec(synth.spec);

      const mechFiles = assembleGodotMechanicsFiles(synth.spec);
      expect(mechFiles.some((f) => f.relativePath === mod.scriptRelativePath)).toBe(true);
      expect(mechFiles.some((f) => f.relativePath === mod.selfTestSceneRelativePath)).toBe(true);

      const [entities, spriteNodes, audioAssets, rooms] = await Promise.all([
        repo.listEntities(project.id),
        repo.listSpriteNodes(project.id),
        repo.listAudioAssets(project.id),
        repo.listRooms(project.id),
      ]);
      const { files, validation } = await collectAndValidateProjectGodotSyncFiles(
        db,
        project,
        entities,
        spriteNodes,
        audioAssets,
        rooms,
        { gameKitTemplate: 'side-platformer' },
      );
      expect(validation.ok).toBe(true);
      expect(validation.brokenReferences).toEqual([]);
      expect(validateGodotSceneGraph(files).ok).toBe(true);
    } finally {
      await db.delete();
    }
  });
});
