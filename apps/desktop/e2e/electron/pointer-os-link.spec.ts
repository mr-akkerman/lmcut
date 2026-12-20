// `lmcut://` links opened from the operating system (ADR 0168 § Opening a
// pointer from the operating system). The OS hands a link to the running app
// as macOS's `open-url`, or, on Windows and Linux, as the argv of a second
// launch; the spec raises the first in main and makes the second launch, and
// watches where the view goes. The Recents path asks in a native dialog
// Playwright cannot press; its unit tests cover it (`main/pointerLinks.test.ts`).
import { expect, test, type ElectronApplication } from '@playwright/test'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'

import { GL_SWITCHES, MAIN, invokeCmd, launchApp, newProject, rootSummary, tmpDir, waitForHook } from './helpers/driver'

const ELECTRON = createRequire(import.meta.url)('electron') as unknown as string

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const RED = { r: 200, g: 40, b: 40, a: 255 }
const OTHER_PROJECT = '00000000-0000-0000-0000-0000000000ff'

interface Root { project_id: string; root_id: string; tracks: Array<{ id: string; role?: string | null }> }

/** Deliver `url` to main as the OS does on macOS. */
async function openLink(app: ElectronApplication, url: string): Promise<void> {
  await app.evaluate(({ app: electronApp }, link) => {
    electronApp.emit('open-url', { preventDefault() {} }, link)
  }, url)
}

test('a link into the open project goes to its place; one into an unknown project only says so', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-pointer-link-'), name: 'pointer-link', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    const clipId = await invokeCmd<string>(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 2_000_000, color: RED })
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 2_000_000, durationUs: 2_000_000, color: RED })
    const brief = await invokeCmd<{ id: string }>(page, 'brief_create', {
      text: 'Tighten this cut', place: { kind: 'frame', composition_id: root.root_id, t_us: 1_000_000 },
    })
    const base = `lmcut://${root.project_id}`

    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    const playhead = page.getByRole('region', { name: 'Lanes' }).getByTestId('screening-playhead')
    await expect(playhead).toBeVisible()

    // A malformed link changes nothing; the valid one after it is the witness
    // that both were processed.
    await openLink(app, `${base}/frame/${root.root_id}/03000000`)
    await openLink(app, `${base}/frame/${root.root_id}/3000000`)
    await expect(playhead).toHaveAttribute('data-t-us', '3000000')
    await expect(page.getByTestId('pointer-link-notice')).toHaveCount(0)

    // A brief: its card is selected in Screening and the player goes to it.
    await openLink(app, `${base}/brief/${brief.id}`)
    const mark = page.getByRole('region', { name: 'Lanes' }).getByRole('group', { name: 'Briefs' })
      .getByRole('button', { name: /^Brief 1 at .*: Tighten this cut$/ })
    await expect(mark).toHaveAttribute('aria-pressed', 'true')
    await expect(playhead).toHaveAttribute('data-t-us', '1000000')

    // A clip: Editing, where clips are edited.
    await openLink(app, `${base}/clip/${clipId}`)
    await expect(page.getByRole('button', { name: 'Editing', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await waitForHook(page, 'getSelectedLayerIds')
    await expect.poll(() => page.evaluate(() => (window as any).__lmcutTest.getSelectedLayerIds() as string[]))
      .toEqual([clipId])

    // A project that is neither open nor recent: a notice, nothing opened.
    await openLink(app, `lmcut://${OTHER_PROJECT}/frame/${root.root_id}/0`)
    await expect(page.getByTestId('pointer-link-notice')).toContainText('not among recent projects')
    expect((await rootSummary<Root>(page)).project_id).toBe(root.project_id)
  } finally {
    await app.close()
  }
})

/** A second launch on `userDataDir` with `url` in its argv, as Windows and
 *  Linux start the app for a link; it hands the argv to the running instance
 *  and exits. Resolves with how it ended. */
function launchWithLink(userDataDir: string, url: string, boundMs: number): Promise<string> {
  const sandbox = process.platform === 'linux' ? ['--no-sandbox'] : []
  const child = spawn(ELECTRON, [...sandbox, ...GL_SWITCHES, `--user-data-dir=${userDataDir}`, MAIN, url], {
    env: { ...process.env, LMCUT_SUPPRESS_ELEVATION_NOTICE: '1', LMCUT_SUPPRESS_TOUR: '1' },
    stdio: 'ignore',
  })
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill()
      resolve('still running')
    }, boundMs)
    child.once('exit', (code, signal) => {
      clearTimeout(timer)
      resolve(signal ? `signal ${signal}` : `code ${code}`)
    })
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
  })
}

test('a second launch with a link hands it to the running app', async () => {
  test.setTimeout(150_000)
  const userDataDir = tmpDir('wc-pointer-link-argv-')
  const { app, page } = await launchApp({ userDataDir })
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-pointer-link-argv-'), name: 'pointer-link-argv', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 4_000_000, color: RED })
    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    const playhead = page.getByRole('region', { name: 'Lanes' }).getByTestId('screening-playhead')
    await expect(playhead).toBeVisible()

    const ended = await launchWithLink(userDataDir, `lmcut://${root.project_id}/frame/${root.root_id}/2000000`, 60_000)
    expect(ended, 'the second launch did not exit cleanly').toBe('code 0')
    await expect(playhead).toHaveAttribute('data-t-us', '2000000')
  } finally {
    await app.close()
  }
})
