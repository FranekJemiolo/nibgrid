import { z } from 'zod';
import { db, type NibgridDatabase } from '../db/database';
import type { FileSystemDirectoryHandleLike } from '../domain/entitySchema';
import type { Project } from '../domain/schemas';
import { toAssetSlug } from '../export/zipPackager';
import {
  downloadGitHubBackupBlob,
  uploadGitHubBackupBlob,
} from '../providers/githubBackupTransport';
import {
  isFsaaSupported,
  verifyDirectoryHandlePermission,
  writeFilesToDirectoryHandle,
} from './fsaaSyncEngine';
import { exportProjectSnapshotFromDb, importProjectSnapshotToDb } from './projectSnapshot';

export const BACKUP_INDEX_FILENAME = 'nibgrid-backup-index.json';

export const LocalBackupIndexEntrySchema = z.object({
  projectId: z.string().min(1),
  projectName: z.string().min(1),
  filename: z.string().min(1),
  backedUpAt: z.string().min(1),
  byteLength: z.number().int().nonnegative(),
  blobSha256s: z.array(z.string().regex(/^[0-9a-f]{64}$/)),
});

export const LocalBackupIndexSchema = z.object({
  schemaVersion: z.literal(1),
  backups: z.array(LocalBackupIndexEntrySchema),
});
export type LocalBackupIndex = z.infer<typeof LocalBackupIndexSchema>;

export interface LocalFolderBackupResult {
  readonly filename: string;
  readonly folderName: string;
  readonly byteLength: number;
  readonly blobSha256s: readonly string[];
  readonly backedUpAt: string;
}

export interface ProjectRestoreResult {
  readonly project: Project;
  readonly spriteCount: number;
  readonly audioCount: number;
  readonly entityCount: number;
  readonly roomCount: number;
  readonly blobSha256s: readonly string[];
}

type WindowWithPicker = Window & {
  showDirectoryPicker?: (options?: {
    mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemDirectoryHandleLike>;
};

async function pickBackupDirectory(
  mode: 'read' | 'readwrite',
  override?: FileSystemDirectoryHandleLike,
): Promise<FileSystemDirectoryHandleLike> {
  if (override) {
    const perm = await verifyDirectoryHandlePermission(override, true);
    if (perm !== 'granted') {
      throw new Error('Permission to access the backup folder was denied.');
    }
    return override;
  }
  if (!isFsaaSupported()) {
    throw new Error(
      'Local folder backup requires a Chromium browser with File System Access API (showDirectoryPicker).',
    );
  }
  const picker = (window as WindowWithPicker).showDirectoryPicker!;
  return picker({ mode });
}

async function readBinaryFileFromDirectory(
  dirHandle: FileSystemDirectoryHandleLike,
  filename: string,
): Promise<Uint8Array> {
  const cleanName = filename.split('/').filter(Boolean).pop() ?? filename;
  const fh = await dirHandle.getFileHandle(cleanName, { create: false });
  if (typeof fh.getFile !== 'function') {
    throw new Error(`Backup file "${cleanName}" cannot be read.`);
  }
  const file = await fh.getFile();
  if (typeof (file as { arrayBuffer?: () => Promise<ArrayBuffer> }).arrayBuffer === 'function') {
    const buf = await (file as File).arrayBuffer();
    return new Uint8Array(buf);
  }
  const text = await file.text();
  return new TextEncoder().encode(text);
}

/**
 * Exports a lossless `.nibgrid.zip` project snapshot + metadata index (`zero secrets`) into a
 * user-selected local folder (Chromium FSAA / Desktop host or test directory handle).
 */
export async function backupProjectToLocalFolder(
  database: NibgridDatabase = db,
  projectId: string,
  dirHandleOverride?: FileSystemDirectoryHandleLike,
): Promise<LocalFolderBackupResult> {
  const dirHandle = await pickBackupDirectory('readwrite', dirHandleOverride);
  const { filename, bytes, blobSha256s } = await exportProjectSnapshotFromDb(database, projectId);
  const backedUpAt = new Date().toISOString();

  let prevEntries: z.infer<typeof LocalBackupIndexEntrySchema>[] = [];
  try {
    const fh = await dirHandle.getFileHandle(BACKUP_INDEX_FILENAME, { create: false });
    if (typeof fh.getFile === 'function') {
      const f = await fh.getFile();
      const parsed = LocalBackupIndexSchema.safeParse(JSON.parse(await f.text()));
      if (parsed.success) {
        prevEntries = parsed.data.backups.filter((b) => b.filename !== filename);
      }
    }
  } catch {
    prevEntries = [];
  }

  const repoProject = await database.projects.get(projectId);
  const nextIndex: LocalBackupIndex = {
    schemaVersion: 1,
    backups: [
      {
        projectId,
        projectName: repoProject?.name ?? toAssetSlug(filename),
        filename,
        backedUpAt,
        byteLength: bytes.byteLength,
        blobSha256s: [...blobSha256s],
      },
      ...prevEntries,
    ],
  };

  await writeFilesToDirectoryHandle(dirHandle, [
    { relativePath: filename, content: bytes },
    { relativePath: BACKUP_INDEX_FILENAME, content: `${JSON.stringify(nextIndex, null, 2)}\n` },
  ]);

  return {
    filename,
    folderName: dirHandle.name || 'backup_folder',
    byteLength: bytes.byteLength,
    blobSha256s,
    backedUpAt,
  };
}

/**
 * Restores a `.nibgrid.zip` snapshot from a user-selected local backup folder, verifying all
 * embedded SHA-256 asset digests before committing into IndexedDB.
 */
export async function restoreProjectFromLocalFolder(
  database: NibgridDatabase = db,
  dirHandleOverride?: FileSystemDirectoryHandleLike,
  explicitFilename?: string,
): Promise<ProjectRestoreResult> {
  const dirHandle = await pickBackupDirectory('read', dirHandleOverride);
  let targetFilename = explicitFilename?.trim() || '';

  if (!targetFilename) {
    try {
      const fh = await dirHandle.getFileHandle(BACKUP_INDEX_FILENAME, { create: false });
      if (typeof fh.getFile === 'function') {
        const f = await fh.getFile();
        const parsed = LocalBackupIndexSchema.safeParse(JSON.parse(await f.text()));
        if (parsed.success && parsed.data.backups.length > 0) {
          targetFilename = parsed.data.backups[0]!.filename;
        }
      }
    } catch {
      // Fallback handled below
    }
  }

  if (!targetFilename) {
    throw new Error(
      `No "${BACKUP_INDEX_FILENAME}" manifest found in "${dirHandle.name || 'selected folder'}".`,
    );
  }

  const zipBytes = await readBinaryFileFromDirectory(dirHandle, targetFilename);
  return importProjectSnapshotToDb(database, zipBytes);
}

/**
 * Uploads a lossless, secret-free `.nibgrid.zip` project snapshot to a user-owned GitHub repo.
 */
export async function backupProjectToGitHubRepo(
  database: NibgridDatabase = db,
  projectId: string,
  opts: {
    readonly owner: string;
    readonly repo: string;
    readonly branch: string;
    readonly path: string;
    readonly token: string;
  },
): Promise<{
  readonly path: string;
  readonly commitSha: string;
  readonly htmlUrl: string;
  readonly byteLength: number;
  readonly blobSha256s: readonly string[];
}> {
  const { filename, bytes, blobSha256s } = await exportProjectSnapshotFromDb(database, projectId);
  const uploadPath = opts.path.trim() || `backups/${filename}`;
  const res = await uploadGitHubBackupBlob({
    owner: opts.owner,
    repo: opts.repo,
    branch: opts.branch.trim() || 'main',
    path: uploadPath,
    token: opts.token,
    bytes,
    commitMessage: `chore(nibgrid): backup project snapshot ${filename}`,
  });
  return {
    path: res.path,
    commitSha: res.commitSha,
    htmlUrl: res.htmlUrl,
    byteLength: bytes.byteLength,
    blobSha256s,
  };
}

/**
 * Downloads and restores a `.nibgrid.zip` snapshot from a user-owned GitHub repo, verifying
 * SHA-256 digests of every blob cleanly.
 */
export async function restoreProjectFromGitHubRepo(
  database: NibgridDatabase = db,
  opts: {
    readonly owner: string;
    readonly repo: string;
    readonly branch: string;
    readonly path: string;
    readonly token?: string;
  },
): Promise<ProjectRestoreResult> {
  const zipBytes = await downloadGitHubBackupBlob({
    owner: opts.owner,
    repo: opts.repo,
    branch: opts.branch.trim() || 'main',
    path: opts.path,
    token: opts.token,
  });
  return importProjectSnapshotToDb(database, zipBytes);
}
