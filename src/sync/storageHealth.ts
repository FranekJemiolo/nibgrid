export const STORAGE_QUOTA_WARNING_RATIO = 0.8;

export interface StorageEstimateLike {
  readonly usage?: number;
  readonly quota?: number;
}

export interface StorageManagerLike {
  readonly persisted?: () => Promise<boolean>;
  readonly persist?: () => Promise<boolean>;
  readonly estimate?: () => Promise<StorageEstimateLike>;
}

export interface StorageHealthStatus {
  readonly persisted: boolean;
  readonly persistenceSupported: boolean;
  readonly usageBytes: number;
  readonly quotaBytes: number;
  readonly usageRatio: number;
  readonly nearCapacity: boolean;
  readonly warningMessage: string | null;
  readonly checkedAt: string;
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

/**
 * Pure Milestone 86 quota & persistence evaluator surfacing an actionable capacity
 * warning whenever browser storage exceeds `warningRatio` (default 80%).
 */
export function evaluateStorageHealth(input: {
  readonly persisted: boolean;
  readonly persistenceSupported: boolean;
  readonly usageBytes: number;
  readonly quotaBytes: number;
  readonly warningRatio?: number;
  readonly checkedAt?: string;
}): StorageHealthStatus {
  const usageBytes = Math.max(0, Number.isFinite(input.usageBytes) ? input.usageBytes : 0);
  const quotaBytes = Math.max(0, Number.isFinite(input.quotaBytes) ? input.quotaBytes : 0);
  const threshold = input.warningRatio ?? STORAGE_QUOTA_WARNING_RATIO;
  const usageRatio = quotaBytes > 0 ? Math.min(1, usageBytes / quotaBytes) : 0;
  const nearCapacity = quotaBytes > 0 && usageRatio >= threshold;
  const pct = Math.round(usageRatio * 100);

  return {
    persisted: Boolean(input.persisted),
    persistenceSupported: Boolean(input.persistenceSupported),
    usageBytes,
    quotaBytes,
    usageRatio,
    nearCapacity,
    warningMessage: nearCapacity
      ? `Browser storage is ${pct}% full (${formatByteSize(usageBytes)} / ${formatByteSize(quotaBytes)}). Export a project backup to protect against eviction.`
      : null,
    checkedAt: input.checkedAt ?? new Date().toISOString(),
  };
}

/**
 * Checks Chromium `navigator.storage.persisted()` and `estimate()`, optionally requesting
 * durable storage via `navigator.storage.persist()` cleanly.
 */
export async function probeAndRequestPersistentStorage(options?: {
  readonly requestPersist?: boolean;
  readonly storageManager?: StorageManagerLike | null;
  readonly warningRatio?: number;
}): Promise<StorageHealthStatus> {
  const manager: StorageManagerLike | null =
    options?.storageManager !== undefined
      ? options.storageManager
      : typeof navigator !== 'undefined' && 'storage' in navigator
        ? (navigator.storage as StorageManagerLike)
        : null;

  const persistenceSupported = Boolean(
    manager && typeof manager.persisted === 'function' && typeof manager.persist === 'function',
  );

  let persisted = false;
  if (manager?.persisted) {
    try {
      persisted = await manager.persisted();
    } catch {
      persisted = false;
    }
  }

  if (!persisted && options?.requestPersist && manager?.persist) {
    try {
      persisted = await manager.persist();
    } catch {
      // Non-fatal in automated or restricted contexts
    }
  }

  let usageBytes = 0;
  let quotaBytes = 0;
  if (manager?.estimate) {
    try {
      const est = await manager.estimate();
      usageBytes = typeof est.usage === 'number' ? est.usage : 0;
      quotaBytes = typeof est.quota === 'number' ? est.quota : 0;
    } catch {
      usageBytes = 0;
      quotaBytes = 0;
    }
  }

  return evaluateStorageHealth({
    persisted,
    persistenceSupported,
    usageBytes,
    quotaBytes,
    warningRatio: options?.warningRatio,
  });
}
