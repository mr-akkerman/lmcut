import { VISUAL_EFFECT_PARAMS } from "../../../shared/effects/params";
// Effect registry: maps a kind string to an EffectDescriptor (stock Pixi Filter
// factory + per-param apply glue + fidelity tier). The TS state model owns
// effect instances; this module owns the catalog — what filters exist, how to
// construct them, and how to apply each parameter value. `kind` is the join key.
//
// Adding an effect: add one entry to REGISTRY with the shape below. The
// fidelity field documents whether the filter operates correctly at float16
// precision ("f16-verified") or loses range ("precision-reduced").

import { BlurFilter, ColorMatrixFilter, type Filter } from "pixi.js";
import type { AudioEffectRegion } from "../../../shared/audioEffects/catalog";
import { ChromaKeyFilter, type ChromaParamName } from "./filters/ChromaKeyFilter";
import { SharpenFilter } from "./filters/SharpenFilter";
import { LutFilter } from "./filters/LutFilter";
import { lutTexture } from "./filters/lutTextures";
import { HighlightsFilter } from "./filters/HighlightsFilter";
import { ShaderOpFilter } from "./filters/shaderOps/ShaderOpFilter";
import { BloomFilter } from "./filters/BloomFilter";
import { SHADER_OPS } from "./filters/shaderOps/shaderOpSources";
import { builtinFilterEffect } from "./filters/builtinFilters";
import { BUILTIN_FILTER_KINDS } from "../../../shared/filters/builtin";
import {
  writeBrightness,
  writeContrast,
  writeSaturation,
} from "./filters/colorMatrices";

/// Picker grouping only — purely presentational. The render path never reads
/// it, so a mis-categorised effect is a cosmetic bug, never a rendering one.
///
/// `audio` names the one group this registry does not populate: audio effects
/// are offline bakes catalogued in `src/shared/audioEffects` (ADR 0063), and
/// the picker groups both catalogs through this single order.
export type EffectCategory = "blur" | "keying" | "color" | "stylize" | "audio";

/// Group order in the add picker. May name categories the catalog doesn't
/// populate yet — empty groups are dropped at render.
export const EFFECT_CATEGORY_ORDER: EffectCategory[] = [
  "blur",
  "keying",
  "color",
  "stylize",
  "audio",
];

/// One param as the INSPECTOR reads it: a default, guidance bounds and a step.
/// The realtime registry's own `EffectParamSpec` adds `apply`; the audio
/// catalog's adds nothing.
export interface UiEffectParamSpec {
  default: number;
  range?: [number, number];
  /// Number-field / slider step. Absent ⇒ the UI derives one from the range
  /// width (≤10 → 0.1, else 1).
  step?: number;
  /// Appended to the row's label when set, the way `property_panel.gain_db`
  /// spells its own unit out.
  unit?: "dB" | "us";
}

export interface EffectParamSpec extends UiEffectParamSpec {
  apply(filter: Filter, value: number): void;
}

/// The catalog surface the inspector consumes — the picker's rows, a card's
/// param rows, and reset-parameters. Both catalogs narrow to it, which is what
/// lets one `EffectsSection` edit either chain: the section is handed a
/// `catalog` and never asks which one it got.
export interface UiEffectDescriptor {
  kind: string;
  nameI18nKey: string;
  /// A name to show as is, in place of `nameI18nKey`: a project filter's own
  /// name (`effectCatalog.ts`).
  label?: string;
  /// A description to show as is: a project filter's meta summary.
  summary?: string;
  /// Where the picker's description line comes from. Absent ⇒ derived from
  /// `nameI18nKey` (see `effectI18nBase`).
  descI18nKey?: string;
  category: EffectCategory;
  params: Record<string, UiEffectParamSpec>;
  /// RGB triplets of 0–1 scalar params that get an inspector eyedropper
  /// (docs/features.md#color-picker-eyedropper). Names must
  /// exist in `params`.
  /** `label` names a project filter's `color3` param; a built-in group is
   *  the key colour. */
  colorGroups?: Array<{ params: [string, string, string]; label?: string }>;
  /// Which two params carry a sample region. Present only on audio effects;
  /// the pair renders as one region row, never as two number fields.
  region?: AudioEffectRegion;
}

/// What a filter may need besides its params: the effect instance it renders
/// and the layer-local time of the frame.
export interface EffectFrameContext {
  effectId: string;
  tInLayerUs: number;
  /// The effect's file (schema 6): the `lut` kind's table.
  asset?: { media_id: string } | null;
  /// The composition clock of the frame: its root time and frame rate.
  clock?: { tUs: number; fpsNum: number; fpsDen: number };
}

export interface EffectDescriptor extends UiEffectDescriptor {
  create(): Filter;
  /// Called once per frame after the params are applied, for kinds whose
  /// output depends on time or on the instance (film grain).
  frame?(filter: Filter, ctx: EffectFrameContext): void;
  params: Record<string, EffectParamSpec>;
  fidelity: "f16-verified" | "precision-reduced";
  colorspace: "display-gamma";
}

/// The i18n namespace an effect's copy lives under — its `desc` and every
/// `params.<key>` label. Derived from `nameI18nKey` rather than from `kind`,
/// because an `audio.*` kind's dot would otherwise nest its strings a level
/// deeper than its own name (`effects.audio.denoise.desc` vs
/// `effects.audio_denoise.name`).
export function effectI18nBase(
  descriptor: Pick<UiEffectDescriptor, "kind" | "nameI18nKey">,
): string {
  const suffix = ".name";
  return descriptor.nameI18nKey.endsWith(suffix)
    ? descriptor.nameI18nKey.slice(0, -suffix.length)
    : `effects.${descriptor.kind}`;
}

/// The three colour-matrix entries are one shape: a stock ColorMatrixFilter
/// used as a shader shell, one scalar `amount` on the shared calibration
/// ([-100, 100], step 1, neutral at 0), and a writer that fills the filter's
/// 4×5 matrix from that amount.
///
/// `filter.matrix` is read, never assigned: the GETTER hands back the live
/// `uColorMatrix` array, while the SETTER would swap the uniform reference on
/// every frame. `uAlpha` is left at the constructor's 1 — at 0 the fragment
/// early-returns the untouched colour, so a matrix that appears to do nothing
/// is more likely that than a maths bug.
function colorMatrixEffect(
  kind: string,
  write: (out: number[], amount: number) => void,
): EffectDescriptor {
  return {
    kind,
    nameI18nKey: `effects.${kind}.name`,
    category: "color",
    create: () => new ColorMatrixFilter(),
    params: {
      amount: {
        ...VISUAL_EFFECT_PARAMS[kind]!.amount!,
        apply: (f, v) => write((f as ColorMatrixFilter).matrix, v),
      },
    },
    fidelity: "f16-verified",
    colorspace: "display-gamma",
  };
}

/// A stable whole-number seed in [0, 100000) from an effect id, so two instances of a timed
/// kind draw different noise and one instance draws the same noise in
/// preview and export.
export function effectSeed(effectId: string): number {
  // Ids are uuids; a hand-edited file may hold anything, so hash at most a
  // bounded prefix of its string form.
  const id = String(effectId).slice(0, 64);
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h >>> 0) % 100000;
}

/// The single-pass built-in kinds share one filter class (filters/shaderOps):
/// the kind selects the shader body and each param is a uniform of the same
/// name.
function shaderOpEffect(kind: string): EffectDescriptor {
  const specs = VISUAL_EFFECT_PARAMS[kind]!;
  const defaults = Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, s.default]));
  return {
    kind,
    nameI18nKey: `effects.${kind}.name`,
    category: SHADER_OPS[kind]!.category,
    create: () => new ShaderOpFilter(kind, defaults),
    ...(SHADER_OPS[kind]!.timed
      ? { frame: (f: Filter, ctx: EffectFrameContext) => (f as ShaderOpFilter).setFrame(effectSeed(ctx.effectId), ctx.tInLayerUs) }
      : {}),
    params: Object.fromEntries(SHADER_OPS[kind]!.params.map((name) => [name, {
      ...specs[name]!,
      apply: (f: Filter, v: number) => (f as ShaderOpFilter).applyParam(name, v),
    }])),
    fidelity: "f16-verified",
    colorspace: "display-gamma",
  };
}

/// Glow and halation: one multi-pass BloomFilter, white or red-orange.
function bloomEffect(kind: "glow" | "halation", tint: readonly [number, number, number]): EffectDescriptor {
  const specs = VISUAL_EFFECT_PARAMS[kind]!;
  return {
    kind,
    nameI18nKey: `effects.${kind}.name`,
    category: "stylize",
    create: () => new BloomFilter(tint, { threshold: specs.threshold!.default, strength: specs.strength!.default, radius: specs.radius!.default }),
    params: Object.fromEntries((["threshold", "strength", "radius"] as const).map((name) => [name, {
      ...specs[name]!,
      apply: (f: Filter, v: number) => (f as BloomFilter).applyParam(name, v),
    }])),
    fidelity: "f16-verified",
    colorspace: "display-gamma",
  };
}

const REGISTRY: Record<string, EffectDescriptor> = {
  blur: {
    kind: "blur",
    nameI18nKey: "effects.blur.name",
    category: "blur",
    create: () => new BlurFilter({ strength: 8 }),
    params: {
      strength: {
        ...VISUAL_EFFECT_PARAMS.blur!.strength!,
        apply: (f, v) => {
          (f as BlurFilter).strength = v;
        },
      },
    },
    fidelity: "f16-verified",
    colorspace: "display-gamma",
  },
  chromakey: {
    kind: "chromakey",
    nameI18nKey: "effects.chromakey.name",
    category: "keying",
    create: () => new ChromaKeyFilter(),
    params: Object.fromEntries(
      Object.entries(VISUAL_EFFECT_PARAMS.chromakey!).map(([name, spec]) => [name, {
        ...spec,
        apply: (f: Filter, v: number) => (f as ChromaKeyFilter).applyParam(name as ChromaParamName, v),
      }]),
    ),
    colorGroups: [{ params: ["keyR", "keyG", "keyB"] }],
    fidelity: "f16-verified",
    colorspace: "display-gamma",
  },
  brightness: colorMatrixEffect("brightness", writeBrightness),
  contrast: colorMatrixEffect("contrast", writeContrast),
  highlights: {
    kind: "highlights",
    nameI18nKey: "effects.highlights.name",
    category: "color",
    create: () => new HighlightsFilter(),
    params: {
      amount: {
        ...VISUAL_EFFECT_PARAMS.highlights!.amount!,
        apply: (f, v) => (f as HighlightsFilter).applyAmount(v),
      },
    },
    fidelity: "f16-verified",
    colorspace: "display-gamma",
  },
  saturation: colorMatrixEffect("saturation", writeSaturation),
  sharpen: {
    kind: "sharpen",
    nameI18nKey: "effects.sharpen.name",
    category: "stylize",
    create: () => new SharpenFilter(),
    params: {
      // The one deliberate break from the colour trio's shared calibration:
      // [0, 100], not [-100, 100]. A negative unsharp amount is a box blur and
      // `blur` is already in the catalog — the picker offers exactly one way to
      // soften an image.
      amount: {
        ...VISUAL_EFFECT_PARAMS.sharpen!.amount!,
        apply: (f, v) => (f as SharpenFilter).applyParam("amount", v),
      },
    },
    fidelity: "f16-verified",
    colorspace: "display-gamma",
  },
  ...Object.fromEntries(Object.keys(SHADER_OPS).map((kind) => [kind, shaderOpEffect(kind)])),
  lut: {
    kind: "lut",
    nameI18nKey: "effects.lut.name",
    category: "color",
    create: () => new LutFilter(),
    params: {
      intensity: {
        ...VISUAL_EFFECT_PARAMS.lut!.intensity!,
        apply: (f, v) => (f as LutFilter).setIntensity(v),
      },
    },
    // The table by media id; until it lands the layer passes through.
    frame: (f, ctx) => (f as LutFilter).setTable(ctx.asset ? lutTexture(ctx.asset.media_id) : null),
    fidelity: "f16-verified",
    colorspace: "display-gamma",
  },
  glow: bloomEffect("glow", [1, 1, 1]),
  halation: bloomEffect("halation", [1, 0.3, 0.1]),
  ...Object.fromEntries(BUILTIN_FILTER_KINDS.map((kind) => [kind, builtinFilterEffect(kind)])),
};

export function getDescriptor(kind: string): EffectDescriptor | null {
  return REGISTRY[kind] ?? null;
}

/// All catalog entries, for the add-effect picker and the param-row generator.
/// The UI is fully data-driven off this — a new filter is one REGISTRY entry,
/// zero UI change.
export function listEffects(): EffectDescriptor[] {
  return Object.values(REGISTRY);
}
