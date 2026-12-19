// Shape checks for the schema-6 fields an untrusted project file carries
// (ADR 0174–0177): an effect's `asset` and `mask`, and the project's `filters`
// and `looks` maps. `parseProject` is otherwise shallow, so these stop a
// malformed file before a walker trips on it, and bound the nesting of the
// maps the native side re-parses (serde_json stops at 128 levels).
import { MASK_TRACKS } from './mutations/animated'
import { canonicalString, sortKeys } from './canonical'
import { parseFilterCategory, parseFilterMeta, parseFilterName, parseFilterParams } from '../filters/filterDefinition'
import { MASK_RANGES, type MaskField } from '../../shared/effects/mask'
import { keyTimeExact, validateTimeFraction } from '../../renderer/layerTiming'
import { compareTime } from '../../renderer/timeMapping'
import type { ExactTime } from '../../shared/timeMapping'
import type { Keyframe } from '../../shared/keyframe'
import { effectParamSpecs } from '../../shared/effects/params'
import { isAudioKind } from '../../shared/audioEffects/catalog'

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Key order ignored, every value verbatim (created_at included). */
export const exactString = (v: unknown): string => JSON.stringify(sortKeys(v))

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
      if (exactString(parseFilterMeta(f.meta, () => new Date(0), undefined, true)) !== exactString(f.meta)) return `${at}.meta lacks a field or holds one untrimmed`
    } catch (e) {
      return `${at}: ${e instanceof Error ? e.message : String(e)}`
    }
  }
  return null
}

const EXTRAPOLATES = new Set(['Hold', 'Loop', 'PingPong', 'Offset', 'Continue'])
const EASE_DIRS = new Set(['In', 'Out', 'InOut'])
const KEY_FIELDS = new Set(['id', 't_us', 'time_fraction', 'value', 'in', 'out', 'continuity', 'segment'])
const exactKeys = (o: Record<string, unknown>, keys: readonly string[]) => Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k))
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function segmentProblem(s: unknown): string | null {
  if (!isObj(s)) return 'segment must be an object'
  switch (s.kind) {
    case 'Spline': case 'Hold': case 'Linear': return exactKeys(s, ['kind']) ? null : 'segment has an unknown field'
    case 'Bounce': return exactKeys(s, ['kind', 'dir']) && EASE_DIRS.has(s.dir as string) ? null : 'segment Bounce needs dir In | Out | InOut'
    case 'Elastic': return exactKeys(s, ['kind', 'dir', 'amplitude', 'period']) && EASE_DIRS.has(s.dir as string) && finite(s.amplitude) && s.amplitude >= 1 && finite(s.period) && s.period > 0
      ? null : 'segment Elastic needs dir, amplitude >= 1 and period > 0'
    default: return 'segment kind must be Spline | Hold | Linear | Elastic | Bounce'
  }
}

/** Why `track` is not a stored `Animated<number>` exactly as the app writes
 *  it — every key record whole, keys in time order, values within `range` —
 *  or null. For tracks carried outside a layer (a look's templates, a library
 *  entry), which the layer walkers in `parseProject` never see. */
export function storedTrackProblem(track: unknown, range?: readonly [number, number]): string | null {
  if (!isObj(track)) return 'is not a track object'
  const inRange = (v: number) => !range || (v >= range[0] && v <= range[1])
  if (track.mode === 'Static') {
    if (!exactKeys(track, ['mode', 'value']) || !finite(track.value)) return 'must be { mode: Static, value: <finite number> }'
    return inRange(track.value) ? null : 'is outside its range'
  }
  if (track.mode !== 'Keyframed' || !exactKeys(track, ['mode', 'value', 'extrapolate'])) return 'must be a Static or Keyframed track'
  const ex = track.extrapolate
  if (!isObj(ex) || !exactKeys(ex, ['before', 'after']) || !EXTRAPOLATES.has(ex.before as string) || !EXTRAPOLATES.has(ex.after as string)) return 'has an invalid extrapolate'
  if (!Array.isArray(track.value) || track.value.length === 0 || track.value.length > 10_000) return 'is Keyframed without keys'
  let prev: ExactTime | null = null
  const ids = new Set<string>()
  for (const k of track.value) {
    if (!isObj(k)) return 'has a key that is not an object'
    for (const f of Object.keys(k)) if (!KEY_FIELDS.has(f)) return `has a key with an unknown field ${f}`
    if (typeof k.id !== 'string' || !UUID.test(k.id)) return 'has a key without a uuid id'
    if (ids.has(k.id)) return 'has two keys with one id'
    ids.add(k.id)
    if (!Number.isSafeInteger(k.t_us)) return 'has a key whose t_us is not an integer'
    // Exact, as validate() reads it: a fraction in lowest terms within 0..1,
    // keys compared without rounding.
    let t: ExactTime
    try {
      if (k.time_fraction !== undefined) {
        const tf = k.time_fraction
        if (!isObj(tf) || !exactKeys(tf, ['num', 'den'])) return 'has a key with an invalid time_fraction'
        validateTimeFraction(tf as unknown as ExactTime)
      }
      t = keyTimeExact(k as unknown as Pick<Keyframe<unknown>, 't_us' | 'time_fraction'>)
    } catch { return 'has a key with an invalid time_fraction' }
    if (prev !== null && compareTime(t, prev) <= 0) return 'has keys out of time order'
    prev = t
    if (!finite(k.value) || !inRange(k.value)) return 'has a key value that is not finite or outside its range'
    for (const side of ['in', 'out'] as const) {
      const tg = k[side]
      if (!isObj(tg) || !exactKeys(tg, ['x', 'y', 'mode']) || !finite(tg.x) || !finite(tg.y) || (tg.mode !== 'Auto' && tg.mode !== 'Free')) return `has a key with an invalid ${side} tangent`
    }
    if (k.continuity !== 'Smooth' && k.continuity !== 'Broken') return 'has a key with an invalid continuity'
    const sp = segmentProblem(k.segment)
    if (sp) return `has a key whose ${sp}`
  }
  return null
}

/** How a template's references resolve where it is stored: the param specs
 *  of a `custom.` kind (`undefined` when the store cannot tell, null when it
 *  holds no such filter) and whether its asset is well formed. */
export interface TemplateRefs {
  customSpecs: (filterRef: string) => Record<string, { range: readonly [number, number] }> | null | undefined
  assetProblem: (asset: unknown) => string | null
  /** Refuse a kind no catalog of this build knows. */
  knownKindsOnly: boolean
}

/** Why `t` is not an effect template as a look stores it — `{ kind, enabled,
 *  params, asset?, mask? }`, a picture kind, every param one of its kind's
 *  within range, every track whole — or null. */
export function effectTemplateProblem(t: unknown, refs: TemplateRefs): string | null {
  if (!isObj(t)) return 'must be an object'
  for (const k of Object.keys(t)) if (!['kind', 'enabled', 'params', 'asset', 'mask'].includes(k)) return `has an unknown field ${k}`
  if (typeof t.kind !== 'string' || typeof t.enabled !== 'boolean' || !isObj(t.params)) return 'needs kind, enabled and params'
  if (isAudioKind(t.kind)) return `kind ${t.kind} is an audio effect, not a picture grade`
  let specs: Record<string, { range: readonly [number, number] }> | null | undefined
  if (t.kind.startsWith('custom.')) {
    specs = refs.customSpecs(t.kind.slice('custom.'.length))
    if (specs === null) return 'names a filter that is not here'
  } else {
    specs = effectParamSpecs(t.kind) ?? undefined
    if (specs === undefined && refs.knownKindsOnly) return `kind ${t.kind} is not a picture effect`
  }
  for (const [pk, track] of Object.entries(t.params)) {
    const spec = specs && Object.hasOwn(specs, pk) ? specs[pk] : undefined
    if (specs && !spec) return `params.${pk} is not a param of ${t.kind}`
    const p = storedTrackProblem(track, spec?.range)
    if (p) return `params.${pk} ${p}`
  }
  if (t.kind === 'lut') {
    if (t.asset == null) return 'kind lut needs its asset'
    const a = refs.assetProblem(t.asset)
    if (a) return a
  } else if (t.asset !== undefined && t.asset !== null) return 'only kind lut reads an asset'
  if (t.mask != null) {
    const m = t.mask
    if (!isObj(m) || (m.shape !== 'rect' && m.shape !== 'ellipse')) return 'mask shape must be rect or ellipse'
    if (!exactKeys(m, ['shape', ...MASK_TRACKS])) return 'mask must hold shape and its seven tracks, nothing else'
    for (const f of MASK_TRACKS) {
      const p = storedTrackProblem(m[f], MASK_RANGES[f as MaskField])
      if (p) return `mask.${f} ${p}`
    }
  }
  return null
}

/** A look holds at most this many effects, and a project this many looks
 *  (ADR 0177). */
export const LOOK_EFFECTS_MAX = 16
export const LOOKS_MAX = 64
const LOOK_FIELDS = ['name', 'effects', 'meta']

/** Why the `looks` map is malformed, or null: each entry a bounded name, up
 *  to 16 effect templates held to `effectTemplateProblem` (a project filter
 *  one of `filters`), and a meta as `save_look` writes it. */
export function looksProblem(looks: Record<string, unknown>, filters: Record<string, unknown> = {}): string | null {
  if (Object.keys(looks).length > LOOKS_MAX) return `a project holds at most ${LOOKS_MAX} looks`
  const refs: TemplateRefs = {
    // Present is enough: update_filter may change a filter's params after a
    // look was saved, and values under keys it no longer declares are
    // ignored, as on a layer.
    customSpecs: (id) => (Object.hasOwn(filters, id) ? undefined : null),
    assetProblem: effectAssetProblem,
    knownKindsOnly: false,
  }
  for (const [id, l] of Object.entries(looks)) {
    const at = `looks[${id}]`
    if (!UUID.test(id) || id !== id.toLowerCase()) return `${at}: a look id is a lowercase uuid`
    if (!isObj(l)) return `${at} must be an object`
    for (const k of Object.keys(l)) if (!LOOK_FIELDS.includes(k)) return `${at} has an unknown field ${k}`
    if (nestsDeeperThan(l, LIBRARY_RECORD_MAX_DEPTH)) return `${at} nests too deep`
    if (!Array.isArray(l.effects) || l.effects.length > LOOK_EFFECTS_MAX) return `${at}.effects must be a list of at most ${LOOK_EFFECTS_MAX}`
    for (const [i, e] of l.effects.entries()) {
      const p = effectTemplateProblem(e, refs)
      if (p) return `${at}.effects[${i}] ${p}`
    }
    try {
      if (parseFilterName(l.name) !== l.name) return `${at}.name is untrimmed`
      if (exactString(parseFilterMeta(l.meta, () => new Date(0), undefined, true)) !== exactString(l.meta)) return `${at}.meta lacks a field or holds one untrimmed`
    } catch (e) {
      return `${at}: ${e instanceof Error ? e.message : String(e)}`
    }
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
