import { test, expect, type ElectronApplication, type Locator } from '@playwright/test';
import { launchApp, newProject, tmpDir, invokeCmd, runCommand, settingsWindow } from './helpers/driver';

async function resize(app: ElectronApplication, width: number, height: number) {
  await app.evaluate(({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows()[0]!;
    win.setMinimumSize(0, 0);
    win.setContentSize(size.width, size.height);
  }, { width, height });
}

async function resizeSettings(app: ElectronApplication, width: number, height: number) {
  await app.evaluate(({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows().find((w) => /[?&]settings=/.test(w.webContents.getURL()))!;
    win.setMinimumSize(0, 0);
    win.setContentSize(size.width, size.height);
  }, { width, height });
}

async function expectContained(popup: Locator) {
  await expect(popup).toBeVisible();
  // Positioner rounds to device pixels; scaled themes can land a fraction of
  // a CSS pixel past the calculated edge.
  await expect.poll(() => popup.evaluate(node => {
    const r = node.getBoundingClientRect();
    return Math.max(-r.top, -r.left, r.bottom - innerHeight * 0.9, r.right - innerWidth);
  })).toBeLessThanOrEqual(1);
}

async function expectOutsideTrigger(popup: Locator, trigger: Locator) {
  await expect.poll(async () => {
    const menu = await popup.boundingBox();
    const button = await trigger.boundingBox();
    if (!menu || !button) return false;
    return menu.y >= button.y + button.height - 1 || menu.y + menu.height <= button.y + 1;
  }).toBe(true);
}

async function expectItemVisible(item: Locator) {
  await expect(item).toBeVisible();
  // Compare CSS pixels, as expectContained does. A <1px rounded scroll edge
  // can exceed a 1% area cutoff on a short row (macOS measured 0.98977).
  // Check the scrollport too: being inside the window alone misses clipping.
  await expect.poll(() => item.evaluate(node => {
    const r = node.getBoundingClientRect();
    const popup = node.closest<HTMLElement>('[role="menu"], [role="listbox"]')!;
    const p = popup.getBoundingClientRect();
    return Math.max(Math.max(0, p.top + popup.clientTop) - r.top,
      Math.max(0, p.left + popup.clientLeft) - r.left,
      r.bottom - Math.min(innerHeight, p.top + popup.clientTop + popup.clientHeight),
      r.right - Math.min(innerWidth, p.left + popup.clientLeft + popup.clientWidth));
  })).toBeLessThanOrEqual(1);
}

test('long menus fit the window, scroll to the last item and resize while open', async () => {
  const { app, page } = await launchApp();
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-menu-overflow-'), name: 'Menu overflow',
      canvas: { width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 } });
    await invokeCmd(page, 'app_settings_set', { patch: { layout_theme: '4k-wide' } });
    // Size the window shorter than the content-header project menu at 4K scale
    // so the top-anchored dropdown overflows, scrolls, and re-clamps on resize.
    await resize(app, 1000, 230);
    const trigger = page.getByTestId('header-project-menu');
    await trigger.click();
    const popup = page.getByRole('menu');
    await expectOutsideTrigger(popup, trigger);
    await expectContained(popup);
    expect(await popup.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
    // Opening queues initial focus. End sent before that handoff can be
    // processed by the trigger instead of the scrollable popup.
    await expect(popup).toBeFocused();
    await page.keyboard.press('End');
    const last = popup.getByRole('menuitem').last();
    await expect(last).toBeFocused();
    await expectItemVisible(last);
    expect(await popup.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    await resize(app, 1000, 190);
    await expectOutsideTrigger(popup, trigger);
    await expectContained(popup);
    await page.keyboard.press('Home');
    await expect(popup.getByRole('menuitem').first()).toBeFocused();
    await expectItemVisible(popup.getByRole('menuitem').first());
    const beforeWheel = await popup.evaluate(node => node.scrollTop);
    await popup.hover({ position: { x: 30, y: 30 } });
    await page.mouse.wheel(0, 300);
    await expect.poll(() => popup.evaluate(node => node.scrollTop)).toBeGreaterThan(beforeWheel);
    await page.keyboard.press('Escape');
    await expect(popup).toHaveCount(0);
    await resize(app, 1000, 480);
    // Exercise the real context-menu handler with a cursor anchor inside the
    // reserved bottom strip, independent of where the zones put the track headers.
    const cursor = await page.evaluate(() => ({ clientX: 120, clientY: innerHeight - 8 }));
    await page.getByTestId('track-header').first().dispatchEvent('contextmenu', cursor);
    await expectContained(page.getByRole('menu'));
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
  } finally { await app.close(); }
});

test('a submenu of a scrolled clip menu is not clipped and keeps its keys', async () => {
  const { app, page } = await launchApp();
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-submenu-overflow-'), name: 'Submenu overflow',
      canvas: { width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 } });
    // A Group beside a root clip: the clip's menu then offers *Move to… ›*.
    const root = await page.evaluate(() => (window as any).api.backend.invoke('project_summary', {})) as {
      root_id: string; compositions: Record<string, { tracks: Array<{ id: string; role?: string | null }> }> };
    const aRoll = root.compositions[root.root_id]!.tracks.find((t) => t.role === 'a-roll')!.id;
    const clipId = await invokeCmd<string>(page, 'add_color_layer', { trackId: aRoll, tStartUs: 0, durationUs: 1_000_000 });
    const grouped = await invokeCmd<string>(page, 'add_color_layer', { trackId: aRoll, tStartUs: 2_000_000, durationUs: 1_000_000 });
    await invokeCmd(page, 'groups_create', { layerIds: [grouped] });
    await invokeCmd(page, 'app_settings_set', { patch: { layout_theme: '4k-wide' } });
    await resize(app, 1000, 640);
    // The launch splash outlives the first timeline render and takes pointers.
    await expect(page.locator('.splash-screen')).toHaveCount(0, { timeout: 15_000 });
    // A real right-click on the clip: the menu is taller than the room on
    // either side of it, so it is constrained and scrolls.
    const clip = page.locator(`.timeline-layer[data-layer-id="${clipId}"]`);
    await expect(clip).toBeVisible();
    // The small window leaves the track rows little height under the
    // timeline's header strip and lanes: bring the clip's row into the view.
    await clip.scrollIntoViewIfNeeded();
    const box = await clip.boundingBox();
    if (!box) throw new Error('the clip has no layout box');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
    const popup = page.getByRole('menu');
    await expectContained(popup);
    expect(await popup.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
    await popup.hover({ position: { x: 30, y: 30 } });
    await page.mouse.wheel(0, 300);
    await expect.poll(() => popup.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    const submenuTrigger = popup.locator('.app-submenu-trigger');
    // A scroll container must not clip the portaled submenu or disrupt its
    // keyboard navigation after the parent has scrolled.
    await submenuTrigger.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('menu')).toHaveCount(2);
    const submenu = page.getByRole('menu').last();
    await expectContained(submenu);
    await page.keyboard.press('End');
    await expect(submenu.getByRole('menuitem').last()).toBeFocused();
    await expectItemVisible(submenu.getByRole('menuitem').last());
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('menu')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(popup).toHaveCount(0);
  } finally { await app.close(); }
});

test('form dropdowns constrain long option lists and keep keyboard selection usable', async () => {
  const { app, page } = await launchApp();
  try {
    await newProject(page, {
      parentFolder: tmpDir('lmcut-select-overflow-'),
      name: 'Select overflow',
      canvas: { width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 },
    });
    await expect(page.locator('.splash-screen')).toHaveCount(0, { timeout: 15_000 });
    await invokeCmd(page, 'app_settings_set', { patch: { layout_theme: '4k-wide' } });
    await expect(page.locator('html')).toHaveAttribute('data-layout-theme', '4k-wide');
    await runCommand(page, 'openSettings');
    // Settings are a window of their own (ADR 0178): the bounds are its own.
    const settings = await settingsWindow(app);
    await expect(settings.locator('html')).toHaveAttribute('data-layout-theme', '4k-wide');
    await settings.getByRole('tab', { name: 'Canvas & duration', exact: true }).click();
    const lockSwitch = settings.getByRole('switch', { name: 'Lock canvas settings', exact: true });
    await expect(lockSwitch).toBeEnabled();
    await lockSwitch.click();
    await resizeSettings(app, 1000, 300);
    await expect.poll(() => settings.evaluate(() => Math.abs(innerHeight - 300))).toBeLessThanOrEqual(2);
    // Canvas Resolution holds 7 options and picking the last ("Custom") toggles
    // local custom-size fields without disabling the trigger during IPC.
    const select = settings.getByRole('combobox', { name: 'Resolution', exact: true });
    await expect(select).toBeEnabled();
    await select.click();
    const popup = settings.getByRole('listbox');
    await expectContained(popup);
    expect(await popup.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
    await settings.keyboard.press('Home');
    await settings.keyboard.press('End');
    const last = settings.getByRole('option').last();
    await expectItemVisible(last);
    await settings.keyboard.press('Enter');
    await expect(popup).toHaveCount(0);
    await expect(select).toBeFocused();
    // Grow back so the Settings sidebar tablist has room to switch to General.
    // The screen caps the height a window can take (a CI runner's is short), so
    // wait for the growth itself, not for an exact height.
    await resizeSettings(app, 1000, 700);
    await expect.poll(() => settings.evaluate(() => innerHeight)).toBeGreaterThan(600);
    await settings.getByRole('tab', { name: 'General', exact: true }).click();
    await resizeSettings(app, 1000, 300);
    await expect.poll(() => settings.evaluate(() => Math.abs(innerHeight - 300))).toBeLessThanOrEqual(2);
    // FontSelect has its own preferred size; it still honors the same bounds.
    const fontTrigger = settings.getByRole('combobox', { name: 'Default text font', exact: true });
    await fontTrigger.click();
    await expectContained(popup);
    await settings.keyboard.press('End');
    await expectItemVisible(settings.getByRole('option').last());
    await settings.keyboard.press('Escape');
    // Esc is the open popup's: it closes the list, not the Settings window.
    await expect(popup).toHaveCount(0);
    expect(settings.isClosed()).toBe(false);
    await expect(fontTrigger).toBeVisible();
  } finally { await app.close(); }
});
