// The menu bar's composition (ADR 0169, ADR 0170, `docs/ui-structure.md` §9):
// File, Edit, View, Insert, Help, each action in one of them. The modal tools
// left Edit (the transport carries Selection, Blade and Text; View carries
// Hand), and Edit carries the range and marker rows.
//
// On macOS the in-app menu bar is removed and the macOS system menu bar
// projects the full menus from the command registry (ADR 0170). On Windows and
// Linux the same menus are submenus of the sidebar's `≡` button
// (`shell/SidebarMenuButton.tsx`).
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { launchApp, newProject, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const isDarwin = process.platform === 'darwin'

const rootPopup = (page: Page) => page.getByTestId('shell-sidebar-menu-popup')
const row = (page: Page, name: string) =>
  page.getByRole('menu').getByRole('menuitem', { name, exact: true })

async function openRootMenu(page: Page): Promise<void> {
  await expect(page.getByRole('menu')).toHaveCount(0)
  await page.getByTestId('shell-sidebar-menu').click()
  await expect(rootPopup(page)).toBeVisible()
}

/// Open one of the `≡` button's submenus: the root popup and the submenu are
/// both on screen afterwards.
async function openMenu(page: Page, name: string): Promise<void> {
  await openRootMenu(page)
  await rootPopup(page).getByRole('menuitem', { name, exact: true }).click()
  await expect(page.getByRole('menu')).toHaveCount(2)
}

/// Escape closes one menu level at a time, so press until none is left.
async function closeMenu(page: Page): Promise<void> {
  await expect(async () => {
    if (await page.getByRole('menu').count()) await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0, { timeout: 500 })
  }).toPass()
}

interface NativeMenuRow {
  label: string
  role: string | null
  accelerator: string | null
  type: string
  enabled: boolean
}

function readNativeMenuBar(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.map((i) => i.label) ?? [])
}

function readNativeSubmenu(app: ElectronApplication, topLabel: string): Promise<NativeMenuRow[]> {
  return app.evaluate(({ Menu }, label) => {
    const top = Menu.getApplicationMenu()?.items.find((i) => i.label === label)
    if (!top?.submenu) return []
    return top.submenu.items.map((i) => ({
      label: i.label,
      role: i.role ?? null,
      accelerator: i.accelerator || null,
      type: i.type,
      enabled: i.enabled,
    }))
  }, topLabel)
}

function clickNativeMenuItem(
  app: ElectronApplication,
  topLabel: string,
  itemLabel: string,
): Promise<boolean> {
  return app.evaluate(({ Menu }, { menu, item }) => {
    const top = Menu.getApplicationMenu()?.items.find((i) => i.label === menu)
    const found = top?.submenu?.items.find((i) => i.label === item)
    if (!found) return false
    found.click()
    return true
  }, { menu: topLabel, item: itemLabel })
}

test('the menu bar is File, Edit, View, Insert, Help, with each action in one menu', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-menu-bar-'), name: 'menu-bar', canvas: CANVAS })

    if (isDarwin) {
      // On macOS the in-app menu bar is removed; the system menu bar is the sole
      // menu surface (ADR 0170).
      await expect(page.locator('.app-header .menu-bar')).toHaveCount(0)

      await expect
        .poll(async () => {
          const bar = await readNativeMenuBar(app)
          return bar.slice(1).filter((title) => title !== 'Dev')
        })
        .toEqual(['File', 'Edit', 'View', 'Insert', 'Window', 'Help'])

      // Edit: timeline edits, range and marker, plus native text-editing roles;
      // no modal tool; project Undo/Redo omit native accelerators so text
      // fields keep native AppKit undo/redo.
      await expect
        .poll(async () => (await readNativeSubmenu(app, 'Edit')).map((r) => r.label))
        .toContain('Link / Unlink selected clips')
      const editRows = await readNativeSubmenu(app, 'Edit')
      const editLabels = editRows.map((r) => r.label)
      for (const name of [
        'Undo',
        'Redo',
        'Split at playhead',
        'Link / Unlink selected clips',
        'Mark in point',
        'Mark out point',
        'Clear in/out points',
        'Add marker at playhead',
      ]) {
        expect(editLabels, name).toContain(name)
      }
      for (const name of ['Selection tool', 'Blade tool', 'Text tool', 'Hand tool']) {
        expect(editLabels, name).not.toContain(name)
      }
      expect(editRows.find((r) => r.label === 'Undo' && !r.role)?.accelerator).toBeNull()
      expect(editRows.find((r) => r.label === 'Redo' && !r.role)?.accelerator).toBeNull()
      const editRoles = editRows.map((r) => r.role?.toLowerCase()).filter(Boolean)
      for (const role of ['undo', 'redo', 'cut', 'copy', 'paste', 'selectall']) {
        expect(editRoles, role).toContain(role)
      }

      // View: Hand tool's one menu home, fullscreen kept, no Reload/DevTools.
      const viewRows = await readNativeSubmenu(app, 'View')
      expect(viewRows.map((r) => r.label)).toContain('Hand tool')
      const viewRoles = viewRows.map((r) => r.role?.toLowerCase()).filter(Boolean)
      expect(viewRoles).toContain('togglefullscreen')
      expect(viewRoles).not.toContain('reload')
      expect(viewRoles).not.toContain('forcereload')
      expect(viewRoles).not.toContain('toggledevtools')

      // Insert keeps new-layer rows; Help carries updates, issue report and About.
      const insertLabels = (await readNativeSubmenu(app, 'Insert')).map((r) => r.label)
      expect(insertLabels).toContain('Motifs…')
      expect(insertLabels).not.toContain('Mark in point')

      const helpLabels = (await readNativeSubmenu(app, 'Help'))
        .filter((r) => r.type !== 'separator')
        .map((r) => r.label)
      expect(helpLabels).toEqual(['Guide', 'Show the Tour', 'Check for Updates…', 'Report an Issue…', 'About LMCut'])

      // Choosing an Edit item from the native menu runs the same command as its
      // shortcut: a marker lands at the playhead.
      const marks = page.locator('[data-testid="timeline-marker"]')
      const before = await marks.count()
      expect(await clickNativeMenuItem(app, 'Edit', 'Add marker at playhead')).toBe(true)
      await expect(marks).toHaveCount(before + 1)
      return
    }

    // Windows / Linux: no bar in the header; the `≡` button carries the five
    // menus in order (Dev appended in development builds).
    await expect(page.locator('.app-header .menu-bar')).toHaveCount(0)
    await openRootMenu(page)
    const titles = (await rootPopup(page).locator('.app-submenu-trigger .app-menu-item-label').allTextContents())
      .filter((title) => title !== 'Dev')
    expect(titles).toEqual(['File', 'Edit', 'View', 'Insert', 'Help'])
    await closeMenu(page)

    // Edit: the timeline edits, the range and the marker; no modal tool.
    await openMenu(page, 'Edit')
    for (const name of [
      'Split at playhead',
      'Link / Unlink selected clips',
      'Mark in point',
      'Mark out point',
      'Clear in/out points',
      'Add marker at playhead',
    ]) {
      await expect(row(page, name), name).toHaveCount(1)
    }
    for (const name of ['Selection tool', 'Blade tool', 'Text tool', 'Hand tool']) {
      await expect(row(page, name), name).toHaveCount(0)
    }
    await closeMenu(page)

    // View: the Hand tool's one menu home.
    await openMenu(page, 'View')
    await expect(row(page, 'Hand tool')).toHaveCount(1)
    await closeMenu(page)

    // Insert keeps the new-layer rows; File keeps the file operations.
    await openMenu(page, 'Insert')
    await expect(row(page, 'Motifs…')).toHaveCount(1)
    await expect(row(page, 'Mark in point')).toHaveCount(0)
    await closeMenu(page)

    // An Edit row runs the same command as its key: a marker lands at the
    // playhead.
    const marks = page.locator('[data-testid="timeline-marker"]')
    const before = await marks.count()
    await openMenu(page, 'Edit')
    await row(page, 'Add marker at playhead').click()
    await expect(marks).toHaveCount(before + 1)
  } finally {
    await app.close()
  }
})
