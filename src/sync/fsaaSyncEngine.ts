import { zipSync } from 'fflate';
import { NibgridRepository, db, type NibgridDatabase } from '../db/database';
import { buildPlaceholderSubstitutionFiles, deriveAssetManifest } from '../domain/assetManifest';
import {
  resolveAudioAssetRelativePath,
  resolveSfxSignalResPaths,
  validateManifestSfxBindings,
} from '../domain/audioGameplay';
import {
  normalizeResSubpath,
  sanitizeEntitySlug,
  type EntityDefinition,
  type FileSystemDirectoryHandleLike,
  type GodotSyncTargetRecord,
} from '../domain/entitySchema';
import type { AudioAsset, Project, SpriteNode } from '../domain/schemas';
import {
  assembleGodotEntityFiles,
  type EntityAssemblyAudioFile,
  type EntityAssemblyColliderPolygon,
  type EntityAssemblySocket,
  type EntityAssemblySpriteFile,
  type VirtualSyncFile,
} from '../export/godotPrefabAssembler';
import { assembleGodotGameDataFiles } from '../export/godotDataExporter';
import { assembleGodotDialogueFiles } from '../export/godotDialogueExporter';
import type { GameKitTemplateId } from '../export/godotGameKitExporter';
import { assembleGodotGameKitFiles } from '../export/godotPluginExporter';
import {
  resolveEntityGameKitAssets,
  validateGodotSceneGraph,
  type GodotGraphValidationReport,
} from '../export/godotProjectCompiler';
import { toAssetSlug, triggerBlobDownload } from '../export/zipPackager';
import { bakeNormalMapCpu } from '../processing/distanceField';
import { decodePngBytesToRgba, encodeRgbaToPngBytes } from '../processing/png';
import { sanitizeRoomSlug, type StoredRoomRecord } from '../processing/roomLayoutCore';
import { appendRoomsAndWorldSyncFiles, appendUiKitSyncFiles } from './fsaaWorldRoomSync';
import { computeSyncDiff, virtualFileToBytes, type SyncDiffPlan } from './syncDiff';
import {
  applyGodotBackSyncDelta,
  parseGodotBackSyncDelta,
  type GodotBackSyncDelta,
} from './bidirectionalSync';
import { classifySyncFileOwnership, filterSyncPlanForOwnership } from './syncOwnership';

type WindowWithDirectoryPicker = Window & {
  showDirectoryPicker?: (options?: {
    mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemDirectoryHandleLike>;
};

/**
 * Runtime cache holding handles that cannot be structured-cloned into IndexedDB
 * (for example in-memory Playwright or Vitest stubs) keyed by project ID.
 */
const inMemoryHandles = new Map<string, FileSystemDirectoryHandleLike>();

export function isFsaaSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'showDirectoryPicker' in window &&
    typeof (window as WindowWithDirectoryPicker).showDirectoryPicker === 'function'
  );
}

export function clearInMemorySyncHandles(): void {
  inMemoryHandles.clear();
}

export function setInMemoryDirectoryHandle(
  projectId: string,
  handle: FileSystemDirectoryHandleLike | null,
): void {
  if (handle) {
    inMemoryHandles.set(projectId, handle);
  } else {
    inMemoryHandles.delete(projectId);
  }
}

export async function bindGodotDirectory(
  database: NibgridDatabase = db,
  projectId: string,
): Promise<GodotSyncTargetRecord> {
  if (!isFsaaSupported()) {
    throw new Error(
      'File System Access API (showDirectoryPicker) is only supported in Chromium browsers.',
    );
  }
  const picker = (window as WindowWithDirectoryPicker).showDirectoryPicker!;
  const handle = await picker({ mode: 'readwrite' });

  const repo = new NibgridRepository(database);
  const existing = await repo.getSyncTarget(projectId);
  const sameFolder = existing && existing.folderName === handle.name;

  inMemoryHandles.set(projectId, handle);

  return repo.saveSyncTarget({
    projectId,
    folderName: handle.name || 'godot_res',
    lastSyncedHashes: sameFolder ? existing.lastSyncedHashes : {},
    lastSyncedAt: sameFolder ? existing.lastSyncedAt : null,
    directoryHandle: handle,
  });
}

export async function getBoundDirectoryHandle(
  database: NibgridDatabase = db,
  projectId: string,
): Promise<FileSystemDirectoryHandleLike | null> {
  const repo = new NibgridRepository(database);
  const record = await repo.getSyncTarget(projectId);
  if (record?.directoryHandle) {
    return record.directoryHandle;
  }
  return inMemoryHandles.get(projectId) ?? null;
}

/**
 * Re-validates persisted File System Access API permissions on `handle`.
 * If permission is already `'granted'`, returns `'granted'` without prompting.
 * If `'prompt'` and `allowPrompt` is true, requests `'readwrite'` permission cleanly.
 */
export async function verifyDirectoryHandlePermission(
  handle: FileSystemDirectoryHandleLike,
  allowPrompt = true,
): Promise<'granted' | 'prompt' | 'denied'> {
  if (typeof handle.queryPermission === 'function') {
    const state = await handle.queryPermission({ mode: 'readwrite' });
    if (state === 'granted') {
      return 'granted';
    }
    if (state === 'prompt' && allowPrompt && typeof handle.requestPermission === 'function') {
      return await handle.requestPermission({ mode: 'readwrite' });
    }
    return state;
  }
  return 'granted';
}

/**
 * Reuses the persisted `syncTargets.directoryHandle` across restarts when permission remains
 * granted (causing 0 extra folder-picker prompts), or falls back to `bindGodotDirectory()`.
 */
export async function ensureBoundDirectoryHandle(
  database: NibgridDatabase = db,
  projectId: string,
): Promise<{
  readonly handle: FileSystemDirectoryHandleLike;
  readonly reusedPersisted: boolean;
}> {
  const persisted = await getBoundDirectoryHandle(database, projectId);
  if (persisted) {
    const perm = await verifyDirectoryHandlePermission(persisted, true);
    if (perm === 'granted') {
      inMemoryHandles.set(projectId, persisted);
      return { handle: persisted, reusedPersisted: true };
    }
  }
  const bound = await bindGodotDirectory(database, projectId);
  const boundHandle = bound.directoryHandle ?? inMemoryHandles.get(projectId);
  if (!boundHandle) {
    throw new Error('Failed to bind local Godot directory handle.');
  }
  return { handle: boundHandle, reusedPersisted: false };
}

export async function writeFilesToDirectoryHandle(
  rootHandle: FileSystemDirectoryHandleLike,
  files: readonly VirtualSyncFile[],
): Promise<number> {
  let writtenCount = 0;

  for (const file of files) {
    const segments = file.relativePath
      .replace(/\\/g, '/')
      .split('/')
      .filter((s) => s.length > 0 && s !== '.');
    if (segments.length === 0 || segments.some((s) => s === '..')) {
      throw new Error(`Unsafe relative sync path "${file.relativePath}"`);
    }

    const fileName = segments.pop()!;
    let currentDir = rootHandle;
    for (const dirSeg of segments) {
      currentDir = await currentDir.getDirectoryHandle(dirSeg, { create: true });
    }

    const fileHandle = await currentDir.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    const bytes = virtualFileToBytes(file);
    const bufferCopy = new Uint8Array(bytes.byteLength);
    bufferCopy.set(bytes);
    await writable.write(bufferCopy.buffer);
    await writable.close();
    writtenCount++;
  }

  return writtenCount;
}

/**
 * Deletes orphaned files tracked by Nibgrid from the bound Godot `res://` directory.
 * Gracefully skips paths if `removeEntry` is unsupported or the file is already absent.
 */
export async function removeFilesFromDirectoryHandle(
  rootHandle: FileSystemDirectoryHandleLike,
  removedPaths: readonly string[],
): Promise<number> {
  let removedCount = 0;

  for (const relPath of removedPaths) {
    const segments = relPath
      .replace(/\\/g, '/')
      .split('/')
      .filter((s) => s.length > 0 && s !== '.');
    if (segments.length === 0 || segments.some((s) => s === '..')) {
      continue;
    }

    const fileName = segments.pop()!;
    try {
      let currentDir = rootHandle;
      for (const dirSeg of segments) {
        currentDir = await currentDir.getDirectoryHandle(dirSeg, { create: false });
      }
      if (currentDir.removeEntry) {
        await currentDir.removeEntry(fileName);
        removedCount++;
      }
    } catch {
      // Directory/file already absent or handle lacks removeEntry
    }
  }

  return removedCount;
}

/**
 * Reads a UTF-8 text file from a bound `FileSystemDirectoryHandle` if supported and present.
 */
export async function readTextFileFromDirectoryHandle(
  rootHandle: FileSystemDirectoryHandleLike,
  relativePath: string,
): Promise<string | null> {
  const segments = relativePath
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s.length > 0 && s !== '.');
  if (segments.length === 0 || segments.some((s) => s === '..')) {
    return null;
  }
  const fileName = segments.pop()!;
  try {
    let currentDir = rootHandle;
    for (const dirSeg of segments) {
      currentDir = await currentDir.getDirectoryHandle(dirSeg, { create: false });
    }
    const fileHandle = await currentDir.getFileHandle(fileName, { create: false });
    if (typeof fileHandle.getFile !== 'function') {
      return null;
    }
    const f = await fileHandle.getFile();
    return await f.text();
  } catch {
    return null;
  }
}

/**
 * Checks whether a `scaffold-once` file already exists in `previousHashes` or on disk with content.
 */
export async function scaffoldExistsInDirectoryHandle(
  rootHandle: FileSystemDirectoryHandleLike,
  relativePath: string,
  previousHashes: Readonly<Record<string, string>>,
): Promise<boolean> {
  if (relativePath in previousHashes) {
    return true;
  }
  const segments = relativePath
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s.length > 0 && s !== '.');
  if (segments.length === 0 || segments.some((s) => s === '..')) {
    return false;
  }
  const fileName = segments.pop()!;
  try {
    let currentDir = rootHandle;
    for (const dirSeg of segments) {
      currentDir = await currentDir.getDirectoryHandle(dirSeg, { create: false });
    }
    const fileHandle = await currentDir.getFileHandle(fileName, { create: false });
    if (typeof fileHandle.getFile !== 'function') {
      return false;
    }
    const f = await fileHandle.getFile();
    return f.size > 0;
  } catch {
    return false;
  }
}

export interface GodotSyncExecutionResult {
  readonly plan: SyncDiffPlan;
  readonly writtenCount: number;
  readonly removedCount: number;
  readonly preservedCount: number;
  readonly preservedPaths: readonly string[];
  readonly folderName: string;
  readonly syncedAt: number;
  readonly record: GodotSyncTargetRecord;
}

/**
 * Executes a SHA-256 diffed incremental sync to a bound Godot `res://` directory handle,
 * writing ONLY `added` and `modified` files, pruning orphaned Nibgrid-managed files,
 * and preserving `scaffold-once` user-editable scripts/project entrypoints by default.
 */
export async function syncFilesToGodotDirectory(
  database: NibgridDatabase,
  projectId: string,
  files: readonly VirtualSyncFile[],
  options?: { readonly preserveUserScaffolds?: boolean },
): Promise<GodotSyncExecutionResult> {
  const repo = new NibgridRepository(database);
  const existing = await repo.getSyncTarget(projectId);
  const rootHandle = existing?.directoryHandle ?? inMemoryHandles.get(projectId) ?? null;

  if (!rootHandle) {
    throw new Error('No local Godot res:// directory handle is currently bound or accessible.');
  }

  const permission = await verifyDirectoryHandlePermission(rootHandle, true);
  if (permission !== 'granted') {
    throw new Error('Read-write permission to the bound Godot folder was denied.');
  }

  const preserveUserScaffolds = options?.preserveUserScaffolds ?? true;
  const previousHashes = existing?.lastSyncedHashes ?? {};
  const { plan, nextHashes } = await computeSyncDiff(files, previousHashes);

  const existingScaffoldPaths = new Set<string>();
  const candidates = [...plan.added, ...plan.modified];
  for (const file of candidates) {
    if (classifySyncFileOwnership(file.relativePath) === 'scaffold-once') {
      if (await scaffoldExistsInDirectoryHandle(rootHandle, file.relativePath, previousHashes)) {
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
      ? await writeFilesToDirectoryHandle(rootHandle, filtered.toWrite)
      : 0;
  const removedCount =
    filtered.toRemove.length > 0
      ? await removeFilesFromDirectoryHandle(rootHandle, filtered.toRemove)
      : 0;

  const syncedAt = Date.now();
  const updatedRecord = await repo.saveSyncTarget({
    projectId,
    folderName: existing?.folderName || rootHandle.name || 'godot_res',
    lastSyncedHashes: nextHashes,
    lastSyncedAt:
      filtered.toWrite.length > 0 || removedCount > 0 || !existing || existing.lastSyncedAt === null
        ? syncedAt
        : existing.lastSyncedAt,
    directoryHandle: rootHandle,
  });

  return {
    plan,
    writtenCount,
    removedCount,
    preservedCount: filtered.preservedPaths.length,
    preservedPaths: filtered.preservedPaths,
    folderName: updatedRecord.folderName,
    syncedAt,
    record: updatedRecord,
  };
}

export interface PullGodotDeltaResult {
  readonly delta: GodotBackSyncDelta;
  readonly updatedEntityCount: number;
  readonly updatedRoomCount: number;
  readonly unmatchedSlugs: readonly string[];
}

/**
 * Reads `res://.nibgrid_sync_delta.json` from the bound Godot folder (or an explicit JSON payload),
 * reconciles inspector/room tweaks back into Nibgrid Dexie entities & rooms cleanly.
 */
export async function pullGodotEditorDeltaFromDirectory(
  database: NibgridDatabase,
  projectId: string,
  entities: readonly EntityDefinition[],
  rooms: readonly StoredRoomRecord[],
  rawJsonOverride?: string,
): Promise<PullGodotDeltaResult> {
  const repo = new NibgridRepository(database);
  let rawJson = rawJsonOverride ?? null;

  if (rawJson === null) {
    const existing = await repo.getSyncTarget(projectId);
    const rootHandle = existing?.directoryHandle ?? inMemoryHandles.get(projectId) ?? null;
    if (!rootHandle) {
      throw new Error(
        'No bound Godot res:// directory handle found. Bind a folder or upload .nibgrid_sync_delta.json.',
      );
    }
    rawJson = await readTextFileFromDirectoryHandle(rootHandle, '.nibgrid_sync_delta.json');
    if (!rawJson) {
      throw new Error(
        'No .nibgrid_sync_delta.json found in the bound Godot folder yet. Click "Push Tweaks to Nibgrid" in Godot Inspector first.',
      );
    }
  }

  const delta = parseGodotBackSyncDelta(rawJson);
  const reconciled = applyGodotBackSyncDelta({ entities, rooms, delta });

  const oldEntityById = new Map(entities.map((e) => [e.id, e]));
  for (const nextEnt of reconciled.entities) {
    if (oldEntityById.get(nextEnt.id) !== nextEnt) {
      await repo.saveEntity(nextEnt);
    }
  }

  const oldRoomById = new Map(rooms.map((r) => [r.id, r]));
  for (const nextRoom of reconciled.rooms) {
    if (oldRoomById.get(nextRoom.id) !== nextRoom) {
      await repo.saveRoom(nextRoom);
    }
  }

  const knownEntitySlugs = new Set(entities.map((e) => sanitizeEntitySlug(e.slug)));
  const knownRoomSlugs = new Set(rooms.map((r) => sanitizeRoomSlug(r.slug)));
  const unmatchedSlugs: string[] = [];
  for (const ov of delta.entityStatOverrides) {
    const clean = sanitizeEntitySlug(ov.slug);
    if (!knownEntitySlugs.has(clean)) unmatchedSlugs.push(clean);
  }
  for (const ov of delta.roomSpawnOverrides) {
    const clean = sanitizeRoomSlug(ov.roomSlug);
    if (!knownRoomSlugs.has(clean)) unmatchedSlugs.push(clean);
  }

  return {
    delta,
    updatedEntityCount: reconciled.updatedEntityCount,
    updatedRoomCount: reconciled.updatedRoomCount,
    unmatchedSlugs,
  };
}

/**
 * Encodes a virtual Godot sync bundle into deterministic ZIP bytes matching the `res://` tree.
 */
export function buildGodotSyncZipBytes(files: readonly VirtualSyncFile[]): Uint8Array {
  const zipEntries: Record<string, Uint8Array> = {};
  for (const file of files) {
    zipEntries[file.relativePath] = virtualFileToBytes(file);
  }
  return zipSync(zipEntries, { level: 6 });
}

export function downloadGodotSyncZip(projectSlug: string, files: readonly VirtualSyncFile[]): void {
  const zipBytes = buildGodotSyncZipBytes(files);
  const copy = new Uint8Array(zipBytes.byteLength);
  copy.set(zipBytes);
  triggerBlobDownload(
    new Blob([copy.buffer], { type: 'application/zip' }),
    `${toAssetSlug(projectSlug || 'godot_sync')}_godot_sync.zip`,
  );
}

function readPngDimensionsFromHeader(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  if (bytes[0] !== 137 || bytes[1] !== 80 || bytes[2] !== 78 || bytes[3] !== 71) return null;
  const w =
    (((bytes[16] ?? 0) << 24) |
      ((bytes[17] ?? 0) << 16) |
      ((bytes[18] ?? 0) << 8) |
      (bytes[19] ?? 0)) >>>
    0;
  const h =
    (((bytes[20] ?? 0) << 24) |
      ((bytes[21] ?? 0) << 16) |
      ((bytes[22] ?? 0) << 8) |
      (bytes[23] ?? 0)) >>>
    0;
  return w > 0 && h > 0 ? { width: w, height: h } : null;
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  const buf = await blob.arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Reads referenced sprite & audio blobs from Dexie and assembles all virtual Godot 4 files
 * for a single `EntityDefinition`.
 */
export async function collectEntitySyncFiles(
  database: NibgridDatabase,
  project: Project,
  entity: EntityDefinition,
  spriteNodes: readonly SpriteNode[],
  audioAssets: readonly AudioAsset[],
): Promise<readonly VirtualSyncFile[]> {
  const repo = new NibgridRepository(database);
  const slug = sanitizeEntitySlug(entity.slug || entity.displayName);
  const isPixelArt = project.artBible.artMode === 'pixel-art';
  const nodeById = new Map(spriteNodes.map((n) => [n.id, n]));
  const audioById = new Map(audioAssets.map((a) => [a.id, a]));

  const referencedNodeIds: string[] = [entity.primarySpriteNodeId];
  for (const clip of entity.clips) {
    if (!referencedNodeIds.includes(clip.spriteNodeId)) {
      referencedNodeIds.push(clip.spriteNodeId);
    }
  }

  const spriteFiles: EntityAssemblySpriteFile[] = [];
  let primaryDimensions: { width: number; height: number } | null = null;

  for (let i = 0; i < referencedNodeIds.length; i++) {
    const nodeId = referencedNodeIds[i]!;
    const node = nodeById.get(nodeId);
    if (!node) continue;

    const blobId = node.processedBlobId ?? node.imageBlobId;
    const blobRec = await repo.getBlob(blobId);
    if (!blobRec) continue;

    const bytes = await readBlobBytes(blobRec.bytes);
    const dims = readPngDimensionsFromHeader(bytes);
    if (i === 0 && dims) {
      primaryDimensions = dims;
    }

    let normalBytes: Uint8Array | undefined;
    let emissionBytes: Uint8Array | undefined;

    if (node.lightingBake?.normalBlobId) {
      const bakedNormRec = await repo.getBlob(node.lightingBake.normalBlobId);
      if (bakedNormRec) {
        normalBytes = await readBlobBytes(bakedNormRec.bytes);
      }
    }
    if (node.lightingBake?.emissionBlobId) {
      const bakedEmissRec = await repo.getBlob(node.lightingBake.emissionBlobId);
      if (bakedEmissRec) {
        emissionBytes = await readBlobBytes(bakedEmissRec.bytes);
      }
    }

    if (!normalBytes && entity.includeNormalMap) {
      try {
        const decoded = await decodePngBytesToRgba(bytes);
        if (i === 0) {
          primaryDimensions = { width: decoded.width, height: decoded.height };
        }
        const normalBuf = bakeNormalMapCpu(
          { width: decoded.width, height: decoded.height, data: decoded.rgba },
          {
            bevelRadiusPx: 6,
            bevelProfile: 'smoothstep',
            bevelStrength: 1.0,
            detailStrength: 0.35,
            convention: 'opengl',
          },
        );
        normalBytes = encodeRgbaToPngBytes(normalBuf.data, normalBuf.width, normalBuf.height);
      } catch {
        normalBytes = undefined;
      }
    }

    const matchingClip = entity.clips.find((c) => c.spriteNodeId === nodeId);
    const clipSuffix = matchingClip ? `_${sanitizeEntitySlug(matchingClip.name)}` : '';
    const filename = i === 0 ? `${slug}.png` : `${slug}${clipSuffix || `_v${i}`}.png`;

    spriteFiles.push({
      spriteNodeId: node.id,
      filename,
      bytes,
      ...(normalBytes ? { normalBytes } : {}),
      ...(emissionBytes ? { emissionBytes } : {}),
    });
  }

  const audioFiles: EntityAssemblyAudioFile[] = [];
  for (let i = 0; i < entity.audioAssetIds.length; i++) {
    const audioId = entity.audioAssetIds[i]!;
    const asset = audioById.get(audioId);
    if (!asset) continue;
    const wavRec = await repo.getBlob(asset.wavBlobId);
    if (!wavRec) continue;
    const bytes = await readBlobBytes(wavRec.bytes);
    const baseName = toAssetSlug(asset.name || `${slug}_sfx_${i}`);
    audioFiles.push({
      audioAssetId: asset.id,
      filename: `${baseName}.wav`,
      bytes,
    });
  }

  const primaryNode = nodeById.get(entity.primarySpriteNodeId);
  const colliderPolygons: EntityAssemblyColliderPolygon[] = (
    primaryNode?.collisionShapes ?? []
  ).map((shape) => ({
    layer: shape.layer,
    points: shape.vertices,
    ...(shape.activeFrames ? { activeFrames: shape.activeFrames } : {}),
  }));

  const pivotNorm = primaryNode?.postProcessConfig?.pivotNorm ?? { x: 0.5, y: 0.5 };
  const refW = primaryDimensions?.width ?? project.artBible.targetWidth;
  const refH = primaryDimensions?.height ?? project.artBible.targetHeight;
  const pivotX = pivotNorm.x * refW;
  const pivotY = pivotNorm.y * refH;

  const sockets: EntityAssemblySocket[] = (primaryNode?.sockets ?? []).map((s) => ({
    name: s.name,
    x: s.restPosPx.x - pivotX,
    y: s.restPosPx.y - pivotY,
    angleDeg: s.baseAngleDeg,
  }));

  const effectiveShader = entity.shaderConfig ?? primaryNode?.shaderConfig;

  return assembleGodotEntityFiles({
    entity,
    isPixelArt,
    spriteFiles,
    audioFiles,
    colliderPolygons,
    sockets,
    ...(entity.scriptContent ? { scriptContent: entity.scriptContent } : {}),
    ...(effectiveShader ? { shaderConfig: effectiveShader } : {}),
  });
}

/**
 * Aggregates deterministic Godot 4 virtual files across every `EntityDefinition`,
 * saved M33 `uiKitConfig` node, and saved M35 `StoredRoomRecord` in a project.
 */
export async function collectProjectGodotSyncFiles(
  database: NibgridDatabase,
  project: Project,
  entities: readonly EntityDefinition[],
  spriteNodes: readonly SpriteNode[],
  audioAssets: readonly AudioAsset[],
  rooms?: readonly StoredRoomRecord[],
  options?: {
    readonly gameKitTemplate?: GameKitTemplateId;
    readonly substituteMissingPlaceholders?: boolean;
  },
): Promise<readonly VirtualSyncFile[]> {
  const deduped = new Map<string, VirtualSyncFile>();
  const entityResPaths: Record<string, string> = {};
  for (const entity of entities) {
    const slug = sanitizeEntitySlug(entity.slug || entity.displayName);
    const cleanSubpath = normalizeResSubpath(entity.resSubpath);
    entityResPaths[slug] = `res://${cleanSubpath}/${slug}/${slug}.tscn`;
    const entityFiles = await collectEntitySyncFiles(
      database,
      project,
      entity,
      spriteNodes,
      audioAssets,
    );
    for (const file of entityFiles) {
      deduped.set(file.relativePath, file);
    }
  }

  const isPixelArt = project.artBible.artMode === 'pixel-art';
  const nodeById = new Map(spriteNodes.map((n) => [n.id, n]));
  appendUiKitSyncFiles(deduped, project, spriteNodes, nodeById);

  const repo = new NibgridRepository(database);
  const effectiveRooms = rooms ?? (await repo.listRooms(project.id));
  const worldGraph = await repo.getWorldGraph(project.id);
  const gameData = await repo.getGameDataRegistry(project.id);
  const narrativeBundle = await repo.getNarrativeBundle(project.id);
  const gameDesignSpec = await repo.getGameDesignSpec(project.id);

  const entityStatResPaths: Record<string, string> = {};
  if (gameData) {
    const gameDataFiles = assembleGodotGameDataFiles(gameData);
    for (const file of gameDataFiles) {
      deduped.set(file.relativePath, file);
    }
    const weaponResPaths = gameDataFiles
      .filter((f) => f.relativePath.startsWith('data/items/') && f.relativePath.endsWith('.tres'))
      .map((f) => `res://${f.relativePath}`);
    const enemyResPaths = gameDataFiles
      .filter((f) => f.relativePath.startsWith('data/enemies/') && f.relativePath.endsWith('.tres'))
      .map((f) => `res://${f.relativePath}`);

    for (const ent of entities) {
      const slug = sanitizeEntitySlug(ent.slug || ent.displayName);
      if (slug.includes('hero') || slug.includes('player') || slug.includes('cat')) {
        if (weaponResPaths[0]) {
          entityStatResPaths[slug] = weaponResPaths[0];
        }
      } else {
        const matchedEnemy =
          enemyResPaths.find((p) => p.includes(`/${slug}.tres`)) ?? enemyResPaths[0];
        if (matchedEnemy) {
          entityStatResPaths[slug] = matchedEnemy;
        }
      }
    }
  }

  if (narrativeBundle) {
    for (const file of assembleGodotDialogueFiles(
      narrativeBundle.graph,
      narrativeBundle.localization,
    )) {
      deduped.set(file.relativePath, file);
    }
  }

  const startRoomId = worldGraph?.rooms.find((r) => r.isStart)?.roomId ?? effectiveRooms[0]?.id;
  await appendRoomsAndWorldSyncFiles({
    repo,
    deduped,
    project,
    nodeById,
    effectiveRooms,
    worldGraph: worldGraph ?? null,
    narrativeBundle: narrativeBundle ?? null,
    entityResPaths,
    entityStatResPaths,
    startRoomId,
    ...(options?.gameKitTemplate ? { gameKitTemplate: options.gameKitTemplate } : {}),
  });

  const manifest = deriveAssetManifest(gameDesignSpec ?? null, worldGraph ?? null, {
    entities,
    spriteNodes,
    audioAssets,
    rooms: effectiveRooms,
    narrativeBundle,
  });

  // Export project-level SFX & adaptive music stems to `res://audio/*.wav`
  for (const audio of audioAssets) {
    if (audio.name.trim().toLowerCase().startsWith('placeholder_')) {
      continue;
    }
    const rel = resolveAudioAssetRelativePath(audio, manifest);
    if (!rel) continue;
    const blobRec = await repo.getBlob(audio.wavBlobId);
    if (!blobRec) continue;
    const wavBytes = await readBlobBytes(blobRec.bytes);
    deduped.set(rel, { relativePath: rel, content: wavBytes });
  }

  const sfxBindings = resolveSfxSignalResPaths(
    audioAssets,
    manifest,
    project.manifestSfxDispositions,
  );
  const sfxValidation = validateManifestSfxBindings(
    manifest,
    audioAssets,
    project.manifestSfxDispositions,
  );

  if (options?.substituteMissingPlaceholders) {
    const placeholderFiles = buildPlaceholderSubstitutionFiles(manifest, project.artBible.palette);
    for (const file of placeholderFiles) {
      deduped.set(file.relativePath, file);
    }
  }

  if (options?.gameKitTemplate) {
    const startRoom = effectiveRooms.find((r) => r.id === startRoomId) ?? effectiveRooms[0];
    const firstRoomSlug = startRoom
      ? sanitizeRoomSlug(startRoom.slug || startRoom.blueprint.slug)
      : undefined;
    const firstRoomPath = firstRoomSlug ? `levels/${firstRoomSlug}.tscn` : undefined;
    const firstThemeFile = Array.from(deduped.keys()).find((p) => p.endsWith('_theme.tres'));
    const hasMinimap = deduped.has('world/minimap.png');
    const currentFiles = Array.from(deduped.values());
    const resolvedEntityAssets: Record<string, ReturnType<typeof resolveEntityGameKitAssets>> = {};
    for (const ent of entities) {
      const slug = sanitizeEntitySlug(ent.slug || ent.displayName);
      resolvedEntityAssets[slug] = resolveEntityGameKitAssets(slug, ent.resSubpath, currentFiles);
    }

    deduped.set('audio/sfx_bindings.json', {
      relativePath: 'audio/sfx_bindings.json',
      content: `${JSON.stringify(
        {
          ok: sfxValidation.ok,
          bindings: sfxBindings,
          unboundIssues: sfxValidation.unboundIssues,
        },
        null,
        2,
      )}\n`,
    });

    const gameKitFiles = assembleGodotGameKitFiles({
      projectName: project.name,
      templateId: options.gameKitTemplate,
      viewportWidth: Math.max(320, project.artBible.targetWidth * 4),
      viewportHeight: Math.max(180, project.artBible.targetHeight * 3),
      isPixelArt,
      entities,
      rooms: effectiveRooms,
      resolvedEntityAssets,
      managedFiles: currentFiles.map((f) => f.relativePath),
      sfxBindings,
      ...(firstRoomPath && deduped.has(firstRoomPath)
        ? { levelResPath: `res://${firstRoomPath}` }
        : {}),
      ...(firstThemeFile ? { themeResPath: `res://${firstThemeFile}` } : {}),
      ...(hasMinimap ? { minimapResPath: 'res://world/minimap.png' } : {}),
      hasWorldGraph: Boolean(
        worldGraph && (worldGraph.rooms.length > 0 || worldGraph.edges.length > 0),
      ),
      hasDialogue: Boolean(narrativeBundle),
      ...(gameDesignSpec ? { gameDesignSpec } : {}),
    });
    for (const file of gameKitFiles) {
      deduped.set(file.relativePath, file);
    }
  }

  return Array.from(deduped.values()).sort((a, b) =>
    a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0,
  );
}

/**
 * Collects the canonical Godot 4 file tree and immediately validates all `res://`
 * scene/resource references against the emitted virtual filesystem.
 */
export async function collectAndValidateProjectGodotSyncFiles(
  database: NibgridDatabase,
  project: Project,
  entities: readonly EntityDefinition[],
  spriteNodes: readonly SpriteNode[],
  audioAssets: readonly AudioAsset[],
  rooms?: readonly StoredRoomRecord[],
  options?: {
    readonly gameKitTemplate?: GameKitTemplateId;
    readonly substituteMissingPlaceholders?: boolean;
    readonly enforceSfxBindings?: boolean;
  },
): Promise<{
  readonly files: readonly VirtualSyncFile[];
  readonly validation: GodotGraphValidationReport;
}> {
  const repo = new NibgridRepository(database);
  const effectiveRooms = rooms ?? (await repo.listRooms(project.id));
  const [worldGraph, narrativeBundle, gameDesignSpec] = await Promise.all([
    repo.getWorldGraph(project.id),
    repo.getNarrativeBundle(project.id),
    repo.getGameDesignSpec(project.id),
  ]);
  const manifest = deriveAssetManifest(gameDesignSpec ?? null, worldGraph ?? null, {
    entities,
    spriteNodes,
    audioAssets,
    rooms: effectiveRooms,
    narrativeBundle,
  });
  const manifestSfxValidation = validateManifestSfxBindings(
    manifest,
    audioAssets,
    project.manifestSfxDispositions,
  );
  const files = await collectProjectGodotSyncFiles(
    database,
    project,
    entities,
    spriteNodes,
    audioAssets,
    effectiveRooms,
    options,
  );
  return {
    files,
    validation: validateGodotSceneGraph(files, {
      manifestSfxValidation,
      enforceSfxBindings: options?.enforceSfxBindings,
    }),
  };
}
