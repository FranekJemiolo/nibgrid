import { expect, test } from '@playwright/test';
import { encodeWav16 } from '../../src/audio/pcmPostProcess';

function createSyntheticHumWavBuffer(): Buffer {
  const sampleRate = 22050;
  const total = Math.floor(sampleRate * 0.45);
  const samples = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const t = i / sampleRate;
    const freq = 260 + t * 440;
    samples[i] = Math.sin(2 * Math.PI * freq * t) * 0.45;
  }
  return Buffer.from(
    encodeWav16({
      sampleRate,
      channels: 1,
      samples,
    }),
  );
}

test.describe('M87: Audio Wired Into Gameplay E2E', () => {
  test('links Hum-to-Sound directly from M76 Asset Needs SFX checklist, saves bound WAV, and clears unbound SFX warnings', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 840 });
    await page.goto('/');

    // 1. Create fresh project and draft GDD in Director Studio
    await page.getByTestId('new-project-name').fill('M87 Audio Gameplay Game');
    await page.getByTestId('create-project-btn').click();
    await expect(page.getByTestId('workspace-tab-style-vision')).toBeVisible();
    await page.getByTestId('workspace-tab-style-vision').click();
    await expect(page.getByTestId('director-studio-view')).toBeVisible();

    await page.getByTestId('director-generate-gdd-btn').click();
    await expect(page.getByTestId('asset-manifest-panel')).toBeVisible();

    const sfxStatus = page.getByTestId('asset-manifest-sfx-binding-status');
    await expect(sfxStatus).toBeVisible();
    await expect(sfxStatus).not.toContainText(/^0 unbound SFX/);

    // 2. Click direct "Hum to Sound" link on sfx:jump row -> opens Audio Foundry Hum-to-Sound pre-configured
    await page.getByTestId('manifest-filter-sfx').click();
    await page.getByTestId('manifest-hum-btn-sfx:jump').click();

    await expect(page.getByTestId('audio-foundry')).toBeVisible();
    await expect(page.getByTestId('audio-hum-manifest-banner')).toContainText('sfx:jump');
    await expect(page.getByTestId('audio-clip-name-input')).toHaveValue('sfx:jump');
    await expect(page.getByTestId('audio-signal-binding-select')).toHaveValue('jump');

    // 3. Upload synthetic WAV sketch into Hum-to-Sound and save to project
    await page.getByTestId('hum-upload-input').setInputFiles({
      name: 'hum-jump-sketch.wav',
      mimeType: 'audio/wav',
      buffer: createSyntheticHumWavBuffer(),
    });
    await expect(page.getByTestId('audio-save-btn')).toBeEnabled({ timeout: 15_000 });
    await page.getByTestId('audio-save-btn').click();
    await expect(page.getByTestId('audio-saved-list')).toContainText('sfx:jump');

    // 4. Return to Director Studio -> verify sfx:jump is ready and bound to EventBus: jump
    await page.getByTestId('workspace-tab-style-vision').click();
    await expect(page.getByTestId('asset-manifest-panel')).toBeVisible();
    await page.getByTestId('manifest-filter-sfx').click();

    const jumpSelect = page.getByTestId('manifest-sfx-binding-sfx:jump');
    await expect(jumpSelect).toHaveValue('jump');

    // Mark remaining unbound SFX items as unused so validator hits 0 unbound SFX
    const bindingSelects = page.locator('[data-testid^="manifest-sfx-binding-"]');
    const count = await bindingSelects.count();
    for (let i = 0; i < count; i++) {
      const sel = bindingSelects.nth(i);
      const val = await sel.inputValue();
      if (!val) {
        await sel.selectOption('unused');
      }
    }

    await expect(sfxStatus).toContainText(/^0 unbound SFX/);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
