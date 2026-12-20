// What a look is made of (ADR 0177): a name, a chain of effect templates and
// meta. An agent sends templates to `save_look` or a layer lends its chain;
// either way each template is checked here against the project it lands in
// before anything is written, and `apply_look` copies them as effects.
import { BUILTIN_LOOK_PREFIX, BUILTIN_LOOKS, builtinLook } from '../../shared/filters/builtinLooks'
import { customFilterId } from '../../shared/filters/contract'
import { isAudioKind } from '../../shared/audioEffects/catalog'
import type { Animated, Effect, EffectTemplate, Look, Project } from '../state/model'
import { McpArgError, checkEffectPatchAgainst, parseAddEffectParams, parseEffectAsset, parseEffectKind, parseEffectMask, parseObj } from '../state/mcp-commands'
import { mergedMask, type EffectMaskPatch } from '../state/mutations/effects'
import { CommandFailure } from '../state/errors'

export { LOOK_EFFECTS_MAX, LOOKS_MAX } from '../state/schema6Shapes'
import { effectAssetProblem, effectTemplateProblem, LOOK_EFFECTS_MAX, type TemplateRefs } from '../state/schema6Shapes'

/** A template as an agent sends it, shape-checked; the project checks are
 *  `resolveLookTemplates`'s. */
export interface LookTemplateArg {
  kind: string
  enabled: boolean
  params: Record<string, Animated<number>> | null
  asset: { media_id: string } | undefined
  mask: EffectMaskPatch | null
}

/** `effects` of `save_look`: 1..16 templates `{ kind, enabled?, params?,
 *  asset?, mask? }`, params as plain numbers. */
export function parseLookTemplates(v: unknown, field = 'effects'): LookTemplateArg[] {
  if (!Array.isArray(v) || v.length === 0) throw new McpArgError(`${field} must be a nonempty list of { kind, params?, enabled?, asset?, mask? }`, field)
  if (v.length > LOOK_EFFECTS_MAX) throw new McpArgError(`a look holds at most ${LOOK_EFFECTS_MAX} effects`, field)
  return v.map((raw, i) => {
    const at = `${field}[${i}]`
    const o = parseObj(raw, at)
    for (const k of Object.keys(o)) if (!['kind', 'enabled', 'params', 'asset', 'mask'].includes(k)) throw new McpArgError(`${at}: unknown field '${k}' — a template takes kind, enabled, params, asset, mask`, `${at}.${k}`)
    let kind: string
    try { kind = parseEffectKind(o.kind) } catch (e) { throw e instanceof McpArgError ? new McpArgError(`${at}: ${e.message}`, `${at}.kind`) : e }
    if (isAudioKind(kind)) throw new McpArgError(`${at}: a look grades pictures; '${kind}' is an audio effect`, `${at}.kind`)
    if (o.enabled !== undefined && typeof o.enabled !== 'boolean') throw new McpArgError(`${at}.enabled must be a boolean`, `${at}.enabled`)
    let params: Record<string, Animated<number>> | null
    try { params = parseAddEffectParams(o.params, kind) } catch (e) { throw e instanceof McpArgError ? new McpArgError(`${at}: ${e.message}`, `${at}.params`) : e }
    const asset = parseEffectAsset(o.asset, `${at}.asset`)
    if (kind === 'lut' && !asset) throw new McpArgError(`${at}: kind lut needs asset { media_id } of a Lut item`, `${at}.asset`)
    if (kind !== 'lut' && asset) throw new McpArgError(`${at}: only kind lut reads an asset`, `${at}.asset`)
    const mask = o.mask === undefined ? null : parseEffectMask(o.mask, `${at}.mask`, false)
    if (mask && !mask.shape) throw new McpArgError(`${at}.mask needs shape (rect or ellipse)`, `${at}.mask.shape`)
    return { kind, enabled: o.enabled ?? true, params, asset, mask }
  })
}

/** The templates `args` make in project `p`: a project filter's kind names a
 *  filter it holds and its params are that filter's, a LUT names a Lut item
 *  it pools, a mask is complete. Refuses before anything is written. */
export function resolveLookTemplates(p: Project, args: readonly LookTemplateArg[], field = 'effects'): EffectTemplate[] {
  return args.map((t, i) => {
    const at = `${field}[${i}]`
    const fid = customFilterId(t.kind)
    if (fid !== null && !Object.hasOwn(p.filters, fid)) throw new McpArgError(`${at}: unknown filter '${fid}' — effects://catalog lists the project's filters`, `${at}.kind`)
    if (t.params) checkEffectPatchAgainst(t.kind, { params: t.params }, `${at}.params`, p.filters)
    if (t.asset) {
      const item = Object.hasOwn(p.media_pool, t.asset.media_id) ? p.media_pool[t.asset.media_id]! : null
      if (!item || item.kind !== 'Lut') throw new McpArgError(`${at}.asset: ${t.asset.media_id} is not a Lut item of this project`, `${at}.asset`)
    }
    let mask = null
    if (t.mask) {
      try { mask = mergedMask({ kind: t.kind, mask: null }, t.mask) }
      catch (e) { if (e instanceof CommandFailure) throw new McpArgError(`${at}.mask: ${String((e.err as { detail?: string }).detail ?? 'invalid')}`, `${at}.mask`); throw e }
    }
    return {
      kind: t.kind, enabled: t.enabled, params: t.params ? structuredClone(t.params) : {},
      ...(t.asset ? { asset: { media_id: t.asset.media_id } } : {}),
      ...(mask ? { mask } : {}),
    }
  })
}

/** Refuses a look that cannot be applied to project `p` as it stands: one
 *  with no effects (a forced delete_filter or delete_media can empty it), or
 *  a template whose filter or Lut item the project no longer holds, or whose
 *  shape a layer's effect could not take. */
export function checkLookAppliable(p: Project, lookId: string, look: Look): void {
  if (look.effects.length === 0) throw new McpArgError(`look '${lookId}' holds no effects — save_look it again or delete_look it`, 'look_id')
  const refs: TemplateRefs = {
    // A filter's params may have changed since the look was saved; values
    // under keys it no longer declares stay and are ignored, as on a layer.
    customSpecs: (id) => (Object.hasOwn(p.filters, id) ? undefined : null),
    assetProblem: (a) => {
      const shape = effectAssetProblem(a)
      if (shape) return shape
      const id = (a as { media_id?: unknown }).media_id
      return typeof id === 'string' && Object.hasOwn(p.media_pool, id) && p.media_pool[id]!.kind === 'Lut' ? null : 'reads a LUT that is not a Lut item of this project'
    },
    knownKindsOnly: true,
  }
  for (const [i, t] of look.effects.entries()) {
    const problem = effectTemplateProblem(t, refs)
    if (problem) throw new McpArgError(`look '${lookId}': effects[${i}] ${problem}`, 'look_id')
  }
}

/** A layer's chain as templates: each effect without its id, tracks copied
 *  as they are (a keyed param keeps its keys, layer-local). */
export function templatesOfChain(effects: readonly Effect[]): EffectTemplate[] {
  return effects.map((e) => {
    const { id: _id, ...rest } = JSON.parse(JSON.stringify(e)) as Effect
    return rest
  })
}

/** The look named `id`: a built-in (`builtin.<key>`) or the project's own. */
export function lookById(p: Project, id: string): { look: Look; written_by: 'app' | 'project' } | null {
  const b = builtinLook(id)
  if (b) return { look: builtinAsLook(b), written_by: 'app' }
  return Object.hasOwn(p.looks, id) ? { look: p.looks[id]!, written_by: 'project' } : null
}

function builtinAsLook(b: (typeof BUILTIN_LOOKS)[string]): Look {
  return {
    name: b.name,
    effects: b.effects.map((t) => ({ kind: t.kind, enabled: true, params: Object.fromEntries(Object.entries(t.params).map(([k, v]) => [k, { mode: 'Static' as const, value: v }])) })),
    meta: {
      summary: b.meta.summary, use_for: [...b.meta.use_for], avoid_for: [...b.meta.avoid_for], tags: [...b.meta.tags], mood: [...b.meta.mood],
      content: [...b.meta.content], pairs_with: [...b.meta.pairs_with], strength_hint: b.meta.strength_hint, created_at: '',
    },
  }
}

/** Every look an agent can apply: the built-ins, then the project's. */
export function allLooks(p: Project): Array<{ look_id: string; look: Look; written_by: 'app' | 'project' }> {
  return [
    ...Object.entries(BUILTIN_LOOKS).map(([key, b]) => ({ look_id: BUILTIN_LOOK_PREFIX + key, look: builtinAsLook(b), written_by: 'app' as const })),
    ...Object.entries(p.looks).map(([look_id, look]) => ({ look_id, look, written_by: 'project' as const })),
  ]
}

/** Whether `meta` matches a `query` (in name, summary or any list) and holds
 *  every tag of `tags`, case ignored. */
export function metaMatches(name: string, meta: { summary: string; tags: readonly string[] } & Record<string, unknown>, query: string | undefined, tags: readonly string[] | undefined): boolean {
  const lower = (s: unknown) => (typeof s === 'string' ? s.toLocaleLowerCase() : '')
  if (tags && tags.length) {
    const have = new Set((Array.isArray(meta.tags) ? meta.tags : []).map(lower))
    if (!tags.every((t) => have.has(lower(t)))) return false
  }
  if (!query) return true
  const q = lower(query)
  const lists = ['use_for', 'avoid_for', 'tags', 'mood', 'content', 'pairs_with'].flatMap((k) => (Array.isArray(meta[k]) ? (meta[k] as string[]) : []))
  return [name, meta.summary, ...lists].some((s) => lower(s).includes(q))
}
