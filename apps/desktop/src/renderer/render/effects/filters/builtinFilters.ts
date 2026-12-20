import type { Filter } from "pixi.js";
import { BUILTIN_FILTERS } from "../../../../shared/filters/builtin";
import { BUILTIN_PROGRAMS } from "../../../../shared/filters/builtin/generated";
import { filterParamDecls, filterSeed, filterStoredSpecs, packFilterUniforms } from "../../../../shared/filters/contract";
import { frameIndexRound } from "../../../frames";
import type { EffectDescriptor, EffectFrameContext } from "../effectRegistry";
import { CustomFilter } from "./CustomFilter";

/// A built-in shader filter (`shared/filters/builtin`, ADR 0174): the
/// programs the compiler made of its source at build time, drawn by the same
/// `CustomFilter` as a project's filter, with the same frame context.
export function builtinFilterEffect(kind: string): EffectDescriptor {
  const def = BUILTIN_FILTERS[kind]!;
  const programs = BUILTIN_PROGRAMS[def.source]!;
  const decls = filterParamDecls(def.params);
  const specs = filterStoredSpecs(def.params);
  // Each filter's own values, by stored key, as the chain applies them.
  const values = new WeakMap<Filter, Map<string, number>>();
  const packed = packFilterUniforms(decls, () => 0, { time_s: 0, frame: 0, width: 0, height: 0, seed: 0 });
  return {
    kind,
    nameI18nKey: `effects.${kind}.name`,
    category: def.category,
    create: () => {
      const f = new CustomFilter(programs);
      values.set(f, new Map());
      return f;
    },
    params: Object.fromEntries(Object.entries(specs).map(([key, s]) => [key, {
      default: s.default, range: s.range, ...(s.step !== undefined ? { step: s.step } : {}),
      apply: (f: Filter, v: number) => { values.get(f)?.set(key, v); },
    }])),
    frame: (f: Filter, ctx: EffectFrameContext) => {
      const own = values.get(f);
      const clock = ctx.clock;
      // The composition clock, so preview and export draw the same frame.
      packFilterUniforms(decls, (k) => own?.get(k) ?? specs[k]?.default ?? 0, {
        time_s: (clock ? clock.tUs : ctx.tInLayerUs) / 1_000_000,
        frame: clock ? frameIndexRound(clock.tUs, clock.fpsNum, clock.fpsDen) : 0,
        seed: filterSeed(ctx.effectId), width: 0, height: 0,
      }, packed);
      (f as CustomFilter).setUniforms(packed);
    },
    fidelity: "precision-reduced",
    colorspace: "display-gamma",
  };
}
