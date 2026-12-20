// The project filter tools over MCP (ADR 0174, ADR 0177): create_filter,
// update_filter and delete_filter write `project.filters` as one undo step
// each; add_effect accepts `custom.<filter_id>` only for a filter the project
// holds, with that filter's stored params. The source is compiled by the MCP
// host before these calls reach the actor (server.ts), so here it is data.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { call, colorLayer, harness as baseHarness, ok, type Actor } from '../luts/lutTestHarness'
import { McpArgError } from '../state/mcp-commands'
import { parseFilterMeta, parseFilterParams, parseFilterSource } from './filterDefinition'
import { checkComposition } from '../lint/checkComposition'
import { effectsCatalogView } from '../../shared/effects/catalogView'

const dir = mkdtempSync(join(tmpdir(), 'filter-tools-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const harness = () => baseHarness(dir)

const SOURCE = 'fn shade(color: vec4f, uv: vec2f) -> vec4f { return vec4f(color.rgb * p.amount, color.a); }'
const DEF = {
  name: 'Dim', category: 'color', source_wgsl: SOURCE,
  params: { amount: { kind: 'number', default: 0.5, range: [0, 1] }, tint: { kind: 'color3', default: [1, 0.9, 0.8] } },
  meta: { summary: 'Darkens the frame', use_for: ['night scenes'] },
}

function refused(r: ReturnType<Actor['mcpCall']>): string {
  if (r.ok) throw new Error('expected a refusal')
  return `${r.error.message} ${JSON.stringify(r.error.data ?? {})}`
}
const effectsOf = (a: Actor, layer: string) => a.snapshot().compositions[a.snapshot().root_id]!.tracks.flatMap((t) => t.layers).find((l) => l.id === layer)!.effects
const create = (a: Actor, over: Record<string, unknown> = {}) => ok(call(a, 'create_filter', { ...DEF, ...over }))

describe('create_filter', () => {
  it('stores the filter at revision 1 with the app\'s created_at and answers its record', () => {
    const { actor } = harness()
    const rec = create(actor)
    const id = rec.filter_id as string
    expect(rec).toMatchObject({ kind: `custom.${id}`, name: 'Dim', category: 'color', revision: 1, written_by: 'project' })
    expect(Object.keys(rec.stored_params as object).sort()).toEqual(['amount', 'tint_b', 'tint_g', 'tint_r'])
    const stored = actor.snapshot().filters[id]!
    expect(stored.source_wgsl).toBe(SOURCE)
    expect(stored.meta.created_at).toBe('<TS>')
    expect(stored.meta.avoid_for).toEqual([])
  })

  it('refuses a missing meta, an unknown meta field, created_at, a bad param and a control character in the name, writing nothing', () => {
    const { actor } = harness()
    expect(refused(call(actor, 'create_filter', { ...DEF, meta: undefined }))).toMatch(/meta/)
    expect(refused(call(actor, 'create_filter', { ...DEF, meta: { ...DEF.meta, colour: 'x' } }))).toMatch(/unknown field 'colour'/)
    expect(refused(call(actor, 'create_filter', { ...DEF, meta: { ...DEF.meta, created_at: 'x' } }))).toMatch(/the app sets it/)
    expect(refused(call(actor, 'create_filter', { ...DEF, params: { amount: { kind: 'number', default: 2, range: [0, 1] } } }))).toMatch(/outside the range/)
    expect(refused(call(actor, 'create_filter', { ...DEF, name: 'a‮b' }))).toMatch(/direction mark/)
    expect(actor.snapshot().filters).toEqual({})
  })

  it('is one undo step', () => {
    const { actor } = harness()
    create(actor)
    ok(call(actor, 'undo', {}))
    expect(actor.snapshot().filters).toEqual({})
  })
})

describe('update_filter', () => {
  it('replaces the fields sent as a new revision and keeps created_at', () => {
    const { actor } = harness()
    const id = create(actor).filter_id as string
    const rec = ok(call(actor, 'update_filter', { filter_id: id, name: 'Dimmer', meta: { summary: 'Darker', use_for: ['dusk'] } }))
    expect(rec).toMatchObject({ name: 'Dimmer', revision: 2 })
    const stored = actor.snapshot().filters[id]!
    expect(stored.source_wgsl).toBe(SOURCE)
    expect(stored.meta).toMatchObject({ summary: 'Darker', use_for: ['dusk'], created_at: '<TS>' })
  })

  it('refuses an unknown filter and a call with nothing to change', () => {
    const { actor } = harness()
    const id = create(actor).filter_id as string
    expect(refused(call(actor, 'update_filter', { filter_id: '00000000-0000-4000-8000-00000000beef', name: 'x' }))).toMatch(/unknown filter/)
    expect(refused(call(actor, 'update_filter', { filter_id: id }))).toMatch(/.+/)
    expect(actor.snapshot().filters[id]!.revision).toBe(1)
  })
})

describe('add_effect with a project filter', () => {
  it('adds custom.<filter_id> with the filter\'s stored params and answers its defaults', () => {
    const { actor } = harness()
    const id = create(actor).filter_id as string
    const layer = colorLayer(actor)
    const added = ok(call(actor, 'add_effect', { layer_id: layer, kind: `custom.${id}`, params: { amount: 0.25, tint_g: 0.5 } }))
    expect(added.params).toMatchObject({ amount: 0.25, tint_r: 1, tint_g: 0.5, tint_b: 0.8 })
    expect(effectsOf(actor, layer)[0]?.kind).toBe(`custom.${id}`)
  })

  it('refuses a filter the project does not hold, a key the filter does not declare and a value outside its range', () => {
    const { actor } = harness()
    const id = create(actor).filter_id as string
    const layer = colorLayer(actor)
    expect(refused(call(actor, 'add_effect', { layer_id: layer, kind: 'custom.00000000-0000-4000-8000-00000000beef' }))).toMatch(/unknown filter/)
    expect(refused(call(actor, 'add_effect', { layer_id: layer, kind: `custom.${id}`, params: { tint: 1 } }))).toMatch(/tint/)
    expect(refused(call(actor, 'add_effect', { layer_id: layer, kind: `custom.${id}`, params: { amount: 3 } }))).toMatch(/amount/)
    expect(effectsOf(actor, layer)).toEqual([])
  })
})

describe('delete_filter', () => {
  it('refuses while an effect uses it, naming the layer; force removes the effects with it in one undo step', () => {
    const { actor } = harness()
    const id = create(actor).filter_id as string
    const layer = colorLayer(actor)
    ok(call(actor, 'add_effect', { layer_id: layer, kind: `custom.${id}` }))
    expect(refused(call(actor, 'delete_filter', { filter_id: id }))).toContain(layer)
    expect(actor.snapshot().filters[id]).toBeDefined()
    const r = ok(call(actor, 'delete_filter', { filter_id: id, force: true }))
    expect(r).toMatchObject({ deleted: true })
    expect(actor.snapshot().filters[id]).toBeUndefined()
    expect(effectsOf(actor, layer)).toEqual([])
    ok(call(actor, 'undo', {}))
    expect(actor.snapshot().filters[id]).toBeDefined()
    expect(effectsOf(actor, layer).map((e) => e.kind)).toEqual([`custom.${id}`])
  })

  it('deletes an unused filter without force and refuses an unknown one', () => {
    const { actor } = harness()
    const id = create(actor).filter_id as string
    ok(call(actor, 'delete_filter', { filter_id: id }))
    expect(actor.snapshot().filters).toEqual({})
    expect(refused(call(actor, 'delete_filter', { filter_id: id }))).toMatch(/unknown filter/)
  })
})

describe('the catalog and the audit', () => {
  it('lists the project filters, marked as the project\'s words, with the contract', () => {
    const { actor } = harness()
    const id = create(actor).filter_id as string
    const view = effectsCatalogView(actor.snapshot().filters)
    expect(view.custom_filter.entry).toMatch(/fn shade/)
    expect(view.project_filters).toEqual([expect.objectContaining({ kind: `custom.${id}`, written_by: 'project', source_wgsl: SOURCE })])
    expect(effectsCatalogView().project_filters).toBeUndefined()
  })

  it('reports filter-invalid for a filter that does not compile and for one the project lost, never for one that compiles', () => {
    const { actor } = harness()
    const id = create(actor).filter_id as string
    const layer = colorLayer(actor)
    ok(call(actor, 'add_effect', { layer_id: layer, kind: `custom.${id}` }))
    const snap = actor.snapshot()
    const rules = (problem: string | null | undefined) => checkComposition(snap, snap.root_id, null, undefined, { filterProblem: () => problem }).findings.filter((f) => f.rule === 'filter-invalid')
    expect(rules(null)).toEqual([])
    expect(rules(undefined)).toEqual([])
    expect(rules('it does not compile (line 1:3: x)')).toHaveLength(1)
    const lost = { ...snap, filters: {} }
    expect(checkComposition(lost, lost.root_id, null).findings.filter((f) => f.rule === 'filter-invalid').map((f) => f.message)).toEqual([expect.stringMatching(/no such filter/)])
  })
})

describe('the definition parsers', () => {
  it('bound the source, params and meta', () => {
    expect(() => parseFilterSource('x'.repeat(64 * 1024 + 1))).toThrow(McpArgError)
    expect(() => parseFilterParams(Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`p${i}`, { kind: 'toggle', default: 0 }])))).toThrow(/at most 24/)
    expect(() => parseFilterParams({ tint: { kind: 'color3', default: [1, 1, 1] }, tint_r: { kind: 'number', default: 0, range: [0, 1] } })).toThrow(/twice/)
    expect(() => parseFilterParams({ on: { kind: 'toggle', default: 0.5 } })).toThrow(/0 or 1/)
    expect(() => parseFilterParams({ Bad: { kind: 'toggle', default: 0 } })).toThrow(/must match/)
    expect(() => parseFilterMeta({ summary: 'x', use_for: [] }, () => new Date(0))).toThrow(/nonempty/)
    expect(() => parseFilterMeta({ summary: 'x', use_for: ['a b'] }, () => new Date(0))).toThrow(/control character/)
    expect(parseFilterParams({ on: { kind: 'toggle', default: 1, step: 2 } })).toEqual({ on: { kind: 'toggle', default: 1, range: [0, 1] } })
  })
})
