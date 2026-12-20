import type { LayerSummary } from "../ipc";
import { listEffects, EFFECT_CATEGORY_ORDER, type EffectCategory, type UiEffectDescriptor } from "../render/effects/effectRegistry";
import { CUSTOM_KIND_PREFIX, filterStoredSpecs, type FilterView } from "../../shared/filters/contract";
import { audioCatalogForUi } from "./EffectsSection";

/// Which catalog a layer's chain edits, decided once for every surface showing
/// it: an Audio layer's effects are offline bakes (`src/shared/audioEffects`,
/// ADR 0063) and a visual layer's are realtime Pixi filters. Two lifecycles,
/// and a layer only ever has one of them.
export function effectCatalogFor(layer: LayerSummary): UiEffectDescriptor[] {
  return layer.params.kind === "Audio" ? audioCatalogForUi : listEffects();
}

/// The project's own filters (ADR 0174) as catalog entries: `custom.<id>`,
/// named by the filter, its params with the defaults and ranges its
/// definition declares.
export function customCatalog(filters: Readonly<Record<string, FilterView>>): UiEffectDescriptor[] {
  return Object.entries(filters).map(([id, f]) => ({
    kind: CUSTOM_KIND_PREFIX + id,
    nameI18nKey: "effects.custom_filter",
    label: f.name,
    ...(f.summary ? { summary: f.summary } : {}),
    category: (EFFECT_CATEGORY_ORDER as readonly string[]).includes(f.category ?? "") && f.category !== "audio" ? (f.category as EffectCategory) : "stylize",
    params: filterStoredSpecs(f.params),
    // A `color3` param is stored as three scalars and picked as one colour
    // (ADR 0174), like the chroma key's.
    colorGroups: Object.entries(f.params)
      .filter(([, def]) => def.kind === "color3")
      .map(([key]) => ({ params: [`${key}_r`, `${key}_g`, `${key}_b`] as [string, string, string], label: key })),
  }));
}
