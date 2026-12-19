// The panel kinds: what a menu entry, a shortcut scope, a focus region and a
// "show panel X" request name a panel by. Each kind has one home per shell
// mode (`drawerModel.ts` routes a request to it, ADR 0169); the kinds that are
// Editing's zones are also its focus regions (ADR 0041).
export const PANEL_KINDS = [
  "media",
  "transitions",
  "filters",
  "preview",
  "timeline",
  "attribute",
  "caption",
  "marker",
  "role-mixer",
  "playhead",
  "agent",
  "history",
  "shots",
] as const;

export type PanelKind = (typeof PANEL_KINDS)[number];

/** The i18n key of a kind's title. */
export function panelTitleKey(kind: PanelKind): `panels.${PanelKind}` {
  return `panels.${kind}`;
}

export function isPanelKind(value: unknown): value is PanelKind {
  return (
    typeof value === "string" &&
    (PANEL_KINDS as readonly string[]).includes(value)
  );
}
