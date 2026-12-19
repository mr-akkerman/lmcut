// match_look end to end on a real actor: the reference and target pictures
// are fakes, the import and the effect commit are real. It adds a lut effect
// reading a fresh 33³ table that moves the target toward the reference,
// repoints an effect on a second pass, and refuses before writing anything
// when the target or the arguments are wrong.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { parseCube } from '../../shared/look/cube'
import type { RgbaImage } from '../../shared/look/analyze'
import { McpArgError } from '../state/mcp-commands'
import { matchLook, MatchLookRefusal, parseMatchLookArgs, type MatchLookDeps } from './matchLook'
import { colorLayer, harness, S, type Actor } from './lutTestHarness'

const dir = mkdtempSync(join(tmpdir(), 'match-look-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function picture(tint: [number, number, number], w = 48, h = 27): RgbaImage {
  const data = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = (x / (w - 1)) * 0.8 + (y / (h - 1)) * 0.2, i = (y * w + x) * 4
    for (let c = 0; c < 3; c++) data[i + c] = Math.round(Math.min(1, v * tint[c]!) * 255)
    data[i + 3] = 255
  }
  return { width: w, height: h, data }
}
/** The timeline time the fake renders the warm reference at. */
const REF_T = 3_100_000
const warm = picture([1.15, 0.95, 0.7]), cool = picture([0.8, 0.95, 1.15])

function world() {
  const { actor, importer } = harness(dir)
  const renders: Array<{ times: number[]; width: number; off?: string[] }> = []
  const sources: Array<[string, number]> = []
  const state = { current: true }
  const deps: MatchLookDeps = {
    snapshot: () => actor.snapshot(),
    sourceImage: async (id, src) => { sources.push([id, src]); return warm },
    timelineImages: async (times, width, off) => { renders.push({ times, width, ...(off ? { off } : {}) }); return times.map((t_us) => ({ t_us, image: t_us === REF_T ? warm : cool })) },
    assertCurrent: () => { if (!state.current) throw new Error('project replaced') },
    importGenerated: (file, text) => importer.importGenerated(file, text),
    mcpCall: (tool, json) => actor.mcpCall(tool, json),
  }
  return { actor, deps, renders, sources, state }
}
const run = (deps: MatchLookDeps, a: Record<string, unknown>) => matchLook(parseMatchLookArgs(a), deps)
const layerOf = (a: Actor, id: string) => Object.values(a.snapshot().compositions).flatMap((c) => c.tracks.flatMap((t) => t.layers)).find((l) => l.id === id)!

describe('match_look', () => {
  it('adds a lut effect reading a 33³ table that brings the target closer to the reference', async () => {
    const { actor, deps, renders } = world()
    const layer = colorLayer(actor)
    const r = await run(deps, { reference: { media_id: 'ref' }, target: { layer_id: layer } })
    expect(renders[0]!.times).toEqual([0.5 * S, 1 * S, 1.5 * S])
    expect(r.t_target_us).toEqual([0.5 * S, 1 * S, 1.5 * S])
    expect(r.effect).toBe('added')
    expect(r.distance.after).toBeLessThan(r.distance.before)
    expect(r.after.b_mean).toBeGreaterThan(r.before.b_mean)
    const fx = layerOf(actor, layer).effects
    expect(fx.map((e) => [e.id, e.kind, e.asset?.media_id])).toEqual([[r.effect_id, 'lut', r.lut_media_id]])
    const item = actor.snapshot().media_pool[r.lut_media_id]!
    expect(item.kind).toBe('Lut')
    const cube = parseCube(readFileSync(item.path_abs, 'utf8'))
    expect(cube.ok && [cube.lut.dims, cube.lut.size]).toEqual([3, 33])
  })

  it('with apply_to adjustment puts the lut on a new Adjustment layer over the target\'s span, leaving the target alone', async () => {
    const { actor, deps } = world()
    const layer = colorLayer(actor)
    const r = await run(deps, { reference: { media_id: 'ref' }, target: { layer_id: layer }, apply_to: 'adjustment' })
    expect(r.layer_id).toBe(layer)
    expect(layerOf(actor, layer).effects).toEqual([])
    const adj = layerOf(actor, r.adjustment_layer_id!)
    expect(adj.params.kind).toBe('Adjustment')
    expect([adj.t_start_us, adj.t_end_us]).toEqual([layerOf(actor, layer).t_start_us, layerOf(actor, layer).t_end_us])
    expect(adj.effects.map((e) => [e.id, e.kind, e.asset?.media_id])).toEqual([[r.effect_id, 'lut', r.lut_media_id]])
    // Above the target, so it grades it.
    const tracks = actor.snapshot().compositions[actor.snapshot().root_id]!.tracks
    const laneOf = (id: string) => tracks.findIndex((t) => t.layers.some((l) => l.id === id))
    expect(laneOf(r.adjustment_layer_id!)).toBeGreaterThan(laneOf(layer))
  })

  it('repoints an existing lut effect on a second pass, rendering the target without it', async () => {
    const { actor, deps, renders } = world()
    const layer = colorLayer(actor)
    const first = await run(deps, { reference: { media_id: 'ref' }, target: { layer_id: layer }, strength: 1 })
    const second = await run(deps, { reference: { media_id: 'ref' }, target: { layer_id: layer, t_us: [S] }, strength: 0.4, effect_id: first.effect_id })
    expect(second.effect).toBe('updated')
    expect(second.effect_id).toBe(first.effect_id)
    expect(renders[1]).toEqual({ times: [S], width: 640, off: [first.effect_id] })
    expect(second.lut_media_id).not.toBe(first.lut_media_id)
    expect(layerOf(actor, layer).effects.map((e) => e.asset?.media_id)).toEqual([second.lut_media_id])
  })

  it('switches a repointed effect back on and reports its intensity in after', async () => {
    const { actor, deps } = world()
    const layer = colorLayer(actor)
    const first = await run(deps, { reference: { media_id: 'ref' }, target: { layer_id: layer } })
    const upd = actor.mcpCall('update_effect', JSON.stringify({ layer_id: layer, effect_id: first.effect_id, patch: { enabled: false, params: { intensity: 0 } } }))
    expect(upd.ok).toBe(true)
    const again = await run(deps, { reference: { media_id: 'ref' }, target: { layer_id: layer }, effect_id: first.effect_id })
    expect(layerOf(actor, layer).effects[0]!.enabled).toBe(true)
    expect(again.after).toEqual(again.before)
  })

  it('reads a timeline reference, rects and a name as given', async () => {
    const { actor, deps, renders, sources } = world()
    const layer = colorLayer(actor)
    colorLayer(actor, 2 * S)
    const r = await run(deps, { reference: { t_us: REF_T, rect: { x: 0, y: 0, w: 0.5, h: 1 } }, target: { layer_id: layer, rect: { x: 0.5, y: 0, w: 0.5, h: 0.5 } }, name: 'Teal night' })
    expect(sources).toEqual([])
    expect(renders.map((x) => [x.times, x.width])).toEqual([[[REF_T], 1280], [[0.5 * S, 1 * S, 1.5 * S], 1280]])
    expect(actor.snapshot().media_pool[r.lut_media_id]!.label).toBe('Teal night.cube')
    await run(deps, { reference: { media_id: 'still', src_us: 0 }, target: { layer_id: layer } })
    expect(sources).toEqual([['still', 0]])
    await expect(run(deps, { reference: { t_us: 9 * S }, target: { layer_id: layer } })).rejects.toThrow(/past the end of the timeline/)
  })

  it('refuses a locked or hidden target before any frame renders, with the command layer\'s error', async () => {
    const { actor, deps, renders } = world()
    const layer = colorLayer(actor)
    expect(actor.mcpCall('set_layer_flags', JSON.stringify({ layer_ids: [layer], locked: true })).ok).toBe(true)
    const locked = await run(deps, { reference: { t_us: 0 }, target: { layer_id: layer } }).catch((e) => e)
    expect(locked).toBeInstanceOf(MatchLookRefusal)
    expect((locked as MatchLookRefusal).json.data).toMatchObject({ error: 'LayerLocked' })
    expect(actor.mcpCall('set_layer_flags', JSON.stringify({ layer_ids: [layer], locked: false })).ok).toBe(true)
    expect(actor.mcpCall('set_layer_flags', JSON.stringify({ layer_ids: [layer], enabled: false })).ok).toBe(true)
    await expect(run(deps, { reference: { t_us: 0 }, target: { layer_id: layer } })).rejects.toThrow(/is disabled/)
    expect(renders).toEqual([])
  })

  it('writes nothing when the project changed while the frames rendered', async () => {
    const { actor, deps, state } = world()
    const layer = colorLayer(actor)
    const pool = Object.keys(actor.snapshot().media_pool).length
    const slow = { ...deps, timelineImages: async (t: number[], w: number, off?: string[]) => { state.current = false; return deps.timelineImages(t, w, off) } }
    await expect(run(slow, { reference: { t_us: 0 }, target: { layer_id: layer } })).rejects.toThrow(/project replaced/)
    expect(Object.keys(actor.snapshot().media_pool).length).toBe(pool)
    expect(layerOf(actor, layer).effects).toEqual([])
  })

  it('answers the same pictures with the same table', async () => {
    const { actor, deps } = world()
    const a = colorLayer(actor), b = colorLayer(actor, 2 * S)
    const x = await run(deps, { reference: { media_id: 'ref' }, target: { layer_id: a } })
    const y = await run(deps, { reference: { media_id: 'ref' }, target: { layer_id: b } })
    expect(y.lut_media_id).toBe(x.lut_media_id)
  })

  it('refuses a wrong target before anything is written', async () => {
    const { actor, deps } = world()
    const layer = colorLayer(actor)
    const pool = () => Object.keys(actor.snapshot().media_pool).length
    const before = pool()
    await expect(run(deps, { reference: { t_us: 0 }, target: { layer_id: '00000000-0000-4000-8000-00000000ffff' } })).rejects.toThrow(/not a layer of this project/)
    await expect(run(deps, { reference: { t_us: 0 }, target: { layer_id: layer, t_us: [5 * S] } })).rejects.toThrow(/outside layer/)
    await expect(run(deps, { reference: { t_us: 0 }, target: { layer_id: layer }, effect_id: 'nope' })).rejects.toThrow(/not an effect of layer/)
    const blur = actor.mcpCall('add_effect', JSON.stringify({ layer_id: layer, kind: 'blur' }))
    const blurId = blur.ok ? (blur.result.structuredContent!.effect_id as string) : ''
    await expect(run(deps, { reference: { t_us: 0 }, target: { layer_id: layer }, effect_id: blurId })).rejects.toThrow(/is blur: effect_id names a lut effect/)
    expect(pool()).toBe(before)
  })

  it('refuses malformed arguments by field', () => {
    const bad = (a: Record<string, unknown>, field: string) => {
      try { parseMatchLookArgs(a); throw new Error('accepted') } catch (e) { expect(e).toBeInstanceOf(McpArgError); expect((e as McpArgError).field).toBe(field) }
    }
    const target = { layer_id: 'l' }
    bad({ target }, 'reference')
    bad({ reference: {}, target }, 'reference')
    bad({ reference: { t_us: 0, src_us: 1 }, target }, 'reference')
    bad({ reference: { media_id: 'm', rect: { x: 0.5, y: 0, w: 0.6, h: 1 } }, target }, 'reference.rect')
    bad({ reference: { t_us: 0 }, target: { layer_id: 'l', t_us: [] } }, 'target.t_us')
    bad({ reference: { t_us: 0 }, target, strength: 2 }, 'strength')
    bad({ reference: { t_us: 0 }, target, apply_to: 'group' }, 'apply_to')
    bad({ reference: { t_us: 0 }, target, apply_to: 'adjustment', effect_id: 'e' }, 'effect_id')
    bad({ reference: { t_us: 0 }, target, name: 'n'.repeat(513) }, 'name')
    bad({ reference: { t_us: 0 }, target, extra: 1 }, 'match_look')
    expect(parseMatchLookArgs({ reference: { media_id: 'm' }, target })).toMatchObject({ reference: { media_id: 'm', src_us: 0 }, strength: 0.75, apply_to: 'layer' })
  })
})
