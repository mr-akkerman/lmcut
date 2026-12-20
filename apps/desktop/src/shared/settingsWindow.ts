// The Settings window (ADR 0178): its window label, and the events the editor
// and the window exchange through main's cross-window broadcast.

/** The `win:create` label of the one Settings window. */
export const SETTINGS_WINDOW_LABEL = 'settings'

/** The renderer route's query key: `?settings=<section>`. */
export const SETTINGS_WINDOW_QUERY = 'settings'

export const SETTINGS_WINDOW_EVENTS = {
  /** Editor → window: show this section (the window is already open). */
  show: 'settings:show',
  /** Editor → window: the editor's state the window shows. */
  context: 'settings:context',
  /** Window → editor: publish `context` now. */
  contextRequest: 'settings:context-request',
  /** Window → editor: the keybindings the window just saved. */
  keybindingsChanged: 'keybindings:changed',
} as const

/** The root composition as the Project section shows and edits it. */
export interface SettingsComposition {
  id: string
  durationUs: number
  durationPinned: boolean
  layersMaxEndUs: number
  fpsNum: number
  fpsDen: number
  width: number
  height: number
  fpsLocked: boolean
}

/** A preview decode device as the Performance section lists it (the
 *  renderer's `PreviewDecodeDevice`). */
export interface SettingsDecodeDevice {
  kind: 'hardware' | 'software' | 'browser'
  backend: string
  device: string | null
}

/** What the editor publishes for the window. `projectOpen` false hides the
 *  Project section; `composition` is null while an open project's summary
 *  still loads. */
export interface SettingsContext {
  projectOpen: boolean
  composition: SettingsComposition | null
  screening: boolean
  decodeDevices: readonly SettingsDecodeDevice[]
}
