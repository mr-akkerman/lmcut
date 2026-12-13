// Pure tab model for Editing's clip inspector (`shell/EditingMode.tsx`,
// `properties/PropertyPanel.tsx`, ADR 0170): canonical pill order, per-clip
// tab availability, selection-change fallback and section-expand routing.

import type { LayerSummary } from "../ipc";

/** Editing's clip-inspector pill tabs, in display order. */
export const INSPECTOR_TABS = ["frame", "time", "audio", "effects"] as const;
export type InspectorTab = (typeof INSPECTOR_TABS)[number];

/** DOM id of the clip inspector's active `role="tabpanel"`. */
export const INSPECTOR_TABPANEL_ID = "inspector-tabpanel";

export type InspectorTabAvailability = Readonly<Record<InspectorTab, boolean>>;

/** Which inspector tabs hold controls for `layer`. Visual clips carry Frame
 *  controls; Audio clips carry Audio controls; a VideoClip with a linked audio
 *  pause subject also enables Audio for its Pauses section. Time and Effects
 *  apply to every clip kind. */
export function inspectorTabAvailability(
  layer: LayerSummary,
  hasPausesSubject: boolean,
): InspectorTabAvailability {
  const isAudio = layer.params.kind === "Audio";
  return {
    frame: !isAudio,
    time: true,
    audio: isAudio || hasPausesSubject,
    effects: true,
  };
}

/** Primary tab for a clip kind when the previously active tab does not apply
 *  to the newly selected clip. */
export function defaultInspectorTabFor(layer: LayerSummary): InspectorTab {
  return layer.params.kind === "Audio" ? "audio" : "frame";
}

/** Keep `wanted` when it applies to the current clip; otherwise fall back to
 *  the clip's primary tab, then the first enabled tab in canonical order. */
export function resolveInspectorTab(
  wanted: InspectorTab,
  availability: InspectorTabAvailability,
  fallback: InspectorTab = "frame",
): InspectorTab {
  if (availability[wanted]) return wanted;
  if (availability[fallback]) return fallback;
  return INSPECTOR_TABS.find((tab) => availability[tab]) ?? "time";
}

/** Map a `PropSection` section id (used by external reveal commands such as
 *  `openRetimeForSelection` and `openPausesForSelection`) to its inspector tab. */
export function sectionIdToInspectorTab(sectionId: string): InspectorTab | null {
  switch (sectionId) {
    case "transform":
    case "text":
    case "text_layout":
    case "text_outline":
    case "color":
    case "props":
    case "motif_management":
    case "motif_source":
    case "group":
      return "frame";
    case "timing":
      return "time";
    case "audio":
    case "pauses":
      return "audio";
    case "effects":
      return "effects";
    default:
      return null;
  }
}
