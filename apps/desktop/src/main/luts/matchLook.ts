// apps/desktop/src/main/luts/matchLook.ts
//
// `match_look`: measure a reference picture and a target layer's frames,
// fit a colour transfer between them (`shared/look/transfer.ts`), bake it
// into a 33³ LUT pool item and put a `lut` effect reading it on the target
// (ADR 0175). The pictures come through the host (source frames, export-path
// stills), so this module runs in a test with fakes for all of them.

import { isNormRect, type NormRect, type RgbaImage } from '../../shared/look/analyze'
import { fitTransfer, labSummary, lookDistance, lookSamples, mergeSamples, samplesThroughCube, transferCube, type LabSummary } from '../../shared/look/transfer'
import type { Project } from '../state/model'
import { McpArgError, type McpCallResult } from '../state/mcp-commands'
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
  /** Where the effect goes; the target layer for now (an adjustment layer
   *  joins when those draw, ADR 0176). */
  apply_to: 'layer'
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
  if (a.apply_to !== undefined && a.apply_to !== 'layer') throw new McpArgError("apply_to must be 'layer': the effect goes on the target layer", 'apply_to')
  if (a.effect_id !== undefined && (typeof a.effect_id !== 'string' || !a.effect_id)) throw new McpArgError('effect_id must be the id of a lut effect on the target layer', 'effect_id')
  if (a.name !== undefined && (typeof a.name !== 'string' || !a.name.trim() || a.name.length > LUT_NAME_ARG_MAX)) throw new McpArgError(`name must be a nonempty string of at most ${LUT_NAME_ARG_MAX} characters`, 'name')
  return {
    reference,
    target: { layer_id: tgt.layer_id, ...(tgt.t_us ? { t_us: [...new Set(tgt.t_us as number[])] } : {}), ...(tgt.rect !== undefined ? { rect: parseRect(tgt.rect, 'target.rect')! } : {}) },
    strength,
    apply_to: 'layer',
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
  importGenerated(fileName: string, text: string): Promise<{ mediaId: string }>
  mcpCall(name: string, argsJson: string): McpCallResult
}

export interface MatchLookRecord extends Record<string, unknown> {
  lut_media_id: string
  effect_id: string
  layer_id: string
  /** `added` a new effect, or `updated` the one `effect_id` named. */
  effect: 'added' | 'updated'
  strength: number
  target_t_us: number[]
  reference: LabSummary
  before: LabSummary
  after: LabSummary
  /** `lookDistance` to the reference, before and after: lower is closer. */
  distance: { before: number; after: number }
}

type Layer = Project['compositions'][string]['tracks'][number]['layers'][number]

/** Where the target is: its layer, and its span when it sits on the root
 *  timeline (a Group's layers have no root span to sample by default). */
function findTarget(p: Project, id: string): { layer: Layer; rootSpan: [number, number] | null } {
  for (const [compId, comp] of Object.entries(p.compositions)) for (const t of comp.tracks) for (const l of t.layers) {
    if (l.id === id) return { layer: l, rootSpan: compId === p.root_id ? [l.t_start_us, l.t_end_us] : null }
  }
  throw new McpArgError(`target.layer_id ${id} is not a layer of this project; read project://tracks for ids`, 'target.layer_id')
}

/** The analysis width a region keeps ~640 px across at (`analyze_look`'s rule). */
const widthFor = (rect?: NormRect) => (rect ? Math.min(1920, Math.ceil(640 / rect.w)) : 640)

/** Run `match_look`. Arguments come checked (`parseMatchLookArgs`). */
export async function matchLook(a: MatchLookArgs, deps: MatchLookDeps): Promise<MatchLookRecord> {
  const snap = deps.snapshot()
  const { layer, rootSpan } = findTarget(snap, a.target.layer_id)
  if (layer.params.kind === 'Audio') throw new McpArgError(`layer ${layer.id} is Audio: match_look grades a visual layer`, 'target.layer_id')
  if (a.effect_id !== undefined) {
    const fx = layer.effects.find((e) => e.id === a.effect_id)
    if (!fx) throw new McpArgError(`effect_id ${a.effect_id} is not an effect of layer ${layer.id}`, 'effect_id')
    if (fx.kind !== 'lut') throw new McpArgError(`effect ${a.effect_id} is ${fx.kind}: effect_id names a lut effect to repoint`, 'effect_id')
  }
  let times = a.target.t_us
  if (!times) {
    if (!rootSpan) throw new McpArgError(`layer ${layer.id} is inside a Group: pass target.t_us (root timeline times where it shows)`, 'target.t_us')
    const [t0, t1] = rootSpan
    times = [0.25, 0.5, 0.75].map((f) => Math.floor(t0 + (t1 - t0) * f))
    times = [...new Set(times)]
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
  try { model = fitTransfer(targetSamples, refSamples, a.strength) } catch (e) { throw new McpArgError((e as Error).message, 'target') }
  const refLabel = 'media_id' in a.reference ? snap.media_pool[a.reference.media_id]?.label ?? 'reference' : `frame ${a.reference.t_us}`
  const stem = lutFileStem(a.name ?? `Match ${refLabel}`)
  const cube = transferCube(model, stem)
  const reference = labSummary(refSamples), before = labSummary(targetSamples), after = labSummary(samplesThroughCube(targetSamples, cube))

  const { mediaId } = await deps.importGenerated(`${stem}.cube`, cube)
  const asset = { media_id: mediaId }
  const r = a.effect_id
    ? deps.mcpCall('update_effect', JSON.stringify({ layer_id: layer.id, effect_id: a.effect_id, patch: { asset } }))
    : deps.mcpCall('add_effect', JSON.stringify({ layer_id: layer.id, kind: 'lut', asset }))
  if (!r.ok) throw new McpArgError(`the LUT ${mediaId} was made, but its effect was refused: ${r.error.message}`, 'target')
  const effectId = a.effect_id ?? (r.result.structuredContent?.effect_id as string)
  return {
    lut_media_id: mediaId, effect_id: effectId, layer_id: layer.id, effect: a.effect_id ? 'updated' : 'added',
    strength: a.strength, target_t_us: targetFrames.map((f) => f.t_us),
    reference, before, after, distance: { before: lookDistance(before, reference), after: lookDistance(after, reference) },
  }
}
