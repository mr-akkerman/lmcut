// The editor's view toggles (ADR 0169): the View menu and the palette run the
// same registry commands, so a flip from either shows in the stored setting
// and on the other's row, each reporting the state it would change. Playback
// resolution sits on the preview's transport.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import {
  commandState,
  invokeCmd,
  launchApp,
  nativeMenuItemState,
  newProject,
  runCommand,
  tmpDir,
} from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

interface AppSettings { tail_snap_enabled: boolean; playback_resolution: string }
const settings = (page: Page) => invokeCmd<AppSettings>(page, 'app_settings_get')

async function expectViewChecked(
  app: ElectronApplication,
  page: Page,
  commandId: string,
  menuLabel: string,
  checked: boolean,
) {
  await expect.poll(async () => (await commandState(page, commandId)).checked).toBe(checked)
  if (process.platform === 'darwin') {
    await expect
      .poll(async () => (await nativeMenuItemState(app, 'View', menuLabel))?.checked)
      .toBe(checked)
  }
}

async function paletteRow(page: Page, query: string) {
  await page.keyboard.press(`${MOD}+K`)
  await page.locator('.search-palette-input input').fill(query)
  const row = page.locator('.search-row', { hasText: query }).first()
  await expect(row).toBeVisible()
  return row
}

test('View menu and palette flip the view toggles; resolution on the preview transport', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-editing-toggles-'), name: 'editing-toggles', canvas: CANVAS })

    // Snapping via the View command registry (and macOS native View menu):
    // state starts in sync, running the command flips the stored setting, and
    // the reported checked state follows.
    const snapOn = (await settings(page)).tail_snap_enabled
    await expectViewChecked(app, page, 'toggleTailSnap', 'Clip snapping', snapOn)
    await runCommand(page, 'toggleTailSnap')
    await expect.poll(async () => (await settings(page)).tail_snap_enabled).toBe(!snapOn)
    await expectViewChecked(app, page, 'toggleTailSnap', 'Clip snapping', !snapOn)

    // …and back from the palette, whose row carries the same state.
    const snapPalette = await paletteRow(page, 'Toggle clip snapping')
    await expect(snapPalette).toHaveAttribute('aria-checked', String(!snapOn))
    await snapPalette.click()
    await expect.poll(async () => (await settings(page)).tail_snap_enabled).toBe(snapOn)

    // Link override, session state with no setting behind it: the View command
    // and the palette row both show it.
    await expectViewChecked(app, page, 'toggleLinkOverride', 'Link override', false)
    await runCommand(page, 'toggleLinkOverride')
    const overridePalette = await paletteRow(page, 'Toggle link override')
    await expect(overridePalette).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')
    await expectViewChecked(app, page, 'toggleLinkOverride', 'Link override', true)

    // Track display: the palette's absolute rows say which mode is on.
    const allTracks = await paletteRow(page, 'Track display: All Tracks')
    await expect(allTracks).toHaveAttribute('aria-checked', 'false')
    await allTracks.click()
    await expectViewChecked(app, page, 'showAllTracks', 'All Tracks', true)

    // Playback resolution from the preview's transport.
    const resolution = page.locator('.editing-preview .preview-transport').getByRole('button', { name: 'Playback resolution' })
    await expect(resolution).toContainText('Full')
    await resolution.click()
    await page.getByRole('menuitemradio', { name: '1/4' }).click()
    await expect.poll(async () => (await settings(page)).playback_resolution).toBe('quarter')
    await expect(resolution).toContainText('1/4')
    await resolution.click()
    await page.getByRole('menuitemradio', { name: 'Full' }).click()
    await expect.poll(async () => (await settings(page)).playback_resolution).toBe('full')
    await expect(resolution).toContainText('Full')
  } finally {
    await app.close()
  }
})
