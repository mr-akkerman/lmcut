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
import { seededGen } from './ids'
import { createActor } from './actor'
import { applyUpdateEffect } from './mutations/effects'
import { serializeProject } from './serialize'
import { applyAddTransition } from './mutations/transitions'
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
  const lut: Effect = { id: '00000000-0000-0000-0000-0000000000e1', kind: 'lut', enabled: true, params: { intensity: k(80) }, asset: { media_id: '00000000-0000-0000-0000-0000000000cb' } }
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
  p.filters[WARM] = {
    name: 'Warm split', category: 'color', source_wgsl: 'fn shade(c: vec4f, uv: vec2f) -> vec4f { return c; }',
    params: { amount: { kind: 'number', default: 50, range: [0, 100] }, tint: { kind: 'color3', default: [1, 0.8, 0.6], range: [0, 1] } },
    meta, revision: 1,
  }
  p.looks[DUSK] = { name: 'Dusk', effects: [{ kind: 'exposure', enabled: true, params: { stops: k(-0.3) } }], meta: { ...meta, source_request: 'make it feel like dusk' } }
  return p
}

/** The warm split filter's id: filters are keyed by uuid. */
const WARM = '00000000-0000-4000-8000-0000000000f1'
/** The dusk look's id: looks are keyed by uuid too. */
const DUSK = '00000000-0000-4000-8000-0000000000d5'

describe('schema 6 shapes', () => {
  it('validate, save and reopen byte-identically', () => {
    const p = richProject()
    expect(() => validate(p)).not.toThrow()
    const saved = serializeProjectToJson(p)
    const reopened = parseProjectJson(saved)
    expect(reopened.upgradedFrom).toBeNull()
    expect(() => validate(reopened.project)).not.toThrow()
    expect(serializeProjectToJson(reopened.project)).toBe(saved)
    expect(reopened.project.looks[DUSK]!.meta.source_request).toBe('make it feel like dusk')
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

  const firstMasked = (p: Project) => Object.values(p.compositions).flatMap((c) => c.tracks.flatMap((t) => t.layers.flatMap((l) => l.effects))).find((e) => e.mask)!

  it('refuses a mask missing a track or carrying a stray field, without throwing a TypeError', () => {
    const missing = richProject()
    delete (firstMasked(missing).mask as unknown as Record<string, unknown>).invert
    expect(() => validate(missing)).toThrow(expect.objectContaining({ err: expect.objectContaining({ field: 'mask', detail: expect.stringMatching(/mask\.invert/) }) }))
    expect(() => parseProjectJson(serializeProjectToJson(missing))).toThrow(/mask\.invert/)
    const stray = richProject()
    ;(firstMasked(stray).mask as unknown as Record<string, unknown>).note = { deep: {} }
    expect(() => parseProjectJson(serializeProjectToJson(stray))).toThrow(/unknown field note/)
  })

  it('refuses a mask track that is not a number track', () => {
    const p = richProject()
    ;(firstMasked(p).mask as unknown as Record<string, unknown>).x = 'left'
    expect(() => parseProjectJson(serializeProjectToJson(p))).toThrow(/mask\.x is not a track object/)
  })

  it('refuses an asset that is not exactly { media_id: uuid }', () => {
    for (const asset of [{}, { media_id: 'undefined' }, { media_id: '00000000-0000-0000-0000-0000000000cb', extra: 1 }, 'lut']) {
      const p = richProject()
      const lut = Object.values(p.compositions).flatMap((c) => c.tracks.flatMap((t) => t.layers.flatMap((l) => l.effects))).find((e) => e.asset)!
      ;(lut as unknown as Record<string, unknown>).asset = asset
      expect(() => validate(p)).toThrow(expect.objectContaining({ err: expect.objectContaining({ field: 'asset' }) }))
      expect(() => parseProjectJson(serializeProjectToJson(p))).toThrow(/asset must be/)
    }
  })

  it('refuses filters and looks that nest too deep or lack their fields', () => {
    let deep: Record<string, unknown> = {}
    const root = deep
    for (let i = 0; i < 200; i++) { const next = {}; deep.n = next; deep = next }
    const deepFilter = richProject()
    ;(deepFilter.filters[WARM]!.meta as unknown as Record<string, unknown>).extra = root
    expect(() => parseProjectJson(serializeProjectToJson(deepFilter))).toThrow(`filters[${WARM}] nests too deep`)
    const nameless = richProject()
    delete (nameless.looks[DUSK] as unknown as Record<string, unknown>).name
    expect(() => parseProjectJson(serializeProjectToJson(nameless))).toThrow(`looks[${DUSK}]: name must be a nonempty string`)
    const badTrack = richProject()
    ;(badTrack.looks[DUSK]!.effects[0]!.params as Record<string, unknown>).stops = { mode: 'Static', value: 'NaN' }
    expect(() => parseProjectJson(serializeProjectToJson(badTrack))).toThrow(/params\.stops must be \{ mode: Static/)
    const bigSource = richProject()
    bigSource.filters[WARM]!.source_wgsl = 'x'.repeat(64 * 1024 + 1)
    expect(() => parseProjectJson(serializeProjectToJson(bigSource))).toThrow(/at most 64 KB/)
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
    const { right } = applySplitLayer(p, seededGen(), layer.id, at, false)
    const r = comp.tracks.flatMap((t) => t.layers).find((l) => l.id === right)!
    const rMasked = r.effects.find((e) => e.mask)!
    const offset = at - layer.t_start_us
    const times = (a: { mode: string; value: unknown }) => (a.value as Keyframe<number>[]).map((k) => k.t_us)
    expect(times(rMasked.mask!.x)).toEqual(times(rMasked.params.stops!))
    // Shifted back by the split offset (within a frame: the split lands on the grid).
    expect(Math.abs(times(rMasked.mask!.x).at(-1)! - (span - offset))).toBeLessThan(frame)
  })

  it('never writes a null asset or mask, on layers or in look templates', () => {
    const p = richProject()
    const plain = Object.values(p.compositions).flatMap((c) => c.tracks.flatMap((t) => t.layers.flatMap((l) => l.effects))).find((e) => !e.asset && !e.mask)!
    plain.asset = null
    plain.mask = null
    p.looks[DUSK]!.effects[0]!.asset = null
    const wire = JSON.stringify(serializeProject(p))
    expect(wire).not.toMatch(/"asset":null|"mask":null/)
    expect(wire).toMatch(/"asset":\{"media_id"/)
  })

  it('refuses a mask on an audio effect and a transition touching an Adjustment layer', () => {
    const p = richProject()
    const audio = Object.values(p.compositions).flatMap((c) => c.tracks.flatMap((t) => t.layers)).find((l) => l.params.kind === 'Audio')
    if (audio) {
      audio.effects.push({ id: '00000000-0000-0000-0000-0000000000e9', kind: 'audio.gain', enabled: true, params: {}, mask: firstMasked(p).mask })
      expect(() => validate(p)).toThrow(expect.objectContaining({ err: expect.objectContaining({ field: 'mask', detail: expect.stringMatching(/audio effect takes no mask/) }) }))
      audio.effects.pop()
    }
    const root = p.compositions[p.root_id]!
    const lane = root.tracks.find((t) => t.layers.some((l) => l.params.kind === 'Adjustment'))!
    const adj = lane.layers[0]!
    const mid = Math.round((adj.t_start_us + adj.t_end_us) / 2 / 40_000) * 40_000
    lane.layers.push({ ...structuredClone(adj), id: '00000000-0000-0000-0000-0000000000ae', t_start_us: mid, t_end_us: adj.t_end_us })
    adj.t_end_us = mid
    expect(() => applyAddTransition(p, seededGen(), adj.id, '00000000-0000-0000-0000-0000000000ae', 200_000, { kind: 'Crossfade' } as never, 'overlap')).toThrow(expect.objectContaining({ err: expect.objectContaining({ error: 'TransitionUnsupportedLayerKind' }) }))
  })

  it('counts a LUT read by effects and looks as in use; force removes those, never their layers or looks', () => {
    const LUT = '00000000-0000-0000-0000-0000000000cb'
    const initial = richProject()
    initial.looks[DUSK]!.effects.push({ kind: 'lut', enabled: true, params: {}, asset: { media_id: LUT } })
    const host = Object.values(initial.compositions).flatMap((c) => c.tracks.flatMap((t) => t.layers)).find((l) => l.effects.some((e) => e.asset))!
    const a = createActor({ initial, idGen: seededGen(), clock: () => '<TS>' })
    const r = a.dispatch('remove_media', { media: LUT, force: false })
    expect(!r.ok && r.error).toMatchObject({ error: 'MediaInUse', referenced_by: [host.id], effects: ['00000000-0000-0000-0000-0000000000e1'], looks: [DUSK] })
    expect(a.dispatch('remove_media', { media: LUT, force: true }).ok).toBe(true)
    const after = a.snapshot()
    expect(after.media_pool[LUT]).toBeUndefined()
    const kept = Object.values(after.compositions).flatMap((c) => c.tracks.flatMap((t) => t.layers)).find((l) => l.id === host.id)!
    expect(kept.effects.map((e) => e.kind)).toEqual(['exposure'])
    expect(after.looks[DUSK]!.effects.map((e) => e.kind)).toEqual(['exposure'])
    a.dispatch('undo', {})
    expect(a.snapshot().media_pool[LUT]).toBeDefined()
  })

  it('writes an effect asset only for the lut kind and a Lut item', () => {
    const p = richProject()
    const layers = Object.values(p.compositions).flatMap((c) => c.tracks.flatMap((t) => t.layers))
    const host = layers.find((l) => l.effects.some((e) => e.asset))!
    const video = Object.values(p.media_pool).find((m) => m.kind === 'Video')!
    expect(() => applyUpdateEffect(p, host.id, '00000000-0000-0000-0000-0000000000e2', { asset: { media_id: '00000000-0000-0000-0000-0000000000cb' } })).toThrow(expect.objectContaining({ err: expect.objectContaining({ field: 'asset', detail: expect.stringMatching(/reads no file/) }) }))
    expect(() => applyUpdateEffect(p, host.id, '00000000-0000-0000-0000-0000000000e1', { asset: { media_id: video.id } })).toThrow(expect.objectContaining({ err: expect.objectContaining({ detail: expect.stringMatching(/reads a Lut item/) }) }))
    expect(() => applyUpdateEffect(p, host.id, '00000000-0000-0000-0000-0000000000e1', { asset: { media_id: '00000000-0000-0000-0000-0000000000ff' } })).toThrow(expect.objectContaining({ err: expect.objectContaining({ error: 'MediaNotFound' }) }))
  })

  it('shows asset and mask in the tracks envelope only when set', () => {
    const p = richProject()
    const comp = p.compositions[p.root_id]!
    const all = Object.values(p.compositions).flatMap((c) => c.tracks.flatMap((t) => t.layers.map((l) => [l, c] as const)))
    const [host, hostComp] = all.find(([l]) => l.effects.some((e) => e.asset))!
    const effects = layerEnvelope(host, hostComp).effects as Array<Record<string, unknown>>
    expect(effects.find((e) => e.kind === 'lut')).toMatchObject({ asset: { media_id: '00000000-0000-0000-0000-0000000000cb' } })
    // The envelope carries the mask's shape only, never its tracks.
    expect(effects.find((e) => e.kind === 'exposure')!.mask).toEqual({ shape: 'ellipse' })
    const adj = comp.tracks.flatMap((t) => t.layers).find((l) => l.params.kind === 'Adjustment')!
    expect(Object.keys((layerEnvelope(adj, comp).effects as Array<Record<string, unknown>>)[0]!)).toEqual(['effect_id', 'kind'])
  })
})

describe('a received filter is held to the MCP bounds', () => {
  const withFilter = (patch: (f: Record<string, unknown>) => void, id = WARM) => {
    const p = richProject()
    const f = structuredClone(p.filters[WARM]!) as unknown as Record<string, unknown>
    delete p.filters[WARM]
    patch(f)
    ;(p.filters as Record<string, unknown>)[id] = f
    return () => parseProjectJson(serializeProjectToJson(p))
  }
  it('refuses a non-uuid id, a param without a range, a NaN range, a bidi mark in the name and an unbounded meta', () => {
    expect(withFilter(() => {}, 'warm-split')).toThrow(/uuid/)
    expect(withFilter((f) => { (f.params as Record<string, unknown>).amount = { kind: 'number', default: 1 } })).toThrow(/range/)
    expect(withFilter((f) => { (f.params as Record<string, unknown>).amount = null })).toThrow(/params\.amount/)
    expect(withFilter((f) => { f.name = 'a‮b' })).toThrow(/direction mark/)
    expect(withFilter((f) => { (f.meta as Record<string, unknown>).summary = 'x'.repeat(301) })).toThrow(/at most 300/)
    expect(withFilter((f) => { (f.meta as Record<string, unknown>).owner = 'app' })).toThrow(/unknown field 'owner'/)
  })

  it('refuses an uppercase id, an unknown filter field and a meta missing a list', () => {
    expect(withFilter(() => {}, WARM.toUpperCase().replace('F1', 'F2'))).toThrow(/lowercase uuid/)
    expect(withFilter((f) => { f.owner = 'x' })).toThrow(/unknown field owner/)
    expect(withFilter((f) => { delete (f.meta as Record<string, unknown>).tags })).toThrow(/meta lacks a field/)
  })
})
