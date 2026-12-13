// Which focus region owns the keyboard. DERIVED from DOM focus by
// `useFocusRegions` — feature code reads it and never writes it.
//
// The value is the region of the last `focusin`, and it deliberately does NOT
// reset on `focusout`: a control that blurs to `<body>` (a menu closing, an
// element unmounting, alt-tab away and back) leaves the last-touched panel in
// charge, which is what every NLE's panel highlight shows. `null` is reserved
// for focus genuinely leaving every panel — app chrome, a tab, a dialog,
// the startup screen — because that is the case the scope gate must catch.
//
// React subscribers must use the ATOMIC selector hook below — never select a
// composite object.

import { create } from "zustand";
import { isPanelKind, type PanelKind } from "../shell/panelKinds";
import { SIDEBAR_FOCUS_REGION } from "./focusRegion";

/// Every recognised focus-region kind: Editing's content panels (`PanelKind`)
/// plus the floating sidebar (ADR 0041, ADR 0170).
export type FocusRegion = PanelKind | typeof SIDEBAR_FOCUS_REGION;

export function isFocusRegion(value: unknown): value is FocusRegion {
  return value === SIDEBAR_FOCUS_REGION || isPanelKind(value);
}

interface State {
  region: FocusRegion | null;
}

export const useFocusRegionStore = create<State>(() => ({ region: null }));

export function setActiveRegion(region: FocusRegion | null): void {
  if (useFocusRegionStore.getState().region !== region) {
    useFocusRegionStore.setState({ region });
  }
}

/// Imperative read for event-time callers — the shortcut dispatcher's scope
/// gate runs inside a `keydown` listener and must not subscribe.
export function activeRegion(): FocusRegion | null {
  return useFocusRegionStore.getState().region;
}

export const useActiveRegion = (): FocusRegion | null =>
  useFocusRegionStore((s) => s.region);
