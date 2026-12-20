import { expect, test } from '@playwright/test';
import path from 'node:path';
import { launchApp, invokeCmd, newProject, importAndPlaceMedia, settingsWindow, tmpDir, waitForHook } from './helpers/driver';
import type { AppSettings } from '../../src/shared/app-settings';

test('Linux hardware inventory and explicit probes remain separate from preferences', async ({}, testInfo) => {
  test.skip(process.platform !== 'linux', 'Linux hardware providers');
  test.setTimeout(120_000);
  const { app, page } = await launchApp();
  try {
    const before = await invokeCmd<AppSettings>(page, 'app_settings_get');
    const snapshot = await page.evaluate(() => window.api.performanceResources.info());
    expect(snapshot.hardware?.platform).toBe('linux');
    expect(snapshot.hardware?.acceleration.status).toBe('idle');
    expect(snapshot.gpu_buffer_transport).toBe('copy-back');
    for (const device of snapshot.hardware!.devices) {
      expect(device.name).not.toBe('');
      if (device.memory.kind === 'shared') expect(device.memory.total_mib).toBeNull();
      if (device.memory.total_mib === null) expect(device.memory.used_mib).toBeNull();
    }
    await page.locator('.startup-settings-toggle').click();
    // Settings are a window of their own (ADR 0178).
    const settings = await settingsWindow(app);
    await settings.getByRole('tab', { name: 'Performance', exact: true }).click();
    const pane = settings.locator('#settings-panel-performance');
    await expect(pane.getByTestId('performance-gpu-usage')).toHaveCount(0);
    await expect(pane.getByRole('button', { name: 'Run benchmark', exact: true })).toHaveCount(0);
    await expect(pane.getByText('WebGPU', { exact: true })).toHaveCount(0);
    await expect(pane.getByText('Driver', { exact: true })).toHaveCount(0);
    const reserved = (await page.evaluate(() => window.api.resources.status())).reserved_mib;
    await expect(pane.locator('.settings-section').getByRole('heading').first()).toHaveText('This computer');
    await expect(pane.getByTestId('current-decode-devices')).toHaveText('No decoding sessions');
    await expect(pane.getByRole('button', { name: 'Test acceleration', exact: true })).toHaveCount(0);
    const diagnosticsButton = pane.getByRole('button', { name: 'Hardware diagnostics', exact: true });
    await diagnosticsButton.click();
    const dialog = settings.getByRole('dialog', { name: 'Hardware diagnostics', exact: true });
    await dialog.getByRole('button', { name: 'Test acceleration', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Test acceleration', exact: true })).toBeEnabled({ timeout: 100_000 });
    const tested = await page.evaluate(() => window.api.performanceResources.info());
    // A GPU-less host completes with negative per-backend verdicts. A failed
    // host/IPC/packaging lifecycle must fail this test, rather than look healthy.
    expect(tested.hardware!.acceleration.status).toBe('complete');
    expect(tested.hardware!.acceleration.decode.length).toBeGreaterThan(0);
    expect(tested.hardware!.acceleration.encode.length).toBeGreaterThan(0);
    await expect(pane.getByTestId('hardware-codec-group')).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('WebGPU', { exact: true })).toBeVisible();
    const groups = dialog.getByTestId('hardware-codec-group');
    const diagnostics = tested.hardware!.acceleration;
    const expectedGroups = [diagnostics.decode, diagnostics.encode].reduce((count, rows) => count
      + new Set(rows.map(row => JSON.stringify([row.backend.split('_').at(-1), row.device_id, row.device_path]))).size, 0);
    await expect(groups).toHaveCount(expectedGroups);
    for (const group of await groups.all()) {
      await expect(group.locator('h5')).toHaveCount(1);
      await expect(group.locator(':scope > .settings-toggle-hint')).toHaveCount(1);
    }
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await settings.screenshot({ path: testInfo.outputPath('hardware-diagnostics.png'), animations: 'disabled' });
    await settings.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(diagnosticsButton).toBeFocused();
    await expect(pane).toBeVisible();
    await expect(pane.getByTestId('current-decode-devices')).toHaveText('No decoding sessions');
    await settings.screenshot({ path: testInfo.outputPath('hardware-summary.png'), animations: 'disabled' });
    expect(await pane.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect.poll(async () => (await page.evaluate(() => window.api.resources.status())).reserved_mib).toBe(reserved);
    const after = await invokeCmd<AppSettings>(page, 'app_settings_get');
    expect(after.resource_policy).toEqual(before.resource_policy);
    expect(after.performance).toEqual(before.performance);
    expect(after.decode_engine).toBe(before.decode_engine);
  } finally { await app.close(); }
});

test('performance device display follows the actual preview decoder and clears when its clip is removed', async ({}, testInfo) => {
  test.setTimeout(90_000);
  const { app, page } = await launchApp();
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-decode-status-'), name: 'Decode status',
      canvas: { width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 } });
    await invokeCmd(page, 'app_settings_set', { patch: { decode_engine: 'ffmpeg' } });
    const { layerId } = await importAndPlaceMedia(page, { mediaAbsPath: path.resolve('e2e/fixtures/media/test_1080p_h264.mp4') });
    await waitForHook(page, 'activeClipProbe');
    await page.waitForFunction(() => {
      try { (window as any).__lmcutTest.activeClipProbe(); return true; } catch { return false; }
    });
    await page.evaluate(() => (window as any).__lmcutTest.lmcutSeekUs(500_000));
    await expect.poll(async () => (await page.evaluate(id => (window as any).__lmcutTest.activeClipProbe(id), layerId))?.spriteBound).toBe(true);
    const clip = await page.evaluate(id => (window as any).__lmcutTest.activeClipProbe(id), layerId);
    const inventory = (await page.evaluate(() => window.api.performanceResources.info())).hardware?.devices ?? [];
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma');
    const settings = await settingsWindow(app);
    await settings.getByRole('tab', { name: 'Performance', exact: true }).click();
    const pane = settings.locator('#settings-panel-performance');
    const device = pane.getByTestId('current-decode-devices');
    await expect(pane.locator('.settings-section').getByRole('heading').first()).toHaveText('This computer');
    if (clip.sourceKind === 'sw') await expect(device).toHaveText('CPU (software decoding)');
    else {
      expect(clip.sourceKind).toBe('native-gpu');
      const nvidia = inventory.filter(d => d.vendor_id === 0x10de);
      if (clip.hwLane === 'nvdec' && nvidia.length === 1) await expect(device).toHaveText(nvidia[0]!.name);
      else await expect(device).not.toHaveText('No decoding sessions');
    }
    await settings.screenshot({ path: testInfo.outputPath('current-decoder.png'), animations: 'disabled' });
    await invokeCmd(page, 'delete_layers', { layerIds: [layerId] });
    await expect(device).toHaveText('No decoding sessions');
  } finally { await app.close(); }
});
