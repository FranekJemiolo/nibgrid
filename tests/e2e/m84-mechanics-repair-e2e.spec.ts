import { expect, test } from '@playwright/test';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

const M84_GRAPPLING_GDD_SPEC_JSON = {
  title: 'Grapple Cavern',
  genre: 'metroidvania',
  pitch: 'Acrobatic grapple explorer descending subterranean ruins',
  coreLoop:
    'Swing across chasms with Grappling Hook -> parry cavern sentries -> breach sealed vaults -> defeat Iron Warden.',
  abilities: [
    {
      id: 'grappling_hook',
      name: 'Grappling Hook',
      kind: 'grapple',
      cooldownSec: 0.65,
      strength: 340,
      enabled: true,
      description: 'Tether grapple that latches onto stone ceiling anchors and pulls the hero.',
      recipe: {
        archetype: 'tether',
        triggerInput: 'dash',
        durationSec: 0.45,
        parameters: { maxRangePx: 240, pullSpeedPx: 340 },
      },
    },
  ],
  enemies: [
    {
      id: 'cavern_sentry',
      displayName: 'Cavern Sentry',
      archetype: 'shield-patrol',
      maxHp: 75,
      moveSpeed: 95,
      attackDamage: 15,
      behaviorRecipe: 'patrol-and-lunge',
    },
  ],
  bossEncounters: [
    {
      id: 'iron_warden',
      displayName: 'Iron Warden',
      archetype: 'armored-golem',
      roomSlug: 'vault_core',
      maxHp: 420,
      arenaMusicStem: 'boss',
      phases: [
        {
          phaseIndex: 1,
          hpThresholdRatio: 1.0,
          moveSpeedMultiplier: 1.0,
          attackPattern: 'chain-slam',
          telegraphSec: 0.6,
          damage: 20,
        },
        {
          phaseIndex: 2,
          hpThresholdRatio: 0.5,
          moveSpeedMultiplier: 1.35,
          attackPattern: 'molten-sweep',
          telegraphSec: 0.45,
          damage: 28,
        },
      ],
    },
  ],
  progressionGates: [
    {
      id: 'gate_vault_chasm',
      fromRoomSlug: 'entry_cavern',
      toRoomSlug: 'vault_core',
      gateMechanism: 'ability-check',
      requiredAbilityId: 'grappling_hook',
      hintText: 'Use Grappling Hook across the ceiling anchors.',
    },
  ],
  musicStems: [
    { id: 'explore', bpm: 100, rootMidi: 50, scale: 'dorian', energy: 0.45 },
    { id: 'combat', bpm: 132, rootMidi: 50, scale: 'minor', energy: 0.8 },
    { id: 'boss', bpm: 150, rootMidi: 46, scale: 'minor', energy: 0.95 },
  ],
  introCutscene: [
    {
      id: 'beat_cavern',
      kind: 'camera_pan',
      durationSec: 1.0,
      targetOffsetPx: { x: 0, y: 48 },
    },
  ],
  targetPlaytimeMinutes: 15,
  maxAcceptableDeathRate: 0.4,
};

const ATTEMPT_1_BROKEN_GODOT3_GDSCRIPT = [
  'extends Node',
  'class_name NibgridGrapplingHookAbility',
  'export var max_range = 240.0',
  'func _launch():',
  '\tyield(get_tree(), "idle_frame")',
].join('\n');

const ATTEMPT_2_REPAIRED_GODOT4_GDSCRIPT = [
  'extends NibgridAbilityModule',
  'class_name NibgridGrapplingHookAbility',
  '',
  '@export var cooldown_sec: float = 0.65',
  '@export var max_range_px: float = 240.0',
  '@export var pull_speed_px: float = 340.0',
  'var _is_tethered: bool = false',
  '',
  'func launch_grapple(origin: Vector2, target_dir: Vector2) -> Vector2:',
  '\tvar dir: Vector2 = target_dir.normalized() if target_dir.length() > 0.01 else Vector2.RIGHT',
  '\t_is_tethered = true',
  '\tvar latch: Vector2 = origin + dir * minf(max_range_px, 160.0)',
  '\treturn latch',
  '',
  'func run_self_test() -> Dictionary:',
  '\tvar anchor: Vector2 = launch_grapple(Vector2.ZERO, Vector2.RIGHT)',
  '\tvar ok: bool = _is_tethered and anchor.x > 0.0',
  '\treturn { "ok": ok, "ability": "grappling_hook", "detail": "repaired" }',
].join('\n');

test.describe('M84: Mechanics-Coder Compile-Repair Loop E2E', () => {
  test('generates grappling_hook GDD via routed Ollama, fails Attempt 1 Godot 3 syntax, converges on Attempt 2, and exports valid GameKit', async ({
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
        name: prefix === '' ? 'm84_grapple_godot' : prefix.split('/').pop()!,
        queryPermission: async () => 'granted',
        requestPermission: async () => 'granted',
        getDirectoryHandle: async (segment: string) =>
          makeDir(prefix === '' ? segment : `${prefix}/${segment}`),
        getFileHandle: async (filename: string, opts?: { create?: boolean }) => {
          const fullPath = prefix === '' ? filename : `${prefix}/${filename}`;
          if (opts?.create === false && !(fullPath in files)) {
            throw new Error(`File not found: ${fullPath}`);
          }
          return {
            name: filename,
            kind: 'file',
            createWritable: async () => {
              let buffer = '';
              return {
                write: async (data: string | Uint8Array | Blob) => {
                  if (typeof data === 'string') {
                    buffer += data;
                  } else if (data instanceof Blob) {
                    buffer += await data.text();
                  } else {
                    buffer += new TextDecoder().decode(data);
                  }
                },
                close: async () => {
                  files[fullPath] = buffer;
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
      (window as unknown as Record<string, unknown>).__m84MockFs = files;
      (window as unknown as Record<string, unknown>).showDirectoryPicker = async () => makeDir('');
    });

    let ollamaChatHits = 0;
    await page.route('http://127.0.0.1:11434/v1/**', async (routeReq) => {
      const req = routeReq.request();
      if (req.method() === 'OPTIONS') {
        await routeReq.fulfill({ status: 204, headers: CORS_HEADERS });
        return;
      }
      if (req.url().endsWith('/chat/completions') && req.method() === 'POST') {
        ollamaChatHits++;
        const content =
          ollamaChatHits === 1
            ? JSON.stringify(M84_GRAPPLING_GDD_SPEC_JSON)
            : ollamaChatHits === 2
              ? ATTEMPT_1_BROKEN_GODOT3_GDSCRIPT
              : ATTEMPT_2_REPAIRED_GODOT4_GDSCRIPT;
        await routeReq.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: CORS_HEADERS,
          body: JSON.stringify({
            id: `ollama-m84-${ollamaChatHits}`,
            object: 'chat.completion',
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content,
                },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 90, completion_tokens: 140, total_tokens: 230 },
          }),
        });
        return;
      }
      await routeReq.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: CORS_HEADERS,
        body: JSON.stringify({ data: [] }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1. Add Ollama in Provider Vault
    await page.getByTestId('nav-provider-vault').click();
    await expect(page.getByTestId('provider-vault-modal')).toBeVisible();
    await page.getByTestId('vault-preset-ollama').click();
    await page.getByTestId('vault-model-input').fill('qwen2.5-coder:14b');
    await page.getByTestId('vault-save-provider-btn').click();
    await expect(
      page.locator('[data-testid^="provider-card-"]', { hasText: 'Ollama (Local)' }),
    ).toBeVisible();
    await page.getByTestId('close-vault-btn').click();

    // 2. Route game-design-architect & mechanics-coder to ollama-local
    await page.getByTestId('nav-models-btn').click();
    await expect(page.getByTestId('model-providers-panel')).toBeVisible();
    await page.getByTestId('route-select-game-design-architect').selectOption('ollama-local');
    await page.getByTestId('route-select-mechanics-coder').selectOption('ollama-local');
    await page.getByTestId('close-models-btn').click();

    // 3. Create project, switch to Director Studio, generate GDD + compile-repaired Grappling Hook
    await page.getByTestId('new-project-name').fill('M84 Grapple Cavern');
    await page.getByTestId('create-project-btn').click();
    await expect(page.getByTestId('workspace-tab-style-vision')).toBeVisible();
    await page.getByTestId('workspace-tab-style-vision').click();
    await expect(page.getByTestId('director-studio-view')).toBeVisible();

    await page.getByTestId('director-tier-select').selectOption('full-genai');
    await page.getByTestId('director-generate-gdd-btn').click();

    await expect(page.getByTestId('director-custom-mechanics-panel')).toBeVisible({
      timeout: 20_000,
    });
    expect(ollamaChatHits).toBe(3);

    const modCard = page.getByTestId('custom-mechanic-grappling_hook');
    await expect(modCard).toBeVisible();
    await expect(modCard).toContainText('scripts/abilities/GrapplingHookAbility.gd');
    await expect(modCard).toContainText('attempts: 2');
    await expect(modCard).toContainText('Attempt 1 static failure:');

    // 4. Switch to Ship to Godot, verify 0 broken res:// refs, and sync custom ability + self-test
    await page.getByTestId('workspace-tab-ship-godot').click();
    await expect(page.getByTestId('ship-graph-integrity-badge')).toContainText(
      '0 broken res:// refs',
    );
    await page.getByTestId('ship-sync-gamekit-btn').click();
    await expect(page.getByTestId('ship-status-notice')).toContainText('Synced Turnkey GameKit');

    const syncedFiles = await page.evaluate(
      () => (window as unknown as Record<string, Record<string, string>>).__m84MockFs!,
    );
    expect(syncedFiles['scripts/abilities/GrapplingHookAbility.gd']).toContain(
      'func run_self_test() -> Dictionary:',
    );
    expect(syncedFiles['tests/abilities/test_grappling_hook.tscn']).toContain(
      '[gd_scene load_steps=2 format=3]',
    );

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
