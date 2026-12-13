// Directing's inline brief bar and Editing's brief popover (ADR 0165, ADR 0169,
// ADR 0170): in Directing, N focuses the persistent bar below the lane strip on
// the frame under the playhead, Place writes the brief there — it shows on the
// lane strip and on the player, selected — and Esc leaves the bar without
// placing. Choosing Point from the place pill arms the player: a click on the
// frame sets it and focuses the input. In Editing, N opens the floating popover.
import { expect, test } from '@playwright/test'

import { invokeCmd, launchApp, newProject, rootSummary, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const RED = { r: 200, g: 40, b: 40, a: 255 }

interface Root { root_id: string; tracks: Array<{ id: string; role?: string | null }> }

test('N focuses Directing inline brief bar and places a frame brief; Editing keeps the popover', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-brief-popover-'), name: 'brief-popover', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 2_000_000, color: RED })

    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    const lanes = page.getByRole('region', { name: 'Lanes' })
    const bar = page.getByTestId('screening-brief-bar')
    const place = bar.getByTestId('screening-brief-place')
    const input = bar.getByTestId('screening-brief-input')
    await expect(bar).toBeVisible()
    await expect(place).toHaveAttribute('data-place-kind', 'frame')

    // N focuses the inline bar without opening Editing's popover; Esc blurs
    // without placing anything.
    await page.keyboard.press('n')
    await expect(page.getByTestId('brief-composer')).toHaveCount(0)
    await expect(input).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(input).not.toBeFocused()

    await page.keyboard.press('n')
    await expect(input).toBeFocused()
    await input.fill('Warm up the colour here')
    await bar.getByTestId('screening-brief-submit').click()
    await expect(input).toHaveValue('')
    await expect(input).not.toBeFocused()

    const mark = lanes.getByRole('group', { name: 'Briefs' }).getByRole('button', { name: /^Brief 1 at .*: Warm up the colour here$/ })
    await expect(mark).toBeVisible()
    await expect(mark).toHaveAttribute('aria-pressed', 'true')
    // The player's corner lists the frame brief on the frame on screen.
    const here = page.getByRole('group', { name: 'Briefs at this moment' })
    await expect(here.getByRole('button', { name: 'Brief 1: Warm up the colour here' })).toBeVisible()

    const briefs = await invokeCmd<Array<{ text: string; place: { kind: string; composition_id: string } }>>(page, 'briefs_list')
    expect(briefs.map((b) => [b.text, b.place.kind, b.place.composition_id])).toEqual([
      ['Warm up the colour here', 'frame', root.root_id],
    ])

    // Editing keeps the floating popover on N.
    await page.getByRole('button', { name: 'Editing', exact: true }).click()
    await expect(page.locator('.editing-shell')).toBeVisible()
    await page.keyboard.press('n')
    const popover = page.getByTestId('brief-composer')
    await expect(popover).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('Point from the place pill arms the player, and clicking the frame places a point brief', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-brief-point-'), name: 'brief-point', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 2_000_000, color: RED })

    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    const bar = page.getByTestId('screening-brief-bar')
    const place = bar.getByTestId('screening-brief-place')
    const input = bar.getByTestId('screening-brief-input')
    await expect(bar).toBeVisible()

    await place.click()
    await page.getByTestId('screening-brief-place-point').click()
    await expect(bar.getByTestId('screening-brief-picking')).toContainText('Click the frame on the player to set the point.')
    await expect(bar.getByTestId('screening-brief-submit')).toBeDisabled()

    // Inside the frame whatever the letterbox: near the canvas centre.
    const box = (await page.locator('.screening-player canvas').first().boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(page.getByTestId('brief-pin-pending')).toBeVisible()
    await expect(bar.getByTestId('screening-brief-picking')).toHaveCount(0)
    await expect(place).toHaveAttribute('data-place-kind', 'point')
    await expect(input).toBeFocused()

    await input.fill('Blur this logo')
    await bar.getByTestId('screening-brief-submit').click()
    await expect(input).toHaveValue('')

    const pin = page.getByRole('button', { name: 'Brief 1: Blur this logo' })
    await expect(pin).toBeVisible()
    await expect(pin).toHaveAttribute('aria-pressed', 'true')
    // The point was used: no hollow pin waits for another brief.
    await expect(page.getByRole('img', { name: 'Point for a new brief' })).toHaveCount(0)
  } finally {
    await app.close()
  }
})
