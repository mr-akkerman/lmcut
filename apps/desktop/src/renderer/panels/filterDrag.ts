// Dragging a filter, look or LUT from the Filters panel onto the timeline
// (filters plan 21.14): onto a clip it joins that clip's chain; onto an empty
// spot of a lane it lands on a new Adjustment layer there (ADR 0176), which
// grades everything beneath it.
import { addAdjustmentLayerIn } from "../ipc/compositionScoped";
import { addEffect, filtersUi } from "../ipc";
import { snapFrameRound } from "../frames";

export const FILTER_DRAG_TYPE = "application/x-lmcut-filter";

export type FilterDragPayload =
  | { type: "effect"; kind: string; name: string }
  | { type: "look"; lookId: string; name: string }
  | { type: "lut"; mediaId: string; name: string };

/** An Adjustment layer a drop makes: the length `add_adjustment_layer` gives
 *  one by default, so a look and a single effect land alike. */
export const DROP_ADJUSTMENT_US = 5_000_000;

export function setFilterDrag(dataTransfer: DataTransfer, payload: FilterDragPayload): void {
  dataTransfer.setData(FILTER_DRAG_TYPE, JSON.stringify(payload));
  dataTransfer.effectAllowed = "copy";
}

export function isFilterDrag(dataTransfer: DataTransfer): boolean {
  return Array.from(dataTransfer.types).includes(FILTER_DRAG_TYPE);
}

export function parseFilterDrag(dataTransfer: DataTransfer): FilterDragPayload | null {
  try {
    const raw = dataTransfer.getData(FILTER_DRAG_TYPE);
    if (!raw) return null;
    const p = JSON.parse(raw) as Record<string, unknown>;
    if (typeof p.name !== "string") return null;
    if (p.type === "effect" && typeof p.kind === "string") return { type: "effect", kind: p.kind, name: p.name };
    if (p.type === "look" && typeof p.lookId === "string") return { type: "look", lookId: p.lookId, name: p.name };
    if (p.type === "lut" && typeof p.mediaId === "string") return { type: "lut", mediaId: p.mediaId, name: p.name };
    return null;
  } catch {
    return null;
  }
}

/** Puts the dragged item on one clip: one recorded step. */
export async function applyFilterToLayer(layerId: string, p: FilterDragPayload): Promise<void> {
  switch (p.type) {
    case "effect":
      await addEffect(layerId, p.kind);
      return;
    case "look":
      await filtersUi("apply_look", { look_id: p.lookId, layer_ids: [layerId] });
      return;
    case "lut":
      await filtersUi("add_effect", { layer_id: layerId, kind: "lut", asset: { media_id: p.mediaId } });
  }
}

/** Puts the dragged item on a new Adjustment layer starting at the drop. A
 *  look lands in one recorded step (`apply_look { adjustment }`); an effect
 *  or a LUT is the layer's add and then the effect's. */
export async function applyFilterAsAdjustment(
  p: FilterDragPayload,
  at: { compositionId: string | null; pointerXPx: number; pxPerSec: number; fpsNum: number; fpsDen: number },
): Promise<void> {
  const tStartUs = snapFrameRound(Math.max(0, Math.round((at.pointerXPx / at.pxPerSec) * 1_000_000)), at.fpsNum, at.fpsDen);
  if (p.type === "look") {
    await filtersUi("apply_look", {
      look_id: p.lookId,
      adjustment: { t_start_us: tStartUs, t_end_us: tStartUs + DROP_ADJUSTMENT_US, ...(at.compositionId ? { composition_id: at.compositionId } : {}) },
    });
    return;
  }
  const layerId = await addAdjustmentLayerIn({ compositionId: at.compositionId, tStartUs, durationUs: DROP_ADJUSTMENT_US });
  await applyFilterToLayer(layerId, p);
}
