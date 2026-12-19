// What an agent sends to define a project filter (ADR 0174, ADR 0177): its
// name, category, params and meta, checked here before the compiler sees the
// source and before anything is written. The source itself is the compiler's
// to judge (`compileFilter.ts`).
import { FILTER_PARAM_KEY, FILTER_PARAM_SLOTS, UNIFORM_ABS_MAX, filterParamDecls, storedKeyCollision } from '../../shared/filters/contract'
import type { CustomFilter, FilterMeta, FilterParamDef } from '../state/model'
import { McpArgError } from '../state/mcp-commands'
import { FILTER_SOURCE_MAX_BYTES } from '../state/schema6Shapes'

/** The categories a project filter may sit in: the visual picker's groups. */
export const FILTER_CATEGORIES = ['color', 'stylize', 'blur', 'keying'] as const
export const FILTER_NAME_MAX = 80
export const META_SUMMARY_MAX = 300
export const META_ITEM_MAX = 60
export const META_LIST_MAX = 12
export const META_TEXT_MAX = 300
const META_LISTS = ['use_for', 'avoid_for', 'tags', 'mood', 'content', 'pairs_with'] as const

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
// Control characters and the Unicode line and paragraph separators: a name
// or meta string is shown in the UI and read by agents, never as markup.
// eslint-disable-next-line no-control-regex
const UNPRINTABLE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/

function text(v: unknown, field: string, max: number, required: boolean): string | undefined {
  if (v === undefined && !required) return undefined
  if (typeof v !== 'string' || (required && !v.trim())) throw new McpArgError(`${field} must be a ${required ? 'nonempty ' : ''}string`, field)
  if (v.length > max) throw new McpArgError(`${field} is at most ${max} characters`, field)
  if (UNPRINTABLE.test(v)) throw new McpArgError(`${field} holds a control character or a direction mark`, field)
  return v.trim()
}

function list(v: unknown, field: string, required: boolean): string[] {
  if (v === undefined && !required) return []
  if (!Array.isArray(v) || (required && v.length === 0)) throw new McpArgError(`${field} must be a ${required ? 'nonempty ' : ''}list of strings`, field)
  if (v.length > META_LIST_MAX) throw new McpArgError(`${field} holds at most ${META_LIST_MAX} items`, field)
  return v.map((x, i) => text(x, `${field}[${i}]`, META_ITEM_MAX, true)!)
}

/** `meta` as an agent writes it: `summary` and `use_for` required, every
 *  string bounded. `created_at` is the app's, kept from `keep` on an update;
 *  `stored` reads a project file's meta, whose `created_at` is its own. */
export function parseFilterMeta(v: unknown, now: () => Date, keep?: FilterMeta, stored = false): FilterMeta {
  if (!isObj(v)) throw new McpArgError('meta must be an object { summary, use_for, avoid_for?, tags?, mood?, content?, pairs_with?, strength_hint?, source_request? }', 'meta')
  const allowed = new Set<string>(['summary', 'strength_hint', 'source_request', ...META_LISTS, ...(stored ? ['created_at'] : [])])
  for (const k of Object.keys(v)) if (!allowed.has(k)) throw new McpArgError(`meta: unknown field '${k}'${k === 'created_at' ? ' — the app sets it' : ''}`, `meta.${k}`)
  const out: FilterMeta = {
    summary: text(v.summary, 'meta.summary', META_SUMMARY_MAX, true)!,
    use_for: list(v.use_for, 'meta.use_for', true),
    avoid_for: list(v.avoid_for, 'meta.avoid_for', false),
    tags: list(v.tags, 'meta.tags', false),
    mood: list(v.mood, 'meta.mood', false),
    content: list(v.content, 'meta.content', false),
    pairs_with: list(v.pairs_with, 'meta.pairs_with', false),
    strength_hint: text(v.strength_hint, 'meta.strength_hint', META_ITEM_MAX, false) ?? '',
    created_at: stored ? text(v.created_at, 'meta.created_at', META_ITEM_MAX, true)! : keep?.created_at ?? now().toISOString(),
  }
  const request = text(v.source_request, 'meta.source_request', META_TEXT_MAX, false)
  if (request !== undefined) out.source_request = request
  return out
}

function finite(v: unknown, field: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new McpArgError(`${field} must be a finite number`, field)
  if (Math.abs(v) > UNIFORM_ABS_MAX) throw new McpArgError(`${field} is outside ±${UNIFORM_ABS_MAX}`, field)
  return v
}

/** One param definition: `number` and `toggle` take a number default
 *  (`toggle` 0 or 1), `color3` an [r, g, b] default; every default within
 *  its range. */
function parseParamDef(key: string, v: unknown): FilterParamDef {
  const at = `params.${key}`
  if (!isObj(v)) throw new McpArgError(`${at} must be { kind, default, range?, step? }`, at)
  for (const k of Object.keys(v)) if (!['kind', 'default', 'range', 'step'].includes(k)) throw new McpArgError(`${at}: unknown field '${k}'`, `${at}.${k}`)
  const kind = v.kind
  if (kind !== 'number' && kind !== 'color3' && kind !== 'toggle') throw new McpArgError(`${at}.kind must be number, color3 or toggle`, `${at}.kind`)
  let range: [number, number]
  if (kind === 'toggle') range = [0, 1]
  else if (v.range === undefined && kind === 'color3') range = [0, 1]
  else {
    if (!Array.isArray(v.range) || v.range.length !== 2) throw new McpArgError(`${at}.range must be [min, max]`, `${at}.range`)
    range = [finite(v.range[0], `${at}.range[0]`), finite(v.range[1], `${at}.range[1]`)]
    if (!(range[0] < range[1])) throw new McpArgError(`${at}.range must have min below max`, `${at}.range`)
  }
  const inRange = (x: number, field: string) => {
    if (x < range[0] || x > range[1]) throw new McpArgError(`${field} ${x} is outside the range [${range[0]}, ${range[1]}]`, field)
    return x
  }
  let dflt: FilterParamDef['default']
  if (kind === 'color3') {
    if (!Array.isArray(v.default) || v.default.length !== 3) throw new McpArgError(`${at}.default must be [r, g, b]`, `${at}.default`)
    dflt = [0, 1, 2].map((c) => inRange(finite((v.default as unknown[])[c], `${at}.default[${c}]`), `${at}.default[${c}]`)) as [number, number, number]
  } else {
    dflt = inRange(finite(v.default, `${at}.default`), `${at}.default`)
    if (kind === 'toggle' && dflt !== 0 && dflt !== 1) throw new McpArgError(`${at}.default must be 0 or 1`, `${at}.default`)
  }
  const out: FilterParamDef = { kind, default: dflt, range }
  if (v.step !== undefined && kind !== 'toggle') {
    const step = finite(v.step, `${at}.step`)
    if (!(step > 0)) throw new McpArgError(`${at}.step must be positive`, `${at}.step`)
    out.step = step
  }
  return out
}

/** A filter's params record, in the order given (the slot order). */
export function parseFilterParams(v: unknown): Record<string, FilterParamDef> {
  if (v === undefined) return {}
  if (!isObj(v)) throw new McpArgError('params must be an object { "<key>": { kind, default, range?, step? } }', 'params')
  const keys = Object.keys(v)
  if (keys.length > FILTER_PARAM_SLOTS) throw new McpArgError(`a filter declares at most ${FILTER_PARAM_SLOTS} params`, 'params')
  const out: Record<string, FilterParamDef> = {}
  for (const key of keys) {
    if (!FILTER_PARAM_KEY.test(key)) throw new McpArgError(`param key '${key}' must match ${FILTER_PARAM_KEY.source}`, `params.${key}`)
    out[key] = parseParamDef(key, v[key])
  }
  const clash = storedKeyCollision(filterParamDecls(out))
  if (clash !== null) throw new McpArgError(`params store '${clash}' twice (a color3 key k stores k_r, k_g, k_b)`, 'params')
  return out
}

export function parseFilterSource(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) throw new McpArgError('source_wgsl must be the WGSL text defining fn shade(color: vec4f, uv: vec2f) -> vec4f', 'source_wgsl')
  if (Buffer.byteLength(v, 'utf8') > FILTER_SOURCE_MAX_BYTES) throw new McpArgError(`source_wgsl is at most ${FILTER_SOURCE_MAX_BYTES / 1024} KB`, 'source_wgsl')
  return v
}

export function parseFilterName(v: unknown): string {
  return text(v, 'name', FILTER_NAME_MAX, true)!
}

export function parseFilterCategory(v: unknown): CustomFilter['category'] {
  if (v === undefined) return 'stylize'
  if (typeof v !== 'string' || !(FILTER_CATEGORIES as readonly string[]).includes(v)) throw new McpArgError(`category must be one of ${FILTER_CATEGORIES.join(', ')}`, 'category')
  return v
}
