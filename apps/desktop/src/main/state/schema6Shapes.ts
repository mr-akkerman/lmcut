// Shape checks for the schema-6 fields an untrusted project file carries
// (ADR 0174–0177): an effect's `asset` and `mask`, and the project's `filters`
// and `looks` maps. `parseProject` is otherwise shallow, so these stop a
// malformed file before a walker trips on it, and bound the nesting of the
// maps the native side re-parses (serde_json stops at 128 levels).
import { MASK_TRACKS } from './mutations/animated'
import { canonicalString } from './canonical'
import { parseFilterCategory, parseFilterMeta, parseFilterName, parseFilterParams } from '../filters/filterDefinition'

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The deepest a filter or look record may nest. */
export const LIBRARY_RECORD_MAX_DEPTH = 24
/** A custom filter's source cap (ADR 0174). */
export const FILTER_SOURCE_MAX_BYTES = 64 * 1024
/** A custom filter's parameter cap (ADR 0174). */
export const FILTER_PARAMS_MAX = 24
/** The most filters a project holds: each compiles when the project opens. */
export const FILTERS_MAX = 64
const FILTER_FIELDS = new Set(['name', 'category', 'source_wgsl', 'params', 'meta', 'revision'])

/** Why `track` is not an `Animated<number>`, or null. Keyframe records are
 *  `refuseRetiredKeyframeShape`'s; this checks the envelope and the values. */
export function numberTrackProblem(track: unknown): string | null {
  if (!isObj(track)) return 'is not a track object'
  if (track.mode === 'Static') return typeof track.value === 'number' && Number.isFinite(track.value) ? null : 'needs a finite number value'
  if (track.mode !== 'Keyframed') return 'has a mode other than Static or Keyframed'
  if (!Array.isArray(track.value)) return 'is Keyframed without a key list'
  for (const k of track.value) if (!isObj(k) || typeof k.value !== 'number' || !Number.isFinite(k.value)) return 'has a key without a finite number value'
  return null
}

/** Why `asset` is not null or exactly `{ media_id: <uuid> }`, or null. */
export function effectAssetProblem(asset: unknown): string | null {
  if (asset == null) return null
  if (!isObj(asset)) return 'asset must be an object'
  const keys = Object.keys(asset)
  if (keys.length !== 1 || keys[0] !== 'media_id' || typeof asset.media_id !== 'string' || !UUID.test(asset.media_id))
    return 'asset must be exactly { media_id: <media uuid> }'
  return null
}

/** Why `mask` is not null or a rect / ellipse mask with its seven number
 *  tracks and nothing else, or null. */
export function effectMaskProblem(mask: unknown): string | null {
  if (mask == null) return null
  if (!isObj(mask)) return 'mask must be an object'
  if (mask.shape !== 'rect' && mask.shape !== 'ellipse') return 'mask shape must be rect or ellipse'
  for (const k of Object.keys(mask)) if (k !== 'shape' && !(MASK_TRACKS as readonly string[]).includes(k)) return `mask has an unknown field ${k}`
  for (const k of MASK_TRACKS) {
    const problem = numberTrackProblem(mask[k])
    if (problem) return `mask.${k} ${problem}`
  }
  return null
}

/** True when `v` nests deeper than `max` objects or arrays. Iterative, so a
 *  hostile depth cannot overflow the stack. */
export function nestsDeeperThan(v: unknown, max: number): boolean {
  const stack: Array<[unknown, number]> = [[v, 0]]
  while (stack.length) {
    const [x, d] = stack.pop()!
    if (x === null || typeof x !== 'object') continue
    if (d >= max) return true
    for (const c of Object.values(x as object)) stack.push([c, d + 1])
  }
  return false
}

const metaProblem = (meta: unknown): string | null => (isObj(meta) ? null : 'meta must be an object')

/** Why the `filters` map is malformed, or null: each entry a custom filter
 *  with a name, a source within its cap, at most 24 params and a meta. The
 *  source itself is the compiler's to judge. */
export function filtersProblem(filters: Record<string, unknown>): string | null {
  if (Object.keys(filters).length > FILTERS_MAX) return `a project holds at most ${FILTERS_MAX} filters`
  for (const [id, f] of Object.entries(filters)) {
    const at = `filters[${id}]`
    // Lowercase, as `custom.<filter_id>` names it.
    if (!UUID.test(id) || id !== id.toLowerCase()) return `${at}: a filter id is a lowercase uuid`
    if (!isObj(f)) return `${at} must be an object`
    for (const k of Object.keys(f)) if (!FILTER_FIELDS.has(k)) return `${at} has an unknown field ${k}`
    if (nestsDeeperThan(f, LIBRARY_RECORD_MAX_DEPTH)) return `${at} nests too deep`
    if (typeof f.source_wgsl !== 'string' || Buffer.byteLength(f.source_wgsl, 'utf8') > FILTER_SOURCE_MAX_BYTES) return `${at}.source_wgsl must be a string of at most 64 KB`
    if (!isObj(f.params) || Object.keys(f.params).length > FILTER_PARAMS_MAX) return `${at}.params must be an object of at most ${FILTER_PARAMS_MAX} entries`
    if (!Number.isInteger(f.revision) || (f.revision as number) < 1) return `${at}.revision must be a positive integer`
    // The same bounds MCP holds a definition to (filterDefinition.ts): a
    // received file is no more trusted than an agent.
    try {
      parseFilterName(f.name)
      if (typeof f.category !== 'string') return `${at}.category must be a string`
      parseFilterCategory(f.category)
      // Parsed in place: the stored record is what the parser would answer.
      const params = parseFilterParams(f.params)
      if (canonicalString(params) !== canonicalString(f.params)) return `${at}.params holds a field or value its kind does not take`
      if (canonicalString(parseFilterMeta(f.meta, () => new Date(0), undefined, true)) !== canonicalString(f.meta)) return `${at}.meta lacks a field or holds one untrimmed`
    } catch (e) {
      return `${at}: ${e instanceof Error ? e.message : String(e)}`
    }
  }
  return null
}

/** Why the `looks` map is malformed, or null: each entry a name, a list of
 *  effect templates (kind, params, valid asset and mask) and a meta. */
export function looksProblem(looks: Record<string, unknown>): string | null {
  for (const [id, l] of Object.entries(looks)) {
    const at = `looks[${id}]`
    if (!isObj(l)) return `${at} must be an object`
    if (nestsDeeperThan(l, LIBRARY_RECORD_MAX_DEPTH)) return `${at} nests too deep`
    if (typeof l.name !== 'string') return `${at}.name must be a string`
    if (!Array.isArray(l.effects)) return `${at}.effects must be an array`
    for (const [i, e] of l.effects.entries()) {
      if (!isObj(e) || typeof e.kind !== 'string' || !isObj(e.params)) return `${at}.effects[${i}] needs a kind and params`
      for (const [k, t] of Object.entries(e.params)) {
        const p = numberTrackProblem(t)
        if (p) return `${at}.effects[${i}].params.${k} ${p}`
      }
      const p = effectAssetProblem(e.asset) ?? effectMaskProblem(e.mask)
      if (p) return `${at}.effects[${i}]: ${p}`
    }
    const m = metaProblem(l.meta)
    if (m) return `${at}.${m}`
  }
  return null
}

/** A pool item's `metadata.lut` (ADR 0175): exactly `{ dims: 1 | 3, size,
 *  title }` within the import's bounds, or absent / null. Checked on load so
 *  a hand-edited file cannot carry an arbitrary tree into the pool (and on to
 *  the native side, which reads it as plain JSON). */
export function lutMetaProblems(pool: Record<string, unknown>): string | null {
  for (const [id, item] of Object.entries(pool)) {
    const meta = (item as { metadata?: { lut?: unknown } } | null)?.metadata?.lut
    if (meta === undefined || meta === null) continue
    const at = `media_pool[${id}].metadata.lut`
    if (typeof meta !== 'object' || Array.isArray(meta)) return `${at} must be an object`
    const m = meta as Record<string, unknown>
    const extra = Object.keys(m).filter((k) => k !== 'dims' && k !== 'size' && k !== 'title')
    if (extra.length) return `${at} has unknown field ${extra[0]}`
    if (m.dims !== 1 && m.dims !== 3) return `${at}.dims must be 1 or 3`
    const cap = m.dims === 3 ? 65 : 4096
    if (!Number.isInteger(m.size) || (m.size as number) < 2 || (m.size as number) > cap) return `${at}.size must be an integer from 2 to ${cap}`
    if (m.title !== null && (typeof m.title !== 'string' || m.title.length > 200)) return `${at}.title must be a string of at most 200 characters, or null`
  }
  return null
}
