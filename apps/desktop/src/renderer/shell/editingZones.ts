// Keyboard over the shell's focus regions and Editing's workspace zones
// (ADR 0041, ADR 0169 § Keyboard focus, ADR 0170): Ctrl+Shift+. and
// Ctrl+Shift+, cycle every visible focus region in DOM order (the floating
// sidebar first, then Editing's visible zones), while the maximise key
// (Backquote) targets Editing's workspace zones inside `.editing-shell` only —
// never the sidebar — until it is pressed again or Esc restores it. Maximise
// is session state: it is not written to shell.json and a mode switch drops it.
import { create } from 'zustand'
import { FOCUS_REGION_ATTR, regionNameOf } from '../focus/focusRegion'

const FOCUS_REGION_SELECTOR = `[${FOCUS_REGION_ATTR}]`
const EDITING_ZONE_SELECTOR = `.editing-shell [${FOCUS_REGION_ATTR}]`
const HIDDEN_REGION_ANCESTOR = '[data-zone-hidden], [hidden], [inert]'

/** Every visible focus region on screen in DOM order (sidebar + Editing's
 *  visible zones): a region hidden behind a maximised zone is skipped. */
function focusRegions(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(FOCUS_REGION_SELECTOR))
    .filter(region => region.closest(HIDDEN_REGION_ANCESTOR) === null)
}

/** Editing's visible workspace zones inside `.editing-shell`: what Backquote
 *  can maximise (ADR 0170 keeps the floating sidebar out of maximise). */
function editingZones(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(EDITING_ZONE_SELECTOR))
    .filter(zone => zone.closest(HIDDEN_REGION_ANCESTOR) === null)
}

/** Move the keyboard to the focus region after (1) or before (-1) the one
 *  holding it; from outside every region, to the first (1) or the last (-1). */
export function focusAdjacentZone(direction: 1 | -1): void {
  const all = focusRegions()
  if (all.length === 0) return
  const at = all.findIndex(region => region.contains(document.activeElement))
  const next = at === -1
    ? (direction === 1 ? all[0] : all[all.length - 1])
    : all[(at + direction + all.length) % all.length]
  next?.focus({ preventScroll: true })
}

interface MaximizeState {
  /** The focus region filling Editing, or null. */
  region: string | null
}

export const useMaximizedZone = create<MaximizeState>(() => ({ region: null }))

/** Fill Editing with the workspace zone under the pointer, else the Editing
 *  zone holding the keyboard, or restore when one already fills it. Nothing
 *  happens when neither sits inside an Editing workspace zone (including when
 *  focus or pointer is in the floating sidebar). */
export function toggleMaximizeZone(): void {
  if (useMaximizedZone.getState().region !== null) {
    restoreMaximizedZone()
    return
  }
  const hovered = editingZones().filter(zone => zone.matches(':hover')).pop()
  const active = document.activeElement
  const source = hovered ?? (active instanceof Element && active.closest('.editing-shell') ? active : null)
  const region = source ? regionNameOf(source) : null
  if (region !== null) useMaximizedZone.setState({ region })
}

export function restoreMaximizedZone(): void {
  if (useMaximizedZone.getState().region !== null) useMaximizedZone.setState({ region: null })
}
