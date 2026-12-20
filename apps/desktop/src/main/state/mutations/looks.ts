// A project's looks (ADR 0177): save, delete, and apply one as effects on
// layers. Templates are checked by the caller (`main/filters/lookDefinition.ts`)
// against the project before a recipe runs.
import type { Animated, Effect, EffectTemplate, Look, Project, Uuid } from '../model'
import { quantizeEffectTrack } from '../quantize'
import type { IdGen } from '../ids'
import { CommandFailure } from '../errors'
import { checkLayerEditable } from './helpers'
import { checkHeavyRoom } from './effects'

/** A copy of `templates` with their params and mask tracks quantized as an
 *  effect's are: a look applied later writes them to a layer unchanged, so
 *  they hold the precision a layer's own params do. Ranges are judged on this
 *  copy, at the precision it is stored at. */
export function quantizedTemplates(templates: readonly EffectTemplate[]): EffectTemplate[] {
  const copy = JSON.parse(JSON.stringify(templates)) as EffectTemplate[]
  for (const t of copy) {
    for (const track of Object.values(t.params)) quantizeEffectTrack(track)
    if (t.mask) for (const track of Object.values(t.mask)) if (typeof track === 'object' && track !== null && 'mode' in track) quantizeEffectTrack(track as Animated<number>)
  }
  return copy
}

/** Stores a copy of `look`, its templates quantized (`quantizedTemplates`). */
export function applySaveLook(d: Project, id: string, look: Look): void {
  d.looks[id] = { ...JSON.parse(JSON.stringify(look)) as Look, effects: quantizedTemplates(look.effects) }
}

export function applyDeleteLook(d: Project, id: string): void {
  delete d.looks[id]
}

/** Appends a copy of `templates` to each layer's chain, in order, each effect
 *  with a fresh id; returns the ids by layer. A layer that takes no picture
 *  effects (Audio) refuses the whole call. */
export function applyApplyLook(d: Project, idGen: IdGen, layerIds: readonly Uuid[], templates: readonly EffectTemplate[]): Array<{ layer_id: Uuid; effect_ids: Uuid[] }> {
  // Every layer is checked before any is written, so a refusal leaves the
  // project as it was. A layer named twice would be checked twice against
  // the chain it holds now and take the templates twice.
  if (new Set(layerIds).size !== layerIds.length) throw new CommandFailure({ error: 'InvalidArgument', field: 'layer_ids', detail: 'layer_ids names a layer more than once' })
  const layers = layerIds.map((id) => {
    const { layer } = checkLayerEditable(d, id)
    if (layer.params.kind === 'Audio') throw new CommandFailure({ error: 'EffectKindNotApplicable', kind: templates[0]?.kind ?? 'look', layer_kind: 'Audio' })
    checkHeavyRoom(layer, templates.map((t) => t.kind))
    return layer
  })
  return layers.map((layer) => {
    const ids: Uuid[] = []
    for (const t of templates) {
      const id = idGen()
      // Field by field: nothing a stored template carries can stand in for
      // the fresh id or add a field an effect does not have.
      const copy = JSON.parse(JSON.stringify(t)) as EffectTemplate
      const effect: Effect = { id, kind: copy.kind, enabled: copy.enabled, params: copy.params }
      if (copy.asset) effect.asset = { media_id: copy.asset.media_id }
      if (copy.mask) effect.mask = copy.mask
      layer.effects.push(effect)
      ids.push(id)
    }
    return { layer_id: layer.id, effect_ids: ids }
  })
}
