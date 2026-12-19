// Which LUT tables an export draws (ADR 0175), from the project summary
// alone: what runExport reads for its Worker, and what the export runner
// checks before any audio is mixed.
import type { ProjectSummary } from "../ipc";
import { forEachLayerInTime, type PlacedLayer } from "./compositionWalk";

/// The media ids of the LUTs the export's enabled `lut` effects read, on
/// every layer the walk reaches, Group layers included (their own chain
/// draws too); disabled layers and tracks draw nothing.
export function collectLutMediaIds(summary: ProjectSummary): string[] {
  const ids = new Set<string>();
  const visit = ({ layer }: PlacedLayer) => {
    for (const e of layer.effects ?? []) if (e.enabled && e.kind === "lut" && e.asset) ids.add(e.asset.media_id);
  };
  forEachLayerInTime(summary, summary.root_id, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, 0, { leaf: visit, group: visit });
  return [...ids];
}

/// The label of the first LUT the export reads whose pool item is gone, not
/// a LUT, or not available (file missing or changed, ADR 0153); null when all
/// are there. Checked from the summary alone, before any audio is encoded.
export function unavailableExportLut(summary: ProjectSummary): string | null {
  for (const id of collectLutMediaIds(summary)) {
    const item = summary.media.find((m) => m.id === id);
    if (!item || item.kind !== "Lut" || item.available === false) return item?.label ?? id;
  }
  return null;
}

export function lutUnavailableMessage(label: string): string {
  return `LUT "${label}" cannot be read: its file is missing, changed or not a valid .cube. Relink it in the media pool or remove the LUT effect.`;
}
