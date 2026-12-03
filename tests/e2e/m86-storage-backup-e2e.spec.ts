import { expect, test } from '@playwright/test';

test.describe('M86: OPFS Incremental Export, Persisted FSAA Handle, Quota Warning & Lossless Backup E2E', () => {
  test('writes only changed files to OPFS while preserving scaffolds, and reuses persisted FSAA handle across reload with 0 extra prompts', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.addInitScript(() => {
      (window as unknown as Record<string, unknown>).showDirectoryPicker = async () => {
        const nextCount = Number(window.localStorage.getItem('__m86PickerCalls') ?? '0') + 1;
        window.localStorage.setItem('__m86PickerCalls', String(nextCount));
        const opfsRoot = await navigator.storage.getDirectory();
        return await opfsRoot.getDirectoryHandle('m86_fsaa_godot_dir', { create: true });
      };
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1. Seed Crimson Whisker Demo -> Ship to Godot
    await page.getByTestId('hub-load-demo-btn').click();
    await expect(page.getByTestId('director-studio-view')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('workspace-tab-ship-godot').click();
    await expect(page.getByTestId('ship-godot-panel')).toBeVisible();

    // 2. First OPFS incremental export
    await page.getByTestId('ship-sync-opfs-btn').click();
    await expect(page.getByTestId('ship-opfs-status')).toContainText('written, 0 unchanged');

    // Customize a scaffold-once file directly inside OPFS and update project name in IndexedDB
    // so only project/shell metadata files change while the scaffold-once script stays preserved.
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const wsRoot = await root.getDirectoryHandle('nibgrid-workspaces', { create: false });
      let targetDir: FileSystemDirectoryHandle | null = null;
      for await (const [, handle] of (
        wsRoot as unknown as {
          entries: () => AsyncIterable<[string, FileSystemHandle]>;
        }
      ).entries()) {
        if (handle.kind === 'directory') {
          targetDir = handle as FileSystemDirectoryHandle;
          break;
        }
      }
      if (!targetDir) throw new Error('OPFS project workspace directory missing');
      const scriptsDir = await targetDir.getDirectoryHandle('scripts', { create: true });
      const runtimeDir = await scriptsDir.getDirectoryHandle('runtime', { create: true });
      const playerFh = await runtimeDir.getFileHandle('PlayerController.gd', { create: false });
      const prevText = await (await playerFh.getFile()).text();
      const w = await playerFh.createWritable();
      await w.write(`${prevText}\n# M86_CUSTOM_USER_SCAFFOLD_LINE\n`);
      await w.close();
    });

    // Trigger an incremental managed change via Entities view (creates 1 new entity)
    await page.getByTestId('nav-entities').click();
    await page.getByTestId('entity-create-btn').click();
    await page.getByTestId('entity-name-input').fill('Laser Drone');
    await page.getByTestId('entity-save-btn').click();

    await page.getByTestId('workspace-tab-ship-godot').click();
    await page.getByTestId('ship-sync-opfs-btn').click();
    const secondOpfsText = await page.getByTestId('ship-opfs-status').innerText();
    expect(secondOpfsText).toMatch(/\b[1-9]\d* written\b/);
    expect(secondOpfsText).not.toContain('0 unchanged');

    // Verify our custom scaffold-once edit survived intact in OPFS
    const preservedScript = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const wsRoot = await root.getDirectoryHandle('nibgrid-workspaces', { create: false });
      for await (const [, handle] of (
        wsRoot as unknown as {
          entries: () => AsyncIterable<[string, FileSystemHandle]>;
        }
      ).entries()) {
        if (handle.kind === 'directory') {
          const d = handle as FileSystemDirectoryHandle;
          const scripts = await d.getDirectoryHandle('scripts');
          const runtime = await scripts.getDirectoryHandle('runtime');
          const fh = await runtime.getFileHandle('PlayerController.gd');
          return await (await fh.getFile()).text();
        }
      }
      return '';
    });
    expect(preservedScript).toContain('# M86_CUSTOM_USER_SCAFFOLD_LINE');

    // 3. Bind FSAA folder once, simulate browser restart via reload(), and verify 0 extra prompts
    await page.getByTestId('ship-sync-gamekit-btn').click();
    await expect(page.getByTestId('ship-status-notice')).toContainText('Synced Turnkey GameKit');
    const pickerCountAfterFirst = await page.evaluate(() =>
      Number(window.localStorage.getItem('__m86PickerCalls') ?? '0'),
    );
    expect(pickerCountAfterFirst).toBe(1);

    await page.reload();
    await expect(page.getByTestId('ship-godot-panel')).toBeVisible();

    await page.getByTestId('ship-sync-gamekit-btn').click();
    await expect(page.getByTestId('ship-persisted-handle-badge')).toContainText(
      'Persisted FSAA handle reused (0 prompts)',
    );
    const pickerCountAfterReload = await page.evaluate(() =>
      Number(window.localStorage.getItem('__m86PickerCalls') ?? '0'),
    );
    expect(pickerCountAfterReload).toBe(1);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('displays storage quota warning banner at near-full quota and persist() status in Settings', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.addInitScript(() => {
      let persistedState = false;
      const storageProto = Object.getPrototypeOf(navigator.storage) as Record<string, unknown>;
      Object.defineProperty(storageProto, 'persisted', {
        configurable: true,
        value: async () => persistedState,
      });
      Object.defineProperty(storageProto, 'persist', {
        configurable: true,
        value: async () => {
          persistedState = true;
          return true;
        },
      });
      Object.defineProperty(storageProto, 'estimate', {
        configurable: true,
        value: async () => ({
          usage: 90_000_000,
          quota: 100_000_000,
        }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    await expect(page.getByTestId('storage-quota-warning-banner')).toBeVisible();
    await expect(page.getByTestId('storage-quota-warning-banner')).toContainText('90% full');

    await page.getByTestId('storage-warning-open-backup-btn').click();
    await expect(page.getByTestId('model-providers-panel')).toBeVisible();
    await expect(page.getByTestId('storage-health-settings-card')).toBeVisible();
    await expect(page.getByTestId('storage-persist-status')).toContainText(
      'Persistent (Protected)',
    );
    await expect(page.getByTestId('storage-quota-summary')).toContainText('90%');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('backups project to local folder, wipes IndexedDB, and restores identical SHA-256 asset hashes', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.addInitScript(() => {
      (window as unknown as Record<string, unknown>).showDirectoryPicker = async () => {
        const opfsRoot = await navigator.storage.getDirectory();
        return await opfsRoot.getDirectoryHandle('m86_backup_folder', { create: true });
      };
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1. Seed Crimson Whisker Demo and record sorted SHA-256 asset blob hashes
    await page.getByTestId('hub-load-demo-btn').click();
    await expect(page.getByTestId('director-studio-view')).toBeVisible({ timeout: 30_000 });

    const originalHashes = await page.evaluate(async () => {
      return await new Promise<string[]>((resolve, reject) => {
        const req = indexedDB.open('nibgrid-db');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('blobs', 'readonly');
          const allReq = tx.objectStore('blobs').getAll();
          allReq.onerror = () => reject(allReq.error);
          allReq.onsuccess = () => {
            const hashes = (allReq.result as { sha256: string }[]).map((b) => b.sha256);
            db.close();
            resolve(Array.from(new Set(hashes)).sort());
          };
        };
      });
    });
    expect(originalHashes.length).toBeGreaterThan(5);

    // 2. Backup to local folder
    await page.getByTestId('nav-models-btn').click();
    await expect(page.getByTestId('project-backup-card')).toBeVisible();
    await page.getByTestId('backup-local-folder-btn').click();
    await expect(page.getByTestId('backup-status-notice')).toContainText('Backed up');
    await page.getByTestId('close-models-btn').click();

    // 3. Wipe IndexedDB completely and reload
    await page.goto('/#/');
    await page.evaluate(async () => {
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.deleteDatabase('nibgrid-db');
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
        req.onblocked = () => resolve();
      });
    });
    await page.reload();
    await expect(page.getByTestId('empty-projects-state')).toBeVisible();

    // 4. Restore from local folder and assert identical asset hashes
    await page.getByTestId('nav-models-btn').click();
    await page.getByTestId('restore-local-folder-btn').click();
    await expect(page.getByTestId('backup-status-notice')).toContainText('Restored', {
      timeout: 20_000,
    });
    await page.getByTestId('close-models-btn').click();

    const restoredHashes = await page.evaluate(async () => {
      return await new Promise<string[]>((resolve, reject) => {
        const req = indexedDB.open('nibgrid-db');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('blobs', 'readonly');
          const allReq = tx.objectStore('blobs').getAll();
          allReq.onerror = () => reject(allReq.error);
          allReq.onsuccess = () => {
            const hashes = (allReq.result as { sha256: string }[]).map((b) => b.sha256);
            db.close();
            resolve(Array.from(new Set(hashes)).sort());
          };
        };
      });
    });

    expect(restoredHashes).toEqual(originalHashes);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
