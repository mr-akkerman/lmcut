// Editing's layout (ADR 0169): the preview top left with the tools and the
// palette in its transport row, the inspector only while something is
// selected and to the right of the preview, the timeline below both with the
// Briefs row; zone geometry survives a restart in shell.json, and View ▸
// Reset layout takes it back to the defaults.
import { expect, test, type Page } from '@playwright/test'

import {
  EDITING_ZONE_BOUNDS,
  SPLITTER_KEY_STEP,
  SPLITTER_THICKNESS,
} from '../../src/renderer/shell/editingLayoutModel'
import { LAYOUT_MINIMUM_WINDOW, LAYOUT_THEMES } from '../../src/shared/layout-theme'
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

test('Editing zone bounds fit 1440 × 900 with sidebar, drawer and inspector, and widen preview on sidebar collapse', async () => {
  const { app, page } = await launchApp()
  const viewport = await page.context().newCDPSession(page)
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-editing-bounds-'), name: 'editing-bounds', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    const clipId = await invokeCmd<string>(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 2_000_000, color: RED })

    await expect(page.locator('html')).toHaveAttribute('data-layout-theme', '1080p-standard')
    const deviceScaleFactor = await page.evaluate(() => window.devicePixelRatio)
    const defaultWindow = LAYOUT_THEMES['1080p-standard'].window
    await viewport.send('Emulation.setDeviceMetricsOverride', {
      width: defaultWindow.width,
      height: defaultWindow.height,
      mobile: false,
      deviceScaleFactor,
    })
    await expect
      .poll(() => page.evaluate(() => [window.innerWidth, window.innerHeight]))
      .toEqual([defaultWindow.width, defaultWindow.height])

    // Select a clip so sidebar, library drawer, preview, inspector and timeline
    // are all mounted together.
    await expect(page.locator('.splash-screen')).toHaveCount(0, { timeout: 15_000 })
    await page.locator(`.editing-timeline [data-layer-id="${clipId}"]`).click()
    await expect(page.getByTestId('editing-drawer-panel')).toBeVisible()
    await expect(page.getByTestId('editing-inspector')).toBeVisible()

    const drawerSplitter = page.getByRole('separator', { name: 'Resize the panels' })
    const inspectorSplitter = page.getByRole('separator', { name: 'Resize the inspector' })
    const timelineSplitter = page.getByRole('separator', { name: 'Resize the timeline' })

    // Defaults land cleanly without clamping, and splitter max bounds honour
    // the preview floor after both splitters.
    await expect(drawerSplitter).toHaveAttribute('aria-valuenow', String(EDITING_ZONE_BOUNDS.drawer.defaultSize))
    await expect(drawerSplitter).toHaveAttribute('aria-valuemin', String(EDITING_ZONE_BOUNDS.drawer.min))
    await expect(inspectorSplitter).toHaveAttribute('aria-valuenow', String(EDITING_ZONE_BOUNDS.inspector.defaultSize))
    await expect(inspectorSplitter).toHaveAttribute('aria-valuemin', String(EDITING_ZONE_BOUNDS.inspector.min))
    await expect(timelineSplitter).toHaveAttribute('aria-valuenow', String(EDITING_ZONE_BOUNDS.timeline.defaultSize))
    await expect(timelineSplitter).toHaveAttribute('aria-valuemin', String(EDITING_ZONE_BOUNDS.timeline.min))

    const shellBox = await box(page, '.editing-shell')
    const expectedDrawerMax = Math.round(
      shellBox.width - SPLITTER_THICKNESS * 2 - EDITING_ZONE_BOUNDS.inspector.min - EDITING_ZONE_BOUNDS.drawer.otherMin,
    )
    const expectedInspectorMax = Math.round(
      shellBox.width - SPLITTER_THICKNESS * 2 - EDITING_ZONE_BOUNDS.drawer.defaultSize - EDITING_ZONE_BOUNDS.inspector.otherMin,
    )
    await expect
      .poll(async () => Math.abs(Number(await drawerSplitter.getAttribute('aria-valuemax')) - expectedDrawerMax))
      .toBeLessThanOrEqual(1)
    await expect
      .poll(async () => Math.abs(Number(await inspectorSplitter.getAttribute('aria-valuemax')) - expectedInspectorMax))
      .toBeLessThanOrEqual(1)

    // Wait for the inspector's slide-in animation (`editing-inspector-in`) to
    // settle so boundingBox() measures its settled layout rather than a mid-slide
    // translateX offset past the right window edge.
    await page.getByTestId('editing-inspector').evaluate(async (el) => {
      await Promise.allSettled(el.getAnimations().map((a) => a.finished))
    })

    // Every zone stays inside 1440 × 900 in non-overlapping order, and the
    // preview gets its full horizontal budget with an unclipped transport bar.
    const sidebarBox = await box(page, '[data-testid="shell-sidebar"]')
    const drawerBox = await box(page, '[data-testid="editing-drawer-panel"]')
    const previewBox = await box(page, '.editing-preview')
    const inspectorBox = await box(page, '[data-testid="editing-inspector"]')
    const timelineBox = await box(page, '.editing-timeline')

    expect(sidebarBox.x).toBeGreaterThanOrEqual(0)
    expect(sidebarBox.x + sidebarBox.width).toBeLessThanOrEqual(drawerBox.x + 1)
    expect(drawerBox.x + drawerBox.width).toBeLessThanOrEqual(previewBox.x + 1)
    expect(previewBox.x + previewBox.width).toBeLessThanOrEqual(inspectorBox.x + 1)
    expect(inspectorBox.x + inspectorBox.width).toBeLessThanOrEqual(defaultWindow.width + 1)
    expect(previewBox.y + previewBox.height).toBeLessThanOrEqual(timelineBox.y + 1)
    expect(timelineBox.y + timelineBox.height).toBeLessThanOrEqual(defaultWindow.height + 1)

    const expectedPreview =
      shellBox.width -
      EDITING_ZONE_BOUNDS.drawer.defaultSize -
      EDITING_ZONE_BOUNDS.inspector.defaultSize -
      SPLITTER_THICKNESS * 2
    expect(previewBox.width).toBeGreaterThanOrEqual(EDITING_ZONE_BOUNDS.inspector.otherMin)
    expect(Math.abs(previewBox.width - expectedPreview)).toBeLessThanOrEqual(2)

    const transportFit = await page.locator('.editing-preview .preview-transport').evaluate((el) => {
      const host = el.closest('.editing-preview')!.getBoundingClientRect()
      const bar = el.getBoundingClientRect()
      const palette = el.querySelector('.editing-palette')?.getBoundingClientRect() ?? null
      return {
        overflow: el.scrollWidth - el.clientWidth,
        rightDelta: bar.right - host.right,
        paletteRightDelta: palette ? palette.right - host.right : null,
      }
    })
    expect(transportFit.overflow).toBeLessThanOrEqual(1)
    expect(transportFit.rightDelta).toBeLessThanOrEqual(1)
    expect(transportFit.paletteRightDelta).not.toBeNull()
    expect(transportFit.paletteRightDelta!).toBeLessThanOrEqual(1)

    // Widening then shrinking the drawer via keyboard stops cleanly at its floor,
    // and Reset layout restores a widened drawer back to defaultSize.
    await drawerSplitter.focus()
    await page.keyboard.press('ArrowRight')
    const widenedDrawer = EDITING_ZONE_BOUNDS.drawer.defaultSize + SPLITTER_KEY_STEP
    await expect(drawerSplitter).toHaveAttribute('aria-valuenow', String(widenedDrawer))
    const stepsToFloor =
      Math.ceil((widenedDrawer - EDITING_ZONE_BOUNDS.drawer.min) / SPLITTER_KEY_STEP) + 1
    for (let i = 0; i < stepsToFloor; i++) {
      await page.keyboard.press('ArrowLeft')
    }
    await expect(drawerSplitter).toHaveAttribute('aria-valuenow', String(EDITING_ZONE_BOUNDS.drawer.min))

    // Widen once more so Reset layout visibly restores defaultSize before checking sidebar collapse.
    await page.keyboard.press('ArrowRight')
    await expect(drawerSplitter).toHaveAttribute('aria-valuenow', String(widenedDrawer))
    await viewMenuRow(page, 'Reset layout')
    await expect(drawerSplitter).toHaveAttribute('aria-valuenow', String(EDITING_ZONE_BOUNDS.drawer.defaultSize))

    // Collapsing the floating sidebar hands its freed width straight to the
    // preview while drawer and inspector keep their sizes.
    const sidebarBefore = await box(page, '[data-testid="shell-sidebar"]')
    const previewBefore = await box(page, '.editing-preview')
    await page.getByTestId('shell-sidebar-toggle').click()
    await expect(page.getByTestId('shell-sidebar')).toHaveAttribute('data-collapsed', '')
    const sidebarAfter = await box(page, '[data-testid="shell-sidebar"]')
    const freed = sidebarBefore.width - sidebarAfter.width
    expect(freed).toBeGreaterThan(0)
    await expect
      .poll(async () => Math.abs((await box(page, '.editing-preview')).width - (previewBefore.width + freed)))
      .toBeLessThanOrEqual(2)
    await expect(drawerSplitter).toHaveAttribute('aria-valuenow', String(EDITING_ZONE_BOUNDS.drawer.defaultSize))
    await expect(inspectorSplitter).toHaveAttribute('aria-valuenow', String(EDITING_ZONE_BOUNDS.inspector.defaultSize))

    // At the minimum window width with the sidebar expanded, drawer and
    // inspector clamp cleanly to their floors and preview stays positive.
    await page.getByTestId('shell-sidebar-toggle').click()
    await expect(page.getByTestId('shell-sidebar')).not.toHaveAttribute('data-collapsed', '')
    await viewport.send('Emulation.setDeviceMetricsOverride', {
      width: LAYOUT_MINIMUM_WINDOW.width,
      height: LAYOUT_MINIMUM_WINDOW.height,
      mobile: false,
      deviceScaleFactor,
    })
    await expect
      .poll(() => page.evaluate(() => [window.innerWidth, window.innerHeight]))
      .toEqual([LAYOUT_MINIMUM_WINDOW.width, LAYOUT_MINIMUM_WINDOW.height])
    await expect(drawerSplitter).toHaveAttribute('aria-valuenow', String(EDITING_ZONE_BOUNDS.drawer.min))
    await expect(inspectorSplitter).toHaveAttribute('aria-valuenow', String(EDITING_ZONE_BOUNDS.inspector.min))
    await expect.poll(async () => (await box(page, '.editing-preview')).width).toBeGreaterThan(0)
  } finally {
    await viewport.detach()
    await app.close()
  }
})
