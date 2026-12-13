// The shell's mode (ADR 0169, ADR 0170): Screening or Editing, app-level UI
// state with one owner — this store — persisted in `<userData>/shell.json` by
// main. Only the user switches it: the sidebar, the shortcut, the palette and
// an `lmcut://` link the user opens (`pointerLinks/showPointerPlace.ts`) call
// `setShellMode`; nothing an agent does reaches it.
import { create } from 'zustand'
import { shellGet, shellSet } from '../ipc'
import { transportPause } from '../state/playbackStore'
import {
  isSidebarCollapsed,
  SHELL_SIDEBAR_ZONE,
  shellDocumentDefaults,
  type ShellDocument,
  type ShellMode,
  type ShellZoneGeometry,
} from '../../shared/shell'
import { DRAWER_ZONE, drawerOpenOf, drawerTabOf, type DrawerTab } from './drawerModel'
import { EDITING_ZONES } from './editingLayoutModel'
import type { InspectorTab } from '../properties/inspectorTabs'

/** The floating sidebar's zone id in shell.json's `zones` (ADR 0170):
 *  only `collapsed` is stored; absent reads as expanded. */
export const SIDEBAR_ZONE = SHELL_SIDEBAR_ZONE

/** Screening's right panel zone id in shell.json's `zones` (ADR 0170):
 *  only `collapsed` is stored; absent reads as expanded. */
export const SCREENING_RIGHT_PANEL_ZONE = 'screening.column'

/** Editing's right panel (clip inspector) zone id in shell.json's `zones`
 *  (ADR 0169, ADR 0170): shares `editing.inspector` with its splitter width so
 *  collapsing preserves the user's dragged size. */
export const EDITING_RIGHT_PANEL_ZONE = EDITING_ZONES.inspector

export type RightPanelZone =
  | typeof SCREENING_RIGHT_PANEL_ZONE
  | typeof EDITING_RIGHT_PANEL_ZONE

/** Screening's right-column tabs, in display order. */
export const SCREENING_TABS = ['briefs', 'versions', 'activity'] as const
export type ScreeningTab = (typeof SCREENING_TABS)[number]
/** The element id of Screening's right-column tab panel. */
export const SCREENING_TABPANEL_ID = 'screening-tabpanel'

interface ShellState {
  doc: ShellDocument
  /** False until shell.json has been read; App renders no mode before it, so
   *  a restored Screening never mounts the editor first. */
  loaded: boolean
  /** Runtime-only: which right-column tab Screening shows. */
  screeningTab: ScreeningTab
  /** Runtime-only: preferred pill tab in Editing's clip inspector. */
  inspectorTab: InspectorTab
}

export const useShell = create<ShellState>(() => ({
  doc: shellDocumentDefaults(),
  loaded: false,
  screeningTab: 'activity',
  inspectorTab: 'frame',
}))

let loading: Promise<void> | null = null

/** Read shell.json once per app run; later calls share the first read. A read
 *  that fails leaves the defaults and still marks the store loaded. */
export function loadShell(): Promise<void> {
  loading ??= shellGet()
    .then(doc => useShell.setState({ doc, loaded: true }))
    .catch(e => {
      console.warn('[shell] read failed:', e)
      useShell.setState({ loaded: true })
    })
  return loading
}

/** Switch the mode and persist it. Pauses playback and keeps the playhead:
 *  the outgoing mode's player unmounts (ADR 0169 § One player surface). */
export function setShellMode(mode: ShellMode): void {
  const { doc } = useShell.getState()
  if (doc.mode === mode) return
  transportPause()
  persist({ ...doc, mode })
}

export function toggleShellMode(): void {
  setShellMode(useShell.getState().doc.mode === 'screening' ? 'editing' : 'screening')
}

/** Write the whole document; `shellSet` normalizes it in main. */
function persist(next: ShellDocument): void {
  useShell.setState({ doc: next })
  void shellSet(next).catch(e => console.warn('[shell] write failed:', e))
}

/** View ▸ Reset layout: every zone's size and collapsed flag and the drawer's
 *  tab back to the layout's defaults. The mode stays: the user is looking at
 *  it. */
export function resetShellLayout(): void {
  const { doc } = useShell.getState()
  if (Object.keys(doc.zones).length === 0 && doc.drawer_tab === null) return
  persist({ ...doc, zones: {}, drawer_tab: null })
}

/** Persist one zone's geometry over what the zone already holds: a field
 *  `zone` leaves out is kept, so a size write keeps the zone's `collapsed`.
 *  Called once per finished gesture (a splitter release, a key step), never
 *  per pointer move: every call is a file write. */
export function setShellZone(id: string, zone: ShellZoneGeometry): void {
  const { doc } = useShell.getState()
  const held = doc.zones[id]
  const next: ShellZoneGeometry = { ...held, ...zone }
  if (held?.size === next.size && held?.collapsed === next.collapsed) return
  persist({ ...doc, zones: { ...doc.zones, [id]: next } })
}

export function useShellZone(id: string): ShellZoneGeometry | undefined {
  return useShell(s => s.doc.zones[id])
}

/** Show or hide Editing's drawer and pick its tab, in one write. A field left
 *  out keeps what the document holds. */
export function setDrawer(change: { tab?: DrawerTab; open?: boolean }): void {
  const { doc } = useShell.getState()
  const tab = change.tab ?? drawerTabOf(doc)
  const open = change.open ?? drawerOpenOf(doc)
  if (tab === drawerTabOf(doc) && open === drawerOpenOf(doc)) return
  // The tab is written only when asked for, so a tab a later build added
  // stays in the file through a collapse or an expand (`drawerTabOf`).
  const next: ShellDocument = change.tab === undefined ? { ...doc } : { ...doc, drawer_tab: tab }
  if (open !== drawerOpenOf(doc)) {
    next.zones = { ...doc.zones, [DRAWER_ZONE]: { ...doc.zones[DRAWER_ZONE], collapsed: !open } }
  }
  persist(next)
}

/** Switch to Editing if needed and open the drawer on `tab` in one write.
 *  Pauses playback when leaving Screening (ADR 0169 § One player surface). */
export function openDrawerInEditing(tab: DrawerTab): void {
  const { doc } = useShell.getState()
  const modeChanged = doc.mode !== 'editing'
  const tabChanged = drawerTabOf(doc) !== tab
  const openChanged = !drawerOpenOf(doc)
  if (!modeChanged && !tabChanged && !openChanged) return
  if (modeChanged) transportPause()
  const next: ShellDocument = {
    ...doc,
    mode: 'editing',
    drawer_tab: tab,
    ...(openChanged
      ? { zones: { ...doc.zones, [DRAWER_ZONE]: { ...doc.zones[DRAWER_ZONE], collapsed: false } } }
      : {}),
  }
  persist(next)
}

export function useDrawer(): { tab: DrawerTab; open: boolean } {
  const tab = useShell(s => drawerTabOf(s.doc))
  const open = useShell(s => drawerOpenOf(s.doc))
  return { tab, open }
}

export function setScreeningTab(tab: ScreeningTab): void {
  useShell.setState({ screeningTab: tab })
}

export function setInspectorTab(tab: InspectorTab): void {
  useShell.setState({ inspectorTab: tab })
}

export function useShellMode(): ShellMode {
  return useShell(s => s.doc.mode)
}

export function sidebarCollapsedOf(doc: ShellDocument): boolean {
  return isSidebarCollapsed(doc)
}

/** Seed the floating sidebar's collapsed state before the first paint from
 *  main's launch argv so the splash sidebar never jumps mid-intro. Ignored
 *  once `loadShell()` has hydrated the authoritative `shell.json`, and never
 *  writes back to disk. */
export function seedSidebarCollapsed(collapsed: boolean): void {
  const state = useShell.getState()
  if (state.loaded || sidebarCollapsedOf(state.doc) === collapsed) return
  useShell.setState({
    doc: {
      ...state.doc,
      zones: {
        ...state.doc.zones,
        [SIDEBAR_ZONE]: { ...state.doc.zones[SIDEBAR_ZONE], collapsed },
      },
    },
  })
}

/** Collapse or expand the floating sidebar and persist in shell.json. */
export function setSidebarCollapsed(collapsed: boolean): void {
  const { doc } = useShell.getState()
  if (sidebarCollapsedOf(doc) === collapsed) return
  persist({
    ...doc,
    zones: { ...doc.zones, [SIDEBAR_ZONE]: { ...doc.zones[SIDEBAR_ZONE], collapsed } },
  })
}

export function toggleSidebarCollapsed(): void {
  setSidebarCollapsed(!sidebarCollapsedOf(useShell.getState().doc))
}

export function useSidebarCollapsed(): boolean {
  return useShell(s => sidebarCollapsedOf(s.doc))
}

export function rightPanelCollapsedOf(doc: ShellDocument, zone: RightPanelZone): boolean {
  return doc.zones[zone]?.collapsed === true
}

/** Collapse or expand a mode's right panel and persist in shell.json,
 *  preserving any stored splitter width on the same zone. */
export function setRightPanelCollapsed(zone: RightPanelZone, collapsed: boolean): void {
  const { doc } = useShell.getState()
  if (rightPanelCollapsedOf(doc, zone) === collapsed) return
  persist({
    ...doc,
    zones: { ...doc.zones, [zone]: { ...doc.zones[zone], collapsed } },
  })
}

export function toggleRightPanelCollapsed(zone: RightPanelZone): void {
  setRightPanelCollapsed(zone, !rightPanelCollapsedOf(useShell.getState().doc, zone))
}

export function useRightPanelCollapsed(zone: RightPanelZone): boolean {
  return useShell(s => rightPanelCollapsedOf(s.doc, zone))
}

/** Switch to Screening if needed, select `tab`, and expand Screening's right
 *  panel if it was collapsed, in a single shell.json write. Pauses playback
 *  when leaving Editing (ADR 0169 § One player surface). */
export function openScreeningPanel(tab: ScreeningTab): void {
  const { doc } = useShell.getState()
  const modeChanged = doc.mode !== 'screening'
  const wasCollapsed = rightPanelCollapsedOf(doc, SCREENING_RIGHT_PANEL_ZONE)
  if (modeChanged) transportPause()
  if (!modeChanged && !wasCollapsed) {
    setScreeningTab(tab)
    return
  }
  const next: ShellDocument = {
    ...doc,
    mode: 'screening',
    ...(wasCollapsed
      ? {
          zones: {
            ...doc.zones,
            [SCREENING_RIGHT_PANEL_ZONE]: {
              ...doc.zones[SCREENING_RIGHT_PANEL_ZONE],
              collapsed: false,
            },
          },
        }
      : {}),
  }
  useShell.setState({ doc: next, screeningTab: tab })
  void shellSet(next).catch(e => console.warn('[shell] write failed:', e))
}

/** Test seam: forget the one-per-run read. */
export function resetShellForTests(): void {
  loading = null
  useShell.setState({
    doc: shellDocumentDefaults(),
    loaded: false,
    screeningTab: 'activity',
    inspectorTab: 'frame',
  })
}
