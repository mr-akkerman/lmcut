// The first-run tour and the guide (ADR 0179): a fresh install shows the tour
// once over the startup screen; finishing it records it, so the next launch
// does not; the guide opens from the sidebar and from F1, in the editor too.
import { expect, test } from '@playwright/test'

import { launchApp, newProject, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }

test('the tour shows once on first run, and the guide opens from the sidebar and F1', async () => {
  const userDataDir = tmpDir('lmcut-tour-data-')
  const first = await launchApp({ userDataDir, env: { LMCUT_SUPPRESS_TOUR: '0' } })
  try {
    const { page } = first
    const tour = page.getByTestId('onboarding-tour')
    await expect(tour).toBeVisible()
    await expect(tour).toHaveAttribute('data-step', '1')
    for (let step = 2; step <= 6; step++) {
      await page.getByRole('button', { name: 'Next' }).click()
      await expect(tour).toHaveAttribute('data-step', String(step))
    }
    await page.getByRole('button', { name: 'Start' }).click()
    await expect(tour).toHaveCount(0)

    await page.getByTestId('sidebar-guide').click()
    const guide = page.getByTestId('guide-dialog')
    await expect(guide).toBeVisible()
    await guide.getByTestId('guide-tab-export').click()
    await expect(guide.getByRole('tabpanel')).toContainText('Export runs in the background')
    await page.keyboard.press('Escape')
    await expect(guide).toHaveCount(0)

    await newProject(page, { parentFolder: tmpDir('lmcut-tour-'), name: 'Tour cut', canvas: CANVAS })
    await expect(page.locator('.app-header')).toBeVisible()
    await page.keyboard.press('F1')
    await expect(page.getByTestId('guide-dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('guide-dialog')).toHaveCount(0)
  } finally {
    await first.app.close()
  }

  // Recorded as seen: a later launch goes straight to its screen.
  const second = await launchApp({ userDataDir, env: { LMCUT_SUPPRESS_TOUR: '0' } })
  try {
    const { page } = second
    await expect(page.locator('.splash-screen')).toHaveCount(0)
    await expect(page.getByTestId('shell-sidebar')).toBeVisible()
    await expect(page.getByTestId('onboarding-tour')).toHaveCount(0)
  } finally {
    await second.app.close()
  }
})
