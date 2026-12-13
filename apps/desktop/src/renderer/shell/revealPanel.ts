// "Show panel X", whichever mode is on screen: every command, menu item and
// navigation that opens a panel goes through `revealPanel`, and
// `panelDestination` (drawerModel.ts) decides where it lands.
import { FOCUS_REGION_ATTR } from '../focus/focusRegion'
import type { PanelKind } from './panelKinds'
import { panelDestination } from './drawerModel'
import {
  EDITING_RIGHT_PANEL_ZONE,
  openScreeningPanel,
  setDrawer,
  setRightPanelCollapsed,
  useShell,
} from './shellStore'

/** Show the panel of `kind`. Never moves keyboard focus into a drawer tab or
 *  the inspector: the request may come from a field or a running command. */
export function revealPanel(kind: PanelKind): void {
  const destination = panelDestination(kind, useShell.getState().doc.mode)
  switch (destination.to) {
    case 'drawer':
      setDrawer({ tab: destination.tab, open: true })
      return
    case 'zone':
      document
        .querySelector<HTMLElement>(`.editing-shell [${FOCUS_REGION_ATTR}="${destination.region}"]`)
        ?.focus({ preventScroll: true })
      return
    case 'screening':
      openScreeningPanel(destination.tab)
      return
    // The inspector shows itself with the selection; expand it if collapsed.
    case 'inspector':
      setRightPanelCollapsed(EDITING_RIGHT_PANEL_ZONE, false)
      return
    case 'nowhere':
      return
  }
}
