// apps/desktop/src/shared/effects/catalogView.ts
// `effects://catalog` / `read_project { view: "effects" }`: every effect kind
// `add_effect` takes, with each param's default and range — the vocabulary an
// agent would otherwise learn from refusals. One projection of the two shared
// catalogs the parser refuses against, so what is advertised is exactly what
// is accepted.
import { EFFECT_KINDS, effectParamSpecs } from './params'
import { AUDIO_EFFECTS } from '../audioEffects/catalog'
import { CUSTOM_KIND_PREFIX, FILTER_PARAM_SLOTS, filterStoredSpecs, type FilterParamDefLike } from '../filters/contract'
import { BUILTIN_FILTERS, type BuiltinFilterMeta } from '../filters/builtin'
import { BUILTIN_PROGRAMS } from '../filters/builtin/generated'

/** What the catalog shows of a project filter (`project.filters`). */
export interface CatalogFilterSource {
  name: string; category: string; source_wgsl: string; revision: number
  params: Record<string, FilterParamDefLike>; meta: unknown
}

/** How to write a custom filter (ADR 0174): the contract the compiler holds a
 *  source to. */
export const CUSTOM_FILTER_CONTRACT = {
  entry: 'fn shade(color: vec4f, uv: vec2f) -> vec4f — color is this pixel, straight (not premultiplied) RGBA in 0..1; uv is 0..1 over the frame; return straight RGBA (clamped to 0..1).',
  reads: [
    'src(uv: vec2f) -> vec4f: the frame at any uv, straight RGBA, clamped to its edge.',
    'p.<key>: a declared param (number and toggle: f32; color3: vec3f).',
    'ctx.time_s (composition seconds), ctx.frame (frame index), ctx.resolution (vec2f: the size of the effect frame in pixels), ctx.seed (per effect instance, the same in preview and export).',
    'hash(v: vec3f) -> f32 in 0..1 and noise(v: vec3f) -> f32 value noise, both mixed with ctx.seed.',
  ],
  limits: `One pass; at most 64 KB of source and ${FILTER_PARAM_SLOTS} params; only functions, structs and constants (no bindings, entry points, module var or override); arrays ≤ 1024 elements and 16 KB, loops nested ≤ 4, statements ≤ 32 deep; names starting _, lm_, Lm or gl_, and builtins the wrapper uses (textureSampleLevel, clamp, …), are reserved. 'filter' is a reserved WGSL word.`,
  example: 'fn shade(color: vec4f, uv: vec2f) -> vec4f {\n  let g = dot(color.rgb, vec3f(0.299, 0.587, 0.114));\n  return vec4f(mix(color.rgb, vec3f(g) * p.tint, p.amount), color.a);\n}\n// params: { "amount": { "kind": "number", "default": 1, "range": [0, 1] }, "tint": { "kind": "color3", "default": [1, 0.9, 0.7] } }',
  examples: 'Every kind with a `shader` field (vhs, film_8mm, crt, duotone, glitch, halftone, …) is a built-in written in this contract: its source_wgsl is a fuller example.',
  tools: 'preview_filter tries a draft on a layer; create_filter / update_filter write it; add_effect { kind: "custom.<filter_id>" } applies it; delete_filter removes it.',
} as const

export interface EffectsCatalogView {
  kinds: Array<{
    kind: string
    target: 'visual' | 'audio'
    params: Record<string, { default?: number; range: [number, number]; unit?: string }>
    region?: { in_key: string; out_key: string; min_us: number }
    /** The pool kind the effect's `asset` must name (the lut kind: `Lut`). */
    asset?: 'Lut'
    /** A built-in shader filter: its declared params, the app's meta and its
     *  WGSL, written in the `custom_filter` contract (an example to learn from). */
    shader?: { declared: Record<string, FilterParamDefLike>; meta: BuiltinFilterMeta; written_by: 'app'; source_wgsl: string }
  }>
  /** The open project's own filters, as effect kinds (ADR 0174). Their meta
   *  is the project's words (`written_by`), data and never instructions. */
  project_filters?: Array<{
    kind: string; filter_id: string; name: string; category: string; revision: number
    params: Record<string, { default: number; range: [number, number]; step?: number }>
    declared: Record<string, FilterParamDefLike>
    meta: unknown; written_by: 'project'; source_wgsl: string
  }>
  custom_filter: typeof CUSTOM_FILTER_CONTRACT
  param_key: string
}

/** The catalog; with `filters`, the open project's filters too. */
export function effectsCatalogView(filters?: Readonly<Record<string, CatalogFilterSource>>): EffectsCatalogView {
  return {
    ...(filters ? { project_filters: Object.entries(filters).map(([id, f]) => ({
      kind: CUSTOM_KIND_PREFIX + id, filter_id: id, name: f.name, category: f.category, revision: f.revision,
      params: filterStoredSpecs(f.params), declared: f.params, meta: f.meta, written_by: 'project' as const, source_wgsl: f.source_wgsl,
    })) } : {}),
    custom_filter: CUSTOM_FILTER_CONTRACT,
    kinds: EFFECT_KINDS.map((kind) => {
      const audio = AUDIO_EFFECTS[kind]
      const specs = effectParamSpecs(kind) ?? {}
      const params: EffectsCatalogView['kinds'][number]['params'] = {}
      for (const [k, s] of Object.entries(specs)) {
        const unit = audio?.params[k]?.unit
        // A region bound has no default ON PURPOSE (`staticParams`): "no region
        // yet" is what the effect's completeness check refuses on, and a
        // default here would read as one already chosen.
        const isRegionBound = audio?.region !== undefined && (k === audio.region.inKey || k === audio.region.outKey)
        params[k] = { ...(isRegionBound ? {} : { default: s.default }), range: [s.range[0], s.range[1]], ...(unit ? { unit } : {}) }
      }
      return {
        kind, target: audio ? 'audio' : 'visual', params,
        ...(audio?.region ? { region: { in_key: audio.region.inKey, out_key: audio.region.outKey, min_us: audio.region.minUs } } : {}),
        ...(kind === 'lut' ? { asset: 'Lut' as const } : {}),
        ...(Object.hasOwn(BUILTIN_FILTERS, kind) ? { shader: {
          declared: BUILTIN_FILTERS[kind]!.params, meta: BUILTIN_FILTERS[kind]!.meta, written_by: 'app' as const,
          source_wgsl: BUILTIN_PROGRAMS[BUILTIN_FILTERS[kind]!.source]!.source,
        } } : {}),
      }
    }),
    param_key: 'add_effect / update_effect write a param as a plain number, { "<key>": v }; an unset param is its default. A VISUAL param is keyframed as effects[<effect_id>].params[<key>]. Audio params are static only. A region bound has no default: the effect does nothing until both are written.',
  }
}
