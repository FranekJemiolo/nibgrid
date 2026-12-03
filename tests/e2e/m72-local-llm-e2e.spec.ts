import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const RAW_SKETCH_FIXTURE = resolve(process.cwd(), 'tests/e2e/fixtures/raw-sketch.png');

test.describe('M72: Universal OpenAI-Compatible Adapter (Ollama Local LLM E2E)', () => {
  test('configures Ollama preset in Vault, tests /models connection, and executes an Asset Composer turn against intercepted 127.0.0.1:11434/v1/*', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    let modelsHits = 0;
    let chatHits = 0;
    let observedModel = '';

    await page.route('http://127.0.0.1:11434/v1/**', async (routeReq) => {
      const corsHeaders = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      };

      if (routeReq.request().method() === 'OPTIONS') {
        await routeReq.fulfill({ status: 204, headers: corsHeaders });
        return;
      }

      const url = routeReq.request().url();
      if (url.endsWith('/models')) {
        modelsHits++;
        await routeReq.fulfill({
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            data: [{ id: 'llama3.2:latest' }, { id: 'qwen2.5-coder:14b' }],
          }),
        });
        return;
      }

      if (url.endsWith('/chat/completions')) {
        chatHits++;
        const payload = routeReq.request().postDataJSON() as { model?: string };
        observedModel = payload.model ?? '';
        await routeReq.fulfill({
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: 'ollama-chat-1',
            model: observedModel,
            choices: [
              {
                index: 0,
                finish_reason: 'tool_calls',
                message: {
                  role: 'assistant',
                  content: '',
                  tool_calls: [
                    {
                      id: 'call_ollama_1',
                      type: 'function',
                      function: {
                        name: 'add_or_move_socket',
                        arguments: JSON.stringify({
                          targetSlug: 'goblin_scout',
                          socketName: 'cape_tip',
                          normX: 0.25,
                          normY: 0.72,
                          baseAngleDeg: 10,
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
        });
        return;
      }

      await routeReq.abort();
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1. Open Provider Vault, pick Ollama preset with custom model ID, save & test connection
    await page.getByTestId('nav-provider-vault').click();
    await expect(page.getByTestId('provider-vault-modal')).toBeVisible();
    await page.getByTestId('vault-preset-ollama').click();
    await expect(page.getByTestId('vault-endpoint-input')).toHaveValue('http://127.0.0.1:11434/v1');
    await page.getByTestId('vault-model-input').fill('llama3.2:latest');
    await page.getByTestId('vault-save-provider-btn').click();

    const ollamaCard = page.locator('[data-testid^="provider-card-"]', {
      hasText: 'Ollama (Local)',
    });
    await expect(ollamaCard).toBeVisible();
    await ollamaCard.locator('[data-testid^="test-provider-"]').click();
    await expect(ollamaCard.locator('[data-testid^="provider-test-status-"]')).toContainText(
      'Connected to Ollama (Local) (2 models',
    );
    expect(modelsHits).toBe(1);
    await page.getByTestId('close-vault-btn').click();

    // 2. Create project, generate 1 sprite, create goblin_scout entity
    await page.getByTestId('new-project-name').fill('M72 Ollama Composer');
    await page.getByTestId('create-project-btn').click();
    await page.getByTestId('go-to-studio-btn').click();
    await page.getByTestId('sketch-upload-input').setInputFiles(RAW_SKETCH_FIXTURE);
    await page.getByTestId('variant-count-select').selectOption('1');
    await page.getByTestId('generate-btn').click();
    await expect(page.locator('[data-node-kind="generation"]')).toHaveCount(1);

    await page.getByTestId('nav-entities').click();
    await page.getByTestId('entity-create-btn').click();
    await page.getByTestId('entity-name-input').fill('Goblin Scout');
    await expect(page.getByTestId('entity-slug-input')).toHaveValue('goblin_scout');
    await page.getByTestId('entity-save-btn').click();
    await expect(page.getByTestId('entity-card-goblin_scout')).toBeVisible();

    // 3. Open Asset Composer, select Ollama (Local), execute turn -> hits intercepted Ollama endpoint
    await page.keyboard.press('Control+l');
    await expect(page.getByTestId('asset-composer-rail')).toBeVisible();
    const ollamaOptVal = await page
      .getByTestId('composer-provider-select')
      .locator('option', { hasText: 'Ollama (Local)' })
      .getAttribute('value');
    expect(ollamaOptVal).toBeTruthy();
    await page.getByTestId('composer-provider-select').selectOption(ollamaOptVal!);

    await page.getByTestId('composer-prompt-input').fill('@goblin_scout add cape_tip socket');
    await page.getByTestId('composer-submit-btn').click();

    await expect(page.getByTestId('staged-change-card')).toHaveCount(1);
    await expect(page.getByTestId('staged-change-card')).toContainText('cape_tip');
    expect(chatHits).toBe(1);
    expect(observedModel).toBe('llama3.2:latest');

    await page.getByTestId('composer-accept-all-btn').click();
    await expect(page.getByTestId('composer-status-notice')).toContainText('Committed 1 change(s)');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
