// Editing's left drawer (ADR 0169): the rarer panels as tabs, and where a
// request to show a panel lands in each mode of the shell. Pure;
// `EditingDrawer.tsx` draws the drawer and `revealPanel.ts` acts on a
// destination.
import type { ShellDocument, ShellMode } from '../../shared/shell'
import type { PanelKind } from './panelKinds'
import { EDITING_ZONES } from './editingLayoutModel'
import type { ScreeningTab } from './shellStore'

/** The drawer's tabs in display order. Transitions follows Media so that on
 *  a first run, open on Media, it is the next tab in sight (#16). */
export const DRAWER_TABS = [
  'media',
  'transitions',
  'filters',
  'caption',
  'marker',
  'role-mixer',
  'shots',
  'playhead',
  'history',
] as const satisfies readonly PanelKind[]

export type DrawerTab = (typeof DRAWER_TABS)[number]

/** The tab a first run shows, and what an absent or unknown `drawer_tab`
 *  reads as. */
export const DEFAULT_DRAWER_TAB: DrawerTab = 'media'

/** The drawer's zone id in shell.json's `zones`: its width and whether it is
 *  collapsed. Absent `collapsed` is open, so a first run shows the drawer. */
export const DRAWER_ZONE = EDITING_ZONES.drawer

export function isDrawerTab(value: unknown): value is DrawerTab {
  return typeof value === 'string' && (DRAWER_TABS as readonly string[]).includes(value)
}

/** The tab a document shows. A tab a later build added reads as the default
 *  here and stays in the file until the user picks another. */
export function drawerTabOf(doc: ShellDocument): DrawerTab {
  return isDrawerTab(doc.drawer_tab) ? doc.drawer_tab : DEFAULT_DRAWER_TAB
}

export function drawerOpenOf(doc: ShellDocument): boolean {
  return doc.zones[DRAWER_ZONE]?.collapsed !== true
}

/** Where a request to show a panel of `kind` lands. */
export type PanelDestination =
  | { to: 'drawer'; tab: DrawerTab }
  /** The inspector, shown while a clip is selected. */
  | { to: 'inspector' }
  /** A zone of Editing, by its focus region. */
  | { to: 'zone'; region: 'preview' | 'timeline' }
  /** Screening, on one of its column's tabs. */
  | { to: 'screening'; tab: ScreeningTab }
  /** No home in this mode. */
  | { to: 'nowhere' }

/** The one routing table for "show panel X" (ADR 0169 § Where today's pieces
 *  go). Editing hosts the rarer panels in the drawer and the clip's
 *  properties in its inspector; the Agent panel's home is Screening's
 *  Activity tab, and a user asking for it is the user switching modes, as the
 *  agent pill's press is. Screening hosts the agent's activity and the
 *  checkpoint list (Versions); everything else is Editing's, and a request
 *  there leaves the user's view alone. */
export function panelDestination(kind: PanelKind, mode: ShellMode): PanelDestination {
  if (mode === 'screening') {
    if (kind === 'agent') return { to: 'screening', tab: 'activity' }
    if (kind === 'history') return { to: 'screening', tab: 'versions' }
    return { to: 'nowhere' }
  }
  if (isDrawerTab(kind)) return { to: 'drawer', tab: kind }
  switch (kind) {
    case 'attribute':
      return { to: 'inspector' }
    case 'preview':
    case 'timeline':
      return { to: 'zone', region: kind }
    case 'agent':
      return { to: 'screening', tab: 'activity' }
  }
}
