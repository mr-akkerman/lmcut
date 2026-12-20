// An effect's mask over MCP (ADR 0176): add_effect and update_effect start,
// merge and remove one, every field keeps its range, a mask field keys like a
// param at `effects[<id>].mask.<field>`, and an audio effect takes none.
import { describe, expect, it } from 'vitest'
import { createActor } from '../actor'
import { groupedProject, root } from './fixtures/project'
import { seededGen } from '../ids'
import { blankProject } from '../model'
import { locateLayer } from '../mutations/helpers'
import { MASK_DEFAULTS } from '../../../shared/effects/mask'

function mk() {
  const g = groupedProject()
  return { actor: createActor({ initial: g.p, idGen: g.idGen, clock: () => '<TS>' }), layer: g.refLayerId }
}
const textOf = (r: { ok: boolean }) => (r as unknown as { result: { content: Array<{ text: string }> } }).result.content[0]!.text
const errorOf = (r: { ok: boolean; error?: unknown }) => JSON.stringify(r.error ?? null)
const call = (actor: ReturnType<typeof mk>['actor'], name: string, args: object) => actor.mcpCall(name, JSON.stringify(args))
const effectOf = (actor: ReturnType<typeof mk>['actor'], layer: string, id: string) =>
  locateLayer(actor.snapshot(), layer)!.layer.effects.find((e) => e.id === id)!

describe('effect mask', () => {
  it('add_effect starts one from its shape, the rest at the middle half, and echoes it', () => {
    const { actor, layer } = mk()
    const r = call(actor, 'add_effect', { layer_id: layer, kind: 'black_white', mask: { shape: 'ellipse', feather: 0.2 } })
    expect(r.ok).toBe(true)
    const rec = JSON.parse(textOf(r)) as { effect_id: string; mask: Record<string, unknown> }
    expect(rec.mask).toEqual({ shape: 'ellipse', ...MASK_DEFAULTS, feather: 0.2 })
    expect(effectOf(actor, layer, rec.effect_id).mask?.x).toEqual({ mode: 'Static', value: 0.25 })
  })

  it('add_effect refuses a mask without a shape and leaves no effect behind', () => {
    const { actor, layer } = mk()
    const r = call(actor, 'add_effect', { layer_id: layer, kind: 'black_white', mask: { w: 0.3 } })
    expect(r.ok).toBe(false)
    expect(errorOf(r)).toMatch(/needs shape/)
    expect(locateLayer(actor.snapshot(), layer)!.layer.effects).toEqual([])
  })

  it('update_effect merges the fields sent, changes the shape, and null removes the mask', () => {
    const { actor, layer } = mk()
    const id = (JSON.parse(textOf(call(actor, 'add_effect', { layer_id: layer, kind: 'blur' }))) as { effect_id: string }).effect_id
    expect(call(actor, 'update_effect', { layer_id: layer, effect_id: id, patch: { mask: { w: 0.4 } } }).ok).toBe(false)
    expect(call(actor, 'update_effect', { layer_id: layer, effect_id: id, patch: { mask: { shape: 'rect', w: 0.4 } } }).ok).toBe(true)
    expect(call(actor, 'update_effect', { layer_id: layer, effect_id: id, patch: { mask: { x: 0.1, shape: 'ellipse' } } }).ok).toBe(true)
    const mask = effectOf(actor, layer, id).mask!
    expect(mask.shape).toBe('ellipse')
    expect(mask.w).toEqual({ mode: 'Static', value: 0.4 })
    expect(mask.x).toEqual({ mode: 'Static', value: 0.1 })
    expect(call(actor, 'update_effect', { layer_id: layer, effect_id: id, patch: { mask: null } }).ok).toBe(true)
    expect(effectOf(actor, layer, id).mask ?? null).toBeNull()
  })

  it('refuses an out-of-range value, an unknown field and another shape, writing nothing', () => {
    const { actor, layer } = mk()
    const id = (JSON.parse(textOf(call(actor, 'add_effect', { layer_id: layer, kind: 'blur', mask: { shape: 'rect' } }))) as { effect_id: string }).effect_id
    const before = JSON.stringify(effectOf(actor, layer, id))
    for (const mask of [{ feather: 2 }, { invert: -1 }, { w: 3 }, { radius: 1 }, { shape: 'star' }]) {
      const r = call(actor, 'update_effect', { layer_id: layer, effect_id: id, patch: { enabled: false, mask } })
      expect(r.ok, JSON.stringify(mask)).toBe(false)
    }
    expect(JSON.stringify(effectOf(actor, layer, id))).toBe(before)
  })

  it('keys a mask field like a param, inside its range, only on an effect with a mask', () => {
    const { actor, layer } = mk()
    const id = (JSON.parse(textOf(call(actor, 'add_effect', { layer_id: layer, kind: 'blur' }))) as { effect_id: string }).effect_id
    const key = `effects[${id}].mask.x`
    const none = call(actor, 'set_keyframe', { layer_id: layer, param_key: key, t_us: 0, value: 0.1 })
    expect(none.ok).toBe(false)
    call(actor, 'update_effect', { layer_id: layer, effect_id: id, patch: { mask: { shape: 'rect' } } })
    expect(call(actor, 'set_keyframe', { layer_id: layer, param_key: key, t_us: 0, value: 0.1 }).ok).toBe(true)
    expect(call(actor, 'set_keyframe', { layer_id: layer, param_key: key, t_us: 500_000, value: 0.6 }).ok).toBe(true)
    expect(effectOf(actor, layer, id).mask!.x.mode).toBe('Keyframed')
    const out = call(actor, 'set_keyframe', { layer_id: layer, param_key: `effects[${id}].mask.feather`, t_us: 0, value: 5 })
    expect(out.ok).toBe(false)
    expect(errorOf(out)).toMatch(/feather/)
    const read = call(actor, 'get_param_track', { layer_id: layer, param_key: key })
    expect(read.ok).toBe(true)
  })

  it('moves mask keys with the content on an in trim and scales them on a retime', () => {
    const { actor, layer } = mk()
    const id = (JSON.parse(textOf(call(actor, 'add_effect', { layer_id: layer, kind: 'blur', mask: { shape: 'rect' } }))) as { effect_id: string }).effect_id
    const key = `effects[${id}].mask.x`
    expect(call(actor, 'set_keyframe', { layer_id: layer, param_key: key, t_us: 200_000, value: 0.1 }).ok).toBe(true)
    expect(call(actor, 'set_keyframe', { layer_id: layer, param_key: key, t_us: 600_000, value: 0.6 }).ok).toBe(true)
    const times = () => (effectOf(actor, layer, id).mask!.x.value as Array<{ t_us: number }>).map((k) => k.t_us)
    const start = locateLayer(actor.snapshot(), layer)!.layer.t_start_us
    const trimmed = call(actor, 'trim_layer', { layer_id: layer, edge: 'in', t_edge_us: start + 100_000 })
    expect(trimmed.ok, errorOf(trimmed)).toBe(true)
    // Keys are layer-relative and glued to content: the in edge moved 0.1 s on.
    expect(times()).toEqual([100_000, 500_000])
    const retimed = call(actor, 'retime_layers', { layer_ids: [layer], target: { kind: 'Rate', value: { num: 1, den: 2 } } })
    expect(retimed.ok, errorOf(retimed)).toBe(true)
    // Half speed: the content, and every key on it, takes twice as long.
    expect(times()).toEqual([200_000, 1_000_000])
  })

  it('refuses a null mask on add_effect and an empty one anywhere', () => {
    const { actor, layer } = mk()
    expect(call(actor, 'add_effect', { layer_id: layer, kind: 'blur', mask: null }).ok).toBe(false)
    expect(call(actor, 'add_effect', { layer_id: layer, kind: 'blur', mask: {} }).ok).toBe(false)
    const id = (JSON.parse(textOf(call(actor, 'add_effect', { layer_id: layer, kind: 'blur', mask: { shape: 'rect' } }))) as { effect_id: string }).effect_id
    expect(call(actor, 'update_effect', { layer_id: layer, effect_id: id, patch: { mask: {} } }).ok).toBe(false)
  })

  it('refuses a mask on an audio effect', () => {
    const idGen = seededGen()
    const initial = blankProject(idGen, 'mask-audio')
    const actor = createActor({ initial, idGen, clock: () => '<TS>' })
    actor.dispatch('add_media', { id: 'aud', kind: 'Audio', duration_us: 10_000_000, with_audio: true })
    const track = root(actor.snapshot()).tracks[0]!.id
    const a = actor.dispatch('add_layer', { track, kind: 'audio', media: 'aud', src_in_us: 0, src_out_us: 1_000_000, t_start_us: 0, t_end_us: 1_000_000 })
    expect(a.ok).toBe(true)
    const audio = a.ok ? (a.value as string) : ''
    const m = call(actor, 'add_effect', { layer_id: audio, kind: 'audio.denoise', mask: { shape: 'rect' } })
    expect(m.ok).toBe(false)
    expect(errorOf(m)).toMatch(/audio effect takes no mask/)
  })
})
