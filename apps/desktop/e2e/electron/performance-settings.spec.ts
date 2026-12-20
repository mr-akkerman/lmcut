import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { closeSettingsWindow, launchApp, invokeCmd, settingsWindow } from './helpers/driver';
import type { AppSettings } from '../../src/shared/app-settings';
import { DEFAULT_RESOURCE_POLICY } from '../../src/shared/resource-policy';

// Settings are a window of their own (ADR 0178).
async function openPerformance(app: ElectronApplication, page: Page) {
  await page.locator('.startup-settings-toggle').click();
  const settings = await settingsWindow(app);
  await settings.getByRole('tab', { name: 'Performance', exact: true }).click();
  const pane = settings.locator('#settings-panel-performance');
  await expect(pane.getByLabel('Memory target', { exact: true })).toBeEnabled();
  await expect(pane.getByRole('heading', { name: 'Resource usage details', exact: true })).toBeVisible();
  await expect(pane.getByTestId('performance-cache-usage')).toBeVisible();
  if (process.platform === 'linux') {
    await expect(pane.getByRole('button', { name: 'Hardware diagnostics', exact: true })).toBeVisible();
  }
  await expect(pane.getByRole('button', { name: 'Run benchmark', exact: true })).toHaveCount(0);
  await expect(pane.locator('.settings-section').getByRole('heading').first()).toHaveText('This computer');
  return Object.assign(pane, { settings });
}

test('resource preferences are understandable, persistent and independent of decode quality', async ({}, testInfo) => {
  const { app, page } = await launchApp();
  try {
    let pane = await openPerformance(app, page);
    const read = () => invokeCmd<AppSettings>(page, 'app_settings_get');
    const memory = pane.getByLabel('Memory target', { exact: true });
    await expect(pane.locator('.settings-performance-value .app-number-input:visible')).toHaveCount(2);
    const effort = pane.getByRole('radiogroup', { name: 'Processing effort', exact: true });
    await expect(effort.getByRole('radio')).toHaveText(['Low resource use', 'Balanced', 'High performance']);
    await expect(pane.getByLabel('Concurrent decoders', { exact: true })).toHaveCount(0);
    const before = (await read()).decode_engine;
    await memory.fill('4');
    await expect.poll(async () => (await read()).resource_policy?.memory_mib).toBe(4096);
    await expect(memory).toBeFocused();
    await pane.settings.screenshot({ path: testInfo.outputPath('processing-options.png'), animations: 'disabled' });
    await effort.getByRole('radio', { name: 'Low resource use', exact: true }).click();
    await pane.getByLabel('Temporary cache space', { exact: true }).fill('3');
    await pane.getByRole('switch', { name: /Continue background processing during playback/ }).click();
    await expect.poll(async () => (await read()).resource_policy).toEqual({
      version: 2, memory_mib: 4096, processing: 'low', disk_cache_mib: 3072, background_playback: true,
    });
    await pane.settings.screenshot({ path: testInfo.outputPath('resource-settings.png'), animations: 'disabled' });
    expect(await pane.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await closeSettingsWindow(app); await page.reload(); pane = await openPerformance(app, page);
    await expect(pane.getByLabel('Memory target', { exact: true })).toHaveValue('4');
    await expect(
      pane.getByRole('radiogroup', { name: 'Processing effort', exact: true }).getByRole('radio', { name: 'Low resource use', exact: true }),
    ).toHaveAttribute('aria-checked', 'true');
    expect((await read()).decode_engine).toBe(before);
    await pane.getByRole('button', { name: 'Restore defaults', exact: true }).click();
    await expect.poll(async () => (await read()).resource_policy).toEqual(DEFAULT_RESOURCE_POLICY);
    const status = await page.evaluate(() => window.api.resources.status());
    expect(['normal', 'constrained']).toContain(status.pressure);
    await expect.poll(async () => (await page.evaluate(() => window.api.resources.status())).memory_scope).toBe('process-tree');
    expect((await page.evaluate(() => window.api.resources.status())).memory_mib).toBeGreaterThan(0);
  } finally { await app.close(); }
});

test('native resource admission is shared, rejects excess and releases on renderer reload', async () => {
  const { app, page } = await launchApp();
  try {
    const settings = await invokeCmd<AppSettings>(page, 'app_settings_get');
    const work = settings.resource_allocation!.work_mib;
    const baseline = await page.evaluate(async () => (await window.api.resources.status()).reserved_mib);
    const rejected = await page.evaluate(async memoryMiB => {
      try { await window.api.resources.acquire({ id: 'too-large', memoryMiB, threads: 0 }); return false; }
      catch { return true; }
    }, work + 1);
    expect(rejected).toBe(true);
    await page.evaluate(() => window.api.resources.acquire({ id: 'reload-owned', memoryMiB: 64, threads: 0 }));
    await expect.poll(async () => (await page.evaluate(() => window.api.resources.status())).reserved_mib).toBe(baseline + 64);
    await page.reload();
    await expect.poll(async () => (await page.evaluate(() => window.api.resources.status())).reserved_mib).toBe(baseline);
  } finally { await app.close(); }
});

test('legacy cache values do not become an application memory limit', async () => {
  const { app, page } = await launchApp();
  try {
    const read = () => invokeCmd<AppSettings>(page, 'app_settings_get');
    await invokeCmd(page, 'app_settings_set', { patch: { performance: { frame_ring_mib: 700, preview_gpu_pool_slots: 6 } } });
    const before = (await read()).performance;
    const pane = await openPerformance(app, page);
    expect((await read()).performance).toEqual(before);
    await pane.getByLabel('Memory target', { exact: true }).fill('4');
    await expect.poll(async () => (await read()).resource_policy?.memory_mib).toBe(4096);
    expect((await read()).performance).toEqual(before);
  } finally { await app.close(); }
});
