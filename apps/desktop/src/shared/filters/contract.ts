// The custom filter contract both sides share (ADR 0174): how a filter's
// params are declared to the compiler, which scalar effect params store them,
// and how a frame's values are packed into the fixed `filterParams` block the
// wrapper reads (`native/src/filters.rs`). Main compiles; the renderer packs.

/** Params a filter may declare; each takes one `vec4` slot. */
export const FILTER_PARAM_SLOTS = 24
/** Floats in the `filterParams` block: the slots, then `frame0` (time_s,
 *  frame, seed, 0) and `frame1` (resolution width, height, 0, 0). */
export const FILTER_UNIFORM_FLOATS = (FILTER_PARAM_SLOTS + 2) * 4
/** A param key: lower-case, a letter first, at most 32 characters. */
export const FILTER_PARAM_KEY = /^[a-z][a-z0-9_]{0,31}$/

/** The largest magnitude a packed value keeps. */
export const UNIFORM_ABS_MAX = 1e6

export type FilterParamKind = 'number' | 'color3' | 'toggle'

/** What the compiler needs of one param, in declaration order. */
export interface FilterParamDecl { key: string; kind: FilterParamKind }

/** The declarations of a filter's `params` record, in its key order (the
 *  order the project stores and the slots follow). */
export function filterParamDecls(params: Record<string, { kind: FilterParamKind }>): FilterParamDecl[] {
  return Object.entries(params).map(([key, p]) => ({ key, kind: p.kind }))
}

/** The scalar effect params a declaration stores as: a `color3` key `tint` is
 *  `tint_r`, `tint_g`, `tint_b`; any other key is itself. */
export function storedParamKeys(decl: FilterParamDecl): string[] {
  return decl.kind === 'color3' ? ['_r', '_g', '_b'].map((s) => decl.key + s) : [decl.key]
}

/** The first stored key two declarations share (`tint` as `color3` beside a
 *  `tint_r`), or null: such a definition is refused. */
export function storedKeyCollision(decls: readonly FilterParamDecl[]): string | null {
  const seen = new Set<string>()
  for (const d of decls) {
    for (const k of storedParamKeys(d)) {
      if (seen.has(k)) return k
      seen.add(k)
    }
  }
  return null
}

/** The per-frame context the wrapper hands `shade` as `ctx`. */
export interface FilterFrameContext { time_s: number; frame: number; width: number; height: number; seed: number }

/** Packs one frame's values into the `filterParams` block. `read(storedKey)`
 *  answers the effect's value at this frame; a non-finite one reads as 0. */
export function packFilterUniforms(
  decls: readonly FilterParamDecl[],
  read: (storedKey: string) => number,
  ctx: FilterFrameContext,
  out: Float32Array = new Float32Array(FILTER_UNIFORM_FLOATS),
): Float32Array {
  out.fill(0)
  // Finite as a 32-bit float too: a value past ±3.4e38 would land as an
  // infinity in the block. Bounded like the built-in shader ops' params.
  const num = (v: number) => (Number.isFinite(v) ? Math.min(UNIFORM_ABS_MAX, Math.max(-UNIFORM_ABS_MAX, v)) : 0)
  decls.slice(0, FILTER_PARAM_SLOTS).forEach((d, i) => {
    storedParamKeys(d).forEach((k, c) => { out[i * 4 + c] = num(read(k)) })
  })
  const f = FILTER_PARAM_SLOTS * 4
  out[f] = num(ctx.time_s)
  out[f + 1] = num(ctx.frame)
  out[f + 2] = Number.isFinite(ctx.seed) ? Math.trunc(Math.abs(ctx.seed)) & 0xffffff : 0
  out[f + 4] = num(ctx.width)
  out[f + 5] = num(ctx.height)
  return out
}

/** An effect kind that draws a project filter: `custom.<filter_id>`. */
export const CUSTOM_KIND_PREFIX = 'custom.'

/** The filter id an effect kind names, or null for any other kind. */
export function customFilterId(kind: string): string | null {
  return kind.startsWith(CUSTOM_KIND_PREFIX) && kind.length > CUSTOM_KIND_PREFIX.length ? kind.slice(CUSTOM_KIND_PREFIX.length) : null
}

/** How a project stores one param of its filter (`project.filters[id].params`). */
export interface FilterParamDefLike {
  kind: FilterParamKind
  default: number | readonly number[]
  range: readonly [number, number] | readonly number[]
  step?: number
}

/** A stored effect param's default and range, as the built-in catalog has them. */
export interface StoredParamSpec { default: number; range: [number, number]; step?: number }

/** The stored effect params a filter's definition stands for, with defaults
 *  and ranges: a `color3` key `tint` gives `tint_r`/`_g`/`_b`, each with its
 *  default's component; a `toggle` is 0 or 1. */
export function filterStoredSpecs(params: Readonly<Record<string, FilterParamDefLike>>): Record<string, StoredParamSpec> {
  const out: Record<string, StoredParamSpec> = {}
  for (const [key, def] of Object.entries(params)) {
    const range: [number, number] = def.kind === 'toggle' ? [0, 1] : [Number(def.range[0]), Number(def.range[1])]
    const step = def.kind === 'toggle' ? 1 : def.step
    storedParamKeys({ key, kind: def.kind }).forEach((k, c) => {
      const d = Array.isArray(def.default) ? Number(def.default[c] ?? 0) : Number(def.default)
      out[k] = { default: d, range, ...(step !== undefined ? { step } : {}) }
    })
  }
  return out
}

/** What the renderer knows of a project filter (`ProjectSummary.filters`):
 *  enough to name it, pack its params and tell one version of its source
 *  from another; the source itself stays in main. */
export interface FilterView {
  name: string
  revision: number
  /** `filterVersionKey` of the stored source and params. */
  key: string
  params: Record<string, FilterParamDefLike>
  /** For the Filters panel and the inspector: the filter's category and its
   *  meta summary. Absent in views built before them (tests). */
  category?: string
  summary?: string
}

/** A filter's compiled programs, as main hands them to the renderer. */
export interface CompiledFilterView { key: string; wgsl: string; glsl: string }

/** A short key for one version of a filter: its source and its param
 *  declarations. Two FNV-1a passes (64 bits), plain JS so both sides compute
 *  it; it tells versions apart, it guards nothing. Undo can bring back an
 *  older revision number with another source, so the revision alone cannot. */
export function filterVersionKey(source: string, params: Readonly<Record<string, { kind: FilterParamKind }>>): string {
  const text = JSON.stringify([source, filterParamDecls(params).map((d) => [d.key, d.kind])])
  let a = 0x811c9dc5, b = 0x050c5d1f
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193) >>> 0
    b = Math.imul(b ^ c, 0x01000193 ^ 0x5bd1e995) >>> 0
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')
}

/** The noise seed of an effect instance: FNV-1a of its id, cut to 24 bits so
 *  a float holds it exactly. The same in preview and export; two instances
 *  differ. */
export function filterSeed(effectId: string): number {
  // A received project's effect id may be anything: hash a bounded prefix.
  const id = String(effectId ?? '').slice(0, 64)
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h & 0xffffff
}
