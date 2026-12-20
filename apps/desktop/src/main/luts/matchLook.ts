// apps/desktop/src/main/luts/matchLook.ts
//
// `match_look`: measure a reference picture and a target layer's frames,
// fit a colour transfer between them (`shared/look/transfer.ts`), bake it
// into a 33³ LUT pool item and put a `lut` effect reading it on the target
// (ADR 0175). The pictures come through the host (source frames, export-path
// stills), so this module runs in a test with fakes for all of them.

import { isNormRect, type NormRect, type RgbaImage } from '../../shared/look/analyze'
import { fitTransfer, labSummary, lookDistance, lookSamples, mergeSamples, samplesThroughCube, transferCube, type LabSummary } from '../../shared/look/transfer'
import type { Project, Uuid } from '../state/model'
import { mapCommandError, McpArgError, type McpCallResult, type McpToolErrorJson } from '../state/mcp-commands'
import { checkLayerEditable } from '../state/mutations/helpers'
import { CommandFailure } from '../state/errors'
import { lutFileStem, LUT_NAME_ARG_MAX } from './createLut'

/** Frames of the target read at most; three when none are named. */
export const MATCH_TARGET_MAX_TIMES = 6
/** The transfer's strength when none is asked: most of the way, never all. */
export const MATCH_DEFAULT_STRENGTH = 0.75

export type MatchReference = { media_id: string; src_us: number; rect?: NormRect } | { t_us: number; rect?: NormRect }

export interface MatchLookArgs {
  reference: MatchReference
  target: { layer_id: string; t_us?: number[]; rect?: NormRect }
  strength: number
  /** Where the effect goes: the target layer, or a new Adjustment layer
   *  over the target's span in its composition (ADR 0176), which grades
   *  everything beneath it there. */
  apply_to: 'layer' | 'adjustment'
  /** A `lut` effect already on the target to point at the new table instead
   *  of adding another (a second pass after a first `match_look`). */
  effect_id?: string
  name?: string
}

function unknownKeys(o: Record<string, unknown>, allowed: string[], where: string): void {
  const extra = Object.keys(o).filter((k) => !allowed.includes(k))
  if (extra.length) throw new McpArgError(`${where} takes only ${allowed.join(', ')}; got ${extra.join(', ')}`, where)
}

function parseRect(v: unknown, field: string): NormRect | undefined {
  if (v === undefined) return undefined
  if (v !== null && typeof v === 'object') unknownKeys(v as Record<string, unknown>, ['x', 'y', 'w', 'h'], field)
  if (!isNormRect(v)) throw new McpArgError(`${field} must be { x, y, w, h } in 0..1 with w, h > 0, inside the frame`, field)
  const { x, y, w, h } = v
  return { x, y, w, h }
}

const isTime = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0

/** The tool's arguments, checked; throws McpArgError naming the field. */
export function parseMatchLookArgs(a: Record<string, unknown>): MatchLookArgs {
  unknownKeys(a, ['reference', 'target', 'strength', 'apply_to', 'effect_id', 'name'], 'match_look')
  const ref = a.reference as Record<string, unknown> | undefined
  if (!ref || typeof ref !== 'object' || Array.isArray(ref)) throw new McpArgError('reference must be { media_id, src_us?, rect? } or { t_us, rect? }', 'reference')
  let reference: MatchReference
  if (ref.media_id !== undefined) {
    unknownKeys(ref, ['media_id', 'src_us', 'rect'], 'reference')
    if (typeof ref.media_id !== 'string' || !ref.media_id) throw new McpArgError('reference.media_id must be a media id from project://media', 'reference.media_id')
    if (ref.src_us !== undefined && !isTime(ref.src_us)) throw new McpArgError('reference.src_us must be a non-negative integer (source µs)', 'reference.src_us')
    reference = { media_id: ref.media_id, src_us: (ref.src_us as number | undefined) ?? 0, ...(ref.rect !== undefined ? { rect: parseRect(ref.rect, 'reference.rect')! } : {}) }
  } else if (ref.t_us !== undefined) {
    unknownKeys(ref, ['t_us', 'rect'], 'reference')
    if (!isTime(ref.t_us)) throw new McpArgError('reference.t_us must be a non-negative integer (timeline µs)', 'reference.t_us')
    reference = { t_us: ref.t_us, ...(ref.rect !== undefined ? { rect: parseRect(ref.rect, 'reference.rect')! } : {}) }
  } else throw new McpArgError('reference needs media_id (a pooled still or video frame) or t_us (a timeline frame)', 'reference')
  const tgt = a.target as Record<string, unknown> | undefined
  if (!tgt || typeof tgt !== 'object' || Array.isArray(tgt)) throw new McpArgError('target must be { layer_id, t_us?, rect? }', 'target')
  unknownKeys(tgt, ['layer_id', 't_us', 'rect'], 'target')
  if (typeof tgt.layer_id !== 'string' || !tgt.layer_id) throw new McpArgError('target.layer_id must be a layer id from project://tracks', 'target.layer_id')
  if (tgt.t_us !== undefined && (!Array.isArray(tgt.t_us) || !tgt.t_us.length || tgt.t_us.length > MATCH_TARGET_MAX_TIMES || !tgt.t_us.every(isTime))) {
    throw new McpArgError(`target.t_us must be 1 to ${MATCH_TARGET_MAX_TIMES} non-negative integers (timeline µs)`, 'target.t_us')
  }
  const strength = a.strength === undefined ? MATCH_DEFAULT_STRENGTH : a.strength
  if (typeof strength !== 'number' || !Number.isFinite(strength) || strength < 0 || strength > 1) throw new McpArgError('strength must be a number from 0 to 1', 'strength')
  if (a.apply_to !== undefined && a.apply_to !== 'layer' && a.apply_to !== 'adjustment') throw new McpArgError("apply_to must be 'layer' (the target layer) or 'adjustment' (a new Adjustment layer over the target's span)", 'apply_to')
  if (a.apply_to === 'adjustment' && a.effect_id !== undefined) throw new McpArgError("effect_id repoints a lut effect on the target layer; with apply_to 'adjustment' a new layer is made, so send one or the other", 'effect_id')
  if (a.effect_id !== undefined && (typeof a.effect_id !== 'string' || !a.effect_id)) throw new McpArgError('effect_id must be the id of a lut effect on the target layer', 'effect_id')
  if (a.name !== undefined && (typeof a.name !== 'string' || !a.name.trim() || a.name.length > LUT_NAME_ARG_MAX)) throw new McpArgError(`name must be a nonempty string of at most ${LUT_NAME_ARG_MAX} characters`, 'name')
  return {
    reference,
    target: { layer_id: tgt.layer_id, ...(tgt.t_us ? { t_us: [...new Set(tgt.t_us as number[])] } : {}), ...(tgt.rect !== undefined ? { rect: parseRect(tgt.rect, 'target.rect')! } : {}) },
    strength,
    apply_to: a.apply_to === 'adjustment' ? 'adjustment' : 'layer',
    ...(a.effect_id !== undefined ? { effect_id: a.effect_id as string } : {}),
    ...(a.name !== undefined ? { name: a.name as string } : {}),
  }
}

export interface MatchLookDeps {
  snapshot(): Project
  /** One source frame of a pooled Video or Image item, the item's own bytes
   *  (refused when the file is missing or changed), as `analyze_look` reads it. */
  sourceImage(mediaId: string, srcUs: number): Promise<RgbaImage>
  /** Root-timeline frames as export draws them; with `offEffectIds`, drawn
   *  with those effects switched off. */
  timelineImages(timesUs: number[], width: number, offEffectIds?: string[]): Promise<Array<{ t_us: number; image: RgbaImage }>>
  /** Throws when the project was replaced or closed, or an export started,
   *  since the call began: nothing is written then. */
  assertCurrent(): void
  importGenerated(fileName: string, text: string): Promise<{ mediaId: string }>
  mcpCall(name: string, argsJson: string): McpCallResult
}

export interface MatchLookRecord extends Record<string, unknown> {
  lut_media_id: string
  effect_id: string
  layer_id: string
  /** The Adjustment layer made for `apply_to: 'adjustment'`, which holds the
   *  effect; absent when the effect went on the target. */
  adjustment_layer_id?: string
  /** `added` a new effect, or `updated` the one `effect_id` named. */
  effect: 'added' | 'updated'
  strength: number
  t_target_us: number[]
  reference: LabSummary
  before: LabSummary
  after: LabSummary
  /** `lookDistance` to the reference, before and after: lower is closer. */
  distance: { before: number; after: number }
}

type Layer = Project['compositions'][string]['tracks'][number]['layers'][number]
type Track = Project['compositions'][string]['tracks'][number]

/** A refusal that keeps the command layer's own error (its code and data:
 *  `LayerLocked`, `TrackLocked`, a commit's own refusal), answered as is. */
export class MatchLookRefusal extends Error {
  constructor(readonly json: McpToolErrorJson) { super(json.message); this.name = 'MatchLookRefusal' }
}

/** Where the target is: its layer and track, and its span when it sits on
 *  the root timeline (a Group's layers have no root span to sample by default). */
function findTarget(p: Project, id: string): { layer: Layer; track: Track; compositionId: string; rootSpan: [number, number] | null } {
  for (const [compId, comp] of Object.entries(p.compositions)) for (const t of comp.tracks) for (const l of t.layers) {
    if (l.id === id) return { layer: l, track: t, compositionId: compId, rootSpan: compId === p.root_id ? [l.t_start_us, l.t_end_us] : null }
  }
  throw new McpArgError(`target.layer_id ${id} is not a layer of this project; read project://tracks for ids`, 'target.layer_id')
}

/** The target as it stands in `p`, checked for this call: a visible,
 *  editable visual layer, and `effect_id` (when given) a lut effect of it.
 *  Run before any picture is read and again before anything is written. */
function checkTarget(p: Project, a: MatchLookArgs) {
  const found = findTarget(p, a.target.layer_id)
  const { layer, track } = found
  if (layer.params.kind === 'Audio') throw new McpArgError(`layer ${layer.id} is Audio: match_look grades a visual layer`, 'target.layer_id')
  try { checkLayerEditable(p, layer.id as Uuid) } catch (e) {
    if (e instanceof CommandFailure) throw new MatchLookRefusal(mapCommandError(e.err, 'match_look'))
    throw e
  }
  // A hidden layer is not in the frames: the transfer would be fitted to
  // whatever shows beneath it.
  if (!layer.enabled) throw new McpArgError(`layer ${layer.id} is disabled: enable it (set_layer_flags) before matching its look`, 'target.layer_id')
  if (!track.enabled) throw new McpArgError(`layer ${layer.id} sits on disabled track ${track.id}: enable the track (set_track_flags) before matching its look`, 'target.layer_id')
  let effect: Layer['effects'][number] | undefined
  if (a.effect_id !== undefined) {
    effect = layer.effects.find((e) => e.id === a.effect_id)
    if (!effect) throw new McpArgError(`effect_id ${a.effect_id} is not an effect of layer ${layer.id}`, 'effect_id')
    if (effect.kind !== 'lut') throw new McpArgError(`effect ${a.effect_id} is ${effect.kind}: effect_id names a lut effect to repoint`, 'effect_id')
  }
  return { ...found, effect }
}

/** The analysis width a region keeps ~640 px across at (`analyze_look`'s rule). */
const widthFor = (rect?: NormRect) => (rect ? Math.min(1920, Math.ceil(640 / rect.w)) : 640)

/** Run `match_look`. Arguments come checked (`parseMatchLookArgs`). */
export async function matchLook(a: MatchLookArgs, deps: MatchLookDeps): Promise<MatchLookRecord> {
  const snap = deps.snapshot()
  const { layer, rootSpan } = checkTarget(snap, a)
  if ('t_us' in a.reference) {
    const root = snap.compositions[snap.root_id]!
    if (a.reference.t_us >= root.duration_us) throw new McpArgError(`reference.t_us ${a.reference.t_us} is past the end of the timeline (${root.duration_us} µs)`, 'reference.t_us')
  }
  let times = a.target.t_us
  if (!times) {
    if (!rootSpan) throw new McpArgError(`layer ${layer.id} is inside a Group: pass target.t_us (root timeline times where it shows)`, 'target.t_us')
    const [t0, t1] = rootSpan
    times = [...new Set([0.25, 0.5, 0.75].map((f) => Math.floor(t0 + (t1 - t0) * f)))]
  } else if (rootSpan) {
    const outside = times.filter((t) => t < rootSpan[0] || t >= rootSpan[1])
    if (outside.length) throw new McpArgError(`target.t_us ${outside.join(', ')} lie outside layer ${layer.id} (${rootSpan[0]}..${rootSpan[1]} µs)`, 'target.t_us')
  }
  // The reference, then the target as the LUT will see it: the layer with its
  // own effects, less the table this call repoints.
  const refImage = 'media_id' in a.reference
    ? await deps.sourceImage(a.reference.media_id, a.reference.src_us)
    : (await deps.timelineImages([a.reference.t_us], widthFor(a.reference.rect)))[0]!.image
  const refSamples = lookSamples(refImage, a.reference.rect)
  const targetFrames = await deps.timelineImages(times, widthFor(a.target.rect), a.effect_id ? [a.effect_id] : undefined)
  const targetSamples = mergeSamples(targetFrames.map((f) => lookSamples(f.image, a.target.rect)))

  let model
  try { model = fitTransfer(targetSamples, refSamples, a.strength) } catch (e) {
    const msg = (e as Error).message
    throw new McpArgError(msg, msg.startsWith('the reference') ? 'reference' : 'target')
  }
  const refLabel = 'media_id' in a.reference ? snap.media_pool[a.reference.media_id]?.label ?? 'reference' : `frame ${a.reference.t_us}`
  const stem = lutFileStem(a.name ?? `Match ${refLabel}`)
  const cube = transferCube(model, stem)

  // The pictures took seconds: the project, the export state and the target
  // are read again before anything is written.
  deps.assertCurrent()
  const { effect } = checkTarget(deps.snapshot(), a)
  // A repointed effect keeps its intensity; `after` mixes by a static one,
  // as drawn (a keyframed intensity is reported at full).
  const iv = effect?.params.intensity
  const intensity = iv && iv.mode === 'Static' && typeof iv.value === 'number' ? Math.min(100, Math.max(0, iv.value)) / 100 : 1
  const reference = labSummary(refSamples), before = labSummary(targetSamples), after = labSummary(samplesThroughCube(targetSamples, cube, intensity))

  const { mediaId } = await deps.importGenerated(`${stem}.cube`, cube)
  deps.assertCurrent()
  const asset = { media_id: mediaId }
  if (a.apply_to === 'adjustment') {
    // The import took time too: the target's span and composition as they
    // stand now. Its lane sits right above the top picture lane there.
    let target
    try { target = checkTarget(deps.snapshot(), a) } catch (e) {
      const made = `the LUT ${mediaId} was made (it stays in the pool), but its Adjustment layer was refused: `
      if (e instanceof MatchLookRefusal) throw new MatchLookRefusal({ ...e.json, message: made + e.json.message })
      if (e instanceof McpArgError) throw new McpArgError(made + e.message, e.field)
      throw e
    }
    const { layer: current, compositionId } = target
    const placed = deps.mcpCall('add_layers', JSON.stringify({ composition_id: compositionId, layers: [{ t_start_us: current.t_start_us, t_end_us: current.t_end_us, label: stem, content: { kind: 'adjustment' } }] }))
    if (!placed.ok) throw new MatchLookRefusal({ ...placed.error, message: `the LUT ${mediaId} was made (it stays in the pool), but its Adjustment layer was refused: ${placed.error.message}` })
    const adjustmentId = (placed.result.structuredContent?.layers as Array<{ layer_id: string }> | undefined)?.[0]?.layer_id
    if (!adjustmentId) throw new Error('add_layers answered without the new layer id')
    const added = deps.mcpCall('add_effect', JSON.stringify({ layer_id: adjustmentId, kind: 'lut', asset }))
    if (!added.ok) throw new MatchLookRefusal({ ...added.error, message: `the LUT ${mediaId} and Adjustment layer ${adjustmentId} were made, but its effect was refused: ${added.error.message}` })
    return {
      lut_media_id: mediaId, effect_id: added.result.structuredContent?.effect_id as string, layer_id: layer.id, adjustment_layer_id: adjustmentId, effect: 'added',
      strength: a.strength, t_target_us: targetFrames.map((f) => f.t_us),
      reference, before, after, distance: { before: lookDistance(before, reference), after: lookDistance(after, reference) },
    }
  }
  // A repointed effect is switched on: a table nobody sees is no match.
  const r = a.effect_id
    ? deps.mcpCall('update_effect', JSON.stringify({ layer_id: layer.id, effect_id: a.effect_id, patch: { asset, enabled: true } }))
    : deps.mcpCall('add_effect', JSON.stringify({ layer_id: layer.id, kind: 'lut', asset }))
  if (!r.ok) throw new MatchLookRefusal({ ...r.error, message: `the LUT ${mediaId} was made (it stays in the pool), but its effect was refused: ${r.error.message}` })
  const effectId = a.effect_id ?? (r.result.structuredContent?.effect_id as string)
  return {
    lut_media_id: mediaId, effect_id: effectId, layer_id: layer.id, effect: a.effect_id ? 'updated' : 'added',
    strength: a.strength, t_target_us: targetFrames.map((f) => f.t_us),
    reference, before, after, distance: { before: lookDistance(before, reference), after: lookDistance(after, reference) },
  }
}
