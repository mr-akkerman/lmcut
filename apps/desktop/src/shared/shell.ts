// The shell document at `<userData>/shell.json`: the last mode and the zone
// geometry of the two fixed layouts (ADR 0169 § Persistence). Shared by main
// (the store, src/main/shell.ts) and the renderer (renderer/shell/shellStore.ts).
//
// App-level UI state: one value across every project, never in project.json,
// its undo or MCP. It holds no composition id; a project's timeline intent
// stays in that project's view.json (ADR 0053).

export const SHELL_MODES = ['screening', 'editing'] as const
export type ShellMode = (typeof SHELL_MODES)[number]

/** Bump when a field changes meaning. A file with a NEWER version reads as
 *  defaults and is never overwritten, so a newer build keeps its geometry
 *  after an older one ran. */
export const SHELL_DOCUMENT_VERSION = 1

/** Floating sidebar zone id in `shell.json`'s `zones` (ADR 0170): only
 *  `collapsed` is stored; absent reads as expanded. Shared so main can seed
 *  the splash's first frame via argv without duplicating the key. */
export const SHELL_SIDEBAR_ZONE = 'shell.sidebar'

/** One zone's geometry along its splitter. Both fields are optional: an
 *  absent one is the layout's own default. */
export interface ShellZoneGeometry {
  /** Size in baseline UI px along the zone's splitter axis. */
  size?: number
  collapsed?: boolean
}

export interface ShellDocument {
  version: typeof SHELL_DOCUMENT_VERSION
  mode: ShellMode
  /** Zone id → geometry. Unknown ids are kept, so a zone a later build adds
   *  survives a run of this one. */
  zones: Record<string, ShellZoneGeometry>
  /** Editing's left drawer tab, or null for the layout's default. */
  drawer_tab: string | null
}

/** The mode shown while `shell.json` names no valid one: a first launch, or
 *  a file that is unreadable or from a newer build. Editing, because a new
 *  project has nothing to screen until media is imported and cut; every later
 *  launch opens in the mode last used (ADR 0169 § Persistence). */
export const FIRST_OPEN_MODE: ShellMode = 'editing'

export function shellDocumentDefaults(): ShellDocument {
  return { version: SHELL_DOCUMENT_VERSION, mode: FIRST_OPEN_MODE, zones: {}, drawer_tab: null }
}

export function isSidebarCollapsed(doc: ShellDocument): boolean {
  return doc.zones[SHELL_SIDEBAR_ZONE]?.collapsed === true
}

/** Main appends the persisted sidebar collapsed state to the main window's
 *  renderer argv so the splash's first painted frame matches the floating
 *  sidebar width; `loadShell()` stays the authority after hydration and reload. */
const SIDEBAR_COLLAPSED_SWITCH = '--lmcut-sidebar-collapsed='

export const sidebarCollapsedArgument = (collapsed: boolean): string =>
  `${SIDEBAR_COLLAPSED_SWITCH}${collapsed ? '1' : '0'}`

export function readSidebarCollapsedArgument(argv: readonly string[]): boolean | null {
  const value = argv
    .find(arg => arg.startsWith(SIDEBAR_COLLAPSED_SWITCH))
    ?.slice(SIDEBAR_COLLAPSED_SWITCH.length)
  if (value === '1') return true
  if (value === '0') return false
  return null
}

/** E2E launches pass `LMCUT_SUPPRESS_TOUR=1`; main hands it to the main
 *  window as this switch, so the first-run tour (ADR 0179) stays shut for
 *  that run without writing to the app settings. */
const SUPPRESS_TOUR_SWITCH = '--lmcut-suppress-tour'

export const suppressTourArgument = (suppress: boolean): string[] => suppress ? [SUPPRESS_TOUR_SWITCH] : []

export const readSuppressTourArgument = (argv: readonly string[]): boolean => argv.includes(SUPPRESS_TOUR_SWITCH)

export function isShellMode(value: unknown): value is ShellMode {
  return typeof value === 'string' && (SHELL_MODES as readonly string[]).includes(value)
}

/** Bounds on what a document may hold. The renderer writes it over IPC and
 *  the file is user-editable, so neither can grow it without limit. A zone
 *  id or drawer tab is a short code-owned name; no layout has more zones. */
export const SHELL_LIMITS = {
  zones: 64,
  idChars: 64,
  /** Baseline UI px; far past any screen, short of float trouble. */
  zoneSize: 100_000,
} as const

/** Ids that would reach the prototype of the zones record when assigned. */
const RESERVED_IDS = new Set(['__proto__', 'constructor', 'prototype'])

function isShellId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= SHELL_LIMITS.idChars && !RESERVED_IDS.has(value)
}

function normalizeZone(raw: unknown): ShellZoneGeometry | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { size, collapsed } = raw as Record<string, unknown>
  const zone: ShellZoneGeometry = {}
  if (typeof size === 'number' && Number.isFinite(size) && size > 0 && size <= SHELL_LIMITS.zoneSize) zone.size = size
  if (typeof collapsed === 'boolean') zone.collapsed = collapsed
  return Object.keys(zone).length > 0 ? zone : null
}

/** The version a parsed file declares, or null when it declares none. */
export function shellDocumentVersion(raw: unknown): number | null {
  if (typeof raw !== 'object' || raw === null) return null
  const version = (raw as Record<string, unknown>).version
  return typeof version === 'number' && Number.isFinite(version) ? version : null
}

/** A parsed file as a document: field by field, an invalid field reads as its
 *  default; a newer version reads as defaults whole. A field this build does
 *  not know is dropped, `editing_layout` among them. */
export function normalizeShellDocument(raw: unknown): ShellDocument {
  const defaults = shellDocumentDefaults()
  if (typeof raw !== 'object' || raw === null) return defaults
  const version = shellDocumentVersion(raw)
  if (version !== null && version > SHELL_DOCUMENT_VERSION) return defaults
  const record = raw as Record<string, unknown>
  const zones: Record<string, ShellZoneGeometry> = {}
  if (typeof record.zones === 'object' && record.zones !== null && !Array.isArray(record.zones)) {
    for (const [id, value] of Object.entries(record.zones)) {
      if (Object.keys(zones).length >= SHELL_LIMITS.zones) break
      if (!isShellId(id)) continue
      const zone = normalizeZone(value)
      if (zone) zones[id] = zone
    }
  }
  return {
    version: SHELL_DOCUMENT_VERSION,
    mode: isShellMode(record.mode) ? record.mode : defaults.mode,
    zones,
    drawer_tab: isShellId(record.drawer_tab) ? record.drawer_tab : null,
  }
}
