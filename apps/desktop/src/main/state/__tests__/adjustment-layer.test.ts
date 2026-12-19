// An Adjustment layer over MCP (ADR 0176): add_layers places one with no
// content, its transform takes opacity alone, a transition onto it is
// refused, and the audit flags one that carries no enabled effect.
import { describe, expect, it } from 'vitest'
import { createActor } from '../actor'
import { checkComposition } from '../../lint/checkComposition'
import { groupedProject, root } from './fixtures/project'

function mk() {
  const g = groupedProject()
  return createActor({ initial: g.p, idGen: g.idGen, clock: () => '<TS>' })
}
const textOf = (r: { ok: boolean }) => (r as unknown as { result: { content: Array<{ text: string }> } }).result.content[0]!.text
const errorOf = (r: { ok: boolean; error?: unknown }) => JSON.stringify(r.error ?? null)

describe('Adjustment layer', () => {
  it('add_layers places one with full opacity and no content', () => {
    const actor = mk()
    const r = actor.mcpCall('add_layers', JSON.stringify({ layers: [{ t_start_us: 0, t_end_us: 1_000_000, content: { kind: 'adjustment' } }] }))
    expect(r.ok).toBe(true)
    const id = (JSON.parse(textOf(r)) as { layers: Array<{ layer_id: string }> }).layers[0]!.layer_id
    const layer = root(actor.snapshot()).tracks.flatMap((t) => t.layers).find((l) => l.id === id)
    expect(layer?.params).toEqual({ kind: 'Adjustment', opacity: { mode: 'Static', value: 1 } })
  })

  it('takes opacity in its transform and refuses any other placement or content field', () => {
    const actor = mk()
    const half = actor.mcpCall('add_layers', JSON.stringify({ layers: [{ t_start_us: 0, t_end_us: 1_000_000, transform: { opacity: 0.5 }, content: { kind: 'adjustment' } }] }))
    expect(half.ok).toBe(true)
    const id = (JSON.parse(textOf(half)) as { layers: Array<{ layer_id: string }> }).layers[0]!.layer_id
    expect(root(actor.snapshot()).tracks.flatMap((t) => t.layers).find((l) => l.id === id)?.params).toMatchObject({ opacity: { mode: 'Static', value: 0.5 } })
    const moved = actor.mcpCall('add_layers', JSON.stringify({ layers: [{ t_start_us: 0, t_end_us: 1_000_000, transform: { x: 10 }, content: { kind: 'adjustment' } }] }))
    expect(moved.ok).toBe(false)
    expect(errorOf(moved)).toMatch(/only opacity applies/)
    const extra = actor.mcpCall('add_layers', JSON.stringify({ layers: [{ t_start_us: 0, t_end_us: 1_000_000, content: { kind: 'adjustment', color: { r: 0, g: 0, b: 0, a: 255 } } }] }))
    expect(extra.ok).toBe(false)
  })

  it('is flagged by the audit until it carries an enabled effect', () => {
    const actor = mk()
    const r = actor.mcpCall('add_layers', JSON.stringify({ layers: [{ t_start_us: 0, t_end_us: 1_000_000, content: { kind: 'adjustment' } }] }))
    const id = (JSON.parse(textOf(r)) as { layers: Array<{ layer_id: string }> }).layers[0]!.layer_id
    const empty = () => {
      const s = actor.snapshot()
      return checkComposition(s, s.root_id, null).findings.filter((f) => f.rule === 'adjustment-empty')
    }
    expect(empty()).toHaveLength(1)
    expect(empty()[0]).toMatchObject({ severity: 'warning' })
    expect(actor.dispatch('add_effect', { layer: id, kind: 'black_white' }).ok).toBe(true)
    expect(empty()).toHaveLength(0)
  })

  it('from the Insert menu lands on the top picture lane when free over the span, else on a fresh lane right above it', () => {
    const actor = mk()
    const tracks = () => root(actor.snapshot()).tracks
    const laneOf = (id: string) => tracks().findIndex((t) => t.layers.some((l) => l.id === id))
    const topPicture = () => tracks().reduce((top, t, i) => (t.role === null ? i : top), -1)
    const first = actor.command('add_adjustment_layer', { tStartUs: 0, durationUs: 1_000_000 })
    expect(first.ok).toBe(true)
    const a = (first as { value: string }).value
    expect(laneOf(a)).toBe(topPicture())
    const before = tracks().length
    const second = actor.command('add_adjustment_layer', { tStartUs: 500_000, durationUs: 1_000_000 })
    const b = (second as { value: string }).value
    expect(tracks().length).toBe(before + 1)
    expect(laneOf(b)).toBe(laneOf(a) + 1)
    // Role lanes (captions) stay above it, ungraded.
    expect(tracks().slice(laneOf(b) + 1).every((t) => t.role !== null)).toBe(true)
  })
})
