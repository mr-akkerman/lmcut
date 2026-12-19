// An Adjustment layer over MCP (ADR 0176): add_layers places one with no
// content, its transform takes opacity alone, a transition onto it is
// refused, and the audit flags one that carries no enabled effect.
import { describe, expect, it } from 'vitest'
import { createActor } from '../actor'
import { checkComposition } from '../../lint/checkComposition'
import { groupedProject, root } from './fixtures/project'
import { seededGen } from '../ids'
import { blankProject } from '../model'
import { applyAddTrack } from '../mutations/add'

/** A new project's lanes: A-roll and B-roll only, then a caption lane. */
function fresh() {
  const idGen = seededGen()
  const p = blankProject(idGen, 'Adjustment')
  const caption = applyAddTrack(p, idGen, null)
  p.compositions[p.root_id]!.tracks.find((t) => t.id === caption)!.role = 'Caption'
  return createActor({ initial: p, idGen, clock: () => '<TS>' })
}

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

  it('add_layers without a track opens its lane right above the top picture lane, below role lanes', () => {
    const actor = mk()
    const r = actor.mcpCall('add_layers', JSON.stringify({ layers: [{ t_start_us: 0, t_end_us: 1_000_000, content: { kind: 'adjustment' } }] }))
    const id = (JSON.parse(textOf(r)) as { layers: Array<{ layer_id: string }> }).layers[0]!.layer_id
    const tracks = root(actor.snapshot()).tracks
    const at = tracks.findIndex((t) => t.layers.some((l) => l.id === id))
    expect(tracks.slice(0, at).some((t) => t.role === null)).toBe(true)
    expect(tracks.slice(at + 1).every((t) => t.role !== null)).toBe(true)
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

  it('in a new project (A-roll, B-roll, captions) lands above both rolls and below the captions, from the menu and from add_layers', () => {
    for (const how of ['menu', 'mcp'] as const) {
      const actor = fresh()
      const r = how === 'menu'
        ? actor.command('add_adjustment_layer', { tStartUs: 0, durationUs: 1_000_000 })
        : actor.mcpCall('add_layers', JSON.stringify({ layers: [{ t_start_us: 0, t_end_us: 1_000_000, content: { kind: 'adjustment' } }] }))
      expect(r.ok).toBe(true)
      const id = how === 'menu' ? (r as { value: string }).value : (JSON.parse(textOf(r)) as { layers: Array<{ layer_id: string }> }).layers[0]!.layer_id
      const tracks = root(actor.snapshot()).tracks
      expect(tracks.map((t) => t.role), how).toEqual(['ARoll', 'BRoll', null, 'Caption'])
      expect(tracks[2]!.layers.map((l) => l.id), how).toEqual([id])
    }
  })

  it('refuses a transition onto it', () => {
    const actor = mk()
    const lane = root(actor.snapshot()).tracks.find((t) => t.role === null)!.id
    const placed = actor.mcpCall('add_layers', JSON.stringify({ layers: [
      { track_id: lane, t_start_us: 10_000_000, t_end_us: 11_000_000, content: { kind: 'color', color: { r: 0, g: 0, b: 0, a: 255 } } },
      { track_id: lane, t_start_us: 11_000_000, t_end_us: 12_000_000, content: { kind: 'adjustment' } },
    ] }))
    expect(placed.ok, errorOf(placed)).toBe(true)
    const [from, to] = (JSON.parse(textOf(placed)) as { layers: Array<{ layer_id: string }> }).layers.map((l) => l.layer_id)
    const r = actor.mcpCall('add_transition', JSON.stringify({ from_layer_id: from, to_layer_id: to, duration_us: 500_000 }))
    expect(r.ok).toBe(false)
    expect(errorOf(r)).toMatch(/TransitionUnsupportedLayerKind|Adjustment/)
  })
})
