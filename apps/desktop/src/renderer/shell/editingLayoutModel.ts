// The geometry of Editing's fixed layout (ADR 0169, ADR 0170): which zones have
// a splitter, their defaults and floors in baseline UI px, how fixed top-row
// tracks (splitters and a collapsed inspector rail) come out of the window's
// room, and how a stored size is fitted to what remains. Pure; `EditingMode.tsx`
// draws.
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

/** Floors follow what each zone's content needs inside the sidebar-framed
 *  window (ADR 0170): the inspector holds its four compact pill tabs and field
 *  column, the drawer holds a media row and a mixer card whose Role name stays
 *  whole beside a classic scrollbar (Windows, most Linux), the preview keeps a
 *  picture with its transport, and the timeline keeps the ruler, the fixed rows
 *  and one track. Defaults leave the preview ~648 baseline px at 1440 × 900
 *  with the sidebar, drawer and inspector all expanded. */
export const EDITING_ZONE_BOUNDS: Readonly<Record<keyof typeof EDITING_ZONES, ZoneBounds>> = {
  inspector: { defaultSize: 300, min: 240, otherMin: 320 },
  timeline: { defaultSize: 300, min: 180, otherMin: 180 },
  drawer: { defaultSize: 240, min: 220, otherMin: 320 },
};

/** A splitter's thickness, in baseline px (`.editing-splitter`). */
export const SPLITTER_THICKNESS = 6;

/** Width of a collapsed `RightPanel` rail (`.right-panel--collapsed`), in
 *  baseline px. */
export const INSPECTOR_COLLAPSED_WIDTH = 40;

/** One arrow-key press on a splitter, in baseline px. */
export const SPLITTER_KEY_STEP = 16;

export type InspectorVisibility = "closed" | "collapsed" | "expanded";

/** Baseline px height shared by `.editing-top` and `.editing-timeline` after
 *  taking out the horizontal timeline splitter. Returns `0` while unmeasured
 *  (`height <= 0`), and at least `1` once measured so `useZone` fits against
 *  the zone's floor rather than falling back to `defaultSize`. */
export function timelineRoomHeight(height: number): number {
  if (height <= 0) return 0;
  return Math.max(1, height - SPLITTER_THICKNESS);
}

/** Baseline px claimed by non-resizable horizontal tracks in `.editing-top`
 *  (visible splitters and a collapsed inspector rail). */
export function editingTopFixedWidth(
  drawerOpen: boolean,
  inspector: InspectorVisibility,
): number {
  return (
    (drawerOpen ? SPLITTER_THICKNESS : 0) +
    (inspector === "expanded"
      ? SPLITTER_THICKNESS
      : inspector === "collapsed"
        ? INSPECTOR_COLLAPSED_WIDTH
        : 0)
  );
}

/** Baseline px room for fitting Editing's drawer (drawer + preview), after
 *  removing fixed top-row tracks and reserving the expanded inspector's floor.
 *  Returns `0` while unmeasured (`width <= 0`). */
export function drawerRoomWidth(
  width: number,
  inspector: InspectorVisibility,
): number {
  if (width <= 0) return 0;
  const fixed = editingTopFixedWidth(true, inspector);
  const reserved = inspector === "expanded" ? EDITING_ZONE_BOUNDS.inspector.min : 0;
  return Math.max(1, width - fixed - reserved);
}

/** Baseline px room for fitting Editing's expanded inspector (inspector +
 *  preview), after removing fixed top-row tracks and the open drawer's current
 *  width. Returns `0` while unmeasured (`width <= 0`). */
export function inspectorRoomWidth(
  width: number,
  drawerOpen: boolean,
  drawerSize: number,
): number {
  if (width <= 0) return 0;
  const fixed = editingTopFixedWidth(drawerOpen, "expanded");
  return Math.max(1, width - fixed - (drawerOpen ? drawerSize : 0));
}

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
