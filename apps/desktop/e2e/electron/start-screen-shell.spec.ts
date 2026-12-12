// The start screen on the shared floating-sidebar shell (ADR 0170): it shares
// the floating sidebar and quiet content header band with the editor so opening
// a project never restructures the frame, while keeping its actions and recents.
import { expect, test, type Page } from '@playwright/test'

import { launchApp, newProject, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }

/// The band a header draws: its height and its bottom hairline.
function band(page: Page, selector: string) {
  return page.locator(selector).evaluate((el) => {
    const cs = getComputedStyle(el)
    return {
      height: el.getBoundingClientRect().height,
      borderBottom: `${cs.borderBottomWidth} ${cs.borderBottomStyle} ${cs.borderBottomColor}`,
    }
  })
}

test('the start screen shares the shell sidebar and header band, and recents open into the editor', async () => {
  const userDataDir = tmpDir('lmcut-start-shell-data-')

  const first = await launchApp({ userDataDir })
  let startBand: Awaited<ReturnType<typeof band>>
  let startSidebarWidth: number
  try {
    const { page } = first
    await expect(page.locator('.splash-screen')).toHaveCount(0)
    const sidebar = page.getByTestId('shell-sidebar')
    await expect(sidebar).toBeVisible()
    startSidebarWidth = (await sidebar.boundingBox())!.width

    const header = page.locator('.startup-header')
    await expect(header).toBeVisible()
    // The quiet content header carries the brand ahead of the buttonless hero.
    await expect(header.locator('.startup-header-brand')).toContainText('LMCut')
    await expect(page.getByRole('heading', { level: 1, name: 'LMCut' })).toBeVisible()
    await expect(page.locator('.startup-hero button')).toHaveCount(0)
    await expect(sidebar.getByRole('button', { name: 'New project' })).toBeVisible()
    await expect(sidebar.getByRole('button', { name: 'Open project…' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 2, name: 'Recent' })).toBeVisible()
    await expect(page.getByText('No recent projects yet.')).toBeVisible()
    startBand = await band(page, '.startup-header')

    await newProject(page, { parentFolder: tmpDir('lmcut-start-shell-'), name: 'Harbour cut', canvas: CANVAS })
    await expect(page.locator('.app-header')).toBeVisible()
    // Same floating sidebar width and same content-header band across the transition.
    const shellBand = await band(page, '.app-header')
    const editorSidebarWidth = (await page.getByTestId('shell-sidebar').boundingBox())!.width
    expect(Math.abs(startBand.height - shellBand.height)).toBeLessThanOrEqual(1)
    expect(startBand.borderBottom).toBe(shellBand.borderBottom)
    expect(Math.abs(startSidebarWidth - editorSidebarWidth)).toBeLessThanOrEqual(1)
  } finally {
    await first.app.close()
  }

  const second = await launchApp({ userDataDir })
  try {
    const { page } = second
    await expect(page.locator('.splash-screen')).toHaveCount(0)
    // Recent projects appear both as sidebar rows and in the content recents grid.
    await expect(
      page.getByTestId('startup-sidebar-recent').filter({ hasText: 'Harbour cut' }),
    ).toBeVisible()
    const recent = page.locator('.startup-recent-item', { hasText: 'Harbour cut' })
    await expect(recent).toBeVisible()
    await recent.click()
    await expect(page.locator('.app-header .shell-project-name')).toHaveText('Harbour cut')
  } finally {
    await second.app.close()
  }
})
