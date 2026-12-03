import type { FileSystemDirectoryHandleLike } from '../domain/entitySchema';
import type { VirtualSyncFile } from '../export/godotPrefabAssembler';
import { toAssetSlug } from '../export/zipPackager';
import {
  readTextFileFromDirectoryHandle,
  removeFilesFromDirectoryHandle,
  scaffoldExistsInDirectoryHandle,
  writeFilesToDirectoryHandle,
} from './fsaaSyncEngine';
import { computeSyncDiff, type SyncDiffPlan } from './syncDiff';
import { classifySyncFileOwnership, filterSyncPlanForOwnership } from './syncOwnership';

export const OPFS_WORKSPACE_ROOT_DIR = 'nibgrid-workspaces';
export const OPFS_MANIFEST_FILENAME = '.nibgrid_opfs_manifest.json';

type NavigatorWithStorageGetDirectory = Navigator & {
  storage?: StorageManager & {
    getDirectory?: () => Promise<FileSystemDirectoryHandleLike>;
  };
};

export interface OpfsIncrementalSyncResult {
  readonly plan: SyncDiffPlan;
  readonly writtenCount: number;
  readonly unchangedCount: number;
  readonly removedCount: number;
  readonly preservedCount: number;
  readonly writtenPaths: readonly string[];
  readonly preservedPaths: readonly string[];
  readonly removedPaths: readonly string[];
  readonly folderName: string;
  readonly syncedAt: number;
}

export function isOpfsSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'storage' in navigator &&
    typeof (navigator as NavigatorWithStorageGetDirectory).storage?.getDirectory === 'function'
  );
}

/**
 * Opens or creates a per-project Origin Private File System (OPFS) working directory
 * under `nibgrid-workspaces/<safeProjectId>`.
 */
export async function getProjectOpfsDirectory(
  projectId: string,
  rootOverride?: FileSystemDirectoryHandleLike,
): Promise<FileSystemDirectoryHandleLike> {
  const root =
    rootOverride ??
    (await (navigator as NavigatorWithStorageGetDirectory).storage?.getDirectory?.());
  if (!root) {
    throw new Error('Origin Private File System (OPFS) is not available in this browser.');
  }
  const workspacesRoot = await root.getDirectoryHandle(OPFS_WORKSPACE_ROOT_DIR, { create: true });
  const safeSlug = toAssetSlug(projectId || 'default_project');
  return workspacesRoot.getDirectoryHandle(safeSlug, { create: true });
}

interface StoredOpfsManifest {
  readonly hashes?: Record<string, string>;
}

async function readOpfsPreviousHashes(
  projectDir: FileSystemDirectoryHandleLike,
): Promise<Record<string, string>> {
  const raw = await readTextFileFromDirectoryHandle(projectDir, OPFS_MANIFEST_FILENAME);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as StoredOpfsManifest;
    if (!parsed || typeof parsed !== 'object' || !parsed.hashes) return {};
    const clean: Record<string, string> = {};
    for (const [key, val] of Object.entries(parsed.hashes)) {
      if (typeof val === 'string' && val.length > 0) {
        clean[key] = val;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

/**
 * Incrementally exports `files` into the project's Chromium OPFS working directory:
 * - hashes each virtual file against `.nibgrid_opfs_manifest.json`
 * - preserves `scaffold-once` files already present on disk when `preserveUserScaffolds` is enabled
 * - writes ONLY `added` and `modified` files, prunes orphaned Nibgrid-managed files, and updates the manifest
 */
export async function syncFilesToOpfsWorkspace(
  projectId: string,
  files: readonly VirtualSyncFile[],
  options?: {
    readonly preserveUserScaffolds?: boolean;
    readonly rootOverride?: FileSystemDirectoryHandleLike;
  },
): Promise<OpfsIncrementalSyncResult> {
  const projectDir = await getProjectOpfsDirectory(projectId, options?.rootOverride);
  const preserveUserScaffolds = options?.preserveUserScaffolds ?? true;
  const previousHashes = await readOpfsPreviousHashes(projectDir);
  const { plan, nextHashes } = await computeSyncDiff(files, previousHashes);

  const existingScaffoldPaths = new Set<string>();
  const candidates = [...plan.added, ...plan.modified];
  for (const file of candidates) {
    if (classifySyncFileOwnership(file.relativePath) === 'scaffold-once') {
      if (await scaffoldExistsInDirectoryHandle(projectDir, file.relativePath, previousHashes)) {
        existingScaffoldPaths.add(file.relativePath);
      }
    }
  }

  const filtered = filterSyncPlanForOwnership(plan, existingScaffoldPaths, preserveUserScaffolds);

  for (const relPath of filtered.preservedPaths) {
    nextHashes[relPath] = previousHashes[relPath] ?? 'scaffold-preserved';
  }
  for (const relPath of plan.removedPaths) {
    if (classifySyncFileOwnership(relPath) === 'scaffold-once' && previousHashes[relPath]) {
      nextHashes[relPath] = previousHashes[relPath]!;
    }
  }

  const writtenCount =
    filtered.toWrite.length > 0
      ? await writeFilesToDirectoryHandle(projectDir, filtered.toWrite)
      : 0;
  const removedCount =
    filtered.toRemove.length > 0
      ? await removeFilesFromDirectoryHandle(projectDir, filtered.toRemove)
      : 0;

  const syncedAt = Date.now();
  await writeFilesToDirectoryHandle(projectDir, [
    {
      relativePath: OPFS_MANIFEST_FILENAME,
      content: `${JSON.stringify(
        {
          schemaVersion: 1,
          projectId,
          syncedAt,
          hashes: nextHashes,
        },
        null,
        2,
      )}\n`,
    },
  ]);

  return {
    plan,
    writtenCount,
    unchangedCount: plan.unchangedPaths.length,
    removedCount,
    preservedCount: filtered.preservedPaths.length,
    writtenPaths: filtered.toWrite.map((f) => f.relativePath),
    preservedPaths: filtered.preservedPaths,
    removedPaths: filtered.toRemove,
    folderName: `${OPFS_WORKSPACE_ROOT_DIR}/${toAssetSlug(projectId || 'default_project')}`,
    syncedAt,
  };
}
