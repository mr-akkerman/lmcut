// Editing's layout (ADR 0169): the preview top left with the tools and the
// palette in its transport row, the inspector only while something is
// selected and to the right of the preview, the timeline below both with the
// Briefs row; zone geometry survives a restart in shell.json, and View ▸
// Reset layout takes it back to the defaults.
import { expect, test, type Page } from '@playwright/test'

import { invokeCmd, launchApp, newProject, rootSummary, tmpDir, viewMenuRow } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const RED = { r: 200, g: 40, b: 40, a: 255 }
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

interface Root { root_id: string; tracks: Array<{ id: string; role?: string | null; layers: Array<{ id: string }> }> }
interface ShellDocument { zones: Record<string, { size?: number }> }

const shell = (page: Page) => invokeCmd<ShellDocument>(page, 'shell_get', {})

async function box(page: Page, selector: string) {
  const b = await page.locator(selector).boundingBox()
  if (!b) throw new Error(`${selector} has no layout box`)
  return b
}

test('the Editing layout: zones, tools, inspector on selection, Briefs row, persisted geometry, reset', async () => {
  const userDataDir = tmpDir('lmcut-editing-layout-data-')
  const first = await launchApp({ userDataDir })
  let timelineSize: number
  try {
    const { page } = first
    await newProject(page, { parentFolder: tmpDir('lmcut-editing-layout-'), name: 'editing-layout', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    const clipId = await invokeCmd<string>(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 2_000_000, color: RED })
    await invokeCmd(page, 'brief_create', { text: 'Tighten this cut', place: { kind: 'frame', composition_id: root.root_id, t_us: 1_000_000 } })

    await expect(page.locator('.editing-shell')).toBeVisible()
    // One player surface, in the preview zone.
    await expect(page.locator('#video-surface')).toHaveCount(1)
    await expect(page.locator('.editing-preview #video-surface')).toHaveCount(1)

    // Preview above the timeline; no inspector with nothing selected.
    const preview = await box(page, '.editing-preview')
    const timeline = await box(page, '.editing-timeline')
    expect(preview.y + preview.height).toBeLessThanOrEqual(timeline.y)
    await expect(page.getByTestId('editing-inspector')).toHaveCount(0)

    // The transport row's three tools, as one radio group with the armed tool
    // checked, following the keys as well as the buttons.
    const tools = page.locator('.editing-preview .preview-transport').getByRole('radiogroup', { name: 'Tools' })
    await expect(tools.getByRole('radio')).toHaveCount(3)
    const selection = tools.locator('[data-tool-command="selectTool"]')
    const blade = tools.locator('[data-tool-command="toggleBladeMode"]')
    const text = tools.locator('[data-tool-command="selectTextTool"]')
    await expect(selection).toHaveAttribute('aria-checked', 'true')
    await blade.click()
    await expect(blade).toHaveAttribute('aria-checked', 'true')
    await expect(selection).toHaveAttribute('aria-checked', 'false')
    await page.keyboard.press('v')
    await expect(selection).toHaveAttribute('aria-checked', 'true')
    await expect(text).toHaveAttribute('aria-checked', 'false')

    // The palette button opens the palette.
    await page.locator('.editing-preview .editing-palette').click()
    await expect(page.locator('.search-palette')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.search-palette')).toHaveCount(0)

    // The Briefs row draws the brief on the timeline.
    const briefsRow = page.getByTestId('timeline-brief-lane')
    await expect(briefsRow.getByRole('button', { name: /^Brief 1 at .*: Tighten this cut$/ })).toBeVisible()

    // Selecting a clip slides the inspector in, right of the preview and above
    // the timeline; deselecting takes it away.
    await page.locator(`.editing-timeline [data-layer-id="${clipId}"]`).click()
    const inspector = page.getByTestId('editing-inspector')
    await expect(inspector).toBeVisible()
    const inspectorBox = await box(page, '[data-testid="editing-inspector"]')
    const previewWithInspector = await box(page, '.editing-preview')
    expect(inspectorBox.x).toBeGreaterThanOrEqual(previewWithInspector.x + previewWithInspector.width)
    expect(inspectorBox.y + inspectorBox.height).toBeLessThanOrEqual((await box(page, '.editing-timeline')).y)
    await page.keyboard.press(`${MOD}+Shift+KeyA`)
    await expect(inspector).toHaveCount(0)

    // The timeline splitter grows the timeline from the keyboard, and the size
    // it shows is the one shell.json keeps.
    const splitter = page.getByRole('separator', { name: 'Resize the timeline' })
    const before = Number(await splitter.getAttribute('aria-valuenow'))
    await splitter.focus()
    await page.keyboard.press('ArrowUp')
    await expect.poll(async () => Number(await splitter.getAttribute('aria-valuenow'))).toBeGreaterThan(before)
    timelineSize = Number(await splitter.getAttribute('aria-valuenow'))
    await expect.poll(async () => (await shell(page)).zones['editing.timeline']?.size).toBe(timelineSize)
  } finally {
    await first.app.close()
  }

  // A restart keeps the geometry; View ▸ Reset layout drops it.
  const second = await launchApp({ userDataDir })
  try {
    const { page } = second
    await newProject(page, { parentFolder: tmpDir('lmcut-editing-layout-b-'), name: 'editing-layout-b', canvas: CANVAS })
    await expect(page.locator('.editing-shell')).toBeVisible()
    const splitter = page.getByRole('separator', { name: 'Resize the timeline' })
    await expect(splitter).toHaveAttribute('aria-valuenow', String(timelineSize))
    await viewMenuRow(page, 'Reset layout')
    await expect.poll(async () => (await shell(page)).zones).toEqual({})
    await expect(splitter).not.toHaveAttribute('aria-valuenow', String(timelineSize))
  } finally {
    await second.app.close()
  }
})
