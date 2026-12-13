// The macOS application menu, built explicitly so Electron's default one — which
// ships Cmd+R reload and Alt+Cmd+I DevTools to end users — never goes live.
//
// Owns the OS chrome skeleton (App roles, native Edit text-editing roles, View
// fullscreen role, Window role, forbidden-role invariants) and validates every
// renderer-projected menu item before it reaches `Menu.buildFromTemplate`.
// Windows/Linux install no menu at all — see inputPolicy.ts. Why any of this:
// ADR 0031, ADR 0170.
//
// Pure — `electron` TYPES only, no runtime import — so the shape is testable
// without a BrowserWindow. Installation lives in src/main/index.ts.
import type { MenuItemConstructorOptions } from 'electron'

import { chordModifier, type ChordModifier } from '../shared/chords.js'
import {
  DEFAULT_MENU_LABELS,
  MENU_ACTION_IDS,
  MENU_LABEL_KEYS,
  type MenuActionId,
  type MenuActionProjection,
  type MenuLabelKey,
  type MenuProjection,
  type ProjectedMenuEntry,
  type ProjectedMenus,
  type ProjectedSubmenu,
} from '../shared/menu.js'

/// Roles that must never appear in a shipped menu. Developer affordances live
/// in `hardenWindow`'s `before-input-event` seam instead, gated on `isDev`, so
/// dev and prod share one code path on every platform (ADR 0031).
/// Compared case-insensitively: Electron lowercases `role` on the live
/// MenuItem, while a template spells it camelCase.
export const FORBIDDEN_MENU_ROLES = ['reload', 'forceReload', 'toggleDevTools'] as const

const DEFAULT_UNDO_TYPING_LABEL = 'Undo typing'
const DEFAULT_REDO_TYPING_LABEL = 'Redo typing'

/// Bounds for renderer-authored menu payloads arriving over IPC. Keeps a
/// malformed or hostile projection from building an unbounded menu tree.
const MAX_MENU_ENTRIES = 128
const MAX_LABEL_LENGTH = 200
const MAX_COMMAND_ID_LENGTH = 100
const MAX_KEYS_PER_ITEM = 8
const COMMAND_ID_RE = /^[A-Za-z0-9_.:-]+$/

export interface AppMenuDeps {
  /// The renderer's latest projection, or null before its first sync — the
  /// menu installed at `app.whenReady`, when no window has painted yet.
  projection: MenuProjection | null
  /// Run a core File/App action id in the renderer.
  dispatch: (actionId: MenuActionId) => void
  /// Run a projected command-registry item (Edit, View, Insert, Help, Dev) in
  /// the renderer.
  dispatchCommand?: (commandId: string) => void
  /// macOS shows the app's own name as the first menu's title whatever we pass;
  /// supplied so the template says what will actually appear.
  appName: string
}

export interface SanitizeMenuOptions {
  /// Allow the renderer to project a dev-only Dev submenu. Packaged builds pass
  /// `false` so a renderer cannot surface diagnostic chrome in production.
  allowDevMenu?: boolean
}

export function buildApplicationMenuTemplate(deps: AppMenuDeps): MenuItemConstructorOptions[] {
  const label = (key: MenuLabelKey): string =>
    deps.projection?.labels[key] ?? DEFAULT_MENU_LABELS[key]

  const file = fileSubmenu(deps)
  const insert = projectedSubmenu(deps.projection?.menus?.insert, deps)
  const help = projectedSubmenu(deps.projection?.menus?.help, deps)
  const dev = projectedSubmenu(deps.projection?.menus?.dev, deps)

  return [
    // Hand-built for one reason: `role: 'appMenu'` has no Settings slot. Every
    // other entry stays a role, so About/Services/Hide/Quit keep AppKit's
    // behaviour and placement.
    {
      label: deps.appName,
      submenu: sections([
        [{ role: 'about' }],
        item(deps, 'openSettings'),
        [{ role: 'services' }],
        [{ role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }],
        [{ role: 'quit' }],
      ]),
    },
    // Absent until the renderer reports a surface that can run these — see
    // `fileSubmenu`. No Close Window item: Cmd+W belongs to `closeProject`
    // ("Save and Close"), the app's own action on every platform.
    ...(file.length > 0 ? [{ label: label('menu.file'), submenu: file }] : []),
    editMenuItem(deps),
    viewMenuItem(deps, label),
    ...(insert ? [insert] : []),
    { role: 'windowMenu' },
    ...(help ? [{ role: 'help' as const, label: help.label, submenu: help.submenu }] : []),
    ...(dev ? [dev] : []),
  ]
}

/// File, mirroring the in-app File menu's order and grouping. Settings is the
/// deliberate exception — it moves to the App menu on macOS.
function fileSubmenu(deps: AppMenuDeps): MenuItemConstructorOptions[] {
  return sections([
    item(deps, 'importMedia'),
    [...item(deps, 'save'), ...item(deps, 'saveAs'), ...item(deps, 'closeProject')],
    item(deps, 'export'),
  ])
}

/// Edit: keeps the verbatim `role: 'editMenu'` before the editor projects its
/// command menu (boot and Startup screen). In the editor, projects the full
/// command-registry Edit items followed by the standard native text-editing
/// roles (`undo`, `redo`, `cut`, `copy`, `paste`, `selectAll`) with their
/// default accelerators intact so text inputs keep native undo/redo and
/// clipboard (ADR 0170).
function editMenuItem(deps: AppMenuDeps): MenuItemConstructorOptions {
  const projected = deps.projection?.menus?.edit
  const commandItems = projected ? buildProjectedEntries(projected.entries, deps) : []
  if (!projected || commandItems.length === 0) {
    // LANDMINE: take a role whole or omit it. `accelerator: ''` silently kills
    // the role's native behaviour and `registerAccelerator: false` is ignored on
    // macOS (docs/notes/electron-chromium-behavior.md).
    return { role: 'editMenu' }
  }
  const undoTypingLabel = deps.projection?.menus?.undoTypingLabel ?? DEFAULT_UNDO_TYPING_LABEL
  const redoTypingLabel = deps.projection?.menus?.redoTypingLabel ?? DEFAULT_REDO_TYPING_LABEL
  const nativeTextRoles: MenuItemConstructorOptions[] = [
    // LANDMINE: never attach `accelerator: ''` or `registerAccelerator: false`
    // to these roles — stripping kills the native responder action on macOS.
    { role: 'undo', label: undoTypingLabel },
    { role: 'redo', label: redoTypingLabel },
    { type: 'separator' },
    { role: 'cut' },
    { role: 'copy' },
    { role: 'paste' },
    { role: 'selectAll' },
  ]
  return {
    label: projected.label,
    submenu: sections([commandItems, nativeTextRoles]),
  }
}

/// View: hand-built around `{ role: 'togglefullscreen' }` — never
/// `role: 'viewMenu'`, which re-adds Reload and DevTools (ADR 0031, ADR 0170).
function viewMenuItem(
  deps: AppMenuDeps,
  label: (key: MenuLabelKey) => string,
): MenuItemConstructorOptions {
  const projected = deps.projection?.menus?.view
  const commandItems = projected ? buildProjectedEntries(projected.entries, deps) : []
  return {
    label: projected?.label ?? label('menu.view'),
    submenu: sections([commandItems, [{ role: 'togglefullscreen' }]]),
  }
}

function projectedSubmenu(
  projected: ProjectedSubmenu | undefined,
  deps: AppMenuDeps,
): { label: string; submenu: MenuItemConstructorOptions[] } | null {
  if (!projected) return null
  const submenu = buildProjectedEntries(projected.entries, deps)
  if (submenu.length === 0) return null
  return { label: projected.label, submenu }
}

function buildProjectedEntries(
  entries: readonly ProjectedMenuEntry[],
  deps: AppMenuDeps,
): MenuItemConstructorOptions[] {
  const out: MenuItemConstructorOptions[] = []
  let pendingSeparator = false
  for (const entry of entries) {
    if (entry.kind === 'separator') {
      if (out.length > 0) pendingSeparator = true
      continue
    }
    if (pendingSeparator) {
      out.push({ type: 'separator' })
      pendingSeparator = false
    }
    if (entry.kind === 'heading') {
      out.push({ label: entry.label, enabled: false })
      continue
    }
    const accelerator = toSafeCommandAccelerator(entry.keys[0] ?? '')
    const click = () => deps.dispatchCommand?.(entry.id)
    if (typeof entry.checked === 'boolean') {
      out.push({
        type: 'checkbox',
        label: entry.label,
        checked: entry.checked,
        enabled: entry.enabled,
        ...(accelerator ? { accelerator } : {}),
        click,
      })
    } else {
      out.push({
        label: entry.label,
        enabled: entry.enabled,
        ...(accelerator ? { accelerator } : {}),
        click,
      })
    }
  }
  return out
}

/// One projected action, or nothing when the current renderer surface cannot
/// run it. Returned as a list so callers can splice it into a section without
/// a null check — and so an absent action collapses its separator too.
function item(deps: AppMenuDeps, actionId: MenuActionId): MenuItemConstructorOptions[] {
  const projected: MenuActionProjection | undefined = deps.projection?.actions[actionId]
  if (!projected) return []
  const rawChord = projected.keys[0] ?? ''
  const accelerator = toSafeCommandAccelerator(rawChord)
  return [
    {
      label: projected.label,
      // The accelerator does not make this item the chord's handler: the
      // renderer sees the chord first and its `preventDefault()` suppresses this
      // item, so `click` runs only for a mouse pick or a chord the renderer let
      // through. Measured for custom items as well as roles
      // (docs/notes/electron-chromium-behavior.md) — the whole design rests on
      // it. Omitted rather than empty when the chord has no Electron spelling.
      ...(accelerator ? { accelerator } : {}),
      ...(projected.enabled === false ? { enabled: false } : {}),
      click: () => deps.dispatch(actionId),
    },
  ]
}

/// Join non-empty groups with separators. Groups exist so an omitted action
/// cannot leave a doubled or leading separator behind.
function sections(groups: MenuItemConstructorOptions[][]): MenuItemConstructorOptions[] {
  const present = groups.filter((g) => g.length > 0)
  return present.flatMap((group, i) =>
    i === 0 ? group : [{ type: 'separator' as const }, ...group],
  )
}

/// Each canonical modifier in Electron's spelling. The accepted SPELLINGS live
/// in shared/chords.ts, so a token added there reaches this converter too.
/// `mod` keeps Electron's own platform-dependent token rather than resolving.
const ELECTRON_MODIFIERS: Record<ChordModifier, string> = {
  mod: 'CommandOrControl',
  ctrl: 'Control',
  meta: 'Command',
  shift: 'Shift',
  alt: 'Alt',
}

/// Key names the two notations spell differently. Anything not here is either a
/// single character (passed through, upper-cased) or a function key.
const KEYS: Record<string, string> = {
  Space: 'Space',
  Comma: ',',
  Period: '.',
  Backquote: '`',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  Escape: 'Esc',
  Enter: 'Return',
  Delete: 'Delete',
  Backspace: 'Backspace',
  Tab: 'Tab',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
}

/// True when `chord` (in catalogue notation) matches one of macOS's standard
/// native Edit role shortcuts (`Cmd+Z`, `Cmd+Shift+Z`, `Cmd+X`, `Cmd+C`,
/// `Cmd+V`, `Cmd+A`). Custom menu items must never attach these accelerators so
/// text inputs keep native AppKit editing (ADR 0170).
export function isNativeEditRoleChord(chord: string): boolean {
  const parts = chord.split('+').map((p) => p.trim()).filter(Boolean)
  if (parts.length < 2) return false
  let ctrl = false
  let meta = false
  let shift = false
  let alt = false
  for (const raw of parts.slice(0, -1)) {
    const modifier = chordModifier(raw)
    if (!modifier) return false
    if (modifier === 'mod' || modifier === 'meta') meta = true
    else if (modifier === 'ctrl') ctrl = true
    else if (modifier === 'shift') shift = true
    else if (modifier === 'alt') alt = true
  }
  if (!meta || ctrl || alt) return false
  const key = parts[parts.length - 1]!.toLowerCase()
  if (shift) return key === 'z'
  return key === 'z' || key === 'x' || key === 'c' || key === 'v' || key === 'a'
}

/// Convert a projected command chord into a safe macOS native accelerator:
/// requires a non-Shift modifier (rejecting bare keys and Shift-only keys that
/// would hijack typing) and rejects chords reserved for native Edit roles
/// (ADR 0170).
export function toSafeCommandAccelerator(chord: string): string | null {
  const parts = chord.split('+').map((p) => p.trim()).filter(Boolean)
  if (parts.length < 2) return null
  let hasNonShiftModifier = false
  for (const raw of parts.slice(0, -1)) {
    const modifier = chordModifier(raw)
    if (!modifier) return null
    if (modifier !== 'shift') hasNonShiftModifier = true
  }
  if (!hasNonShiftModifier) return null
  if (isNativeEditRoleChord(chord)) return null
  return toElectronAccelerator(chord)
}

/// Convert one catalogue chord ("Mod+Shift+S") to an Electron accelerator, or
/// null when it cannot be expressed. The two notations are close enough to look
/// interchangeable and are not — hence one converter with tests, rather than
/// string building at each call site.
///
/// Null, never a guess: an accelerator is a CLAIM on a chord in the menu bar,
/// and a wrong one would show the user a shortcut nothing dispatches.
export function toElectronAccelerator(chord: string): string | null {
  const parts = chord.split('+').map((p) => p.trim()).filter(Boolean)
  if (parts.length === 0) return null
  const key = parts[parts.length - 1]!
  const out: string[] = []
  for (const raw of parts.slice(0, -1)) {
    const modifier = chordModifier(raw)
    if (!modifier) return null
    out.push(ELECTRON_MODIFIERS[modifier])
  }
  const resolved = KEYS[key] ?? (key.length === 1 ? key.toUpperCase() : functionKey(key))
  if (!resolved) return null
  out.push(resolved)
  return out.join('+')
}

/// F1–F24, the one open-ended key family Electron accepts verbatim.
function functionKey(key: string): string | null {
  return /^F([1-9]|1\d|2[0-4])$/.test(key) ? key : null
}

function sanitizeLabel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  if (raw.length > MAX_LABEL_LENGTH) return null
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null
  return trimmed
}

function sanitizeCommandId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  if (raw.length === 0 || raw.length > MAX_COMMAND_ID_LENGTH) return null
  if (!COMMAND_ID_RE.test(raw)) return null
  return raw
}

function sanitizeKeys(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const k of raw) {
    if (out.length >= MAX_KEYS_PER_ITEM) break
    if (typeof k === 'string') out.push(k)
  }
  return out
}

function sanitizeSubmenu(raw: unknown): ProjectedSubmenu | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { label, entries } = raw as { label?: unknown; entries?: unknown }
  const cleanLabel = sanitizeLabel(label)
  if (!cleanLabel || !Array.isArray(entries)) return null
  const cleanEntries: ProjectedMenuEntry[] = []
  let pendingSeparator = false
  for (const entry of entries) {
    if (cleanEntries.length >= MAX_MENU_ENTRIES) break
    if (typeof entry !== 'object' || entry === null) continue
    const kind = (entry as { kind?: unknown }).kind
    if (kind === 'separator') {
      if (cleanEntries.length > 0) pendingSeparator = true
      continue
    }
    if (kind === 'heading') {
      const headingLabel = sanitizeLabel((entry as { label?: unknown }).label)
      if (!headingLabel) continue
      if (pendingSeparator) {
        cleanEntries.push({ kind: 'separator' })
        pendingSeparator = false
        if (cleanEntries.length >= MAX_MENU_ENTRIES) break
      }
      cleanEntries.push({ kind: 'heading', label: headingLabel })
      continue
    }
    if (kind === 'command') {
      const e = entry as {
        id?: unknown
        label?: unknown
        keys?: unknown
        enabled?: unknown
        checked?: unknown
      }
      const id = sanitizeCommandId(e.id)
      const itemLabel = sanitizeLabel(e.label)
      if (!id || !itemLabel) continue
      if (pendingSeparator) {
        cleanEntries.push({ kind: 'separator' })
        pendingSeparator = false
        if (cleanEntries.length >= MAX_MENU_ENTRIES) break
      }
      cleanEntries.push({
        kind: 'command',
        id,
        label: itemLabel,
        keys: sanitizeKeys(e.keys),
        enabled: e.enabled !== false,
        ...(typeof e.checked === 'boolean' ? { checked: e.checked } : {}),
      })
    }
  }
  if (cleanEntries.length === 0) return null
  return { label: cleanLabel, entries: cleanEntries }
}

function sanitizeProjectedMenus(
  raw: unknown,
  allowDevMenu: boolean,
): ProjectedMenus | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const src = raw as Record<string, unknown>
  const out: ProjectedMenus = {}
  let hasMenu = false
  for (const key of ['edit', 'view', 'insert', 'help', 'dev'] as const) {
    if (key === 'dev' && !allowDevMenu) continue
    const sub = sanitizeSubmenu(src[key])
    if (sub) {
      out[key] = sub
      hasMenu = true
    }
  }
  if (!hasMenu) return undefined
  const undoTyping = sanitizeLabel(src.undoTypingLabel)
  if (undoTyping) out.undoTypingLabel = undoTyping
  const redoTyping = sanitizeLabel(src.redoTypingLabel)
  if (redoTyping) out.redoTypingLabel = redoTyping
  return out
}

/// Validate a projection arriving over IPC. The payload is renderer-authored,
/// so main treats it as untrusted input: unknown action ids, non-string labels,
/// malformed entries and malformed key lists are dropped, and anything
/// structurally wrong degrades to an empty projection (a bare role menu) rather
/// than throwing inside `Menu.buildFromTemplate`.
export function sanitizeMenuProjection(
  raw: unknown,
  options: SanitizeMenuOptions = {},
): MenuProjection {
  const out: MenuProjection = { actions: {}, labels: {} }
  if (typeof raw !== 'object' || raw === null) return out
  const { actions, labels, menus } = raw as {
    actions?: unknown
    labels?: unknown
    menus?: unknown
  }

  if (typeof actions === 'object' && actions !== null) {
    for (const id of MENU_ACTION_IDS) {
      const entry = (actions as Record<string, unknown>)[id]
      if (typeof entry !== 'object' || entry === null) continue
      const { label, keys, enabled } = entry as {
        label?: unknown
        keys?: unknown
        enabled?: unknown
      }
      const cleanLabel = sanitizeLabel(label)
      if (!cleanLabel) continue
      out.actions[id] = {
        label: cleanLabel,
        keys: sanitizeKeys(keys),
        ...(enabled === false ? { enabled: false } : {}),
      }
    }
  }

  if (typeof labels === 'object' && labels !== null) {
    for (const key of MENU_LABEL_KEYS) {
      const cleanValue = sanitizeLabel((labels as Record<string, unknown>)[key])
      if (cleanValue) out.labels[key] = cleanValue
    }
  }

  const cleanMenus = sanitizeProjectedMenus(menus, options.allowDevMenu ?? true)
  if (cleanMenus) out.menus = cleanMenus

  return out
}
