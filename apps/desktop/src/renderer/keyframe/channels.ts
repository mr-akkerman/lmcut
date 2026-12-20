// The discovery/read seam for every keyframe editing surface. Addresses are
// the existing mutation keys; consumers never interpret an effect path or
// maintain a second list of supported properties. No React or GPU imports.
import type { AnimTrack, EffectView, LayerSummary, Rgba } from "../ipc";
import { effectMaskKey, MASK_DEFAULTS, MASK_FIELDS, MASK_RANGES, parseEffectMaskKey, type MaskField } from "../../shared/effects/mask";
import { effectParamSpecs, VISUAL_EFFECT_PARAMS, type EffectParamRange } from "../../shared/effects/params";
import { customFilterId } from "../../shared/filters/contract";
import { BUILTIN_FILTERS } from "../../shared/filters/builtin";
import { projectFilters } from "../state/projectFilters";
import {
  animatableParams, readParamTrack, readPositionMode, readScaleLinked,
  type NumberParamDescriptor, type ParamDescriptor, type ParamTrack,
  type RgbaParamDescriptor,
} from "./descriptors";

/** A visual kind's animatable params: the built-in catalog's, or for a
 *  `custom.<id>` kind the open project's filter of that id (ADR 0174). */
function visualParamSpecs(kind: string): Readonly<Record<string, EffectParamRange>> | undefined {
  if (customFilterId(kind) !== null) return effectParamSpecs(kind, projectFilters()) ?? undefined;
  return Object.hasOwn(VISUAL_EFFECT_PARAMS, kind) ? VISUAL_EFFECT_PARAMS[kind] : undefined;
}

export function effectParamDescriptor(
  effect: Pick<EffectView, "id" | "kind">,
  param: string,
): NumberParamDescriptor | null {
  const specs = visualParamSpecs(effect.kind);
  const spec = specs && Object.hasOwn(specs, param) ? specs[param] : undefined;
  if (!spec) return null;
  return {
    valueKind: "number",
    paramKey: `effects[${effect.id}].params[${param}]`,
    labelKey: `effects.${effect.kind}.params.${param}`,
    labelFallback: param,
    fallback: spec.default,
    min: spec.range[0], max: spec.range[1],
    step: spec.step ?? (spec.range[1] - spec.range[0] <= 10 ? 0.1 : 1),
    widgets: [isToggleParam(effect.kind, param) ? "switch" : "number"],
  };
}

/** A shader filter's `toggle` param (built in or the project's): one stored
 *  key, 0 or 1. */
function isToggleParam(kind: string, param: string): boolean {
  const id = customFilterId(kind);
  const def = id !== null ? projectFilters()?.[id]?.params : Object.hasOwn(BUILTIN_FILTERS, kind) ? BUILTIN_FILTERS[kind]!.params as Record<string, { kind: string }> : undefined;
  return def !== undefined && Object.hasOwn(def, param) && def[param]!.kind === "toggle";
}

/** A mask field of an effect that has a mask (ADR 0176), keyed
 *  `effects[<id>].mask.<field>`; null on an effect without one. */
export function effectMaskDescriptor(
  effect: Pick<EffectView, "id" | "mask">,
  field: MaskField,
): NumberParamDescriptor | null {
  if (!effect.mask) return null;
  const [min, max] = MASK_RANGES[field];
  return {
    valueKind: "number",
    paramKey: effectMaskKey(effect.id, field),
    labelKey: `effects.mask.${field}`,
    labelFallback: field,
    fallback: MASK_DEFAULTS[field],
    min, max,
    step: field === "rotation" ? 1 : 0.01,
    widgets: ["number"],
  };
}

/** Includes unmaterialized effect defaults. Hidden scale twins are available
 *  to editing/clipboard queries, but not to presentation discovery. */
export function layerParams(layer: LayerSummary, includeHiddenScale = false): ParamDescriptor[] {
  const descriptors = animatableParams(
    layer.kind, !includeHiddenScale && readScaleLinked(layer.params), readPositionMode(layer.params),
  );
  for (const [index, effect] of (layer.effects ?? []).entries()) {
    const customId = customFilterId(effect.kind);
    // A project filter has no translation: its own name labels the owner.
    const ownerName = (customId !== null ? projectFilters()?.[customId]?.name : undefined) ?? effect.kind;
    for (const param of Object.keys(visualParamSpecs(effect.kind) ?? {})) {
      const desc = effectParamDescriptor(effect, param)!;
      descriptors.push({
        ...desc,
        owner: {
          labelKey: `effects.${effect.kind}.name`, name: ownerName,
          ordinal: index + 1, layerLabel: layer.label ?? layer.id,
        },
      });
    }
    for (const field of MASK_FIELDS) {
      const desc = effectMaskDescriptor(effect, field);
      if (!desc) break;
      descriptors.push({
        ...desc,
        owner: {
          labelKey: `effects.${effect.kind}.name`, name: ownerName,
          ordinal: index + 1, layerLabel: layer.label ?? layer.id,
        },
      });
    }
  }
  return descriptors;
}

export function readLayerParamTrack(layer: LayerSummary, desc: NumberParamDescriptor): AnimTrack<number> | null;
export function readLayerParamTrack(layer: LayerSummary, desc: RgbaParamDescriptor): AnimTrack<Rgba> | null;
export function readLayerParamTrack(layer: LayerSummary, key: string | ParamDescriptor): ParamTrack | null;
export function readLayerParamTrack(layer: LayerSummary, key: string | ParamDescriptor): ParamTrack | null {
  const paramKey = typeof key === "string" ? key : key.paramKey;
  const maskPath = parseEffectMaskKey(paramKey);
  if (maskPath) return layer.effects?.find((e) => e.id === maskPath[0])?.mask?.[maskPath[1]] ?? null;
  const effectPath = /^effects\[([^\]]+)\]\.params\[([^\]]+)\]$/.exec(paramKey);
  if (effectPath) {
    const effect = layer.effects?.find((e) => e.id === effectPath[1]);
    if (!effect) return null;
    const desc = effectParamDescriptor(effect, effectPath[2]!);
    return desc ? effect.params[effectPath[2]!] ?? { mode: "Static", value: desc.fallback } : null;
  }
  return readParamTrack(layer.params, paramKey);
}

/** One row per address, ordered by parameter definitions, with metadata from
 *  the first layer actually animating it (important for linked Scale). */
export function keyframedParams(layers: readonly LayerSummary[]): ParamDescriptor[] {
  const order = new Set<string>();
  const keyed = new Map<string, ParamDescriptor>();
  for (const layer of layers) {
    for (const desc of layerParams(layer)) {
      order.add(desc.paramKey);
      if (!keyed.has(desc.paramKey) && readLayerParamTrack(layer, desc)?.mode === "Keyframed") {
        keyed.set(desc.paramKey, desc);
      }
    }
  }
  return [...order].flatMap((key) => keyed.has(key) ? [keyed.get(key)!] : []);
}
