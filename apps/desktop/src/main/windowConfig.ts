// Pure chrome config for Electron BrowserWindows (main window and secondary
// windows such as Performance Monitor and Render & Play). Kept electron-free
// (operates on plain options, returns plain objects) so it's unit-testable
// without launching a BrowserWindow — same rule as metrics.ts.
//
// LANDMINE: a secondary window with NO frame and NO custom titlebar has no bar —
// un-movable and un-closable. So the default for secondary windows is DECORATED
// (native OS frame). A secondary window may pass `decorations: false` ONLY if
// its renderer draws its own titlebar + <WindowControls/> (the Performance
// Monitor does, matching the MAIN window's frameless self-drawn caption — see
// index.ts / WindowControls.tsx).

export interface MainWindowChromeConfig {
  // Windows/Linux: frameless window with self-drawn caption buttons. Omitted on
  // macOS so the native window frame and traffic lights stay intact.
  frame?: false
  // macOS only: hides the native titlebar while keeping traffic lights and
  // native fullscreen capability (`fullscreenable: true` in index.ts).
  titleBarStyle?: 'hidden'
  trafficLightPosition?: { x: number; y: number }
  // Publishes the traffic-light geometry to CSS as env(titlebar-area-*) so the
  // floating sidebar top bar, collapsed rail, and startup strip clear the
  // buttons in lockstep with native fullscreen transitions. macOS only — on
  // Windows this flag paints OS caption buttons over <WindowControls/>.
  titleBarOverlay?: true
}

// Native macOS traffic-light placement inside the floating sidebar's top bar
// (ADR 0170).
//   • x = 20: the floating sidebar sits 8px from the window edge with a 1px
//     border (inner edge at 9px) and 12px corner radius, so x=20 gives clean
//     clearance inside the card while keeping the ~52px button cluster compact
//     enough to fit inside the collapsed icon rail.
//   • y = 17: macOS traffic lights occupy a 14px-tall band starting at y, and
//     Chromium publishes env(titlebar-area-height) as 2y + 14. Matching
//     --app-chrome-height (48px in renderer/app.css) yields y = (48 - 14) / 2,
//     centering the buttons vertically in both the sidebar top bar and the
//     content header (guarded by windowConfig.test.ts and e2e window-chrome).
export const MAIN_TRAFFIC_LIGHT_POSITION = { x: 20, y: 17 } as const

export function mainWindowChromeConfig(
  platform: NodeJS.Platform = process.platform,
): MainWindowChromeConfig {
  if (platform === 'darwin') {
    return {
      titleBarStyle: 'hidden',
      trafficLightPosition: { ...MAIN_TRAFFIC_LIGHT_POSITION },
      titleBarOverlay: true,
    }
  }
  return { frame: false }
}

// Twin of the secondary-window fields of `WinCreateOpts` in src/shared/ipc.ts.
// Defined locally because main deliberately does NOT import the DOM-side preload
// contract (that file references `File` etc. and isn't compiled under main's
// lib) — same rule as metrics.ts's local SystemStats. Keep the shapes in sync.
export interface SecondaryWinOpts {
  url?: string
  width?: number
  height?: number
  title?: string
  decorations?: boolean
  resizable?: boolean
  minWidth?: number
  minHeight?: number
}

export interface SecondaryWindowConfig {
  width: number
  height: number
  minWidth: number | undefined
  minHeight: number | undefined
  title: string | undefined
  resizable: boolean
  show: boolean
  frame: boolean
  // macOS only: when a frameless popup keeps the native traffic lights (so it
  // stays closable/movable while the renderer suppresses its own caption
  // buttons — see WindowControls). Undefined on Win/Linux (truly frameless).
  titleBarStyle?: 'hidden'
  trafficLightPosition?: { x: number; y: number }
  // Publishes the traffic-light geometry to CSS as env(titlebar-area-*) so the
  // popup's own titlebar insets itself from the real buttons instead of a
  // hardcoded width (perf.css). macOS only — on Windows this flag would have the
  // OS paint native caption buttons over the renderer's own.
  titleBarOverlay?: true
  backgroundColor: string
}

export function secondaryWindowConfig(
  opts?: SecondaryWinOpts,
  platform: NodeJS.Platform = process.platform,
): SecondaryWindowConfig {
  const frameless = opts?.decorations === false
  const isMac = platform === 'darwin'
  return {
    width: opts?.width ?? 480,
    height: opts?.height ?? 320,
    minWidth: opts?.minWidth,
    minHeight: opts?.minHeight,
    title: opts?.title,
    resizable: opts?.resizable ?? true,
    // Show on create: a framed window surfaces reliably, and backgroundColor
    // avoids a white flash.
    show: true,
    // See `titleBarStyle` above for why macOS keeps the frame.
    frame: frameless && !isMac ? false : true,
    ...(frameless && isMac
      ? {
          titleBarStyle: 'hidden' as const,
          trafficLightPosition: { x: 10, y: 10 },
          titleBarOverlay: true as const,
        }
      : {}),
    backgroundColor: '#0a0a0a',
  }
}
