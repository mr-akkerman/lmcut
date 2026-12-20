import { test, expect } from '@playwright/test'
import { launchApp, invokeCmd, newProject, tmpDir, settingsWindow, escapeSettingsWindow } from './helpers/driver'
import type { AppSettings } from '../../src/shared/app-settings'
import type { ProjectSummary } from '../../src/renderer/ipc'

test('system font picker persists a preference and new text uses it through real IPC', async () => {
  const { app, page } = await launchApp()
  try {
    const families = await page.evaluate(() => window.api.font.listFamilies())
    expect(new Set(families.map((family) => family.toLowerCase())).size).toBe(families.length)
    // Headless machines can legitimately have no system fonts; bundled choices
    // must still make the setting usable there.
    const family = families[0] ?? 'Liberation Sans'
    if (families.length) {
      const length = await page.evaluate(async (name) => (await window.api.font.resolve(name))?.byteLength, family)
      expect(length).toBeGreaterThan(0)
    }
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    // Settings are a window of their own (ADR 0178).
    const settings = await settingsWindow(app)
    const picker = settings.getByRole('combobox', { name: 'Default text font' })
    await expect(picker).toContainText('App default')
    await expect(settings.getByText('Loading installed fonts…')).toHaveCount(0)
    await picker.click()
    const popup = settings.locator('.font-select-popup')
    await expect(popup).toBeVisible()
    // Bounded: the popup fits the window and the long list scrolls inside it,
    // rather than growing with the library.
    const box = await popup.evaluate((el) => {
      const list = el.querySelector('.font-select-list') as HTMLElement
      return { bottom: el.getBoundingClientRect().bottom, viewport: window.innerHeight, scrolls: list.scrollHeight > list.clientHeight }
    })
    expect(box.bottom).toBeLessThanOrEqual(box.viewport)
    expect(box.scrolls).toBe(true)
    await settings.getByRole('option', { name: family, exact: true }).click()
    await expect.poll(async () => (await invokeCmd<AppSettings>(page, 'app_settings_get')).default_text_font).toBe(family)
    await escapeSettingsWindow(app, settings)
    await newProject(page, { parentFolder: tmpDir('lmcut-fonts-'), name: 'Font preference', canvas: { width: 640, height: 360, fpsNum: 30, fpsDen: 1 } })
    const id = await invokeCmd<string>(page, 'add_text_layer', { tStartUs: 0 })
    const summary = await invokeCmd<ProjectSummary>(page, 'project_summary')
    const layer = summary.compositions[summary.root_id].tracks.flatMap((track) => track.layers).find((item) => item.id === id)
    expect(layer?.params).toMatchObject({ kind: 'Text', font_family: family })
    // The settings reader is main-owned disk state, not the picker state.
    await invokeCmd(page, 'app_settings_set', { patch: { default_text_font: '' } })
    expect((await invokeCmd<AppSettings>(page, 'app_settings_get')).default_text_font).toBeUndefined()
  } finally {
    await app.close()
  }
})
