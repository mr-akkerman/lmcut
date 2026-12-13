// Editing's inspector on the unified right-panel frame (ADR 0169, ADR 0170):
// clip name in the header, pill tabs Frame / Time / Audio / Effects, card-group
// sections, and effect chain cards that reorder by pointer as one undo step.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, test, type Page } from '@playwright/test'

import { importAndPlaceMedia, invokeCmd, launchApp, newProject, rootSummary, tmpDir } from './helpers/driver'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const IMAGE = path.join(
  process.env.LMCUT_TEST_MEDIA || path.resolve(__dirname, '../fixtures/media'),
  'test_chart_320x240.png',
)
const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }

interface Root { tracks: Array<{ id: string; role?: string | null; layers: Array<{ id: string; effects?: Array<{ id: string; kind: string }> }> }> }

const effectKindsOf = async (page: Page, layerId: string) =>
  (await rootSummary<Root>(page)).tracks.flatMap((t) => t.layers).find((l) => l.id === layerId)?.effects?.map((e) => e.kind) ?? []

const effectIdsOf = async (page: Page, layerId: string) =>
  (await rootSummary<Root>(page)).tracks.flatMap((t) => t.layers).find((l) => l.id === layerId)?.effects?.map((e) => e.id) ?? []

test('the inspector: clip title, Frame/Time/Audio/Effects pills, card groups and effect chain', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-editing-inspector-'), name: 'editing-inspector', canvas: CANVAS })
    // The hook places on a fresh track the default A/B Roll view hides, so the
    // clip to select goes on the A-roll.
    const { mediaId } = await importAndPlaceMedia(page, { mediaAbsPath: IMAGE })
    const aRoll = (await rootSummary<Root>(page)).tracks.find((t) => t.role === 'a-roll')!
    const layerId = await invokeCmd<string>(page, 'add_media_layer', { trackId: aRoll.id, mediaId, tStartUs: 0 })

    await expect(page.locator('.editing-shell')).toBeVisible()

    await page.locator(`.editing-timeline [data-layer-id="${layerId}"]`).click()
    const inspector = page.getByTestId('editing-inspector')
    await expect(inspector).toBeVisible()

    // The right-panel header displays the selected clip's name.
    await expect(inspector.getByRole('heading', { name: 'test_chart_320x240.png' })).toBeVisible()

    // The four pill tabs appear in canonical order; Audio is disabled on an image clip.
    const tablist = inspector.getByRole('tablist', { name: 'Clip inspector sections' })
    const tabs = tablist.getByRole('tab')
    await expect(tabs).toHaveCount(4)
    await expect(tabs.nth(0)).toHaveText('Frame')
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true')
    await expect(tabs.nth(1)).toHaveText('Time')
    await expect(tabs.nth(2)).toHaveText('Audio')
    await expect(tabs.nth(2)).toBeDisabled()
    await expect(tabs.nth(3)).toHaveText('Effects')

    // Frame tab renders transform and clip cards.
    await expect(inspector.getByTestId('inspector-card-transform')).toBeVisible()
    await expect(inspector.getByTestId('inspector-card-clip')).toBeVisible()

    // Time tab shows timing fields in a card group.
    await tabs.nth(1).click()
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
    await expect(inspector.getByTestId('inspector-card-time')).toBeVisible()
    await expect(inspector.getByTestId('inspector-card-transform')).toHaveCount(0)

    // Effects tab carries the fades and the effect chain in card groups.
    await tabs.nth(3).click()
    await expect(tabs.nth(3)).toHaveAttribute('aria-selected', 'true')
    const fadesCard = inspector.getByTestId('inspector-card-fades')
    const effectsCard = inspector.getByTestId('inspector-card-effects')
    await expect(fadesCard.getByText('Fade-in duration')).toBeVisible()
    await expect(fadesCard.getByText('Fade-out duration')).toBeVisible()
    await expect(effectsCard.getByText('No effects on this clip yet.')).toBeVisible()

    // Adding an effect from the tab puts it on the clip and shows its card.
    await effectsCard.getByTestId('effect-add').click()
    await page.getByTestId('effect-pick-blur').click()
    await expect.poll(() => effectKindsOf(page, layerId)).toEqual(['blur'])
    await expect(effectsCard.getByRole('button', { name: 'Collapse Blur' })).toBeVisible()

    // Collapsing shrinks the inspector to the narrow rail and hides its tabs; expanding restores them.
    const toggle = inspector.getByTestId('right-panel-toggle')
    await toggle.click()
    await expect(inspector).toHaveAttribute('data-collapsed', '')
    await expect(tablist).toHaveCount(0)
    await toggle.click()
    await expect(inspector).not.toHaveAttribute('data-collapsed', '')
    await expect(tablist).toBeVisible()
  } finally {
    await app.close()
  }
})

test('effect cards reorder by pointer, as one undo step', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-editing-fx-order-'), name: 'editing-fx-order', canvas: CANVAS })
    const layerId = await invokeCmd<string>(page, 'add_color_layer', { tStartUs: 0, durationUs: 3_000_000 })
    const effectIds: string[] = []
    for (const kind of ['blur', 'chromakey', 'blur']) {
      effectIds.push(await invokeCmd<string>(page, 'add_effect', { layerId, kind }))
    }
    await page.evaluate((id) => (window as any).__lmcutTest.revealLayer({ layerId: id }), layerId)
    await page.getByTestId('editing-inspector').getByRole('tab', { name: 'Effects' }).click()
    await page.getByTestId('effect-drag-0').waitFor({ state: 'visible' })
    expect(await effectIdsOf(page, layerId)).toEqual(effectIds)
    // The inspector maximised, so the three cards are on screen together.
    await page.getByTestId('editing-inspector').hover()
    await page.keyboard.press('Backquote')
    await expect(page.locator('.editing-shell')).toHaveAttribute('data-maximized', 'attribute')
    await page.getByTestId('effect-row-2').scrollIntoViewIfNeeded()
    await expect(page.getByTestId('effect-drag-0')).toBeInViewport()

    // Card 0 below card 2: the gesture shows its target and commits nothing
    // until the pointer is released.
    const grip = await page.getByTestId('effect-drag-0').boundingBox()
    const lastRow = await page.getByTestId('effect-row-2').boundingBox()
    if (!grip || !lastRow) throw new Error('effect cards not laid out')
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
    await page.mouse.down()
    await page.mouse.move(lastRow.x + 30, lastRow.y + lastRow.height - 2, { steps: 8 })
    await expect(page.getByTestId('effect-row-2')).toHaveClass(/prop-effect-row--drop-after/)
    expect(await effectIdsOf(page, layerId)).toEqual(effectIds)
    await page.mouse.up()

    const reordered = [effectIds[1]!, effectIds[2]!, effectIds[0]!]
    await expect.poll(() => effectIdsOf(page, layerId)).toEqual(reordered)
    await invokeCmd(page, 'project_undo', {})
    await expect.poll(() => effectIdsOf(page, layerId)).toEqual(effectIds)
    await invokeCmd(page, 'project_redo', {})
    await expect.poll(() => effectIdsOf(page, layerId)).toEqual(reordered)
  } finally {
    await app.close()
  }
})
