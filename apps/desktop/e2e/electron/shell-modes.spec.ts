// The two-mode shell (ADR 0169): Editing and Screening, each its own fixed
// layout; one player surface; the mode survives a restart in
// <userData>/shell.json; the agent never switches it.
import { expect, test } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import type { AgentActivitySnapshot } from '../../src/shared/agent-activity'
import { commandState, invokeCmd, launchApp, newProject, runCommand, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const MODE_KEY = `${MOD}+Backslash`
const SCREENING_KEY = `${MOD}+Digit1`
const EDITING_KEY = `${MOD}+Digit2`

interface ShellDocument { version: number; mode: 'screening' | 'editing' }

test('switches modes from the header and the shortcut, and restores the last mode', async () => {
  const userDataDir = tmpDir('lmcut-shell-data-')
  const first = await launchApp({ userDataDir })
  try {
    const { page } = first
    await newProject(page, { parentFolder: tmpDir('lmcut-shell-a-'), name: 'shell-modes', canvas: CANVAS })

    // A first open is Editing.
    const editing = page.getByRole('button', { name: 'Editing', exact: true })
    const screening = page.getByRole('button', { name: 'Directing', exact: true })
    await expect(editing).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.editing-shell')).toBeVisible()
    await expect(page.locator('.screening-shell')).toHaveCount(0)
    await expect(page.locator('.app-header .shell-project-name')).toHaveText('shell-modes')

    await screening.click()
    await expect(page.locator('.screening-shell')).toBeVisible()
    await expect(page.locator('.editing-shell')).toHaveCount(0)
    // One player surface: Editing's preview is gone, Screening's is the one.
    await expect(page.locator('#video-surface')).toHaveCount(1)
    await expect(page.locator('.screening-player #video-surface')).toHaveCount(1)
    expect((await invokeCmd<ShellDocument>(page, 'shell_get', {})).mode).toBe('screening')

    await page.keyboard.press(MODE_KEY)
    await expect(page.locator('.editing-shell')).toBeVisible()
    await expect(editing).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press(MODE_KEY)
    await expect(page.locator('.screening-shell')).toBeVisible()

    // The direct keys open their own mode, and pressing the mode shown keeps it.
    await page.keyboard.press(EDITING_KEY)
    await expect(page.locator('.editing-shell')).toBeVisible()
    await expect(editing).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press(EDITING_KEY)
    await expect(editing).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press(SCREENING_KEY)
    await expect(page.locator('.screening-shell')).toBeVisible()
    await expect(screening).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press(SCREENING_KEY)
    await expect(screening).toHaveAttribute('aria-pressed', 'true')
    expect((await invokeCmd<ShellDocument>(page, 'shell_get', {})).mode).toBe('screening')
    await page.keyboard.press(EDITING_KEY)
    await expect(editing).toHaveAttribute('aria-pressed', 'true')

    // A focused text field keeps all three mode keys: a switch would unmount
    // the field with what was typed in it. A bare field, outside any menu or
    // dialog, so only the text-field rule is what stands the keys down.
    await page.evaluate(() => {
      const field = document.createElement('input')
      field.id = 'e2e-mode-key-field'
      document.body.appendChild(field)
      field.focus()
    })
    await page.keyboard.press(SCREENING_KEY)
    await page.keyboard.press(MODE_KEY)
    await expect(editing).toHaveAttribute('aria-pressed', 'true')
    expect((await invokeCmd<ShellDocument>(page, 'shell_get', {})).mode).toBe('editing')
    await page.evaluate(() => document.getElementById('e2e-mode-key-field')?.remove())

    // The sidebar mode rows show both keys, and the View command registry
    // tracks and switches the mode, leaving Directing for the restart below.
    await expect(
      page.getByTestId('shell-mode-screening').locator('.app-sidebar-row-shortcut'),
    ).toHaveText(process.platform === 'darwin' ? '⌘1' : 'Ctrl+1')
    await expect(
      page.getByTestId('shell-mode-editing').locator('.app-sidebar-row-shortcut'),
    ).toHaveText(process.platform === 'darwin' ? '⌘2' : 'Ctrl+2')
    await expect.poll(async () => (await commandState(page, 'goToEditing')).checked).toBe(true)
    await expect.poll(async () => (await commandState(page, 'goToScreening')).checked).toBe(false)
    await runCommand(page, 'goToScreening')
    await expect(page.locator('.screening-shell')).toBeVisible()
  } finally {
    await first.app.close()
  }

  const second = await launchApp({ userDataDir })
  try {
    const { page } = second
    await newProject(page, { parentFolder: tmpDir('lmcut-shell-b-'), name: 'shell-restore', canvas: CANVAS })
    await expect(page.locator('.screening-shell')).toBeVisible()
    await expect(page.locator('.editing-shell')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Directing', exact: true })).toHaveAttribute('aria-pressed', 'true')
  } finally {
    await second.app.close()
  }
})

test('a work session leaves the shell mode where the user put it', async () => {
  const { app, page } = await launchApp()
  let client: Client | null = null
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-shell-agent-'), name: 'shell-agent', canvas: CANVAS })
    const info = await page.evaluate(() => (window as any).api.mcp.getInfo()) as { url: string; bearer_token: string }
    client = new Client({ name: 'Shell test agent', version: '1.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.bearer_token}` } } }))
    const call = (name: string, args: Record<string, unknown> = {}) => client!.callTool({ name, arguments: args })
    const snapshot = () => invokeCmd<AgentActivitySnapshot>(page, 'agent_activity_snapshot', {})

    // Screening stays Screening when a session begins…
    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    await expect(page.locator('.screening-shell')).toBeVisible()
    expect((await call('begin_agent_session', { reason: 'Rough cut', lock: false })).isError).not.toBe(true)
    await expect.poll(async () => (await snapshot()).session?.reason).toBe('Rough cut')
    await expect(page.locator('.screening-shell')).toBeVisible()
    expect((await invokeCmd<ShellDocument>(page, 'shell_get', {})).mode).toBe('screening')
    expect((await call('end_agent_session')).isError).not.toBe(true)

    // …and Editing stays Editing.
    await page.getByRole('button', { name: 'Editing', exact: true }).click()
    await expect(page.locator('.screening-shell')).toHaveCount(0)
    expect((await call('begin_agent_session', { reason: 'Pause pass', lock: false })).isError).not.toBe(true)
    await expect.poll(async () => (await snapshot()).session?.reason).toBe('Pause pass')
    await expect(page.getByRole('button', { name: 'Editing', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.screening-shell')).toHaveCount(0)
    expect((await invokeCmd<ShellDocument>(page, 'shell_get', {})).mode).toBe('editing')
  } finally {
    await client?.close()
    await app.close()
  }
})
