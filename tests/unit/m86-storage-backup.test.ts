import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NibgridDatabase, NibgridRepository } from '../../src/db/database';
import type { FileSystemDirectoryHandleLike } from '../../src/domain/entitySchema';
import { SpriteNodeSchema, createDefaultPostProcessConfig } from '../../src/domain/schemas';
import { sha256Bytes } from '../../src/processing/hash';
import {
  clearInMemorySyncHandles,
  ensureBoundDirectoryHandle,
  setInMemoryDirectoryHandle,
  verifyDirectoryHandlePermission,
} from '../../src/sync/fsaaSyncEngine';
import { syncFilesToOpfsWorkspace } from '../../src/sync/opfsWorkspace';
import {
  backupProjectToGitHubRepo,
  backupProjectToLocalFolder,
  restoreProjectFromGitHubRepo,
  restoreProjectFromLocalFolder,
} from '../../src/sync/projectBackup';
import { exportProjectSnapshotFromDb } from '../../src/sync/projectSnapshot';
import {
  evaluateStorageHealth,
  formatByteSize,
  probeAndRequestPersistentStorage,
} from '../../src/sync/storageHealth';

function createMemoryDirectoryHandle(name = 'root'): {
  readonly handle: FileSystemDirectoryHandleLike;
  readonly files: Map<string, Uint8Array>;
} {
  const files = new Map<string, Uint8Array>();

  const makeDir = (prefix: string, dirName: string): FileSystemDirectoryHandleLike => ({
    name: dirName,
    queryPermission: async () => 'granted',
    requestPermission: async () => 'granted',
    getDirectoryHandle: async (segment: string) =>
      makeDir(prefix ? `${prefix}/${segment}` : segment, segment),
    getFileHandle: async (filename: string, opts?: { create?: boolean }) => {
      const fullPath = prefix ? `${prefix}/${filename}` : filename;
      if (opts?.create === false && !files.has(fullPath)) {
        throw new Error(`NotFoundError: ${fullPath}`);
      }
      return {
        name: filename,
        kind: 'file',
        createWritable: async () => {
          const chunks: Uint8Array[] = [];
          return {
            write: async (data: unknown) => {
              if (typeof data === 'string') {
                chunks.push(new TextEncoder().encode(data));
              } else if (data instanceof ArrayBuffer) {
                chunks.push(new Uint8Array(data));
              } else if (data instanceof Uint8Array) {
                chunks.push(new Uint8Array(data));
              } else if (data instanceof Blob) {
                chunks.push(new Uint8Array(await data.arrayBuffer()));
              }
            },
            close: async () => {
              const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
              const joined = new Uint8Array(total);
              let offset = 0;
              for (const c of chunks) {
                joined.set(c, offset);
                offset += c.byteLength;
              }
              files.set(fullPath, joined);
            },
          };
        },
        getFile: async () => {
          const bytes = files.get(fullPath) ?? new Uint8Array();
          return {
            size: bytes.byteLength,
            text: async () => new TextDecoder().decode(bytes),
            arrayBuffer: async () =>
              bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          } as unknown as File;
        },
      };
    },
    removeEntry: async (entryName: string) => {
      const target = prefix ? `${prefix}/${entryName}` : entryName;
      files.delete(target);
    },
  });

  return { handle: makeDir('', name), files };
}

const dbsToClean: NibgridDatabase[] = [];

async function makeTempDb(): Promise<{
  readonly db: NibgridDatabase;
  readonly repo: NibgridRepository;
}> {
  const db = new NibgridDatabase(`nibgrid-m86-${globalThis.crypto.randomUUID()}`);
  dbsToClean.push(db);
  return { db, repo: new NibgridRepository(db) };
}

afterEach(async () => {
  clearInMemorySyncHandles();
  vi.restoreAllMocks();
  while (dbsToClean.length > 0) {
    const db = dbsToClean.pop();
    if (db) await db.delete();
  }
});

describe('M86: Robust Project Storage, OPFS Incremental Export & Lossless Backup/Restore', () => {
  it('writes only modified files on OPFS incremental re-export while preserving scaffold-once files', async () => {
    const { handle: opfsRoot, files } = createMemoryDirectoryHandle('opfs-root');
    const initialFiles = [
      { relativePath: 'project.godot', content: 'config_version=5\n[application]\nname="V1"\n' },
      {
        relativePath: 'scripts/runtime/PlayerController.gd',
        content: 'extends CharacterBody2D\n# initial\n',
      },
      { relativePath: 'sprites/hero.png', content: new Uint8Array([137, 80, 78, 71, 1, 2, 3]) },
      { relativePath: 'data/enemies.json', content: '{"enemies":[{"id":"slime","hp":10}]}' },
    ];

    const first = await syncFilesToOpfsWorkspace('proj-m86', initialFiles, {
      rootOverride: opfsRoot,
      preserveUserScaffolds: true,
    });
    expect(first.writtenCount).toBe(4);
    expect(first.preservedCount).toBe(0);

    // User edits scaffold-once PlayerController.gd inside OPFS directly
    const customPlayerScript = 'extends CharacterBody2D\n# USER CUSTOM MECHANIC KEPT\n';
    files.set(
      'nibgrid-workspaces/proj_m86/scripts/runtime/PlayerController.gd',
      new TextEncoder().encode(customPlayerScript),
    );

    // Second export modifies BOTH data/enemies.json (managed) and PlayerController.gd (scaffold-once)
    const nextFiles = [
      initialFiles[0]!,
      {
        relativePath: 'scripts/runtime/PlayerController.gd',
        content: 'extends CharacterBody2D\n# regenerated\n',
      },
      initialFiles[2]!,
      { relativePath: 'data/enemies.json', content: '{"enemies":[{"id":"slime","hp":25}]}' },
    ];

    const second = await syncFilesToOpfsWorkspace('proj-m86', nextFiles, {
      rootOverride: opfsRoot,
      preserveUserScaffolds: true,
    });
    expect(second.writtenCount).toBe(1);
    expect(second.writtenPaths).toEqual(['data/enemies.json']);
    expect(second.unchangedCount).toBe(2);
    expect(second.preservedPaths).toContain('scripts/runtime/PlayerController.gd');

    const storedPlayer = new TextDecoder().decode(
      files.get('nibgrid-workspaces/proj_m86/scripts/runtime/PlayerController.gd')!,
    );
    expect(storedPlayer).toBe(customPlayerScript);
  });

  it('re-validates persisted FSAA handles with 0 extra prompts when permission remains granted', async () => {
    const { db, repo } = await makeTempDb();
    let queryCalls = 0;
    let requestCalls = 0;
    const { handle } = createMemoryDirectoryHandle('persisted-godot');
    const wrappedHandle: FileSystemDirectoryHandleLike = {
      ...handle,
      queryPermission: async () => {
        queryCalls++;
        return 'granted';
      },
      requestPermission: async () => {
        requestCalls++;
        return 'granted';
      },
    };

    expect(await verifyDirectoryHandlePermission(wrappedHandle, true)).toBe('granted');
    expect(queryCalls).toBe(1);
    expect(requestCalls).toBe(0);

    setInMemoryDirectoryHandle('proj-fsaa', wrappedHandle);
    await repo.saveSyncTarget({
      projectId: 'proj-fsaa',
      folderName: 'persisted-godot',
      lastSyncedHashes: {},
      lastSyncedAt: Date.now(),
      directoryHandle: wrappedHandle,
    });

    const ensured = await ensureBoundDirectoryHandle(db, 'proj-fsaa');
    expect(ensured.reusedPersisted).toBe(true);
    expect(ensured.handle.name).toBe('persisted-godot');
    expect(requestCalls).toBe(0);
  });

  it('evaluates storage quota warning threshold and persistence status cleanly', async () => {
    const healthy = evaluateStorageHealth({
      persisted: true,
      persistenceSupported: true,
      usageBytes: 50_000_000,
      quotaBytes: 100_000_000,
    });
    expect(healthy.nearCapacity).toBe(false);
    expect(healthy.warningMessage).toBeNull();
    expect(formatByteSize(healthy.usageBytes)).toBe('47.7 MB');

    const nearFull = evaluateStorageHealth({
      persisted: false,
      persistenceSupported: true,
      usageBytes: 88_000_000,
      quotaBytes: 100_000_000,
    });
    expect(nearFull.nearCapacity).toBe(true);
    expect(nearFull.warningMessage).toContain('88% full');

    const probed = await probeAndRequestPersistentStorage({
      requestPersist: true,
      storageManager: {
        persisted: async () => false,
        persist: async () => true,
        estimate: async () => ({ usage: 91_000_000, quota: 100_000_000 }),
      },
    });
    expect(probed.persisted).toBe(true);
    expect(probed.nearCapacity).toBe(true);
  });

  it('produces identical SHA-256 asset hashes across backup -> wipe IndexedDB -> restore (local & GitHub, zero PAT leaks)', async () => {
    const source = await makeTempDb();
    const project = await source.repo.createProject('M86 Resilient Game');
    const samplePng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 1, 2, 3, 99]);
    const expectedSha = await sha256Bytes(samplePng);
    const blobRec = await source.repo.storeBlobDeduplicated(samplePng, 'image/png');
    await source.repo.saveSpriteNode(
      SpriteNodeSchema.parse({
        id: 'hero-node-1',
        projectId: project.id,
        parentId: null,
        kind: 'generation',
        assetClass: 'character',
        imageBlobId: blobRec.id,
        processedBlobId: blobRec.id,
        postProcessConfig: createDefaultPostProcessConfig(32, 32),
        sketchSha256: expectedSha,
        generationMeta: {
          providerId: 'offline-mock',
          modelId: 'offline-mock',
          seed: 77,
          adherence: 'balanced',
          promptDelta: 'hero knight',
          compiledPrompt: 'hero knight sprite',
          createdAt: '2026-12-03T00:00:00.000Z',
        },
      }),
    );

    const exported = await exportProjectSnapshotFromDb(source.db, project.id);
    expect(exported.blobSha256s).toContain(expectedSha);

    // 1. Local Folder Backup -> Wipe DB -> Restore
    const { handle: backupFolder } = createMemoryDirectoryHandle('local-backups');
    const localBackup = await backupProjectToLocalFolder(source.db, project.id, backupFolder);
    expect(localBackup.blobSha256s).toEqual(exported.blobSha256s);

    const wipedForLocal = await makeTempDb();
    const localRestored = await restoreProjectFromLocalFolder(wipedForLocal.db, backupFolder);
    expect(localRestored.project.name).toBe('M86 Resilient Game');
    expect(localRestored.blobSha256s).toEqual(exported.blobSha256s);

    // 2. GitHub Repo Backup -> Wipe DB -> Restore + PAT redaction check
    const githubPat = 'ghp_secret_m86_do_not_leak_99999';
    const remoteContents = new Map<string, string>();
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      expect(url).not.toContain(githubPat);
      const authHeader = (init?.headers as Record<string, string> | undefined)?.Authorization;
      expect(authHeader).toBe(`Bearer ${githubPat}`);

      if (method === 'GET') {
        const b64 = remoteContents.get(url.split('?')[0]!);
        if (!b64) return new Response('{"message":"Not Found"}', { status: 404 });
        return new Response(JSON.stringify({ content: b64, encoding: 'base64', sha: 'blobsha1' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (method === 'PUT') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { content?: string };
        remoteContents.set(url, body.content ?? '');
        return new Response(
          JSON.stringify({
            content: {
              html_url: 'https://github.com/u/r/blob/main/backup.nibgrid.zip',
              path: 'backups/m86.nibgrid.zip',
              sha: 'blobsha1',
            },
            commit: { sha: 'commitsha123' },
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        );
      }

      return new Response('unexpected', { status: 500 });
    });

    const ghBackup = await backupProjectToGitHubRepo(source.db, project.id, {
      owner: 'octo',
      repo: 'nibgrid-backups',
      branch: 'main',
      path: 'backups/m86.nibgrid.zip',
      token: githubPat,
    });
    expect(ghBackup.commitSha).toBe('commitsha123');
    expect(ghBackup.blobSha256s).toEqual(exported.blobSha256s);

    const wipedForGh = await makeTempDb();
    const ghRestored = await restoreProjectFromGitHubRepo(wipedForGh.db, {
      owner: 'octo',
      repo: 'nibgrid-backups',
      branch: 'main',
      path: 'backups/m86.nibgrid.zip',
      token: githubPat,
    });
    expect(ghRestored.blobSha256s).toEqual(exported.blobSha256s);

    // Ensure GitHub transport redacts token even when HTTP 401 echoes it back
    vi.stubGlobal('fetch', async () => {
      return new Response(`Bad credentials for ${githubPat}`, { status: 401 });
    });
    await expect(
      backupProjectToGitHubRepo(source.db, project.id, {
        owner: 'octo',
        repo: 'nibgrid-backups',
        branch: 'main',
        path: 'backups/m86.nibgrid.zip',
        token: githubPat,
      }),
    ).rejects.toSatisfy((err: unknown) => !String(err).includes(githubPat));
  });
});
