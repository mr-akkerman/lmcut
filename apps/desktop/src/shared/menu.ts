// Contract for the macOS native application menu: what the renderer pushes to
// main so the system menu bar stays in sync with the command registry, locale
// and effective keybindings (ADR 0031, ADR 0170).
//
// Main owns the app chrome skeleton (App menu roles, native Edit text-editing
// roles, View fullscreen role, Window role, forbidden-role guards, and IPC
// sanitization); the renderer projects labels, live enabled/checked states, and
// native-safe effective bindings from the command registry and i18next.
//
// Types + plain data only: main, preload and the renderer all import this, so
// it must stay free of DOM and Electron types.

/// Core File/App action ids projected directly by every surface (Startup and
/// editor). A subset of the renderer's `ActionId` union, named here so main can
/// place File and Settings without importing renderer code (the renderer asserts
/// the subset relation at compile time — see src/renderer/menu/nativeMenu.ts).
export const MENU_ACTION_IDS = [
  'importMedia',
  'save',
  'saveAs',
  'closeProject',
  'export',
  'openSettings',
] as const

export type MenuActionId = (typeof MENU_ACTION_IDS)[number]

/// i18n keys for the submenu titles main builds by hand.
export const MENU_LABEL_KEYS = ['menu.file', 'menu.view'] as const

export type MenuLabelKey = (typeof MENU_LABEL_KEYS)[number]

/// Fallback titles for the menu installed at `app.whenReady`, before the
/// renderer has painted anything to sync from. English on purpose: it sits
/// beside Electron's English role labels, and it is replaced by the localised
/// projection once the renderer mounts.
export const DEFAULT_MENU_LABELS: Record<MenuLabelKey, string> = {
  'menu.file': 'File',
  'menu.view': 'View',
}

export interface MenuActionProjection {
  /// Resolved, localised label — `t(ACTION_DEFS[id].labelKey)`.
  label: string
  /// The action's eligible EFFECTIVE bindings in catalogue notation
  /// ("Mod+Shift+S"), so a rebind shows through instead of a stale default.
  /// Only the first is rendered; `[]` means unbound or ineligible for a native
  /// Electron accelerator (ADR 0170). Converted to Electron's notation in main
  /// (`toElectronAccelerator`), never here — main treats the payload as
  /// untrusted input.
  keys: string[]
  /// Live enabled state; omitted when enabled (default true).
  enabled?: boolean
}

/// One declarative entry inside a command-registry submenu projected from the
/// renderer (Edit, View, Insert, Help, and dev-only Dev). Never carries an
/// Electron `role`: main owns every role item so the renderer cannot inject
/// forbidden roles such as Reload or DevTools.
export type ProjectedMenuEntry =
  | { kind: 'separator' }
  | { kind: 'heading'; label: string }
  | {
      kind: 'command'
      /// Command id returned to the renderer on `menu:action` (`{ commandId }`).
      id: string
      label: string
      /// Eligible effective bindings in catalogue notation, or `[]` when
      /// unbound or disallowed as a native accelerator (ADR 0170).
      keys: string[]
      enabled: boolean
      /// Present only for checkable toggle/radio commands.
      checked?: boolean
    }

export interface ProjectedSubmenu {
  /// Resolved, localised submenu title.
  label: string
  entries: ProjectedMenuEntry[]
}

/// Full command-registry submenus projected by the editor surface on macOS
/// (ADR 0170). Omitted on surfaces without editor menus (boot, Startup screen).
export interface ProjectedMenus {
  edit?: ProjectedSubmenu
  view?: ProjectedSubmenu
  insert?: ProjectedSubmenu
  help?: ProjectedSubmenu
  dev?: ProjectedSubmenu
  /// Localised labels for the native text-editing Undo/Redo roles kept in Edit
  /// alongside project-level Undo/Redo.
  undoTypingLabel?: string
  redoTypingLabel?: string
}

/// What the renderer currently exposes to the macOS system menu bar. Absent
/// core action ids are omitted (Startup offers Settings with no File menu);
/// editor command menus arrive in `menus` with live enabled/checked state.
export interface MenuProjection {
  actions: Partial<Record<MenuActionId, MenuActionProjection>>
  labels: Partial<Record<MenuLabelKey, string>>
  menus?: ProjectedMenus
}
