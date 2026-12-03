import { expect, test } from '@playwright/test';
import { encodeRgbaToPngBytes } from '../../src/processing/png';

function buildTinySpritePngBytes(w = 32, h = 32): Buffer {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 6; y < h - 4; y++) {
    for (let x = 10; x < w - 10; x++) {
      const idx = (y * w + x) * 4;
      rgba[idx] = 177;
      rgba[idx + 1] = 62;
      rgba[idx + 2] = 83;
      rgba[idx + 3] = 255;
    }
  }
  return Buffer.from(encodeRgbaToPngBytes(rgba, w, h));
}

test.describe('M81: Full 7-Clip Animation Sets via Per-Frame ComfyUI ControlNet E2E', () => {
  test('generates all 7 clips from approved hero sprite and attaches OpenPose conditioning per frame in ComfyUI requests', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const outPng = buildTinySpritePngBytes(32, 32);
    const uploadedFilenames: string[] = [];
    const queuedPrompts: Array<{
      metadata?: { clip?: string; frameIndex?: number; poseImage?: string };
      prompt?: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
    }> = [];

    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    };

    await page.route('http://127.0.0.1:8188/**', async (routeReq) => {
      const req = routeReq.request();
      const url = req.url();
      if (req.method() === 'OPTIONS') {
        await routeReq.fulfill({ status: 204, headers: corsHeaders });
        return;
      }

      if (url.endsWith('/system_stats') || url.endsWith('/object_info')) {
        await routeReq.fulfill({
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ system: { os: 'posix' } }),
        });
        return;
      }

      if (url.endsWith('/upload/image')) {
        const postBuf = req.postDataBuffer() ?? Buffer.alloc(0);
        const text = postBuf.toString('latin1');
        const match = /filename="([^"]+)"/.exec(text);
        const name = match?.[1] ?? `upload_${uploadedFilenames.length}.png`;
        uploadedFilenames.push(name);
        await routeReq.fulfill({
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, subfolder: '', type: 'input' }),
        });
        return;
      }

      if (url.endsWith('/prompt')) {
        const body = (req.postDataJSON() ?? {}) as (typeof queuedPrompts)[number];
        queuedPrompts.push(body);
        const promptId = `m81_prompt_${queuedPrompts.length}`;
        await routeReq.fulfill({
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt_id: promptId }),
        });
        return;
      }

      if (url.includes('/history/')) {
        const pid = url.split('/history/').pop()!;
        await routeReq.fulfill({
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            [pid]: {
              outputs: {
                '7': { images: [{ filename: `${pid}.png`, subfolder: '', type: 'output' }] },
              },
            },
          }),
        });
        return;
      }

      if (url.includes('/view')) {
        await routeReq.fulfill({
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'image/png' },
          body: outPng,
        });
        return;
      }

      await routeReq.fulfill({ status: 200, headers: corsHeaders, body: '{}' });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1. Configure ComfyUI provider in Vault and route sprite-inpaint to it
    await page.getByTestId('nav-provider-vault').click();
    await page.getByTestId('vault-kind-select').selectOption('comfyui');
    await page.getByTestId('vault-display-name-input').fill('ComfyUI M81');
    await page.getByTestId('vault-endpoint-input').fill('http://127.0.0.1:8188');
    await page.getByTestId('vault-save-provider-btn').click();
    await page.getByTestId('close-vault-btn').click();

    // 2. Load Crimson Whisker Demo so hero entity exists
    await page.getByTestId('hub-load-demo-btn').click();
    await expect(page.getByTestId('workspace-tab-ship-godot')).toBeVisible({ timeout: 25_000 });

    // 3. Route sprite-inpaint task to ComfyUI via Models panel
    await page.getByTestId('nav-models-btn').click();
    await expect(page.getByTestId('model-providers-panel')).toBeVisible();
    await page.getByTestId('route-select-sprite-inpaint').selectOption('comfyui-local');
    await expect(page.getByTestId('resolved-route-sprite-inpaint')).toContainText('ComfyUI');
    await page.getByTestId('close-models-btn').click();

    // 4. Open Entity Hub and click one-click "7-Clip Anim Set" on red_cat_hero
    await page.getByTestId('nav-entities').click();
    await expect(page.getByTestId('entity-animset-red_cat_hero')).toBeVisible();
    await page.getByTestId('entity-animset-red_cat_hero').click();

    await expect(page.getByTestId('entity-animset-report')).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId('entity-animset-report')).toContainText(
      'idle(4f), run(6f), jump(4f), fall(3f), attack(5f), hurt(3f), death(4f)',
    );
    await expect(page.getByTestId('entity-card-red_cat_hero')).toContainText('7 clips');

    // 5. Confirm ComfyUI received a distinct pose conditioning upload & ControlNet prompt per frame (29 total)
    const poseUploads = uploadedFilenames.filter((n) => n.includes('nibgrid_pose_'));
    expect(poseUploads).toHaveLength(29);
    expect(new Set(poseUploads).size).toBe(29);
    expect(queuedPrompts).toHaveLength(29);
    for (const q of queuedPrompts) {
      expect(q.metadata?.poseImage).toContain('nibgrid_pose_');
      expect(q.prompt?.['3']?.class_type).toBe('ControlNetLoader');
      expect(q.prompt?.['4']?.class_type).toBe('ControlNetApply');
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
