// Which project filters an export draws (ADR 0174), and the programs it
// draws them with: read on the main thread before the Worker starts, since
// the Worker has no IPC, and an export never draws a frame without a filter
// it was asked for.
import type { EffectView, LayerSummary, ProjectSummary } from "../ipc";
import { CUSTOM_KIND_PREFIX, customFilterId, type CompiledFilterView, type FilterParamDefLike, type FilterView } from "../../shared/filters/contract";
import { forEachLayerInTime, type PlacedLayer } from "./compositionWalk";

/// The filter ids the export's enabled `custom.<id>` effects name, on every
/// layer the walk reaches, Group layers included.
export function collectCustomFilterIds(summary: ProjectSummary): string[] {
  const ids = new Set<string>();
  const visit = ({ layer }: PlacedLayer) => {
    for (const e of layer.effects ?? []) {
      const id = e.enabled ? customFilterId(e.kind) : null;
      if (id !== null) ids.add(id);
    }
  };
  forEachLayerInTime(summary, summary.root_id, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, 0, { leaf: visit, group: visit });
  return [...ids];
}

/// Why a filter cannot be drawn for an export, as the refusal reads.
export function filterUnavailableMessage(name: string, reason: string): string {
  return `filter "${name}" cannot be drawn: ${reason}. Fix it with update_filter, or remove its effect.`;
}

/// The programs of every filter the export draws: `overrides` first (a
/// draft `preview_filter` renders), then main's compile of the stored
/// source. Throws the first that is missing, changed or does not compile.
export async function compiledExportFilters(
  summary: ProjectSummary,
  overrides: Readonly<Record<string, CompiledFilterView>> = {},
  fetch: (id: string) => Promise<CompiledFilterView | { key: string; errors: Array<{ message: string }> } | null> = (id) => window.api.filters.compiled(id),
): Promise<Record<string, CompiledFilterView>> {
  const out: Record<string, CompiledFilterView> = {};
  for (const id of collectCustomFilterIds(summary)) {
    const view = summary.filters && Object.hasOwn(summary.filters, id) ? summary.filters[id] : undefined;
    if (!view) throw new Error(filterUnavailableMessage(id, "the project holds no such filter"));
    const answer = Object.hasOwn(overrides, id) ? overrides[id]! : await fetch(id);
    if (!answer) throw new Error(filterUnavailableMessage(view.name, "the project holds no such filter"));
    if (answer.key !== view.key) throw new Error(filterUnavailableMessage(view.name, "it changed while the export started; export again"));
    if ("errors" in answer) throw new Error(filterUnavailableMessage(view.name, `it does not compile (${answer.errors[0]?.message ?? "unknown error"})`));
    out[id] = answer;
  }
  return out;
}

/// A draft filter drawn by `preview_filter`: its definition and programs,
/// the layer it is tried on, and the effect it is tried as.
export interface DraftFilter {
  filter_id: string;
  name: string;
  params: Record<string, FilterParamDefLike>;
  compiled: CompiledFilterView;
  layer_id: string;
  /// The effect the draft is drawn as; appended to the layer when the layer
  /// has none by this id (a filter tried for the first time).
  effect_id: string;
  /// Static values by stored key: an appended effect's (unset keys default),
  /// or set over the layer's own effect's for the try.
  values?: Record<string, number>;
}

/// The summary with the draft in it: its filter view replaces (or adds)
/// `filters[filter_id]`, and its effect is appended to the layer, or the
/// layer's own effect by that id is switched on with the values over it.
export function withDraftFilter(summary: ProjectSummary, draft: DraftFilter): ProjectSummary {
  const view: FilterView = { name: draft.name, revision: 0, key: draft.compiled.key, params: draft.params };
  const effect: EffectView = {
    id: draft.effect_id, kind: CUSTOM_KIND_PREFIX + draft.filter_id, enabled: true,
    params: Object.fromEntries(Object.entries(draft.values ?? {}).map(([k, v]) => [k, { mode: "Static", value: v }])),
  } as EffectView;
  const addTo = (layer: LayerSummary): LayerSummary => {
    if (layer.id !== draft.layer_id) return layer;
    const effects = layer.effects ?? [];
    if (!effects.some((e) => e.id === draft.effect_id)) return { ...layer, effects: [...effects, effect] };
    return { ...layer, effects: effects.map((e) => (e.id === draft.effect_id ? { ...e, enabled: true, params: { ...e.params, ...effect.params } } : e)) };
  };
  const compositions = Object.fromEntries(Object.entries(summary.compositions).map(([id, c]) => [id, {
    ...c, tracks: c.tracks.map((t) => ({ ...t, layers: t.layers.map(addTo) })),
  }]));
  return { ...summary, compositions, filters: { ...(summary.filters ?? {}), [draft.filter_id]: view } };
}
