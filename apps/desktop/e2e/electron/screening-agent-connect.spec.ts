// With no agent connected, Screening offers connecting one through the agent
// pill popover into Settings → Agent; Settings groups pages with Agent first
// in Capabilities; the header's "Copy link for the agent" puts the pointer for
// the place the user is looking at on the OS clipboard.
import { expect, test } from '@playwright/test'

import { parsePointer } from '../../src/shared/pointer'
import { invokeCmd, launchApp, newProject, rootSummary, settingsWindow, tmpDir, escapeSettingsWindow } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const RED = { r: 200, g: 40, b: 40, a: 255 }

interface Root { project_id: string; root_id: string; tracks: Array<{ id: string; role?: string | null }> }

test('Settings groups sidebar pages with Agent first in capabilities', async () => {
  const { app, page } = await launchApp()
  try {
    await page.locator('.startup-settings-toggle').click()
    // Settings are a window of their own (ADR 0178).
    const settings = await settingsWindow(app)
    const appTabs = settings.locator('.settings-sidebar [data-settings-group="app"] [role="tab"]')
    const capabilityTabs = settings.locator('.settings-sidebar [data-settings-group="capabilities"] [role="tab"]')
    await expect(appTabs.first()).toBeVisible()
    expect(await appTabs.evaluateAll(nodes => nodes.map(node => node.id))).toEqual([
      'settings-tab-general',
      'settings-tab-keyboard',
      'settings-tab-performance',
    ])
    expect(await capabilityTabs.evaluateAll(nodes => nodes.map(node => node.id))).toEqual([
      'settings-tab-agent',
      'settings-tab-speech',
      'settings-tab-vlm',
    ])
  } finally {
    await app.close()
  }
})

test('Screening offers connecting an agent, and the header copies a link to the selected brief', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-screening-connect-'), name: 'screening-connect', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 2_000_000, color: RED })
    const brief = await invokeCmd<{ id: string }>(page, 'brief_create', {
      text: 'Tighten this cut', place: { kind: 'frame', composition_id: root.root_id, t_us: 1_000_000 },
    })

    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    await page.getByRole('tablist', { name: 'Briefs, versions and activity' }).getByRole('tab', { name: 'Briefs' }).click()

    // No client has registered: the column omits the old banner and the
    // header's agent pill popover offers connecting one via Settings → Agent.
    await expect(page.getByTestId('screening-agent-connect')).toHaveCount(0)
    await page.getByTestId('agent-pill').click()
    const connect = page.getByTestId('agent-popover-not-connected')
    await expect(connect).toContainText('No agent connected')
    await connect.getByRole('button', { name: 'Connect an agent…' }).click()
    // Settings open in their own window, on Agent (ADR 0178).
    const settings = await settingsWindow(app)
    await expect(settings.locator('#settings-tab-agent')).toHaveAttribute('aria-selected', 'true')
    await expect(settings.getByTestId('agent-status-section')).toBeVisible()
    await escapeSettingsWindow(app, settings)

    // Select the brief, then copy the link from the header.
    const list = page.getByRole('list', { name: 'Briefs and agent questions' })
    const head = list.getByRole('button', { name: /^Brief 1, / })
    await head.click()
    await expect(head).toHaveAttribute('aria-pressed', 'true')
    await page.locator('.app-header').getByRole('button', { name: 'Copy link for the agent' }).click()
    await expect(page.getByTestId('agent-link-status')).toHaveText('Link copied.')

    // Oracle: the main-process clipboard reads what the OS holds. Polled, as
    // in clipboard.spec.ts: the OS clipboard is shared with other workers.
    const expected = { project_id: root.project_id, kind: 'brief', brief_id: brief.id }
    await expect.poll(async () => {
      const line = await app.evaluate(async ({ clipboard }) => clipboard.readText())
      const parsed = parsePointer(line.slice(line.lastIndexOf(' ') + 1))
      return parsed.ok ? parsed.pointer : null
    }, { timeout: 5_000 }).toEqual(expected)
  } finally {
    await app.close()
  }
})
