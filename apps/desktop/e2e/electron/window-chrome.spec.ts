import { test, expect, type ElectronApplication } from '@playwright/test'

import { invokeCmd, launchApp, newProject, tmpDir } from './helpers/driver'

// The main window's macOS caption chrome: `titleBarStyle: 'hidden'` keeps the
// OS-drawn traffic lights, and the renderer insets its own titlebars to clear
// them (src/main/index.ts, app.css / startup.css / perf.css). Two behaviours here
// only a real launch can prove, both of which regressed once:
//
//  1. Window appearance. The traffic lights are drawn through the WINDOW's
//     appearance, not the page's. With themeSource left at 'system', a light-mode
//     host drew the INACTIVE buttons in light-chrome grey — invisible against our
//     #0a0a0a caption, so an unfocused window looked like it had no buttons.
//     `color-scheme: dark` cannot fix this: it governs only what Chromium paints.
//
//  2. Inset timing on leaving fullscreen. The inset must be driven by
//     env(titlebar-area-x), which `titleBarOverlay: true` publishes — never by
//     Electron's 'leave-full-screen' event; see the regression guard below for
//     why that event is too late.

const isDarwin = process.platform === 'darwin'

/// Minimal shape of the Window Controls Overlay API (not in the DOM lib).
interface OverlayLike {
  visible: boolean
  addEventListener(type: 'geometrychange', cb: (e: { visible: boolean }) => void): void
}
declare global {
  interface Navigator {
    windowControlsOverlay?: OverlayLike
  }
  interface Window {
    __insetWhenOverlayReturned?: number | null
  }
}

/// The startup screen's content header and floating sidebar top bar — the
/// chrome surfaces on show at launch (ADR 0170). On macOS the traffic lights
/// sit inside the sidebar's top bar via env(titlebar-area-x).
const HEADER = '.startup-header'
const SIDEBAR_TOPBAR = '.shell-sidebar-topbar'

function setFullScreen(app: ElectronApplication, on: boolean): Promise<void> {
  return app.evaluate(({ BrowserWindow }, value) => {
    BrowserWindow.getAllWindows()[0]!.setFullScreen(value)
  }, on)
}

test('window appearance is pinned dark, so macOS draws legible traffic lights', async () => {
  const { app } = await launchApp()

  // Asserted on every platform: it is one app-wide setting, and on Win/Linux it
  // still keeps native menus and dialogs in step with the dark UI.
  expect(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe('dark')
  expect(await app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors)).toBe(true)

  await app.close()
})

test('startup sidebar footer and caption chrome hold across layout themes', async () => {
  const { app, page } = await launchApp()
  try {
    await expect(page.locator('.shell-sidebar-footer')).toBeVisible()
    await expect(page.locator('.splash-screen')).toHaveCount(0)
    // E2E is a release-mode build: no notice before a version is known.
    await expect(page.locator('.startup-update-toggle')).toHaveCount(0)
    await app.evaluate(({ ipcMain }) => {
      for (const channel of ['updates:status', 'updates:check']) {
        ipcMain.removeHandler(channel)
        ipcMain.handle(channel, () => ({ phase: 'available', version: '9.9.0' }))
      }
    })
    await expect(page.locator('.startup-update-toggle')).toBeVisible()
    for (const layout_theme of [
      '1080p-standard', '1080p-wide',
      '2k-standard', '2k-wide',
      '4k-standard', '4k-wide',
    ] as const) {
      await invokeCmd(page, 'app_settings_set', { patch: { layout_theme } })
      await expect(page.locator('html')).toHaveAttribute('data-layout-theme', layout_theme)
      const metrics = await page.evaluate(() => {
        const header = document.querySelector('.startup-header')!
        const topbar = document.querySelector('.shell-sidebar-topbar')!
        const footer = document.querySelector('.shell-sidebar-footer')!
        const headerRect = header.getBoundingClientRect()
        const headerStyle = getComputedStyle(header)
        const topbarRect = topbar.getBoundingClientRect()
        const topbarStyle = getComputedStyle(topbar)
        const update = footer.querySelector('.startup-update-toggle')!
        const report = footer.querySelector('.startup-report-toggle')!
        const settings = footer.querySelector('.startup-settings-toggle')!
        const dot = update.querySelector('.app-sidebar-row-dot--accent')!
        const controls = header.querySelector('.window-controls')
        // Resolve --ring the same way so the check follows the palette.
        const probe = document.createElement('span')
        probe.style.backgroundColor = 'var(--ring)'
        footer.append(probe)
        const ringColor = getComputedStyle(probe).backgroundColor
        probe.remove()
        return {
          ringColor,
          dotColor: getComputedStyle(dot).backgroundColor,
          inset: parseFloat(headerStyle.getPropertyValue('--app-chrome-inset')),
          headerPadRight: parseFloat(headerStyle.paddingRight),
          safeLeft: topbarRect.left + parseFloat(topbarStyle.paddingLeft),
          controlsRightGap: controls ? headerRect.right - controls.getBoundingClientRect().right : null,
          footerOverflow: footer.scrollWidth - footer.clientWidth,
          updateAboveReport: update.getBoundingClientRect().bottom <= report.getBoundingClientRect().top + 1,
          reportAboveSettings: report.getBoundingClientRect().bottom <= settings.getBoundingClientRect().top + 1,
        }
      })
      expect(metrics.inset).toBe(16)
      expect(metrics.ringColor).not.toBe('rgba(0, 0, 0, 0)')
      expect(metrics.dotColor).toBe(metrics.ringColor)
      expect(metrics.footerOverflow).toBeLessThanOrEqual(1)
      expect(metrics.updateAboveReport).toBe(true)
      expect(metrics.reportAboveSettings).toBe(true)
      if (isDarwin) {
        expect(metrics.safeLeft).toBeGreaterThan(60)
        expect(Math.abs(metrics.headerPadRight - metrics.inset)).toBeLessThan(0.5)
      } else {
        expect(metrics.controlsRightGap).not.toBeNull()
        expect(Math.abs(metrics.controlsRightGap!)).toBeLessThan(0.5)
      }
    }
    await page.locator('.shell-sidebar-footer').screenshot({ path: test.info().outputPath('startup-update-sidebar-footer.png') })
    await page.locator('.startup-update-toggle').click()
    await expect(page.getByRole('dialog', { name: 'A new version is available' })).toBeVisible()
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Download and install' })).toBeEnabled()
  } finally {
    await app.close()
  }
})

test.describe('macOS traffic-light inset @serial', () => {
  // Traffic lights and the overlay env vars exist only on macOS; elsewhere the
  // window is fully frameless and the renderer draws its own caption buttons.
  test.skip(!isDarwin, 'macOS-only window chrome')

  test('sidebar topbar clears the buttons, and re-insets as fullscreen exit BEGINS', async () => {
    const { app, page } = await launchApp()
    await page.waitForSelector(SIDEBAR_TOPBAR)
    await page.waitForSelector(HEADER)

    const measure = () =>
      page.evaluate(() => {
        const topbar = document.querySelector('.shell-sidebar-topbar')!
        const header = document.querySelector('.startup-header')!
        const topbarStyle = getComputedStyle(topbar)
        const headerStyle = getComputedStyle(header)
        return {
          overlayVisible: navigator.windowControlsOverlay?.visible,
          padLeft: parseFloat(topbarStyle.paddingLeft),
          safeLeft: topbar.getBoundingClientRect().left + parseFloat(topbarStyle.paddingLeft),
          padRight: parseFloat(headerStyle.paddingRight),
          inset: parseFloat(headerStyle.getPropertyValue('--app-chrome-inset')),
          height: header.getBoundingClientRect().height,
        }
      })

    // Enabled by `titleBarOverlay: true`; without it there are no env vars and
    // every inset below silently collapses to its fallback.
    expect(await page.evaluate(() => !!navigator.windowControlsOverlay)).toBe(true)

    const normal = await measure()
    expect(normal.overlayVisible).toBe(true)
    // Chromium's own safe-content edge — ~86px for our trafficLightPosition.
    // Asserted as a floor, not a constant: it is the OS's number, not ours.
    expect(normal.safeLeft).toBeGreaterThan(60)
    expect(normal.padRight).toBe(normal.inset)
    // The strip must CONTAIN the button band or the buttons hang onto content.
    expect(normal.height).toBeGreaterThanOrEqual(34)

    // The green stoplight must offer NATIVE fullscreen. Guards a trap that had
    // already sprung: the geometry restore passed `fullscreen: false` on every
    // normal launch, and Electron reads that as "disable the fullscreen button",
    // degrading the green button to a plain zoom (src/main/index.ts).
    expect(
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreenable()),
    ).toBe(true)

    const buttonsBefore = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.getWindowButtonPosition(),
    )

    // Fullscreen hides the traffic lights; sidebar topbar drops back to its baseline pad.
    await setFullScreen(app, true)
    await page.waitForFunction(() => navigator.windowControlsOverlay?.visible === false)
    const fullscreen = await measure()
    expect(fullscreen.inset).toBeGreaterThan(0)
    expect(fullscreen.padLeft).toBeLessThan(20)
    expect(fullscreen.padRight).toBe(fullscreen.inset)

    // --- arm the capture BEFORE triggering the exit, so there is no race between
    // installing the listener and the transition starting.
    await page.evaluate(() => {
      window.__insetWhenOverlayReturned = null
      navigator.windowControlsOverlay!.addEventListener('geometrychange', (e) => {
        if (!e.visible || window.__insetWhenOverlayReturned != null) return
        const topbar = document.querySelector('.shell-sidebar-topbar')!
        window.__insetWhenOverlayReturned =
          topbar.getBoundingClientRect().left + parseFloat(getComputedStyle(topbar).paddingLeft)
      })
    })

    await setFullScreen(app, false)
    await page.waitForFunction(() => window.__insetWhenOverlayReturned != null)

    // THE regression guard. Chromium restores the traffic-light area at the
    // START of the exit animation while 'leave-full-screen' fires only once it
    // has FINISHED, so this value is read the instant the buttons come back —
    // before that event. An IPC-driven inset would still be reporting the
    // fullscreen value here, overlapping the traffic lights.
    const insetOnReturn = await page.evaluate(() => window.__insetWhenOverlayReturned)
    expect(insetOnReturn).toBeGreaterThan(60)

    // The custom traffic-light position must survive the roundtrip. Older Electron
    // reset it on fullscreen exit, which would need a re-apply on the way out.
    const buttonsAfter = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.getWindowButtonPosition(),
    )
    expect(buttonsAfter).toEqual(buttonsBefore)

    await app.close()
  })

  test('buttons sit vertically centred in every caption bar', async () => {
    const { app, page } = await launchApp()
    await page.waitForSelector(HEADER)

    // The centring invariant. The buttons occupy a 14px band starting at
    // trafficLightPosition.y, and Chromium reports env(titlebar-area-height) as
    // 2y + 14 — so the band's centre is exactly half that env value, and a bar
    // is centred if and only if its own height EQUALS the env value. Bars that
    // size themselves to env satisfy it by construction; .app-header has an
    // intrinsic content-driven height, so trafficLightPosition.y in
    // src/main/windowConfig.ts has to match it. When this fails, that y is the
    // thing to recompute: y = (barHeight - 14) / 2.
    const centred = (selector: string) =>
      page.evaluate((sel) => {
        const el = document.querySelector(sel)!
        const overlay = (
          navigator as { windowControlsOverlay?: { getTitlebarAreaRect(): DOMRect } }
        ).windowControlsOverlay!.getTitlebarAreaRect()
        return { barHeight: el.getBoundingClientRect().height, bandHeight: overlay.height }
      }, selector)

    const startup = await centred(HEADER)
    // Sub-pixel tolerance only: a whole-point y cannot always hit a fractional
    // bar height exactly, but anything past 1px reads as visibly off-centre.
    expect(Math.abs(startup.barHeight - startup.bandHeight)).toBeLessThanOrEqual(1)

    const sidebarBand = await page.evaluate(() => {
      const topbar = document.querySelector('.shell-sidebar-topbar')!
      const overlay = (
        navigator as { windowControlsOverlay?: { getTitlebarAreaRect(): DOMRect } }
      ).windowControlsOverlay!.getTitlebarAreaRect()
      return { bottom: topbar.getBoundingClientRect().bottom, bandHeight: overlay.height }
    })
    expect(Math.abs(sidebarBand.bottom - sidebarBand.bandHeight)).toBeLessThanOrEqual(1)

    await newProject(page, {
      parentFolder: tmpDir('lmcut-caption-'),
      name: 'Caption',
      canvas: { width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 },
    })
    await page.waitForSelector('.app-header')
    const header = await centred('.app-header')
    expect(Math.abs(header.barHeight - header.bandHeight)).toBeLessThanOrEqual(1)

    await app.close()
  })
})
