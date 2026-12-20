// A project's looks over MCP (ADR 0177): save one from a layer or from
// templates, list it beside the built-ins, apply it to layers or as a new
// Adjustment layer in one undo step, and delete it.
import { describe, expect, it } from 'vitest'
import { createActor } from '../actor'
import { groupedProject } from './fixtures/project'
import { locateLayer } from '../mutations/helpers'
import { BUILTIN_LOOKS } from '../../../shared/filters/builtinLooks'
import { HEAVY_EFFECT_KINDS, HEAVY_EFFECTS_PER_LAYER, VISUAL_EFFECT_PARAMS } from '../../../shared/effects/params'
import { parseProject, serializeProject } from '../serialize'
import type { FilterMeta } from '../model'

function mk(edit?: (p: ReturnType<typeof groupedProject>['p']) => void) {
  const g = groupedProject()
  edit?.(g.p)
  return { actor: createActor({ initial: g.p, idGen: g.idGen, clock: () => '<TS>' }), layer: g.refLayerId, inner: g.innerId, idGen: g.idGen }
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

  it('save_look stores template params at the precision an effect on a layer holds', () => {
    const { actor } = mk()
    const precise = 20.123456789
    const rec = json(call(actor, 'save_look', { name: 'Warm', meta, effects: [{ kind: 'white_balance', params: { temperature: precise } }] })) as { look_id: string }
    const stored = actor.snapshot().looks[rec.look_id]!.effects[0]!.params.temperature!
    expect(stored.mode).toBe('Static')
    expect((stored as { value: number }).value).toBe(20.123)
  })

  it('save_look judges a param range at the stored precision', () => {
    const { actor } = mk()
    // 100.0004 records as 100, inside [-100, 100]; 100.002 records as 100.002.
    const rec = json(call(actor, 'save_look', { name: 'Edge', meta, effects: [{ kind: 'white_balance', params: { temperature: 100.0004 } }] })) as { look_id: string }
    expect((actor.snapshot().looks[rec.look_id]!.effects[0]!.params.temperature as { value: number }).value).toBe(100)
    const looks = JSON.stringify(actor.snapshot().looks)
    expect(call(actor, 'save_look', { name: 'Over', meta, effects: [{ kind: 'white_balance', params: { temperature: 100.002 } }] }).ok).toBe(false)
    expect(JSON.stringify(actor.snapshot().looks)).toBe(looks)
  })

  it('caps heavy effects per layer: add_effect and apply_look refuse the ninth, writing nothing', () => {
    const { actor, layer } = mk()
    for (let i = 0; i < HEAVY_EFFECTS_PER_LAYER; i++) expect(call(actor, 'add_effect', { layer_id: layer, kind: i % 2 ? 'glow' : 'blur' }).ok).toBe(true)
    const before = JSON.stringify(locateLayer(actor.snapshot(), layer)!.layer.effects)
    const over = call(actor, 'add_effect', { layer_id: layer, kind: 'lens_blur' })
    expect(over.ok).toBe(false)
    expect(JSON.stringify((over as { error?: unknown }).error)).toMatch(/at most 8/)
    // A light effect still goes on.
    expect(call(actor, 'add_effect', { layer_id: layer, kind: 'fade' }).ok).toBe(true)
    const look = json(call(actor, 'save_look', { name: 'Soft', meta, effects: [{ kind: 'halation', params: { strength: 40 } }] })) as { look_id: string }
    expect(call(actor, 'apply_look', { look_id: look.look_id, layer_ids: [layer] }).ok).toBe(false)
    const after = locateLayer(actor.snapshot(), layer)!.layer.effects
    expect(after.filter((e) => HEAVY_EFFECT_KINDS.has(e.kind))).toHaveLength(HEAVY_EFFECTS_PER_LAYER)
    expect(JSON.stringify(after.slice(0, -1))).toBe(before)
  })

  it('counts disabled heavy effects and refuses the ninth as InvalidArgument on kind', () => {
    const { actor, layer } = mk()
    for (let i = 0; i < HEAVY_EFFECTS_PER_LAYER; i++) {
      const rec = json(call(actor, 'add_effect', { layer_id: layer, kind: 'blur' })) as { effect_id: string }
      expect(call(actor, 'update_effect', { layer_id: layer, effect_id: rec.effect_id, patch: { enabled: false } }).ok).toBe(true)
    }
    const over = call(actor, 'add_effect', { layer_id: layer, kind: 'glow' }) as { ok: boolean; error?: unknown }
    expect(over.ok).toBe(false)
    const error = JSON.stringify(over.error)
    expect(error).toMatch(/InvalidArgument|invalid/i)
    expect(error).toMatch(/kind/)
  })

  it('a project already past the cap opens, takes light effects and refuses heavy ones', () => {
    const { actor, layer, idGen } = mk()
    for (let i = 0; i < HEAVY_EFFECTS_PER_LAYER; i++) call(actor, 'add_effect', { layer_id: layer, kind: 'blur' })
    const p = structuredClone(actor.snapshot())
    const effects = locateLayer(p, layer)!.layer.effects
    effects.push({ ...structuredClone(effects[0]!), id: idGen() })
    const opened = createActor({ initial: parseProject(JSON.parse(JSON.stringify(serializeProject(p)))), idGen, clock: () => '<TS>' })
    expect(locateLayer(opened.snapshot(), layer)!.layer.effects).toHaveLength(HEAVY_EFFECTS_PER_LAYER + 1)
    expect(call(opened, 'add_effect', { layer_id: layer, kind: 'fade' }).ok).toBe(true)
    expect(call(opened, 'add_effect', { layer_id: layer, kind: 'tilt_shift' }).ok).toBe(false)
  })

  it('apply_look writes nothing when one of its layers is full, and refuses a layer named twice', () => {
    const { actor, layer, inner } = mk()
    const free = { layer_id: inner }
    for (let i = 0; i < HEAVY_EFFECTS_PER_LAYER; i++) call(actor, 'add_effect', { layer_id: layer, kind: 'blur' })
    const look = json(call(actor, 'save_look', { name: 'Mixed', meta, effects: [{ kind: 'fade', params: { amount: 10 } }, { kind: 'glow' }] })) as { look_id: string }
    const before = JSON.stringify(actor.snapshot().compositions)
    expect(call(actor, 'apply_look', { look_id: look.look_id, layer_ids: [free.layer_id, layer] }).ok).toBe(false)
    expect(JSON.stringify(actor.snapshot().compositions)).toBe(before)
    expect(call(actor, 'apply_look', { look_id: look.look_id, layer_ids: [free.layer_id, free.layer_id] }).ok).toBe(false)
    expect(JSON.stringify(actor.snapshot().compositions)).toBe(before)
    // The free layer alone takes it: the refusals above were the full layer's and the repeat's.
    expect(call(actor, 'apply_look', { look_id: look.look_id, layer_ids: [free.layer_id] }).ok).toBe(true)
  })

  it('apply_look with adjustment refuses a look past the cap before making a layer', () => {
    const { actor } = mk()
    const look = json(call(actor, 'save_look', { name: 'Haze', meta, effects: Array.from({ length: HEAVY_EFFECTS_PER_LAYER + 1 }, () => ({ kind: 'blur' })) })) as { look_id: string }
    const before = JSON.stringify(actor.snapshot().compositions)
    const r = call(actor, 'apply_look', { look_id: look.look_id, adjustment: { t_start_us: 0, t_end_us: 1_000_000 } }) as { ok: boolean; error?: unknown }
    expect(r.ok).toBe(false)
    expect(JSON.stringify(r.error)).toMatch(/these effects hold 9 heavy effects/)
    expect(JSON.stringify(actor.snapshot().compositions)).toBe(before)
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

  it('list_looks answers templates save_look takes back as they are', () => {
    const { actor } = mk()
    const first = json(call(actor, 'save_look', { name: 'Round', meta, effects: [{ kind: 'fade', params: { amount: 10 }, mask: { shape: 'ellipse', feather: 0.2 } }, { kind: 'black_white' }] })) as { look_id: string }
    const listed = (json(call(actor, 'list_looks', {})) as { looks: Array<{ look_id: string; effects: unknown[] }> }).looks.find((l) => l.look_id === first.look_id)!
    expect((listed.effects[0] as { mask: Record<string, unknown> }).mask).toMatchObject({ shape: 'ellipse', feather: 0.2 })
    expect(listed.effects[1]).not.toHaveProperty('params')
    const again = call(actor, 'save_look', { name: 'Round again', meta, effects: listed.effects })
    expect(again.ok, JSON.stringify(again)).toBe(true)
    expect(actor.snapshot().looks[(json(again) as { look_id: string }).look_id]!.effects).toEqual(actor.snapshot().looks[first.look_id]!.effects)
  })

  it('apply_look refuses an empty look and one whose filter is gone, writing nothing', () => {
    const lookMeta = { summary: 's', use_for: [], avoid_for: [], tags: [], mood: [], content: [], pairs_with: [], strength_hint: '', created_at: '' } as FilterMeta
    const empty = '00000000-0000-4000-8000-0000000000e1', orphan = '00000000-0000-4000-8000-0000000000e2'
    const { actor, layer } = mk((p) => {
      p.looks[empty] = { name: 'Empty', effects: [], meta: lookMeta }
      p.looks[orphan] = { name: 'Orphan', effects: [{ kind: 'custom.00000000-0000-4000-8000-0000000000f0', enabled: true, params: {} }], meta: lookMeta }
    })
    const before = actor.snapshot()
    expect(call(actor, 'apply_look', { look_id: empty, layer_ids: [layer] }).ok).toBe(false)
    expect(call(actor, 'apply_look', { look_id: orphan, adjustment: { t_start_us: 0, t_end_us: 1_000_000 } }).ok).toBe(false)
    expect(actor.snapshot()).toBe(before)
  })

  it('apply_look refuses a stored template carrying a field an effect does not have', () => {
    const lookMeta = { summary: 's', use_for: [], avoid_for: [], tags: [], mood: [], content: [], pairs_with: [], strength_hint: '', created_at: '' } as FilterMeta
    const id = '00000000-0000-4000-8000-0000000000e3', planted = '00000000-0000-4000-8000-0000000000e4'
    const { actor, layer } = mk((p) => {
      p.looks[id] = { name: 'Planted', effects: [{ kind: 'fade', enabled: true, params: {}, id: planted } as never], meta: lookMeta }
    })
    const r = call(actor, 'apply_look', { look_id: id, layer_ids: [layer] })
    expect(r.ok).toBe(false)
    expect(locateLayer(actor.snapshot(), layer)!.layer.effects.some((e) => e.id === planted)).toBe(false)
  })

  it('apply_look with adjustment echoes the span as it landed', () => {
    const { actor } = mk()
    const rec = json(call(actor, 'apply_look', { look_id: 'builtin.noir', adjustment: { t_start_us: 0, t_end_us: 1_000_000 } })) as Record<string, unknown>
    const hit = locateLayer(actor.snapshot(), rec.adjustment_layer_id as string)!
    expect(rec).toMatchObject({ t_start_us: hit.layer.t_start_us, t_end_us: hit.layer.t_end_us, track_id: hit.track.id })
  })

  it('a saved project whose look holds a broken track does not open', () => {
    const { actor } = mk()
    call(actor, 'save_look', { name: 'Ok', meta, effects: [{ kind: 'fade', params: { amount: 10 } }] })
    const wire = JSON.parse(JSON.stringify(serializeProject(actor.snapshot()))) as { looks: Record<string, { effects: Array<{ params: Record<string, unknown> }> }> }
    expect(() => parseProject(JSON.parse(JSON.stringify(wire)))).not.toThrow()
    Object.values(wire.looks)[0]!.effects[0]!.params.amount = { mode: 'Keyframed', value: [{ t_us: 0, value: 10 }] }
    expect(() => parseProject(JSON.parse(JSON.stringify(wire)))).toThrow(/looks\[/)
  })
})
