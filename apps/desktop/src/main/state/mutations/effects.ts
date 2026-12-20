import type { Animated, Effect, EffectMask, Layer, Project, Uuid } from '../model'
import { MASK_DEFAULTS, MASK_FIELDS, MASK_SHAPES, maskValueProblem, type MaskField, type MaskShape } from '../../../shared/effects/mask'
import { checkLayerEditable } from './helpers'
import { numberTrackProblem } from '../schema6Shapes'
import type { IdGen } from '../ids'
import { CommandFailure } from '../errors'
import { quantizeEffectTrack } from '../quantize'
import { isAudioKind } from '../../../shared/audioEffects/catalog'
import { HEAVY_EFFECT_KINDS, HEAVY_EFFECTS_PER_LAYER } from '../../../shared/effects/params'

/** Diverges from Rust's `EffectPatch` (`native/src/state/effect.rs`): a `null`
 *  param value removes the key, which the Rust shape cannot express. An
 *  absent/null FIELD is "don't touch"; `params` merges key-by-key, and a `null`
 *  VALUE inside it removes that key.
 *
 *  Removal exists because absent IS a param's unset state — the catalog default
 *  stands in for a missing key (`staticParams`), and a sample region has no
 *  default to stand in, so "back to unset" is not expressible as a value. This
 *  is the only command that can unset an effect param: the
 *  `effects[..].params[..]` param-track path lazily CREATES a slot and never
 *  drops one. */
export interface EffectPatch {
  enabled?: boolean | null
  params?: Record<string, Animated<number> | null> | null
  /** The file the effect reads (schema 6, ADR 0175); null clears it. Only
   *  the `lut` kind takes one, and only a `Lut` pool item. */
  asset?: { media_id: Uuid } | null
  /** Where the effect applies (schema 6, ADR 0176); null removes it. The
   *  fields sent merge into the mask; starting one needs `shape`, and a field
   *  it leaves out starts at `MASK_DEFAULTS`. */
  mask?: EffectMaskPatch | null
}

export type EffectMaskPatch = { shape?: MaskShape } & { [F in MaskField]?: Animated<number> }

/** The kinds that read an `asset`, and the pool kind each needs. */
const ASSET_KINDS: Readonly<Record<string, string>> = { lut: 'Lut' }

/** Locate the layer's effect chain or throw LayerNotFound. */
function effectsOrThrow(p: Project, layerId: Uuid): Effect[] {
  return checkLayerEditable(p, layerId).layer.effects
}

/** Refuse a `Keyframed` track on an `audio.*` effect param: an audio effect is
 *  an offline whole-clip bake, so its params are static by construction (see
 *  ADR 0063). BOTH effect-param write entries call this — `applyUpdateEffect`
 *  and `applyUpdateLayerParamTrack`'s `effects[..].params[..]` path, which is
 *  also where `set_keyframe` lands — because a rule enforced at one of them is
 *  a rule an agent bypasses by reaching for the other command.
 *
 *  A missing effect is not this function's refusal: each caller already answers
 *  its own EffectNotFound / UnknownKeyframeParam for that. */
export function checkAudioEffectParamStatic(effect: Effect | undefined, paramKey: string, track: { mode: string }): void {
  if (!effect || track.mode !== 'Keyframed' || !isAudioKind(effect.kind)) return
  throw new CommandFailure({ error: 'AudioEffectParamStatic', effect: effect.id, param: paramKey })
}

/** The effect id is minted UNCONDITIONALLY, BEFORE the layer lookup — so a
 *  LayerNotFound still burns the id. This is the OPPOSITE of add.ts
 *  applyAddLayer, which mints after the track check. Mints here, not in the
 *  dispatch arm, so the actor's commit pipeline stays uniform.
 *
 *  The namespace rule (ADR 0063): `audio.*` kinds land on Audio layers and only
 *  on Audio layers, and a visual kind never lands on one — the two lifecycles
 *  share the `Effect` struct and nothing else, so a misplaced kind would render
 *  as silence or as nothing at all. Unknown NON-audio kinds stay permissive
 *  (ADR 0027): the visual catalog lives in the renderer and main cannot read
 *  it. Refused AFTER the layer lookup, so LayerNotFound still wins. */
export function applyAddEffect(p: Project, idGen: IdGen, layerId: Uuid, kind: string): Uuid {
  const id = idGen() // unconditional — burned even on LayerNotFound
  const { layer } = checkLayerEditable(p, layerId)
  const layerKind = layer.params.kind
  if (isAudioKind(kind) !== (layerKind === 'Audio')) {
    throw new CommandFailure({ error: 'EffectKindNotApplicable', kind, layer_kind: layerKind })
  }
  checkHeavyRoom(layer, [kind])
  const effect: Effect = { id, kind, enabled: true, params: {} }
  layer.effects.push(effect)
  return id
}

/** Refuses adding `kinds` to `layer` when it would then hold more heavy
 *  effects than `HEAVY_EFFECTS_PER_LAYER`. A chain already over the cap (an
 *  older project) only refuses adding more heavy ones. */
export function checkHeavyRoom(layer: Layer, kinds: readonly string[]): void {
  checkHeavyChain(kinds)
  const adding = kinds.filter((k) => HEAVY_EFFECT_KINDS.has(k)).length
  if (adding === 0) return
  const held = layer.effects.filter((e) => HEAVY_EFFECT_KINDS.has(e.kind)).length
  if (held + adding > HEAVY_EFFECTS_PER_LAYER) {
    throw new CommandFailure({ error: 'InvalidArgument', field: 'kind', detail: `layer ${layer.id} would hold ${held + adding} heavy effects (${[...HEAVY_EFFECT_KINDS].join(', ')}); a layer holds at most ${HEAVY_EFFECTS_PER_LAYER}: remove one first` })
  }
}

/** Refuses `kinds` that alone hold more heavy effects than a layer may: no
 *  layer, a new one included, could take them. */
export function checkHeavyChain(kinds: readonly string[]): void {
  const adding = kinds.filter((k) => HEAVY_EFFECT_KINDS.has(k)).length
  if (adding > HEAVY_EFFECTS_PER_LAYER) {
    throw new CommandFailure({ error: 'InvalidArgument', field: 'kind', detail: `these effects hold ${adding} heavy effects (${[...HEAVY_EFFECT_KINDS].join(', ')}); a layer holds at most ${HEAVY_EFFECTS_PER_LAYER}` })
  }
}

/** Replace `enabled` when present; merge `params` key-by-key when present, a
 *  `null` value removing its key. LayerNotFound → EffectNotFound →
 *  AudioEffectParamStatic. */
export function applyUpdateEffect(p: Project, layerId: Uuid, effectId: Uuid, patch: EffectPatch): void {
  const e = effectsOrThrow(p, layerId).find((x) => x.id === effectId)
  if (!e) throw new CommandFailure({ error: 'EffectNotFound', effect: effectId })
  if (patch.params && typeof patch.params === 'object') {
    // Whole patch checked before ANY of it is written, and before `enabled`:
    // a refusal has to leave the project byte-identical, so the static-only
    // rule cannot run interleaved with the merge below. A removal carries no
    // track to judge, so unsetting an `audio.*` param is always allowed.
    for (const [k, v] of Object.entries(patch.params)) {
      if (v !== null) checkAudioEffectParamStatic(e, k, v)
    }
  }
  if (patch.asset !== undefined) {
    const need = ASSET_KINDS[e.kind]
    if (patch.asset !== null) {
      if (!need) throw new CommandFailure({ error: 'InvalidArgument', field: 'asset', detail: `effect kind ${e.kind} reads no file; only ${Object.keys(ASSET_KINDS).join(', ')} takes an asset` })
      const item = Object.hasOwn(p.media_pool, patch.asset.media_id) ? p.media_pool[patch.asset.media_id] : undefined
      if (!item) throw new CommandFailure({ error: 'MediaNotFound', media: patch.asset.media_id })
      if (item.kind !== need) throw new CommandFailure({ error: 'InvalidArgument', field: 'asset', detail: `media ${item.id} is a ${item.kind} item; a ${e.kind} effect reads a ${need} item` })
    }
  }
  const mask = patch.mask === undefined ? undefined : patch.mask === null ? null : mergedMask(e, patch.mask)
  if (typeof patch.enabled === 'boolean') e.enabled = patch.enabled
  if (mask !== undefined) e.mask = mask
  if (patch.asset !== undefined) e.asset = patch.asset === null ? null : { media_id: patch.asset.media_id }
  if (patch.params && typeof patch.params === 'object') {
    // The SECOND effect-param write entry, alongside applyUpdateLayerParamTrack's
    // `effects[..].params[..]` path — so quantization has to happen at both or the
    // stored precision would depend on which command an agent happened to use.
    for (const [k, v] of Object.entries(patch.params)) {
      // Deleting an absent key is a no-op, never a failure: a reset then says
      // "these params are unset" without having to know which of them were
      // written, and is idempotent.
      if (v === null) {
        delete e.params[k]
        continue
      }
      quantizeEffectTrack(v)
      e.params[k] = v
    }
  }
}

/** Reorder within the chain (0 = first). Rejection order:
 *  LayerNotFound → EffectNotFound → EffectIndexOutOfRange (>= len). */
export function applyMoveEffect(p: Project, layerId: Uuid, effectId: Uuid, newIndex: number): void {
  const effects = effectsOrThrow(p, layerId)
  const from = effects.findIndex((e) => e.id === effectId)
  if (from < 0) throw new CommandFailure({ error: 'EffectNotFound', effect: effectId })
  const len = effects.length
  if (newIndex < 0 || newIndex >= len) throw new CommandFailure({ error: 'EffectIndexOutOfRange', index: newIndex, len })
  const [e] = effects.splice(from, 1)
  effects.splice(newIndex, 0, e)
}

/** Remove by id. LayerNotFound → EffectNotFound. */
export function applyRemoveEffect(p: Project, layerId: Uuid, effectId: Uuid): void {
  const effects = effectsOrThrow(p, layerId)
  const at = effects.findIndex((e) => e.id === effectId)
  if (at < 0) throw new CommandFailure({ error: 'EffectNotFound', effect: effectId })
  effects.splice(at, 1)
}

/** The mask `patch` makes of `e`'s, checked whole before anything is written:
 *  an audio effect takes none, a new mask names its shape, and every value of
 *  every field sits in its range. */
export function mergedMask(e: Pick<Effect, "kind" | "mask">, patch: EffectMaskPatch): EffectMask {
  if (e.kind.startsWith('audio.')) throw new CommandFailure({ error: 'InvalidArgument', field: 'mask', detail: 'an audio effect takes no mask' })
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) throw new CommandFailure({ error: 'InvalidArgument', field: 'mask', detail: 'mask must be an object' })
  // A patch sets values; keys go through the `effects[<id>].mask.<field>`
  // track path, which normalizes them. Both edges send only static tracks.
  for (const f of MASK_FIELDS) {
    const t = patch[f]
    if (t !== undefined && (numberTrackProblem(t) !== null || t.mode !== 'Static')) throw new CommandFailure({ error: 'InvalidArgument', field: `mask.${f}`, detail: `mask.${f} takes a static number value` })
  }
  const shape = patch.shape ?? e.mask?.shape
  if (shape === undefined) throw new CommandFailure({ error: 'InvalidArgument', field: 'mask.shape', detail: `starting a mask needs shape (${MASK_SHAPES.join(' or ')})` })
  if (!(MASK_SHAPES as readonly string[]).includes(shape)) throw new CommandFailure({ error: 'InvalidArgument', field: 'mask.shape', detail: `mask shape must be ${MASK_SHAPES.join(' or ')}` })
  const out = { shape } as EffectMask
  for (const f of MASK_FIELDS) {
    const sent = patch[f]
    // A sent value is rebuilt from its number alone, so nothing else it
    // carried reaches the project.
    const track: Animated<number> = sent && sent.mode === 'Static' ? { mode: 'Static', value: sent.value }
      : e.mask ? JSON.parse(JSON.stringify(e.mask[f])) as Animated<number> : { mode: 'Static', value: MASK_DEFAULTS[f] }
    if (sent && track.mode === 'Static') {
      const problem = maskValueProblem(f, track.value)
      if (problem) throw new CommandFailure({ error: 'InvalidArgument', field: `mask.${f}`, detail: problem })
      quantizeEffectTrack(track)
    }
    out[f] = track
  }
  return out
}
