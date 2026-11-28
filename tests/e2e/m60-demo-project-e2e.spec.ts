import { expect, test } from '@playwright/test';

test.describe('M60–M64: 1-Click Crimson Whisker Demo, Multi-Clip Prefabs, OptionsMenu & Room NPC Sync E2E', () => {
  test('seeds Crimson Whisker demo from Project Hub in 1 click and syncs playable F5 Godot 4 bundle with DialogueNpc, stat_resource & export_presets.cfg', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.addInitScript(() => {
      const files: Record<string, string> = {};
      const makeDir = (prefix: string) => ({
        name: prefix === '' ? 'crimson_whisker_godot' : prefix.split('/').pop()!,
        queryPermission: async () => 'granted',
        requestPermission: async () => 'granted',
        getDirectoryHandle: async (segment: string) =>
          makeDir(prefix === '' ? segment : `${prefix}/${segment}`),
        getFileHandle: async (filename: string, opts?: { create?: boolean }) => {
          const fullPath = prefix === '' ? filename : `${prefix}/${filename}`;
          if (opts?.create === false && !(fullPath in files)) {
            throw new Error(`File not found: ${fullPath}`);
          }
          let chunks: Uint8Array[] = [];
          return {
            name: filename,
            createWritable: async () => {
              chunks = [];
              return {
                write: async (data: BufferSource | Blob | string) => {
                  if (typeof data === 'string') {
                    chunks.push(new TextEncoder().encode(data));
                  } else if (data instanceof Blob) {
                    chunks.push(new Uint8Array(await data.arrayBuffer()));
                  } else if (ArrayBuffer.isView(data)) {
                    chunks.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
                  } else {
                    chunks.push(new Uint8Array(data));
                  }
                },
                close: async () => {
                  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
                  const combined = new Uint8Array(total);
                  let off = 0;
                  for (const c of chunks) {
                    combined.set(c, off);
                    off += c.byteLength;
                  }
                  files[fullPath] = new TextDecoder().decode(combined);
                },
              };
            },
            getFile: async () => {
              const textVal = files[fullPath] ?? '';
              return {
                size: new TextEncoder().encode(textVal).byteLength,
                text: async () => textVal,
              };
            },
          };
        },
      });
      (window as unknown as Record<string, unknown>).__m60MockFs = files;
      (window as unknown as Record<string, unknown>).showDirectoryPicker = async () => makeDir('');
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1-Click Load Crimson Whisker Demo from Project Hub
    await page.getByTestId('hub-load-demo-btn').click();
    await expect(page.getByTestId('director-studio-view')).toBeVisible({ timeout: 30000 });
    await expect(page.getByTestId('director-integrity-badge')).toContainText(
      '0 broken res:// refs',
    );

    // Navigate to Entities and verify red_cat_hero & enemies seeded cleanly
    await page.getByTestId('nav-entities').click();
    await expect(page.getByTestId('entity-card-red_cat_hero')).toBeVisible();
    await expect(page.getByTestId('entity-card-security_drone')).toBeVisible();

    // Sync full GameKit in Ship to Godot and inspect emitted files
    await page.getByTestId('workspace-tab-ship-godot').click();
    await expect(page.getByTestId('ship-graph-integrity-badge')).toContainText(
      '0 broken res:// refs',
    );
    await page.getByTestId('ship-sync-gamekit-btn').click();
    await expect(page.getByTestId('ship-status-notice')).toContainText('Synced Turnkey GameKit');

    const syncedFiles = await page.evaluate(
      () => (window as unknown as Record<string, Record<string, string>>).__m60MockFs!,
    );
    expect(syncedFiles['export_presets.cfg']).toContain('name="Web"');
    expect(syncedFiles['main.tscn']).toContain('[node name="OptionsMenu"');
    expect(syncedFiles['data/items/plasma_lightsaber.tres']).toContain('Plasma Lightsaber');
    expect(syncedFiles['entities/red_cat_hero/red_cat_hero_prefab.tscn']).toContain(
      'SubResource("Anim_run")',
    );

    const levelKeys = Object.keys(syncedFiles).filter(
      (k) => k.startsWith('levels/') && k.endsWith('.tscn'),
    );
    expect(levelKeys.length).toBeGreaterThanOrEqual(1);
    const hasDialogueNpc = levelKeys.some((k) => syncedFiles[k]!.includes('DialogueNpc'));
    const hasStatResource = levelKeys.some((k) =>
      syncedFiles[k]!.includes('stat_resource = ExtResource('),
    );
    expect(hasDialogueNpc).toBe(true);
    expect(hasStatResource).toBe(true);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
