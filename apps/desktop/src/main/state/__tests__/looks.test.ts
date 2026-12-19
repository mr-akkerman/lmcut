// A project's looks over MCP (ADR 0177): save one from a layer or from
// templates, list it beside the built-ins, apply it to layers or as a new
// Adjustment layer in one undo step, and delete it.
import { describe, expect, it } from 'vitest'
import { createActor } from '../actor'
import { groupedProject } from './fixtures/project'
import { locateLayer } from '../mutations/helpers'
import { BUILTIN_LOOKS } from '../../../shared/filters/builtinLooks'
import { VISUAL_EFFECT_PARAMS } from '../../../shared/effects/params'

function mk() {
  const g = groupedProject()
  return { actor: createActor({ initial: g.p, idGen: g.idGen, clock: () => '<TS>' }), layer: g.refLayerId }
}
type Actor = ReturnType<typeof mk>['actor']
const call = (actor: Actor, name: string, args: object) => actor.mcpCall(name, JSON.stringify(args))
const json = (r: { ok: boolean }) => JSON.parse((r as unknown as { result: { content: Array<{ text: string }> } }).result.content[0]!.text) as Record<string, unknown>
const meta = { summary: 'Test grade.', use_for: ['tests'], tags: ['warm'] }

describe('looks', () => {
  it('every built-in look uses catalogued kinds with values in range', () => {
    for (const [key, look] of Object.entries(BUILTIN_LOOKS)) {
      expect(look.effects.length, key).toBeGreaterThan(0)
      for (const t of look.effects) {
        const specs = VISUAL_EFFECT_PARAMS[t.kind]
        expect(specs, `${key}: ${t.kind}`).toBeDefined()
        for (const [k, v] of Object.entries(t.params)) {
          expect(specs![k], `${key}: ${t.kind}.${k}`).toBeDefined()
          expect(v).toBeGreaterThanOrEqual(specs![k]!.range[0])
          expect(v).toBeLessThanOrEqual(specs![k]!.range[1])
        }
      }
    }
  })

  it('save_look from templates, list_looks finds it beside the built-ins, delete_look removes it', () => {
    const { actor } = mk()
    const saved = call(actor, 'save_look', { name: 'Warm', meta, effects: [{ kind: 'white_balance', params: { temperature: 20 } }, { kind: 'fade', params: { amount: 10 } }] })
    expect(saved.ok).toBe(true)
    const rec = json(saved) as { look_id: string; written_by: string; effects: Array<{ kind: string; params: Record<string, number> }> }
    expect(rec.written_by).toBe('project')
    expect(rec.effects.map((e) => e.kind)).toEqual(['white_balance', 'fade'])
    expect(rec.effects[0]!.params).toEqual({ temperature: 20 })
    const all = json(call(actor, 'list_looks', {})) as { looks: Array<{ look_id: string; written_by: string }> }
    expect(all.looks.filter((l) => l.written_by === 'app')).toHaveLength(Object.keys(BUILTIN_LOOKS).length)
    expect(all.looks.some((l) => l.look_id === rec.look_id)).toBe(true)
    const warm = json(call(actor, 'list_looks', { tags: ['WARM'] })) as { looks: Array<{ look_id: string }> }
    expect(warm.looks.map((l) => l.look_id)).toContain(rec.look_id)
    expect((json(call(actor, 'list_looks', { query: 'neon' })) as { looks: Array<{ look_id: string }> }).looks.map((l) => l.look_id)).toEqual(['builtin.night_city'])
    expect(call(actor, 'delete_look', { look_id: rec.look_id }).ok).toBe(true)
    expect(actor.snapshot().looks).toEqual({})
    expect(call(actor, 'delete_look', { look_id: 'builtin.noir' }).ok).toBe(false)
  })

  it('save_look refuses an out-of-range param, an audio kind and a layer with no effects, writing nothing', () => {
    const { actor, layer } = mk()
    expect(call(actor, 'save_look', { name: 'x', meta, effects: [{ kind: 'fade', params: { amount: 500 } }] }).ok).toBe(false)
    expect(call(actor, 'save_look', { name: 'x', meta, effects: [{ kind: 'audio.denoise' }] }).ok).toBe(false)
    expect(call(actor, 'save_look', { name: 'x', meta, layer_id: layer }).ok).toBe(false)
    expect(call(actor, 'save_look', { name: 'x', meta }).ok).toBe(false)
    expect(actor.snapshot().looks).toEqual({})
  })

  it('save_look copies a layer chain; apply_look appends it to other layers with fresh ids in one undo step', () => {
    const { actor, layer } = mk()
    expect(call(actor, 'add_effect', { layer_id: layer, kind: 'contrast', params: { amount: 20 }, mask: { shape: 'ellipse' } }).ok).toBe(true)
    const look = json(call(actor, 'save_look', { name: 'Punch', meta, layer_id: layer })) as { look_id: string }
    const before = actor.snapshot()
    const applied = json(call(actor, 'apply_look', { look_id: look.look_id, layer_ids: [layer] })) as { applied: Array<{ layer_id: string; effect_ids: string[] }> }
    const chain = locateLayer(actor.snapshot(), layer)!.layer.effects
    expect(chain).toHaveLength(2)
    expect(chain[1]!.id).toBe(applied.applied[0]!.effect_ids[0])
    expect(chain[1]!.id).not.toBe(chain[0]!.id)
    expect(chain[1]!.mask?.shape).toBe('ellipse')
    actor.dispatch('undo', {})
    expect(actor.snapshot()).toEqual(before)
  })

  it('apply_look with adjustment makes one Adjustment layer carrying a built-in look', () => {
    const { actor } = mk()
    const r = call(actor, 'apply_look', { look_id: 'builtin.noir', adjustment: { t_start_us: 0, t_end_us: 1_000_000 } })
    expect(r.ok).toBe(true)
    const rec = json(r) as { adjustment_layer_id: string }
    const hit = locateLayer(actor.snapshot(), rec.adjustment_layer_id)!
    expect(hit.layer.params.kind).toBe('Adjustment')
    expect(hit.layer.effects.map((e) => e.kind)).toEqual(BUILTIN_LOOKS.noir!.effects.map((t) => t.kind))
    expect(call(actor, 'apply_look', { look_id: 'builtin.nope', layer_ids: [rec.adjustment_layer_id] }).ok).toBe(false)
  })
})
