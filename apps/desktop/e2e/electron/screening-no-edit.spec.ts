// Screening does not edit the project (ADR 0169 § Keyboard): the palette lists
// an edit greyed and does not run it, the Edit menu greys it, its shortcut
// stands down, and Undo stays global. The project state is the judge: the clip
// count before and after, read once a later key has proven the earlier ones
// were dispatched.
import { expect, test, type Page } from '@playwright/test'

import {
  commandState,
  invokeCmd,
  launchApp,
  nativeMenuItemState,
  newProject,
  rootSummary,
  runCommand,
  tmpDir,
  waitForHook,
} from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const RED = { r: 200, g: 40, b: 40, a: 255 }
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const MODE_KEY = `${MOD}+Backslash`

interface Root { root_id: string; tracks: Array<{ id: string; role?: string | null; layers: unknown[] }> }

const layerCount = async (page: Page): Promise<number> =>
  (await rootSummary<Root>(page)).tracks.reduce((n, t) => n + t.layers.length, 0)

// The edit stack's length and cursor: any edit, a split included, moves them.
const historyMark = async (page: Page): Promise<{ len: number; cursor: number }> => {
  const { len, cursor } = await invokeCmd<{ len: number; cursor: number }>(page, 'project_history_view')
  return { len, cursor }
}

async function paletteRow(page: Page, label: string) {
  await page.keyboard.press(`${MOD}+K`)
  const input = page.locator('.search-palette-input input')
  await expect(input).toBeVisible()
  await input.fill(label)
  const row = page.locator('.search-row', { has: page.locator('.search-row-label', { hasText: label }) })
  await expect(row.first()).toBeVisible()
  return row.first()
}

test('Screening greys and refuses edits from the palette, the menu and the keys; Undo still works', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-screening-no-edit-'), name: 'screening-no-edit', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 3_000_000, color: RED })
    expect(await layerCount(page)).toBe(1)

    // Editing: the clip selected and the playhead inside it, so a split has
    // a target, and the palette offers it.
    await page.locator('.timeline-layer').first().click()
    await waitForHook(page, 'getSelectedLayerId')
    await expect
      .poll(() => page.evaluate(() => (window as any).__lmcutTest.getSelectedLayerId()))
      .not.toBeNull()
    await page.keyboard.press('Shift+ArrowRight')
    await waitForHook(page, 'getPlayheadUs')
    await expect
      .poll(() => page.evaluate(() => (window as any).__lmcutTest.getPlayheadUs()))
      .toBe(1_000_000)
    const editingRow = await paletteRow(page, 'Split at playhead')
    await expect(editingRow).not.toHaveAttribute('aria-disabled', 'true')
    await page.keyboard.press('Escape')
    await expect(page.locator('.search-palette')).toHaveCount(0)

    // Screening: the same row is greyed; Enter and a click leave the palette
    // open and the film whole.
    await page.keyboard.press(MODE_KEY)
    await expect(page.locator('.screening-shell')).toBeVisible()
    const row = await paletteRow(page, 'Split at playhead')
    await expect(row).toHaveAttribute('aria-disabled', 'true')
    await page.keyboard.press('Enter')
    // Forced: Playwright waits out a disabled element, and the point is that
    // the palette itself ignores the press.
    await row.click({ force: true })
    await expect(page.locator('.search-palette')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.search-palette')).toHaveCount(0)

    // The command registry (and on macOS the native Edit menu) greys and refuses it too.
    await expect
      .poll(() => commandState(page, 'splitAtPlayhead'))
      .toMatchObject({ registered: true, available: false })
    expect(await runCommand(page, 'splitAtPlayhead', { allowRefusal: true })).toBe(false)
    if (process.platform === 'darwin') {
      await expect
        .poll(async () => (await nativeMenuItemState(app, 'Edit', 'Split at playhead'))?.enabled)
        .toBe(false)
    }

    // Its key stands down. The frame step after it is the witness that it was
    // dispatched: keys are handled in order, and a split sends its command in
    // the key's own handler, so once the playhead has moved any split command
    // is already on its way to main. The history read goes out after it on the
    // same ordered IPC pipe, and main runs commands synchronously in arrival
    // order, so the read answers after a split would have landed.
    const playhead = page.getByTestId('screening-playhead')
    await expect(playhead).toHaveAttribute('data-t-us', '1000000')
    const before = await historyMark(page)
    await page.keyboard.press(`${MOD}+B`)
    await page.keyboard.press('ArrowRight')
    await expect(playhead).not.toHaveAttribute('data-t-us', '1000000')
    expect(await historyMark(page)).toEqual(before)
    expect(await layerCount(page)).toBe(1)

    // Undo is global: it takes back the clip from Screening.
    await page.keyboard.press(`${MOD}+Z`)
    await expect.poll(() => layerCount(page)).toBe(0)
  } finally {
    await app.close()
  }
})
