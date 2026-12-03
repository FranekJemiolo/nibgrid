import { z } from 'zod';
import {
  ModelTaskKindSchema,
  type ModelTaskKind,
} from '../../packages/model-router/src/routerCore';

export const CostLedgerEntrySchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  task: ModelTaskKindSchema,
  providerId: z.string().min(1),
  modelId: z.string().min(1),
  estimatedUsd: z.number().nonnegative(),
  actualUsd: z.number().nonnegative(),
  latencyMs: z.number().nonnegative(),
  status: z.enum(['completed', 'failed', 'halted-budget']),
  createdAt: z.string().min(1),
});
export type CostLedgerEntry = z.infer<typeof CostLedgerEntrySchema>;

export interface TaskLedgerAggregate {
  readonly task: ModelTaskKind;
  readonly callCount: number;
  readonly totalUsd: number;
  readonly totalLatencyMs: number;
  readonly avgLatencyMs: number;
}

export class BudgetCapExceededError extends Error {
  readonly code = 'BUDGET_CAP_EXCEEDED';
  readonly spentUsd: number;
  readonly attemptedUsd: number;
  readonly budgetCapUsd: number;

  constructor(spentUsd: number, attemptedUsd: number, budgetCapUsd: number) {
    super(
      `Project budget cap ($${budgetCapUsd.toFixed(2)}) reached at $${spentUsd.toFixed(2)} — stopped before $${attemptedUsd.toFixed(2)} request.`,
    );
    this.name = 'BudgetCapExceededError';
    this.spentUsd = spentUsd;
    this.attemptedUsd = attemptedUsd;
    this.budgetCapUsd = budgetCapUsd;
  }
}

export function roundUsd(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function wouldExceedBudget(
  spentUsd: number,
  attemptedUsd: number,
  budgetCapUsd: number | null,
): boolean {
  if (budgetCapUsd === null || !Number.isFinite(budgetCapUsd)) {
    return false;
  }
  return spentUsd + attemptedUsd > budgetCapUsd + 1e-9;
}

export function formatBudgetCapBanner(
  spentUsd: number,
  attemptedUsd: number,
  budgetCapUsd: number,
): string {
  return `Budget cap reached ($${spentUsd.toFixed(2)} / $${budgetCapUsd.toFixed(2)}) — halted before next $${attemptedUsd.toFixed(2)} request.`;
}

export function aggregateLedgerByTask(
  entries: readonly CostLedgerEntry[],
): readonly TaskLedgerAggregate[] {
  const byTask = new Map<ModelTaskKind, { calls: number; usd: number; latency: number }>();
  for (const entry of entries) {
    if (entry.status !== 'completed') continue;
    const prev = byTask.get(entry.task) ?? { calls: 0, usd: 0, latency: 0 };
    byTask.set(entry.task, {
      calls: prev.calls + 1,
      usd: roundUsd(prev.usd + entry.actualUsd),
      latency: prev.latency + entry.latencyMs,
    });
  }

  return Array.from(byTask.entries()).map(([task, agg]) => ({
    task,
    callCount: agg.calls,
    totalUsd: agg.usd,
    totalLatencyMs: Math.round(agg.latency),
    avgLatencyMs: agg.calls > 0 ? Math.round(agg.latency / agg.calls) : 0,
  }));
}

export class ProjectCostLedger {
  private entries: CostLedgerEntry[] = [];
  private capUsd: number | null;

  constructor(budgetCapUsd: number | null = null, initialEntries: readonly CostLedgerEntry[] = []) {
    this.capUsd = budgetCapUsd;
    this.entries = [...initialEntries];
  }

  get budgetCapUsd(): number | null {
    return this.capUsd;
  }

  setBudgetCapUsd(capUsd: number | null): void {
    this.capUsd = capUsd;
  }

  get totalSpentUsd(): number {
    return roundUsd(
      this.entries.filter((e) => e.status === 'completed').reduce((sum, e) => sum + e.actualUsd, 0),
    );
  }

  getEntries(): readonly CostLedgerEntry[] {
    return this.entries;
  }

  canSpend(estimatedUsd: number): boolean {
    return !wouldExceedBudget(this.totalSpentUsd, estimatedUsd, this.capUsd);
  }

  record(
    entry: Omit<CostLedgerEntry, 'id' | 'createdAt'> & {
      readonly id?: string;
      readonly createdAt?: string;
    },
  ): CostLedgerEntry {
    const parsed = CostLedgerEntrySchema.parse({
      ...entry,
      id: entry.id ?? globalThis.crypto.randomUUID(),
      createdAt: entry.createdAt ?? new Date().toISOString(),
    });
    this.entries.push(parsed);
    return parsed;
  }

  getSummaryByTask(): readonly TaskLedgerAggregate[] {
    return aggregateLedgerByTask(this.entries);
  }
}

export interface BudgetedBatchResult<TResult> {
  readonly results: readonly TResult[];
  readonly completedCount: number;
  readonly totalCount: number;
  readonly haltedByBudget: boolean;
  readonly spentUsd: number;
  readonly budgetCapUsd: number | null;
  readonly budgetBanner: string | null;
}

/**
 * Executes a batch of model calls sequentially while enforcing `ledger.budgetCapUsd`
 * before each call and running `onCleanupOrphans` on halt or error so zero orphan blobs remain.
 */
export async function runBudgetedBatch<TItem, TResult>(opts: {
  readonly items: readonly TItem[];
  readonly projectId: string;
  readonly task: ModelTaskKind;
  readonly providerId: string;
  readonly modelId: string;
  readonly ledger: ProjectCostLedger;
  readonly estimateUsd: (item: TItem) => number;
  readonly execute: (
    item: TItem,
    index: number,
  ) => Promise<{
    readonly result: TResult;
    readonly actualUsd?: number;
  }>;
  readonly onCleanupOrphans?: () => Promise<void>;
}): Promise<BudgetedBatchResult<TResult>> {
  const results: TResult[] = [];
  for (let i = 0; i < opts.items.length; i++) {
    const item = opts.items[i]!;
    const estimatedUsd = opts.estimateUsd(item);

    if (!opts.ledger.canSpend(estimatedUsd)) {
      const cap = opts.ledger.budgetCapUsd ?? opts.ledger.totalSpentUsd;
      const banner = formatBudgetCapBanner(opts.ledger.totalSpentUsd, estimatedUsd, cap);
      opts.ledger.record({
        projectId: opts.projectId,
        task: opts.task,
        providerId: opts.providerId,
        modelId: opts.modelId,
        estimatedUsd,
        actualUsd: 0,
        latencyMs: 0,
        status: 'halted-budget',
      });
      await opts.onCleanupOrphans?.();
      return {
        results,
        completedCount: results.length,
        totalCount: opts.items.length,
        haltedByBudget: true,
        spentUsd: opts.ledger.totalSpentUsd,
        budgetCapUsd: opts.ledger.budgetCapUsd,
        budgetBanner: banner,
      };
    }

    const start = performance.now();
    try {
      const out = await opts.execute(item, i);
      const latencyMs = Math.max(0, Math.round(performance.now() - start));
      const actualUsd = roundUsd(out.actualUsd ?? estimatedUsd);
      opts.ledger.record({
        projectId: opts.projectId,
        task: opts.task,
        providerId: opts.providerId,
        modelId: opts.modelId,
        estimatedUsd,
        actualUsd,
        latencyMs,
        status: 'completed',
      });
      results.push(out.result);
    } catch (error) {
      const latencyMs = Math.max(0, Math.round(performance.now() - start));
      opts.ledger.record({
        projectId: opts.projectId,
        task: opts.task,
        providerId: opts.providerId,
        modelId: opts.modelId,
        estimatedUsd,
        actualUsd: 0,
        latencyMs,
        status: 'failed',
      });
      await opts.onCleanupOrphans?.();
      throw error;
    }
  }

  return {
    results,
    completedCount: results.length,
    totalCount: opts.items.length,
    haltedByBudget: false,
    spentUsd: opts.ledger.totalSpentUsd,
    budgetCapUsd: opts.ledger.budgetCapUsd,
    budgetBanner: null,
  };
}
