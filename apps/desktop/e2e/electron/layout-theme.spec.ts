import { test, expect } from '@playwright/test';
import { launchApp, invokeCmd, tmpDir, newProject, rootSummary, settingsWindow, escapeSettingsWindow } from './helpers/driver';
import type { AppSettings } from '../../src/shared/app-settings';

test('settings buttons and form controls scale across every category', async () => {
  const { app, page } = await launchApp();
  try {
    await page.locator('.startup-settings-toggle').click();
    // Settings are a window of their own (ADR 0178).
    const settings = await settingsWindow(app);
    const tabs = await settings.locator('.settings-sidebar [role="tab"]').evaluateAll(nodes => nodes.map(node => node.id));
    let checked = 0;
    for (const tab of tabs) {
      await invokeCmd(page, 'app_settings_set', { patch: { layout_theme: '1080p-standard' } });
      await expect(settings.locator('html')).toHaveAttribute('data-layout-theme', '1080p-standard');
      await settings.locator(`#${tab}`).click();
      const controls = settings.locator('.settings-panel button, .settings-panel input, .settings-panel textarea');
      const read = () => controls.evaluateAll(nodes => nodes.filter(node => node.getClientRects().length).map(node => ({
        key: [node.tagName, node.getAttribute('aria-label'), node.className, node.textContent?.trim()].join('|'),
        font: parseFloat(getComputedStyle(node).fontSize),
      })));
      const baseline = new Map((await read()).map(node => [node.key, node.font]));
      await invokeCmd(page, 'app_settings_set', { patch: { layout_theme: '4k-wide' } });
      await expect(settings.locator('html')).toHaveAttribute('data-layout-theme', '4k-wide');
      for (const node of await read()) {
        const original = baseline.get(node.key);
        if (original === undefined) continue; // Async status rows can arrive between snapshots.
        expect(node.font, `${tab}: ${node.key}`).toBeCloseTo(original * 1.65, 2);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(30);
    await settings.locator('#settings-tab-general').click();
    await settings.screenshot({ path: '../../.scratch/layout-themes/settings-button-typography.png' });
  } finally { await app.close(); }
});

test('timeline typography follows the theme and ruler labels remain separated', async () => {
  const { app, page } = await launchApp();
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-timeline-type-'), name: 'Timeline type',
      canvas: { width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 } });
    const { tracks } = await rootSummary<{ tracks: Array<{ id: string; role: string | null }> }>(page);
    const layerId = await invokeCmd<string>(page, 'add_color_layer', {
      trackId: tracks.find(track => track.role === 'b-roll')!.id, tStartUs: 0, durationUs: 10_000_000,
    });
    await invokeCmd(page, 'add_marker', { tUs: 1_000_000, label: 'Marker text' });
    const ruler = page.getByTestId('timeline-ruler');
    const track = page.getByTestId('track-header-name').first();
    const marker = page.getByTestId('timeline-marker-label').first();
    const clip = page.locator(`.timeline-layer[data-layer-id="${layerId}"] > span.sticky`);
    for (const [layout_theme, scale] of [['1080p-standard', 1], ['4k-wide', 1.65], ['2k-wide', 1.32]] as const) {
      await invokeCmd(page, 'app_settings_set', { patch: { layout_theme } });
      for (const [el, baseline] of [[ruler, 10], [track, 11], [marker, 9], [clip, 10]] as const) {
        await expect(el).toBeVisible();
        await expect.poll(() => el.evaluate(node => parseFloat(getComputedStyle(node).fontSize))).toBeCloseTo(baseline * scale, 2);
      }
      const labels = await ruler.locator('span').evaluateAll(nodes => nodes.map(node => {
        const r = node.getBoundingClientRect(); return { left: r.left, right: r.right };
      }));
      for (let i = 1; i < labels.length; i++) expect(labels[i]!.left).toBeGreaterThan(labels[i - 1]!.right);
      const fits = await marker.evaluate(node => {
        const label = node.getBoundingClientRect();
        const lane = node.closest('[data-testid="timeline-marker-lane"]')!.getBoundingClientRect();
        return label.top >= lane.top && label.bottom <= lane.bottom;
      });
      expect(fits).toBe(true);
    }
    await page.screenshot({ path: '../../.scratch/layout-themes/timeline-typography.png' });
  } finally { await app.close(); }
});

test('native window minimums follow every theme immediately', async () => {
  const { app, page } = await launchApp();
  try {
    for (const [layout_theme, width, height] of [
      ['1080p-standard', 960, 640], ['1080p-wide', 1200, 704],
      ['2k-standard', 1152, 768], ['2k-wide', 1440, 845],
      ['4k-standard', 1440, 960], ['4k-wide', 1800, 1056],
      ['1080p-standard', 960, 640],
    ] as const) {
      await invokeCmd(page, 'app_settings_set', { patch: { layout_theme } });
      const state = await app.evaluate(({ BrowserWindow, screen }, requested) => {
        const win = BrowserWindow.getAllWindows()[0]!;
        const area = screen.getDisplayMatching(win.getBounds()).workArea;
        return { minimum: win.getMinimumSize(), size: win.getSize(),
          expected: [Math.min(requested[0], area.width), Math.min(requested[1], area.height)] };
      }, [width, height]);
      expect(state.minimum).toEqual(state.expected);
      expect(state.size[0]).toBeGreaterThanOrEqual(state.expected[0]!);
      expect(state.size[1]).toBeGreaterThanOrEqual(state.expected[1]!);
    }
  } finally { await app.close(); }
});

test('editing chrome scales with the layout theme', async () => {
  const { app, page } = await launchApp();
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-constraints-'), name: 'Constraints',
      canvas: { width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 } });
    // The sidebar's own box: the rail inside it loses a scrollbar's width on
    // Windows once a large theme overflows a short window.
    const strip = page.getByTestId('shell-sidebar');
    await expect(strip).toBeVisible();
    const baseline = (await strip.boundingBox())!.width;
    for (const [layout_theme, scale] of [['4k-wide', 1.65], ['2k-wide', 1.32], ['1080p-standard', 1]] as const) {
      await invokeCmd(page, 'app_settings_set', { patch: { layout_theme } });
      await expect(page.locator('html')).toHaveAttribute('data-layout-theme', layout_theme);
      await expect.poll(async () => Math.abs((await strip.boundingBox())!.width - baseline * scale)).toBeLessThan(1.5);
    }
  } finally {
    await app.close();
  }
});

test('content header and sidebar search fit the 4K relaxed theme', async () => {
  const { app, page } = await launchApp();
  const viewport = await page.context().newCDPSession(page);
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-search-layout-'), name: 'Search layout',
      canvas: { width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 } });
    await invokeCmd(page, 'app_settings_set', { patch: { layout_theme: '4k-wide' } });
    await expect(page.locator('html')).toHaveAttribute('data-layout-theme', '4k-wide');
    // Retired header chrome must stay gone in the quiet content header (ADR 0170).
    await expect(page.locator('.app-header .app-brand')).toHaveCount(0);
    await expect(page.locator('.app-header .header-search')).toHaveCount(0);
    await expect(page.locator('.app-header .locale-toggle')).toHaveCount(0);
    // A theme's native minimum is capped by the display work area. Exercise
    // that constraint on every OS, independent of the runner's monitor size.
    const deviceScaleFactor = await page.evaluate(() => window.devicePixelRatio);
    const searchBtn = page.getByTestId('shell-sidebar-search');
    for (const width of [1800, 1400, 1360, 1280, 1024, 960, 1800]) {
      await viewport.send('Emulation.setDeviceMetricsOverride', {
        width, height: 768, mobile: false, deviceScaleFactor,
      });
      for (const [language, exportLabel] of [['ru-RU', 'Экспорт'], ['en-US', 'Export']] as const) {
        await invokeCmd(page, 'app_settings_set', { patch: { language } });
        await expect(page.getByTestId('header-export-button')).toHaveAttribute('aria-label', exportLabel);
        const chrome = await page.locator('.app-header').evaluate(el => {
          const left = el.querySelector('.header-left')!.getBoundingClientRect();
          const right = el.querySelector('.header-right')!.getBoundingClientRect();
          return {
            overflow: el.scrollWidth - el.clientWidth,
            gap: right.left - left.right,
          };
        });
        expect(chrome.overflow, `${width}px ${language}`).toBeLessThanOrEqual(1);
        expect(chrome.gap, `${width}px ${language}`).toBeGreaterThanOrEqual(-1);
        await expect(searchBtn).toBeVisible();
        await searchBtn.click();
        await expect(page.locator('.search-palette-input input')).toBeVisible();
        await page.keyboard.press('Escape');
        if (width === 960 && language === 'en-US') {
          await page.screenshot({ path: '../../.scratch/layout-themes/4k-compact-header-search.png' });
        }
      }
    }
    // Returning to a roomy window restores the full header labels.
    await expect(page.locator('.app-header .shell-project-name')).toBeVisible();
    await expect(page.locator('.app-header .header-agent-link-label')).toBeVisible();
    await expect(page.locator('.app-header .header-export-label')).toBeVisible();
    await page.screenshot({ path: '../../.scratch/layout-themes/4k-relaxed-header-search.png' });
  } finally {
    await viewport.detach();
    await app.close();
  }
});

test('layout themes resize typography and portal dialogs, fit a small window and survive restart', async () => {
  const userDataDir = tmpDir('lmcut-layout-theme-');
  const first = await launchApp({ userDataDir });
  const viewport = await first.page.context().newCDPSession(first.page);
  try {
    await first.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1600, 1000));
    await first.page.locator('.startup-settings-toggle').click();
    // Settings are a window of their own (ADR 0178): the panel fills it.
    const settings = await settingsWindow(first.app);
    const settingsViewport = await settings.context().newCDPSession(settings);
    const dialog = settings.locator('main.settings-window');
    await expect(settings.getByRole('combobox', { name: 'Layout theme', exact: true })).toHaveCount(0);
    const sizeGroup = settings.getByRole('radiogroup', { name: 'Layout theme', exact: true });
    const densityGroup = settings.getByRole('radiogroup', { name: 'Density', exact: true });
    await expect(sizeGroup.getByRole('radio')).toHaveCount(3);
    await expect(densityGroup.getByRole('radio')).toHaveCount(2);
    const presets = [
      ['1080p-standard', '1080p', 'Standard', 12],
      ['1080p-wide', '1080p', 'Relaxed', 13.2],
      ['2k-standard', '2K', 'Standard', 14.4],
      ['2k-wide', '2K', 'Relaxed', 15.84],
      ['4k-standard', '4K', 'Standard', 18],
      ['4k-wide', '4K', 'Relaxed', 19.8],
    ] as const;
    // The panel fills the window at every preset, its content never wider.
    const contentOverflowX = () => dialog.evaluate(el => {
      const content = el.querySelector('.settings-content')!;
      return content.scrollWidth - content.clientWidth;
    });
    for (const [id, sizeLabel, densityLabel, fontSize] of presets) {
      // The size card matching the CI display also carries a "Recommended" tag.
      const sizeCard = sizeGroup.getByRole('radio', {
        name: new RegExp(`^${sizeLabel}\\s*(Recommended)?$`),
      });
      const densityOption = densityGroup.getByRole('radio', { name: densityLabel, exact: true });
      await sizeCard.click();
      await densityOption.click();
      await expect(sizeCard).toHaveAttribute('aria-checked', 'true');
      await expect(densityOption).toHaveAttribute('aria-checked', 'true');
      await expect(first.page.locator('html')).toHaveAttribute('data-layout-theme', id);
      await expect(settings.locator('html')).toHaveAttribute('data-layout-theme', id);
      await expect(sizeCard).toHaveCSS('font-size', `${fontSize}px`);
      await expect.poll(async () => Math.round((await dialog.boundingBox())!.width)).toBe(await settings.evaluate(() => innerWidth));
      expect(await contentOverflowX()).toBeLessThanOrEqual(1);
      expect((await invokeCmd<AppSettings>(first.page, 'app_settings_get')).layout_theme).toBe(id);
    }
    // Exercise renderer containment below the native floor as a separate concern.
    // Native move/display events can restore the theme's minimum while a
    // macOS window is being resized. Emulate the renderer viewport so this
    // containment check is independent of the native floor tested above.
    await settingsViewport.send('Emulation.setDeviceMetricsOverride', {
      width: 1000, height: 700, mobile: false,
      deviceScaleFactor: await settings.evaluate(() => devicePixelRatio),
    });
    await expect.poll(() => settings.evaluate(() => innerWidth)).toBe(1000);
    await expect.poll(async () => (await dialog.boundingBox())!.width).toBeLessThanOrEqual(1000);
    const overflow = await dialog.evaluate(el => {
      const content = el.querySelector('.settings-content')!;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom,
        width: innerWidth, height: innerHeight,
        overflowX: content.scrollWidth - content.clientWidth };
    });
    expect(overflow.left).toBeGreaterThanOrEqual(0);
    expect(overflow.top).toBeGreaterThanOrEqual(0);
    expect(overflow.right).toBeLessThanOrEqual(overflow.width);
    expect(overflow.bottom).toBeLessThanOrEqual(overflow.height);
    expect(overflow.overflowX).toBeLessThanOrEqual(1);
    await settings.screenshot({ path: '../../.scratch/layout-themes/4k-wide-small-window.png' });
    await settingsViewport.detach();
    await escapeSettingsWindow(first.app, settings);
    await viewport.send('Emulation.setDeviceMetricsOverride', {
      width: 1000, height: 700, mobile: false,
      deviceScaleFactor: await first.page.evaluate(() => devicePixelRatio),
    });
    await expect.poll(() => first.page.evaluate(() => innerWidth)).toBe(1000);
    await first.page.getByRole('button', { name: 'New project', exact: true }).click();
    const createForm = first.page.getByTestId('new-project-form');
    await expect(createForm).toBeVisible();
    await expect(first.page.getByRole('dialog', { name: 'New project' })).toHaveCount(0);
    // New project renders inline inside .startup-home, which scrolls vertically
    // and keeps the form free of horizontal overflow even at 4K Relaxed in a
    // 1000px viewport.
    const inlineFit = await first.page.locator('.startup-home').evaluate(home => {
      const homeRect = home.getBoundingClientRect();
      const formEl = home.querySelector<HTMLElement>('[data-testid="new-project-form"]')!;
      const formRect = formEl.getBoundingClientRect();
      return {
        homeTop: homeRect.top,
        homeBottom: homeRect.bottom,
        homeLeft: homeRect.left,
        homeRight: homeRect.right,
        width: innerWidth,
        height: innerHeight,
        homeOverflowX: home.scrollWidth - home.clientWidth,
        homeOverflowY: getComputedStyle(home).overflowY,
        formLeft: formRect.left,
        formRight: formRect.right,
        formOverflowX: formEl.scrollWidth - formEl.clientWidth,
      };
    });
    expect(inlineFit.homeLeft).toBeGreaterThanOrEqual(0);
    expect(inlineFit.homeTop).toBeGreaterThanOrEqual(0);
    expect(inlineFit.homeRight).toBeLessThanOrEqual(inlineFit.width + 1);
    expect(inlineFit.homeBottom).toBeLessThanOrEqual(inlineFit.height + 1);
    expect(inlineFit.homeOverflowX).toBeLessThanOrEqual(1);
    expect(inlineFit.homeOverflowY).toBe('auto');
    expect(inlineFit.formLeft).toBeGreaterThanOrEqual(inlineFit.homeLeft - 1);
    expect(inlineFit.formRight).toBeLessThanOrEqual(inlineFit.homeRight + 1);
    expect(inlineFit.formOverflowX).toBeLessThanOrEqual(1);
    await first.page.screenshot({ path: '../../.scratch/layout-themes/4k-wide-new-project.png' });
  } finally {
    await viewport.detach();
    await first.app.close();
  }
  const restarted = await launchApp({ userDataDir });
  try {
    await expect(restarted.page.locator('html')).toHaveAttribute('data-layout-theme', '4k-wide');
    const restored = await restarted.app.evaluate(({ BrowserWindow, screen }) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      const area = screen.getDisplayMatching(win.getBounds()).workArea;
      return { minimum: win.getMinimumSize(), expected: [Math.min(1800, area.width), Math.min(1056, area.height)] };
    });
    expect(restored.minimum).toEqual(restored.expected);
    await restarted.page.locator('.startup-settings-toggle').click();
    const restartedSettings = await settingsWindow(restarted.app);
    const restartedSizes = restartedSettings.getByRole('radiogroup', { name: 'Layout theme', exact: true });
    const restartedDensity = restartedSettings.getByRole('radiogroup', { name: 'Density', exact: true });
    await expect(restartedSizes.getByRole('radio', { name: /^4K\s*(Recommended)?$/ })).toHaveAttribute('aria-checked', 'true');
    await expect(restartedDensity.getByRole('radio', { name: 'Relaxed', exact: true })).toHaveAttribute('aria-checked', 'true');
  } finally {
    await restarted.app.close();
  }
});
