// The geometry of Editing's fixed layout (ADR 0169): which zones have a
// splitter, their defaults and floors in baseline UI px, and how a stored size
// is fitted to the room the window has now. Pure; `EditingMode.tsx` draws.
//
// Sizes are stored in shell.json in baseline px (`ShellZoneGeometry.size`), so
// a layout-theme change rescales them instead of leaving them at the old
// theme's pixel count.

/** Zone ids in shell.json's `zones` record. Prefixed with the mode, so
 *  Screening's zones cannot collide with these. */
export const EDITING_ZONES = {
  /** The inspector's width, along the splitter between it and the preview. */
  inspector: "editing.inspector",
  /** The timeline's height, along the splitter between it and the top row. */
  timeline: "editing.timeline",
  /** The left drawer's width, along the splitter between it and the preview;
   *  its `collapsed` is the drawer's open state (`drawerModel.ts`). */
  drawer: "editing.drawer",
} as const;

export interface ZoneBounds {
  /** The size a zone takes before the user drags it. */
  defaultSize: number;
  /** The zone's own floor. */
  min: number;
  /** The floor of the zone on the other side of the splitter, which the
   *  zone may not squeeze below. */
  otherMin: number;
}

/** Floors follow what the zone's content needs to stay usable: the inspector
 *  its field column, the preview a picture with its transport, the timeline
 *  the ruler, the fixed rows and one track. */
export const EDITING_ZONE_BOUNDS: Readonly<Record<keyof typeof EDITING_ZONES, ZoneBounds>> = {
  inspector: { defaultSize: 320, min: 240, otherMin: 320 },
  timeline: { defaultSize: 300, min: 180, otherMin: 180 },
  // The drawer's floor holds a media tile row and a mixer card whose Role
  // name stays whole where the card list's scrollbar takes width (Windows,
  // most Linux); its other side is the preview, with the inspector's room
  // already taken out.
  drawer: { defaultSize: 280, min: 240, otherMin: 320 },
};

/** A splitter's thickness, in baseline px (`.editing-splitter`). */
export const SPLITTER_THICKNESS = 6;

/** One arrow-key press on a splitter, in baseline px. */
export const SPLITTER_KEY_STEP = 16;

/** The size the zone shows: the stored one (or the default), held between the
 *  zone's floor and what the room leaves after the other zone's floor. When
 *  the room cannot hold both floors the zone keeps its own; the other side
 *  gives. `room` and the result are in the same unit as the bounds. */
export function fitZoneSize(stored: number | undefined, bounds: ZoneBounds, room: number): number {
  const wanted = stored ?? bounds.defaultSize;
  const max = Math.max(bounds.min, room - bounds.otherMin);
  return Math.round(Math.min(max, Math.max(bounds.min, wanted)));
}

/** The size after a drag that moved the splitter `delta` from where the
 *  zone was `startSize`, both in baseline px. A zone on the far side of its
 *  splitter (the inspector right of it, the timeline below it) grows as the
 *  splitter moves toward the origin, so the delta is subtracted; a zone on
 *  the near side (the drawer, left of its splitter) grows as it moves away. */
export function draggedZoneSize(
  startSize: number,
  delta: number,
  bounds: ZoneBounds,
  room: number,
  side: "before" | "after" = "after",
): number {
  return fitZoneSize(side === "before" ? startSize + delta : startSize - delta, bounds, room);
}
