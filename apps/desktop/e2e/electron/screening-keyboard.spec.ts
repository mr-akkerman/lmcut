// Screening and the keyboard (ADR 0169 § Keyboard): the keys that edit the
// timeline are inert there and live in Editing; I and O mark the lane strip's
// range at the playhead (an edit that shortens the film clips it), and Esc
// takes back one level at a time; Tab walks header, player, lanes, then the
// column; a film with no clip, no brief and no agent says what to do next.
import { expect, test, type Page } from '@playwright/test'

import { invokeCmd, launchApp, newProject, rootSummary, settingsWindow, tmpDir, waitForHook, escapeSettingsWindow } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const RED = { r: 200, g: 40, b: 40, a: 255 }
const MODE_KEY = `${process.platform === 'darwin' ? 'Meta' : 'Control'}+Backslash`

interface Root { root_id: string; tracks: Array<{ id: string; role?: string | null; layers: unknown[] }> }

const layerCount = async (page: Page): Promise<number> =>
  (await rootSummary<Root>(page)).tracks.reduce((n, t) => n + t.layers.length, 0)

test('editing keys are inert in Screening and live in Editing', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-screening-keys-'), name: 'screening-keys', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 2_000_000, color: RED })
    const blade = page.locator('.timeline-root-blade')
    const dock = page.locator('.editing-shell')
    const screening = page.locator('.screening-shell')

    // Editing: the tool keys work.
    await expect(dock).toBeVisible()
    await page.keyboard.press('c')
    await expect(blade).toHaveCount(1)
    await page.keyboard.press('v')
    await expect(blade).toHaveCount(0)

    // Screening: the same key does nothing. The mode switch pressed after it
    // is the witness that it was dispatched; a tool armed in Screening would
    // show on the timeline the moment Editing mounts.
    await page.keyboard.press(MODE_KEY)
    await expect(screening).toBeVisible()
    await page.keyboard.press('c')
    await page.keyboard.press(MODE_KEY)
    await expect(dock).toBeVisible()
    await expect(blade).toHaveCount(0)

    // Delete with the timeline focused last: Editing unmounts, its region is
    // remembered, and the key must still not reach the timeline's selection.
    const clip = page.locator('.timeline-layer').first()
    await clip.click()
    await waitForHook(page, 'getSelectedLayerId')
    await expect
      .poll(() => page.evaluate(() => (window as any).__lmcutTest.getSelectedLayerId()))
      .not.toBeNull()
    await page.keyboard.press(MODE_KEY)
    await expect(screening).toBeVisible()
    await page.keyboard.press('Delete')
    await page.keyboard.press(MODE_KEY)
    await expect(dock).toBeVisible()
    expect(await layerCount(page)).toBe(1)

    // The global keys keep working in Screening: a frame step moves the playhead.
    await page.keyboard.press(MODE_KEY)
    const playhead = page.getByTestId('screening-playhead')
    await expect(playhead).toHaveAttribute('data-t-us', '0')
    await page.keyboard.press('ArrowRight')
    await expect(playhead).not.toHaveAttribute('data-t-us', '0')
  } finally {
    await app.close()
  }
})

test('I and O mark a range on the lane strip; Esc drops one level at a time', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-screening-range-'), name: 'screening-range', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 3_000_000, color: RED })

    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    const lanes = page.getByRole('region', { name: 'Lanes' })
    const playhead = lanes.getByTestId('screening-playhead')
    const range = lanes.getByRole('img', { name: /^Selected range / })
    await expect(playhead).toHaveAttribute('data-t-us', '0')

    await page.keyboard.press('i')
    await expect(range).toHaveAccessibleName('Selected range 00:00:00:00–00:00:00:01')
    await page.keyboard.press('Shift+ArrowRight')
    await expect(playhead).toHaveAttribute('data-t-us', '1000000')
    await page.keyboard.press('o')
    // The out end covers the playhead's frame.
    await expect(range).toHaveAccessibleName('Selected range 00:00:00:00–00:00:01:01')

    // The inline brief bar takes the range; N focuses it, and Esc blurs it
    // while keeping the range.
    await page.keyboard.press('n')
    const bar = page.getByTestId('screening-brief-bar')
    const input = bar.getByTestId('screening-brief-input')
    await expect(bar.getByTestId('screening-brief-place')).toHaveAttribute('data-place-kind', 'range')
    await expect(input).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(input).not.toBeFocused()
    await expect(range).toHaveCount(1)

    // The next Esc drops the range.
    await page.keyboard.press('Escape')
    await expect(range).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('an edit that shortens the film clips the lane range, and drops one it no longer reaches', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-screening-range-fit-'), name: 'screening-range-fit', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 3_000_000, color: RED })
    const clip = ((await rootSummary<Root>(page)).tracks.find((t) => t.id === aRoll.id)!.layers[0] as { id: string }).id

    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    const lanes = page.getByRole('region', { name: 'Lanes' })
    const playhead = lanes.getByTestId('screening-playhead')
    const range = lanes.getByRole('img', { name: /^Selected range / })
    await page.keyboard.press('Shift+ArrowRight')
    await expect(playhead).toHaveAttribute('data-t-us', '1000000')
    await page.keyboard.press('i')
    await page.keyboard.press('Shift+ArrowRight')
    await expect(playhead).toHaveAttribute('data-t-us', '2000000')
    await page.keyboard.press('o')
    await expect(range).toHaveAccessibleName('Selected range 00:00:01:00–00:00:02:01')

    await invokeCmd(page, 'trim_layer', { layerId: clip, edge: 'out', newTUs: 1_500_000 })
    await expect(range).toHaveAccessibleName('Selected range 00:00:01:00–00:00:01:15')

    await invokeCmd(page, 'trim_layer', { layerId: clip, edge: 'out', newTUs: 500_000 })
    await expect(range).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('Tab walks the header, the player and the lanes before the column', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-screening-tab-'), name: 'screening-tab', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 2_000_000, color: RED })
    await invokeCmd(page, 'brief_create', { text: 'Warm this up', place: { kind: 'frame', composition_id: root.root_id, t_us: 0 } })

    const modeButton = page.getByRole('button', { name: 'Directing', exact: true })
    await modeButton.click()
    await expect(page.locator('.screening-shell')).toBeVisible()

    // From the header's mode switch, Tab reaches the inline brief bar below
    // the lane strip without passing through the column.
    const zoneOf = () => page.evaluate(() => {
      const el = document.activeElement
      if (!el || el === document.body) return 'none'
      if (el.closest('.screening-column')) return 'column'
      if (el.closest('.screening-brief-bar')) return 'composer'
      if (el.closest('.screening-lanes')) return 'lanes'
      if (el.closest('.screening-player')) return 'player'
      return 'header'
    })
    const seen: string[] = []
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press('Tab')
      const zone = await zoneOf()
      seen.push(zone)
      if (zone === 'composer') break
    }
    expect(seen).toContain('composer')
    expect(seen).not.toContain('column')

    // Past the inline brief bar: the right panel's collapse toggle, the
    // selected tab, then its panel.
    for (let i = 0; i < 10 && (await zoneOf()) !== 'column'; i += 1) await page.keyboard.press('Tab')
    const columnTabs = page.getByRole('tablist', { name: 'Briefs, versions and activity' })
    await expect(page.locator('.screening-column').getByTestId('right-panel-toggle')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(columnTabs.getByRole('tab', { selected: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.locator('#screening-tabpanel')).toBeFocused()
  } finally {
    await app.close()
  }
})

test('a film with no clip, no brief and no agent says what to do next', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-screening-empty-'), name: 'screening-empty', canvas: CANVAS })
    await page.getByRole('button', { name: 'Directing', exact: true }).click()

    const empty = page.getByTestId('screening-empty')
    await expect(empty).toContainText('Nothing to watch yet')
    await expect(page.getByTestId('lane-no-clips')).toHaveText('No clips yet')

    // No client has registered: Activity stays free of connection chrome while
    // the header's agent pill popover says how to connect one via Settings → Agent.
    const columnTabs = page.getByRole('tablist', { name: 'Briefs, versions and activity' })
    await columnTabs.getByRole('tab', { name: 'Activity' }).click()
    await expect(page.getByTestId('agent-not-connected')).toHaveCount(0)
    await page.getByTestId('agent-pill').click()
    const hint = page.getByTestId('agent-popover-not-connected')
    await expect(hint).toContainText('No agent connected')
    await hint.getByRole('button', { name: 'Connect an agent…' }).click()
    // Settings open in their own window, on Agent (ADR 0178).
    const settings = await settingsWindow(app)
    await expect(settings.locator('#settings-tab-agent')).toHaveAttribute('aria-selected', 'true')
    await escapeSettingsWindow(app, settings)

    await columnTabs.getByRole('tab', { name: 'Briefs' }).click()
    await expect(page.getByText('No briefs yet')).toBeVisible()

    // The way to clips is Editing.
    await empty.getByRole('button', { name: 'Open Editing' }).click()
    await expect(page.locator('.editing-shell')).toBeVisible()
  } finally {
    await app.close()
  }
})
