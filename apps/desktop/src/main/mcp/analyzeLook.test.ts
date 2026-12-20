// analyze_look and render_frames { compare, rect }: argument handling and
// what reaches the stills pipeline, with the renderer and decoder faked.
import { describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { analyzeLookTool, handleCallTool } from './server'
import { createActor } from '../state/actor'
import { uuidV7Gen } from '../state/ids'
import { blankProject, rootComposition } from '../state/model'
import type { RgbaImage } from '../../shared/look/analyze'

const L1 = '00000000-0000-7000-8000-000000000001'
const E1 = '00000000-0000-7000-8000-0000000000e1'
const E2 = '00000000-0000-7000-8000-0000000000e2'
const OTHER = '00000000-0000-7000-8000-0000000000e9'
const GROUP = '00000000-0000-7000-8000-0000000000c1'
const INNER = '00000000-0000-7000-8000-000000000002'

type StillsReq = { times_us: number[]; width: number; sheet: boolean; without?: string[]; compare_effect_ids?: string[]; rect?: unknown }

function host(stills: (req: StillsReq) => unknown) {
  const idGen = uuidV7Gen()
  const initial = blankProject(idGen, 'look')
  const comp = rootComposition(initial)
  comp.duration_us = 4_000_000
  comp.tracks[0]!.layers.push({
    id: L1, label: null, t_start_us: 0, t_end_us: 2_000_000, enabled: true, locked: false, metadata: {},
    params: { kind: 'Solid' } as never,
    effects: [{ id: E1, kind: 'vignette', enabled: true, params: {} }, { id: E2, kind: 'glow', enabled: false, params: {} }],
  })
  // A Group composition holding one layer: not on the root timeline.
  const track = comp.tracks[0]!
  ;(initial.compositions as Record<string, unknown>)[GROUP] = {
    ...comp, id: GROUP, name: 'Group',
    tracks: [{ ...track, id: '00000000-0000-7000-8000-0000000000c2', layers: [{ ...track.layers[0]!, id: INNER, effects: [{ id: '00000000-0000-7000-8000-0000000000e3', kind: 'vignette', enabled: true, params: {} }] }] }],
  }
  // Pool items the media_id branch reads; only the fields it looks at.
  for (const [id, kind] of [['ref-still', 'Image'], ['clip', 'Video'], ['gone', 'Image'], ['song', 'Audio']] as const)
    (initial.media_pool as Record<string, unknown>)[id] = { id, kind, path_abs: `/home/u/${id}` }
  const actor = createActor({ initial, idGen, clock: () => '<TS>' })
  const dir = mkdtempSync(join(tmpdir(), 'lmcut-look-'))
  return {
    actor, openedProject: () => ({ dir }), handleInvoke: async () => null,
    poolFiles: { settle: async (m: { id: string }) => (m.id === 'gone' ? 'missing' : 'held') },
    exportJobs: { renderStills: async (req: StillsReq) => stills(req) },
  }
}
const backend = (frameBlob?: string) => ({
  mcpReadResource: async (uri: string) => JSON.stringify(frameBlob && uri.includes('/frame/')
    ? { ok: true, result: { contents: [{ uri, mimeType: 'image/jpeg', blob: frameBlob }] } }
    : { ok: false, error: { code: 'invalid_params', message: `no ${uri}` } }),
}) as never

const grey = (v: number): RgbaImage => ({ width: 8, height: 8, data: new Uint8Array(256).map((_, i) => (i % 4 === 3 ? 255 : v)) })
const jpegOf = (v: number) => new Uint8Array([v])
// A rendered or fetched frame decodes to the grey its one byte names; a
// still's own file decodes to grey 77.
const decode = async (input: Uint8Array | { path: string }) => ('path' in input ? grey(77) : grey(input[0]!))
type Answer = { isError?: boolean; content?: Array<{ type: string; text?: string }>; structuredContent?: Record<string, unknown> }
const textOf = (r: Answer) => JSON.parse(r.content!.at(-1)!.text!) as Record<string, unknown>

describe('analyze_look', () => {
  it('measures timeline frames and summarises several', async () => {
    let seen: StillsReq | null = null
    const h = host((req) => { seen = req; return { frames: req.times_us.map((t, i) => ({ t_us: t, width: 8, height: 8, jpeg: jpegOf(i ? 200 : 40) })) } })
    const out = await analyzeLookTool(backend(), () => h as never, h as never, h.exportJobs as never, { t_us: [0, 500_000] }, decode)
    expect(seen).toMatchObject({ times_us: [0, 500_000], sheet: false, width: 640 })
    const frames = out.frames as Array<{ t_us: number; luma: { p50: number } }>
    expect(frames.map((f) => f.t_us)).toEqual([0, 500_000])
    expect(frames[0]!.luma.p50).toBeLessThan(frames[1]!.luma.p50)
    expect((out.summary as Record<string, { min: number; max: number }>)['luma.p50']).toEqual({ min: frames[0]!.luma.p50, max: frames[1]!.luma.p50, mean: expect.any(Number) })
  })

  it('renders wider for a rect and passes without through', async () => {
    let seen: StillsReq | null = null
    const h = host((req) => { seen = req; return { frames: [{ t_us: 0, width: 8, height: 8, jpeg: jpegOf(90), omitted: ['effects'] }] } })
    const out = await analyzeLookTool(backend(), () => h as never, h as never, h.exportJobs as never, { t_us: [0], rect: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, without: ['effects'] }, decode)
    expect(seen).toMatchObject({ width: 1280, without: ['effects'] })
    expect(seen!.rect).toBeUndefined()
    expect(out.rect).toEqual({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 })
    expect(out.summary).toBeUndefined()
    expect((out.frames as Array<{ omitted?: string[] }>)[0]!.omitted).toEqual(['effects'])
  })

  it('reads a still from its own file and a video frame through media://, without rendering', async () => {
    const h = host(() => { throw new Error('must not render') })
    const still = await analyzeLookTool(backend(), () => h as never, h as never, h.exportJobs as never, { media_id: 'ref-still' }, decode)
    expect(still.frames).toEqual([expect.objectContaining({ media_id: 'ref-still', src_us: 0, luma: expect.objectContaining({ p50: expect.closeTo(77 / 255, 2) }) })])
    const video = await analyzeLookTool(backend(Buffer.from([128]).toString('base64')), () => h as never, h as never, h.exportJobs as never, { media_id: 'clip', src_us: 40_000 }, decode)
    expect((video.frames as Array<{ luma: { p50: number } }>)[0]!.luma.p50).toBeCloseTo(128 / 255, 2)
  })

  it.each([
    ['__proto__', /not in the pool/],
    ['nope', /not in the pool/],
    ['song', /Video or Image/],
  ])('refuses media_id %s', async (media, why) => {
    const h = host(() => ({ frames: [] }))
    await expect(analyzeLookTool(backend(), () => h as never, h as never, h.exportJobs as never, { media_id: media }, decode)).rejects.toThrow(why)
  })

  it('refuses a still at a nonzero source time, and a source file that is gone', async () => {
    const h = host(() => ({ frames: [] }))
    await expect(analyzeLookTool(backend(), () => h as never, h as never, h.exportJobs as never, { media_id: 'ref-still', src_us: 5 }, decode)).rejects.toThrow(/src_us must be 0/)
    await expect(analyzeLookTool(backend(), () => h as never, h as never, h.exportJobs as never, { media_id: 'gone' }, decode)).rejects.toMatchObject({ code: 'source_missing', data: { error: 'SourceMissing' } })
  })

  it.each([
    [{ media_id: 'm', t_us: [0] }, /not t_us/],
    [{ src_us: 5 }, /src_us needs media_id/],
    [{}, /exactly one/],
    [{ t_us: [0], rect: { x: 0.8, y: 0, w: 0.5, h: 1 } }, /rect must be/],
    [{ t_us: [0], rect: { x: 1, y: 0, w: 1e-10, h: 1 } }, /rect must be/],
    [{ t_us: [0], rect: { x: 0, y: 0, w: 0.5, h: 0.5, unit: 'px' } }, /only x, y, w and h/],
    [{ t_us: [0], without: ['crops'] }, /without must be/],
  ])('refuses %j', async (args, why) => {
    const h = host(() => ({ frames: [] }))
    await expect(analyzeLookTool(backend(), () => h as never, h as never, h.exportJobs as never, args, decode)).rejects.toThrow(why)
  })
})

describe('render_frames { compare, rect }', () => {
  const call = async (args: Record<string, unknown>, onReq?: (r: StillsReq) => void) => {
    const h = host((req) => {
      onReq?.(req)
      return { frames: req.times_us.flatMap((t) => (req.compare_effect_ids ? ['before', 'after'] : [undefined]).map((variant) => ({ t_us: t, width: 160, height: 90, ...(variant ? { variant } : {}) }))), sheet: { width: 320, height: 116, jpeg: new Uint8Array([1]) } }
    })
    return await handleCallTool(backend(), () => h as never, 'render_frames', args) as Answer
  }

  it('compares a layer\'s enabled effects, sampling the layer when no times are given', async () => {
    let seen: StillsReq | null = null
    const r = await call({ compare: { layer_id: L1, without: 'effects' } }, (req) => { seen = req })
    expect(r.isError).toBeFalsy()
    expect(seen!.compare_effect_ids).toEqual([E1])
    expect(seen!.times_us.length).toBeGreaterThan(0)
    const rec = textOf(r)
    expect(rec.compare).toEqual({ layer_id: L1, effect_ids: [E1] })
    expect((rec.frames as Array<{ variant: string }>).slice(0, 2).map((f) => f.variant)).toEqual(['before', 'after'])
    expect((rec.sheet as { columns: number }).columns).toBe(2)
  })

  it('compares listed effects and forwards a rect', async () => {
    let seen: StillsReq | null = null
    const r = await call({ t_us: [0], compare: { layer_id: L1, without: [E2] }, rect: { x: 0, y: 0, w: 0.5, h: 0.5 } }, (req) => { seen = req })
    expect(r.isError).toBeFalsy()
    expect(seen).toMatchObject({ compare_effect_ids: [E2], rect: { x: 0, y: 0, w: 0.5, h: 0.5 } })
    expect(textOf(r).rect).toEqual({ x: 0, y: 0, w: 0.5, h: 0.5 })
  })

  it.each([
    [{ t_us: [0], compare: { layer_id: L1, without: [OTHER] } }, 'not on layer'],
    [{ t_us: [0], compare: { layer_id: OTHER, without: 'effects' } }, 'not a layer of this project'],
    [{ t_us: [0], compare: { layer_id: L1, without: 'effects' }, without: ['effects'] }, 'drop without'],
    [{ t_us: Array.from({ length: 13 }, (_, i) => i), compare: { layer_id: L1, without: 'effects' } }, '1 to 12'],
    [{ t_us: [0], rect: { x: 0, y: 0, w: 0, h: 1 } }, 'rect must be'],
    [{ t_us: [0], compare: { layer_id: L1, without: 'effects', mode: 'split' } }, 'compare must be'],
    // A Group's layer has no span on the root timeline to sample.
    [{ compare: { layer_id: INNER, without: 'effects' } }, 'inside a Group: pass t_us'],
  ])('refuses %j', async (args, why) => {
    const r = await call(args)
    expect(r.isError).toBe(true)
    expect(r.content![0]!.text).toContain(why)
  })
})
