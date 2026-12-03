import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createDefaultTaskRoutingTable } from '../../packages/model-router/src/routerCore';
import { evaluateRoutingAudit, runRoutingVerification } from '../../scripts/verify-routing';
import { NibgridDatabase, NibgridRepository } from '../../src/db/database';
import {
  createDefaultArtBible,
  createDefaultPostProcessConfig,
  type ProviderConfig,
} from '../../src/domain/schemas';
import { encodeRgbaToPngBytes } from '../../src/processing/png';
import {
  ProjectCostLedger,
  aggregateLedgerByTask,
  runBudgetedBatch,
} from '../../src/providers/costLedger';
import { ALL_MODEL_TASKS, getProviderForTask } from '../../src/providers/taskRouter';

function makeGeminiConfig(): ProviderConfig {
  return {
    id: 'gemini-cloud',
    kind: 'gemini',
    displayName: 'Gemini Cloud',
    modelId: 'gemini-2.5-flash-image',
    endpointUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: 'AIzaSyM73UnitTestSecret',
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
    modelId: 'llama3.2:latest',
    endpointUrl: 'http://127.0.0.1:11434/v1',
    apiKey: '',
    enabled: true,
    capabilities: {
      supportsInpaint: true,
      supportsMultiRef: true,
      supportsSeed: true,
      isLocal: true,
    },
    updatedAt: new Date().toISOString(),
  };
}

function makeMockConfig(): ProviderConfig {
  return {
    id: 'offline-mock',
    kind: 'mock',
    displayName: 'Offline Mock',
    modelId: 'nibgrid-procedural-v1',
    endpointUrl: 'local://offline-mock',
    apiKey: '',
    enabled: true,
    capabilities: {
      supportsInpaint: true,
      supportsMultiRef: true,
      supportsSeed: true,
      isLocal: true,
    },
    updatedAt: new Date().toISOString(),
  };
}

function makeTinyPng(): Uint8Array {
  const rgba = new Uint8ClampedArray(16 * 16 * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 220;
    rgba[i + 1] = 80;
    rgba[i + 2] = 60;
    rgba[i + 3] = 255;
  }
  return encodeRgbaToPngBytes(rgba, 16, 16);
}

describe('M73: Enforced 10-Task Routing, Cost/Latency Ledger & Budget Cap', () => {
  const createdDbs: NibgridDatabase[] = [];

  afterEach(async () => {
    while (createdDbs.length > 0) {
      const db = createdDbs.pop()!;
      db.close();
      await db.delete();
    }
  });

  it('resolves all 10 task kinds dynamically when routingTable entries change', () => {
    expect(ALL_MODEL_TASKS).toHaveLength(10);
    const providers = [makeMockConfig(), makeGeminiConfig(), makeOllamaConfig()];
    const availability = {
      'offline-mock': true,
      'gemini-cloud': true,
      'ollama-local': true,
    };

    for (const task of ALL_MODEL_TASKS) {
      const tableOllama = createDefaultTaskRoutingTable();
      tableOllama[task] = { primaryId: 'ollama-local', fallbacks: ['offline-mock'] };
      const resOllama = getProviderForTask(task, {
        providers,
        routingTable: tableOllama,
        availability,
      });
      expect(resOllama.config.id).toBe('ollama-local');
      expect(resOllama.config.kind).toBe('openai-compatible');
      expect(resOllama.usedFallback).toBe(false);
      expect(resOllama.fallbackNotice).toBeNull();

      const tableGemini = createDefaultTaskRoutingTable();
      tableGemini[task] = { primaryId: 'gemini-cloud', fallbacks: ['offline-mock'] };
      const resGemini = getProviderForTask(task, {
        providers,
        routingTable: tableGemini,
        availability,
      });
      expect(resGemini.config.id).toBe('gemini-cloud');
      expect(resGemini.config.kind).toBe('gemini');
      expect(resGemini.usedFallback).toBe(false);
    }
  });

  it('falls back cleanly to offline mock with a visible notice when primary route is unreachable', () => {
    const table = createDefaultTaskRoutingTable();
    table['planning-composer'] = {
      primaryId: 'ollama-local',
      fallbacks: ['gemini-cloud', 'offline-mock'],
    };

    const resolved = getProviderForTask('planning-composer', {
      providers: [makeMockConfig(), makeGeminiConfig(), makeOllamaConfig()],
      routingTable: table,
      availability: {
        'ollama-local': false,
        'gemini-cloud': false,
        'offline-mock': true,
      },
    });

    expect(resolved.usedFallback).toBe(true);
    expect(resolved.config.kind).toBe('mock');
    expect(resolved.fallbackNotice).toBeTruthy();
    expect(resolved.fallbackNotice).toContain('ollama-local');
    expect(resolved.fallbackNotice).toContain('planning-composer');
  });

  it('halts a batch of 10 x $0.04 generations after 2 under a $0.10 cap with budget banner and 0 orphan blobs', async () => {
    const db = new NibgridDatabase(`nibgrid-m73-budget-${Date.now()}`);
    createdDbs.push(db);
    const repo = new NibgridRepository(db);
    const project = await repo.createProject('M73 Budget Cap Project', createDefaultArtBible());

    const ledger = new ProjectCostLedger(0.1);
    const pngBytes = makeTinyPng();
    const items = Array.from({ length: 10 }, (_, idx) => ({ idx }));

    const batch = await runBudgetedBatch({
      items,
      projectId: project.id,
      task: 'sprite-inpaint',
      providerId: 'gemini-cloud',
      modelId: 'gemini-2.5-flash-image',
      ledger,
      estimateUsd: () => 0.04,
      execute: async (_item, index) => {
        const stored = await repo.storeBlobDeduplicated(
          new Uint8Array([...pngBytes, index]),
          'image/png',
        );
        const node = await repo.saveSpriteNode({
          id: `node-m73-${index + 1}`,
          projectId: project.id,
          parentId: null,
          kind: 'generation',
          sketchSha256: `${index}`.repeat(64).slice(0, 64),
          imageBlobId: stored.id,
          processedBlobId: stored.id,
          postProcessConfig: createDefaultPostProcessConfig(16, 16),
          generationMeta: {
            providerId: 'gemini-cloud',
            modelId: 'gemini-2.5-flash-image',
            seed: index + 1,
            adherence: 'balanced',
            promptDelta: '',
            compiledPrompt: 'test sprite',
            createdAt: new Date().toISOString(),
          },
        });
        return { result: node, actualUsd: 0.04 };
      },
      onCleanupOrphans: async () => {
        await repo.cleanupOrphanedBlobs();
      },
    });

    expect(batch.completedCount).toBe(2);
    expect(batch.totalCount).toBe(10);
    expect(batch.haltedByBudget).toBe(true);
    expect(batch.spentUsd).toBe(0.08);
    expect(batch.budgetBanner).toContain('$0.08');
    expect(batch.budgetBanner).toContain('$0.10');

    const nodes = await repo.listSpriteNodes(project.id);
    expect(nodes).toHaveLength(2);
    const referencedBlobIds = new Set(
      nodes.flatMap((n) => [n.imageBlobId, n.processedBlobId, n.maskBlobId].filter(Boolean)),
    );
    const allBlobs = await db.blobs.toArray();
    const orphanBlobs = allBlobs.filter((b) => !referencedBlobIds.has(b.id));
    expect(orphanBlobs).toHaveLength(0);
    expect(allBlobs).toHaveLength(2);

    const summary = ledger.getSummaryByTask();
    expect(summary).toHaveLength(1);
    expect(summary[0]?.task).toBe('sprite-inpaint');
    expect(summary[0]?.callCount).toBe(2);
    expect(summary[0]?.totalUsd).toBe(0.08);
  });

  it('aggregates per-task cost and average latency accurately across multiple tasks', () => {
    const ledger = new ProjectCostLedger(5.0);
    ledger.record({
      projectId: 'p1',
      task: 'planning-composer',
      providerId: 'ollama-local',
      modelId: 'llama3.2:latest',
      estimatedUsd: 0,
      actualUsd: 0,
      latencyMs: 120,
      status: 'completed',
    });
    ledger.record({
      projectId: 'p1',
      task: 'planning-composer',
      providerId: 'ollama-local',
      modelId: 'llama3.2:latest',
      estimatedUsd: 0,
      actualUsd: 0,
      latencyMs: 180,
      status: 'completed',
    });
    ledger.record({
      projectId: 'p1',
      task: 'sprite-inpaint',
      providerId: 'gemini-cloud',
      modelId: 'gemini-2.5-flash-image',
      estimatedUsd: 0.04,
      actualUsd: 0.04,
      latencyMs: 500,
      status: 'completed',
    });
    // Failed and halted entries should not add to completed USD totals
    ledger.record({
      projectId: 'p1',
      task: 'sprite-inpaint',
      providerId: 'gemini-cloud',
      modelId: 'gemini-2.5-flash-image',
      estimatedUsd: 0.04,
      actualUsd: 0.04,
      latencyMs: 999,
      status: 'failed',
    });

    const summary = aggregateLedgerByTask(ledger.getEntries());
    const composer = summary.find((r) => r.task === 'planning-composer');
    const sprite = summary.find((r) => r.task === 'sprite-inpaint');

    expect(composer).toEqual({
      task: 'planning-composer',
      callCount: 2,
      totalUsd: 0,
      totalLatencyMs: 300,
      avgLatencyMs: 150,
    });
    expect(sprite).toEqual({
      task: 'sprite-inpaint',
      callCount: 1,
      totalUsd: 0.04,
      totalLatencyMs: 500,
      avgLatencyMs: 500,
    });
  });

  it('passes scripts/verify-routing.ts on the repository and rejects direct fetch/config bypasses', async () => {
    const liveReport = await runRoutingVerification(process.cwd());
    expect(liveReport.ok).toBe(true);
    expect(liveReport.violations).toEqual([]);
    expect(liveReport.scannedFiles).toBeGreaterThan(100);

    const syntheticBad = evaluateRoutingAudit([
      {
        path: 'src/ui/rogue/RogueComponent.tsx',
        content: [
          `const a = resolveProviderAdapter(cfg);`,
          `const b = ProviderConfigSchema.parse({});`,
          `await fetch('https://generativelanguage.googleapis.com/v1beta/models/x:generateContent');`,
        ].join('\n'),
      },
      {
        path: 'src/ui/hub/SafeStaticFetch.tsx',
        content: `await fetch(\`\${import.meta.env.BASE_URL}demo/sprite.png\`);`,
      },
    ]);

    expect(syntheticBad.ok).toBe(false);
    expect(syntheticBad.violations.map((v) => v.rule)).toEqual([
      'direct-resolve-adapter',
      'direct-provider-config',
      'unrouted-model-fetch',
    ]);
  });
});
