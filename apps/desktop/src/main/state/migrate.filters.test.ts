// v5 → v6, the filters generation (ADR 0174–0177): empty `filters` and
// `looks` maps on every project, and the new shapes (effect `asset` and
// `mask`, the Adjustment layer, `Lut` media) surviving a save and reopen.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { upgradeWire } from './migrate'
import { SCHEMA_VERSION, type Effect, type Layer, type Project } from './model'
import { parseProjectJson, serializeProjectToJson } from './persistence'
import { validate } from './validate'
import { applySplitLayer } from './mutations/split'
import { layerEnvelope } from './resource-views'
import type { Keyframe } from './model'

const fixture = (v: number) => readFileSync(`fixtures/projects/v${v}.json`, 'utf8')
const k = (value: number) => ({ mode: 'Static' as const, value })

describe('v5 → v6 filters migration', () => {
  it('adds empty filters and looks after settings and changes nothing else', () => {
    const original = JSON.parse(fixture(5)) as Record<string, unknown>
    const before = structuredClone(original)
    const upgraded = upgradeWire(original, 5, 6).wire
    expect(upgraded.schema_version).toBe(6)
    expect(Object.keys(upgraded).slice(-3)).toEqual(['settings', 'filters', 'looks'])
    expect(upgraded.filters).toEqual({})
    expect(upgraded.looks).toEqual({})
    const { filters: _f, looks: _l, schema_version: _v, ...rest } = upgraded
    const { schema_version: _w, ...restBefore } = before
    expect(rest).toEqual(restBefore)
    expect(original).toEqual(before)
  })

  it('loads the v5 fixture, saves the current schema and reopens without a second migration', () => {
    const { project, upgradedFrom } = parseProjectJson(fixture(5))
    expect(upgradedFrom).toBe(5)
    expect(() => validate(project)).not.toThrow()
    const saved = serializeProjectToJson(project)
    expect(JSON.parse(saved)).toMatchObject({ schema_version: SCHEMA_VERSION, filters: {}, looks: {} })
    const reopened = parseProjectJson(saved)
    expect(reopened.upgradedFrom).toBeNull()
    expect(serializeProjectToJson(reopened.project)).toBe(saved)
  })
})

/** The v6 fixture with every schema-6 shape filled in. */
function richProject(): Project {
  const p = parseProjectJson(fixture(6)).project
  p.media_pool['00000000-0000-0000-0000-0000000000cb'] = {
    ...structuredClone(Object.values(p.media_pool)[0]!),
    id: '00000000-0000-0000-0000-0000000000cb', kind: 'Lut',
    path_abs: '/home/u/look.cube', path_rel: 'Media/look.cube', decode_route: { route: 'bypass' },
    waveform_path: null, thumbnails_dir: null,
  }
  const layers = Object.values(p.compositions).flatMap((c) => c.tracks.flatMap((t) => t.layers))
  const host = layers.find((l) => l.params.kind === 'Color')!
  const lut: Effect = { id: '00000000-0000-0000-0000-0000000000e1', kind: 'lut', enabled: true, params: { mix: k(80) }, asset: { media_id: '00000000-0000-0000-0000-0000000000cb' } }
  const masked: Effect = {
    id: '00000000-0000-0000-0000-0000000000e2', kind: 'exposure', enabled: true, params: { stops: k(1) },
    mask: { shape: 'ellipse', x: k(0.5), y: k(0.5), w: k(0.4), h: k(0.3), rotation: k(15), feather: k(0.1), invert: k(0) },
  }
  host.effects.push(lut, masked)
  const root = p.compositions[p.root_id]!
  const last = Math.max(...root.tracks.flatMap((t) => t.layers.map((l) => l.t_end_us)))
  const adjustment: Layer = {
    id: '00000000-0000-0000-0000-0000000000ad', label: null, t_start_us: 0, t_end_us: last, enabled: true, locked: false, metadata: {},
    params: { kind: 'Adjustment', opacity: k(1) },
    effects: [{ id: '00000000-0000-0000-0000-0000000000e3', kind: 'vignette', enabled: true, params: {} }],
  }
  root.tracks.push({ ...structuredClone(root.tracks.at(-1)!), id: '00000000-0000-0000-0000-0000000000a7', label: null, layers: [adjustment] })
  const meta = { summary: 'Warm teal', use_for: ['dusk'], avoid_for: ['skin close-ups'], tags: ['warm'], mood: ['calm'], content: ['exterior'], pairs_with: [], strength_hint: 'mix 60–80', created_at: '2026-01-01T00:00:00Z' }
  p.filters['warm-split'] = {
    name: 'Warm split', category: 'color', source_wgsl: 'fn shade(c: vec4f, uv: vec2f) -> vec4f { return c; }',
    params: { amount: { kind: 'number', default: 50, range: [0, 100] }, tint: { kind: 'color3', default: [1, 0.8, 0.6], range: [0, 1] } },
    meta, revision: 1,
  }
  p.looks['dusk'] = { name: 'Dusk', effects: [{ kind: 'exposure', enabled: true, params: { stops: k(-0.3) } }], meta: { ...meta, source_request: 'make it feel like dusk' } }
  return p
}

describe('schema 6 shapes', () => {
  it('validate, save and reopen byte-identically', () => {
    const p = richProject()
    expect(() => validate(p)).not.toThrow()
    const saved = serializeProjectToJson(p)
    const reopened = parseProjectJson(saved)
    expect(reopened.upgradedFrom).toBeNull()
    expect(() => validate(reopened.project)).not.toThrow()
    expect(serializeProjectToJson(reopened.project)).toBe(saved)
    expect(reopened.project.looks.dusk!.meta.source_request).toBe('make it feel like dusk')
  })

  it('refuses an effect whose asset is not in the pool', () => {
    const p = richProject()
    delete p.media_pool['00000000-0000-0000-0000-0000000000cb']
    expect(() => validate(p)).toThrow(expect.objectContaining({ err: expect.objectContaining({ rule: 'MissingMedia', media: '00000000-0000-0000-0000-0000000000cb' }) }))
  })

  it('refuses a mask of an unknown shape', () => {
    const p = richProject()
    const effect = Object.values(p.compositions).flatMap((c) => c.tracks.flatMap((t) => t.layers.flatMap((l) => l.effects))).find((e) => e.mask)!
    ;(effect.mask as { shape: string }).shape = 'star'
    expect(() => validate(p)).toThrow(expect.objectContaining({ err: expect.objectContaining({ field: 'mask.shape' }) }))
  })

  it('refuses a schema-6 file without filters or looks', () => {
    for (const key of ['filters', 'looks']) {
      const wire = JSON.parse(fixture(6)) as Record<string, unknown>
      delete wire[key]
      expect(() => parseProjectJson(JSON.stringify(wire))).toThrow(new RegExp(`${key} must be an object`))
    }
  })

  it('moves mask keyframes with the content on split, like effect params', () => {
    const p = richProject()
    const comp = Object.values(p.compositions).find((c) => c.tracks.some((t) => t.layers.some((l) => l.effects.some((e) => e.mask))))!
    const layer = comp.tracks.flatMap((t) => t.layers).find((l) => l.effects.some((e) => e.mask))!
    const kf = (id: string, t: number, v: number): Keyframe<number> => ({ id, t_us: t, value: v, in: { x: 2 / 3, y: 2 / 3, mode: 'Free' }, out: { x: 1 / 3, y: 1 / 3, mode: 'Free' }, continuity: 'Broken', segment: { kind: 'Linear' } })
    const span = layer.t_end_us - layer.t_start_us
    const masked = layer.effects.find((e) => e.mask)!
    masked.mask!.x = { mode: 'Keyframed', extrapolate: { before: 'Hold', after: 'Hold' }, value: [kf('a', 0, 0.2), kf('b', span, 0.8)] }
    masked.params.stops = { mode: 'Keyframed', extrapolate: { before: 'Hold', after: 'Hold' }, value: [kf('c', 0, 0), kf('d', span, 2)] }
    const fps = comp.fps
    const frame = Math.round(1_000_000 * fps.den / fps.num)
    const at = layer.t_start_us + Math.round(span / 2 / frame) * frame
    const { right } = applySplitLayer(p, () => '00000000-0000-0000-0000-00000000ff' + String(Math.random()).slice(2, 4), layer.id, at, false)
    const r = comp.tracks.flatMap((t) => t.layers).find((l) => l.id === right)!
    const rMasked = r.effects.find((e) => e.mask)!
    const offset = at - layer.t_start_us
    const times = (a: { mode: string; value: unknown }) => (a.value as Keyframe<number>[]).map((k) => k.t_us)
    expect(times(rMasked.mask!.x)).toEqual(times(rMasked.params.stops!))
    // Shifted back by the split offset (within a frame: the split lands on the grid).
    expect(Math.abs(times(rMasked.mask!.x).at(-1)! - (span - offset))).toBeLessThan(frame)
  })

  it('shows asset and mask in the tracks envelope only when set', () => {
    const p = richProject()
    const comp = p.compositions[p.root_id]!
    const all = Object.values(p.compositions).flatMap((c) => c.tracks.flatMap((t) => t.layers.map((l) => [l, c] as const)))
    const [host, hostComp] = all.find(([l]) => l.effects.some((e) => e.asset))!
    const effects = layerEnvelope(host, hostComp).effects as Array<Record<string, unknown>>
    expect(effects.find((e) => e.kind === 'lut')).toMatchObject({ asset: { media_id: '00000000-0000-0000-0000-0000000000cb' } })
    expect(effects.find((e) => e.kind === 'exposure')).toMatchObject({ mask: { shape: 'ellipse' } })
    const adj = comp.tracks.flatMap((t) => t.layers).find((l) => l.params.kind === 'Adjustment')!
    expect(Object.keys((layerEnvelope(adj, comp).effects as Array<Record<string, unknown>>)[0]!)).toEqual(['effect_id', 'kind'])
  })
})
