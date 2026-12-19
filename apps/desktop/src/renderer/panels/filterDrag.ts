// Dragging a filter, look or LUT from the Filters panel onto the timeline
// (filters plan 21.14): onto a clip it joins that clip's chain; onto an empty
// spot of a lane it lands on a new Adjustment layer there (ADR 0176), which
// grades everything beneath it.
import { addAdjustmentLayerIn } from "../ipc/compositionScoped";
import { addEffect, filtersUi } from "../ipc";
import { snapFrameRound } from "../frames";
import { customFilterId } from "../../shared/filters/contract";
import { revealLayerWithoutSeek } from "../state/navigation";
import { useProjectStore } from "../state/projectStore";

export const FILTER_DRAG_TYPE = "application/x-lmcut-filter";

export type FilterDragPayload =
  | { type: "effect"; kind: string; name: string }
  | { type: "look"; lookId: string; name: string }
  | { type: "lut"; mediaId: string; name: string };

/** An Adjustment layer a drop makes: the length `add_adjustment_layer` gives
 *  one by default, so a look and a single effect land alike. */
export const DROP_ADJUSTMENT_US = 5_000_000;

/** The drag the panel itself started, if one is in flight. A drop is taken
 *  only when it carries this payload: the MIME type alone is no proof, since
 *  any page (a Motif's params frame, another app) can set it. */
let activeDrag: FilterDragPayload | null = null;

export function setFilterDrag(dataTransfer: DataTransfer, payload: FilterDragPayload): void {
  activeDrag = payload;
  dataTransfer.setData(FILTER_DRAG_TYPE, JSON.stringify(payload));
  dataTransfer.effectAllowed = "copy";
}

/** The panel's drag ended, dropped or not. */
export function endFilterDrag(): void {
  activeDrag = null;
}

export function isFilterDrag(dataTransfer: DataTransfer): boolean {
  return activeDrag !== null && Array.from(dataTransfer.types).includes(FILTER_DRAG_TYPE);
}

/** What a drop applies: the panel's own drag, when the dropped data is it. */
export function droppedFilter(dataTransfer: DataTransfer): FilterDragPayload | null {
  const p = parseFilterDrag(dataTransfer);
  return p && activeDrag && JSON.stringify(p) === JSON.stringify(activeDrag) ? p : null;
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

/** Adds one effect of `kind`. A project filter's kind goes through the MCP
 *  host's `add_effect`, which refuses a filter the project no longer holds
 *  (an agent may have deleted it a moment ago); a built-in kind takes the
 *  inspector's own call. */
export async function addEffectKind(layerId: string, kind: string): Promise<void> {
  if (customFilterId(kind) !== null) await filtersUi("add_effect", { layer_id: layerId, kind });
  else await addEffect(layerId, kind);
}

/** Puts the dragged item on one clip: one recorded step. */
export async function applyFilterToLayer(layerId: string, p: FilterDragPayload): Promise<void> {
  switch (p.type) {
    case "effect":
      await addEffectKind(layerId, p.kind);
      return;
    case "look":
      await filtersUi("apply_look", { look_id: p.lookId, layer_ids: [layerId] });
      return;
    case "lut":
      await filtersUi("add_effect", { layer_id: layerId, kind: "lut", asset: { media_id: p.mediaId } });
  }
}

/** Selects a layer a drop just made and reveals its lane: the fresh track
 *  has no role, so the A/B Roll filter would hide it. The layer reaches the
 *  summary a moment after the commit answers, so a miss waits for it. */
export function revealDroppedLayer(layerId: string, timeoutMs = 3000): void {
  if (revealLayerWithoutSeek(layerId)) return;
  const stop = useProjectStore.subscribe((s) => {
    if (!s.layerById.has(layerId)) return;
    done();
    revealLayerWithoutSeek(layerId);
  });
  const timer = setTimeout(() => done(), timeoutMs);
  function done(): void {
    clearTimeout(timer);
    stop();
  }
}

/** Puts the dragged item on a new Adjustment layer starting at the drop and
 *  answers its id, or null when the drop point is unusable. A look lands in
 *  one recorded step (`apply_look { adjustment }`); an effect or a LUT is the
 *  layer's add and then the effect's. */
export async function applyFilterAsAdjustment(
  p: FilterDragPayload,
  at: { compositionId: string | null; pointerXPx: number; pxPerSec: number; fpsNum: number; fpsDen: number },
): Promise<string | null> {
  if (!Number.isFinite(at.pointerXPx) || !Number.isFinite(at.pxPerSec) || at.pxPerSec <= 0) return null;
  const tStartUs = snapFrameRound(Math.max(0, Math.round((at.pointerXPx / at.pxPerSec) * 1_000_000)), at.fpsNum, at.fpsDen);
  if (p.type === "look") {
    const r = await filtersUi<{ adjustment_layer_id: string }>("apply_look", {
      look_id: p.lookId,
      adjustment: { t_start_us: tStartUs, t_end_us: tStartUs + DROP_ADJUSTMENT_US, ...(at.compositionId ? { composition_id: at.compositionId } : {}) },
    });
    return r.adjustment_layer_id;
  }
  const layerId = await addAdjustmentLayerIn({ compositionId: at.compositionId, tStartUs, durationUs: DROP_ADJUSTMENT_US });
  await applyFilterToLayer(layerId, p);
  return layerId;
}
