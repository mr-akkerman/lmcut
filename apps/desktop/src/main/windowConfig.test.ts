import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'
import {
  MAIN_TRAFFIC_LIGHT_POSITION,
  mainWindowChromeConfig,
  secondaryWindowConfig,
} from './windowConfig'

describe('secondaryWindowConfig', () => {
  it('gives a decorated (framed) window when decorations is true', () => {
    // A decorated utility window draws no custom titlebar.
    // Regression guard: a frameless window here is un-movable and un-closable.
    expect(secondaryWindowConfig({ decorations: true }, 'win32').frame).toBe(true)
  })

  it('defaults to a framed window when decorations is omitted', () => {
    // Secondary windows render content directly with no in-page chrome, so the
    // safe default is the native OS frame (Render & Play passes no decorations).
    expect(secondaryWindowConfig({}, 'win32').frame).toBe(true)
    expect(secondaryWindowConfig(undefined, 'win32').frame).toBe(true)
  })

  it('honors an explicit frameless request on Windows/Linux', () => {
    // Only a window that draws its own caption should opt out of the OS frame.
    expect(secondaryWindowConfig({ decorations: false }, 'win32').frame).toBe(false)
    expect(secondaryWindowConfig({ decorations: false }, 'linux').frame).toBe(false)
  })

  it('keeps the frame + native traffic lights for a frameless popup on macOS', () => {
    // On macOS the renderer suppresses its own caption buttons (native traffic
    // lights take over), so a truly frameless popup would be un-closable. Keep
    // the frame and hide only the titlebar so the traffic lights remain.
    const c = secondaryWindowConfig({ decorations: false }, 'darwin')
    expect(c.frame).toBe(true)
    expect(c.titleBarStyle).toBe('hidden')
    expect(c.trafficLightPosition).toEqual({ x: 10, y: 10 })
    // The popup's titlebar insets itself from env(titlebar-area-*) (perf.css),
    // which only exists when the overlay APIs are enabled.
    expect(c.titleBarOverlay).toBe(true)
  })

  it('never enables the overlay APIs off macOS', () => {
    // On Windows titleBarOverlay makes the OS paint native caption buttons —
    // they would sit on top of the renderer's own <WindowControls/>.
    for (const platform of ['win32', 'linux'] as const) {
      expect(secondaryWindowConfig({ decorations: false }, platform).titleBarOverlay).toBeUndefined()
      expect(secondaryWindowConfig({ decorations: true }, platform).titleBarOverlay).toBeUndefined()
    }
    // Nor for a DECORATED macOS popup: it has a native titlebar already.
    expect(secondaryWindowConfig({ decorations: true }, 'darwin').titleBarOverlay).toBeUndefined()
  })

  it('threads sizing + title + resizable through', () => {
    const c = secondaryWindowConfig({
      width: 640,
      height: 560,
      minWidth: 380,
      minHeight: 320,
      title: 'LMCut — Performance',
      resizable: true,
    })
    expect(c).toMatchObject({
      width: 640,
      height: 560,
      minWidth: 380,
      minHeight: 320,
      title: 'LMCut — Performance',
      resizable: true,
    })
  })

  it('applies sensible defaults', () => {
    const c = secondaryWindowConfig()
    expect(c.width).toBe(480)
    expect(c.height).toBe(320)
    expect(c.resizable).toBe(true)
    expect(c.show).toBe(true)
    expect(c.backgroundColor).toBe('#0a0a0a')
  })
})

describe('mainWindowChromeConfig', () => {
  it('places native traffic lights inside the floating sidebar on macOS with overlay env vars', () => {
    const c = mainWindowChromeConfig('darwin')
    expect(c.frame).toBeUndefined()
    expect(c.titleBarStyle).toBe('hidden')
    expect(c.titleBarOverlay).toBe(true)
    expect(c.trafficLightPosition).toEqual(MAIN_TRAFFIC_LIGHT_POSITION)
    // Returns a fresh position object so callers cannot mutate the shared constant.
    expect(c.trafficLightPosition).not.toBe(MAIN_TRAFFIC_LIGHT_POSITION)
  })

  it('centres the macOS traffic-light band inside --app-chrome-height and clears the sidebar edge', () => {
    const appCss = readFileSync(
      fileURLToPath(new URL('../renderer/app.css', import.meta.url)),
      'utf8',
    )
    const match = appCss.match(/--app-chrome-height:\s*max\(\s*(\d+(?:\.\d+)?)px/)
    expect(match).not.toBeNull()
    const chromeHeight = Number(match![1])

    // macOS traffic lights occupy a 14px band starting at y, and Chromium
    // publishes env(titlebar-area-height) as 2y + 14. Matching --app-chrome-height
    // keeps the buttons vertically centred in both the sidebar top bar and header.
    const TRAFFIC_LIGHT_BAND_HEIGHT = 14
    const envBandHeight = 2 * MAIN_TRAFFIC_LIGHT_POSITION.y + TRAFFIC_LIGHT_BAND_HEIGHT
    expect(Math.abs(envBandHeight - chromeHeight)).toBeLessThanOrEqual(1)

    // Floating sidebar outer gutter (8px) + border (1px) = 9px inner edge.
    // x must sit cleanly inside the rounded sidebar card (clearing its edge and
    // corner radius) while leaving room inside the expanded 232px sidebar.
    expect(MAIN_TRAFFIC_LIGHT_POSITION.x).toBeGreaterThanOrEqual(16)
    expect(MAIN_TRAFFIC_LIGHT_POSITION.x).toBeLessThanOrEqual(28)
  })

  it('uses a frameless window with no overlay APIs on Windows and Linux', () => {
    for (const platform of ['win32', 'linux'] as const) {
      const c = mainWindowChromeConfig(platform)
      expect(c).toEqual({ frame: false })
      expect(c.titleBarStyle).toBeUndefined()
      expect(c.trafficLightPosition).toBeUndefined()
      expect(c.titleBarOverlay).toBeUndefined()
    }
  })
})
