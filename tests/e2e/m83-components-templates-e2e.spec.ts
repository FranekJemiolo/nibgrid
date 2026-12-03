import { expect, test } from '@playwright/test';

const EXPECTED_GENRES = [
  'side-platformer',
  'top-down-action',
  'cozy-rpg',
  'metroidvania',
  'twin-stick',
  'roguelite',
  'shmup',
] as const;

const COMPONENT_SLUGS = [
  'health',
  'hitbox_hurtbox',
  'projectile',
  'patrol_ai',
  'chase_ai',
  'state_machine',
  'interactable',
  'spawner',
  'checkpoint',
  'pickup',
  'camera_zone',
  'screen_shake',
] as const;

test.describe('M83: Composable Component Library & 7-Genre GameKit Templates E2E', () => {
  test('displays all 7 GameKit templates in Ship to Godot, regenerates Roguelite rooms from seed, and syncs all 12 components + self-tests with 0 broken res:// refs', async ({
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
        name: prefix === '' ? 'm83_roguelite_godot' : prefix.split('/').pop()!,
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
      (window as unknown as Record<string, unknown>).__m83MockFs = files;
      (window as unknown as Record<string, unknown>).showDirectoryPicker = async () => makeDir('');
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1. Seed Crimson Whisker Demo and navigate to Ship to Godot
    await page.getByTestId('hub-load-demo-btn').click();
    await expect(page.getByTestId('director-studio-view')).toBeVisible({ timeout: 30_000 });

    await page.getByTestId('workspace-tab-ship-godot').click();
    for (const genre of EXPECTED_GENRES) {
      await expect(page.getByTestId(`gamekit-template-${genre}`)).toBeVisible();
    }

    // 2. Select Roguelite template and update seed -> verify hash changes cleanly
    await page.getByTestId('gamekit-template-roguelite').click();
    await expect(page.getByTestId('ship-roguelite-seed-input')).toBeVisible();
    const initialSummary = await page.getByTestId('ship-roguelite-rooms-summary').innerText();
    await page.getByTestId('ship-roguelite-seed-input').fill('777');
    await expect(page.getByTestId('ship-roguelite-rooms-summary')).not.toHaveText(initialSummary);

    // 3. Sync Turnkey GameKit & verify 0 broken res:// refs + all 12 components + 12 self-tests
    await expect(page.getByTestId('ship-graph-integrity-badge')).toContainText(
      '0 broken res:// refs',
    );
    await page.getByTestId('ship-sync-gamekit-btn').click();
    await expect(page.getByTestId('ship-status-notice')).toContainText('Synced Turnkey GameKit');

    const syncedFiles = await page.evaluate(
      () => (window as unknown as Record<string, Record<string, string>>).__m83MockFs!,
    );
    for (const slug of COMPONENT_SLUGS) {
      expect(syncedFiles[`tests/components/test_${slug}.tscn`]).toContain(
        '[gd_scene load_steps=2 format=3]',
      );
    }
    expect(syncedFiles['scripts/components/HealthComponent.gd']).toContain('func run_self_test()');
    expect(syncedFiles['scripts/components/HitboxHurtboxComponent.gd']).toContain(
      'func run_self_test()',
    );
    expect(syncedFiles['scripts/components/ProjectileComponent.gd']).toContain(
      'func run_self_test()',
    );
    expect(syncedFiles['scripts/components/ScreenShakeComponent.gd']).toContain(
      'func run_self_test()',
    );
    expect(syncedFiles['scripts/runtime/PlayerController.gd']).toContain(
      '@export var genre_template: String = "roguelite"',
    );
    expect(syncedFiles['scripts/runtime/PlayerController.gd']).toContain(
      '@export var top_down_movement: bool = true',
    );
    expect(syncedFiles['levels/roguelite_s777_room_1.tscn']).toBeDefined();
    expect(syncedFiles['levels/roguelite_s777_room_2.tscn']).toBeDefined();
    expect(syncedFiles['levels/roguelite_s777_room_3.tscn']).toBeDefined();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
