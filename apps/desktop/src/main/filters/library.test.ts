// The app filter library on disk (ADR 0177): an entry saved reads back whole,
// one edited or planted outside the app is skipped, links are refused, the
// entry and size caps hold, and a delete goes to the trash.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FilterLibrary, LIBRARY_BYTES_MAX, LIBRARY_ENTRIES_MAX, type LibraryDraft } from './library'
import { writeCube } from '../../shared/look/cube'

const meta = { summary: 'Test.', use_for: ['tests'], avoid_for: [], tags: ['warm'], mood: [], content: [], pairs_with: [], strength_hint: '', created_at: '2026-01-01T00:00:00.000Z' }
const filter = { name: 'Tint', category: 'color' as const, source_wgsl: 'fn shade(color: vec4f, uv: vec2f) -> vec4f { return color; }', params: { amount: { kind: 'number' as const, default: 50, range: [0, 100] as [number, number] } }, meta }
const filterDraft: LibraryDraft = { type: 'filter', name: 'Tint', meta, filters: { f0: filter }, look: null, luts: [] }
const lookDraft: LibraryDraft = {
  type: 'look', name: 'Warm', meta, filters: { f0: filter }, luts: [{ name: 'warm' }],
  look: { effects: [{ kind: 'custom.f0', enabled: true, params: { amount: { mode: 'Static', value: 20 } } }, { kind: 'lut', enabled: true, params: {}, asset: { lut: 0 } }] },
}
const cube = writeCube(2, (r, g, b) => [r, g * 0.9, b * 0.8])

const dirs: string[] = []
function lib(trash = vi.fn(async (p: string) => rmSync(p, { recursive: true }))) {
  const root = mkdtempSync(join(tmpdir(), 'lmcut-library-'))
  dirs.push(root)
  return { root, trash, library: new FilterLibrary(root, { trash, now: () => new Date('2026-02-02T00:00:00Z') }) }
}
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

describe('FilterLibrary', () => {
  it('saves a look with its filter and LUT, lists it, and reads every part back', async () => {
    const { library } = lib()
    const entry = await library.save(lookDraft, [cube])
    const listed = await library.list()
    expect(listed.unreadable).toBe(0)
    expect(listed.entries.map((e) => e.entry.entry_id)).toEqual([entry.entry_id])
    const back = await library.read(entry.entry_id)
    expect(back.entry.look?.effects[1]?.asset).toEqual({ lut: 0 })
    expect(back.luts).toEqual([cube])
  })

  it('skips an entry edited outside the app and refuses to read it', async () => {
    const { root, library } = lib()
    const entry = await library.save(filterDraft, [])
    const file = join(root, entry.entry_id, 'entry.json')
    const v = JSON.parse(readFileSync(file, 'utf8'))
    v.look = { effects: [{ kind: 'audio.denoise', enabled: true, params: {} }] }
    writeFileSync(file, JSON.stringify(v))
    expect(await library.list()).toEqual({ entries: [], unreadable: 1 })
    await expect(library.read(entry.entry_id)).rejects.toThrow(/filter entry holds one filter/)
  })

  it('skips an entry whose template track or meta is not exactly what the app writes', async () => {
    const { root, library } = lib()
    const entry = await library.save(lookDraft, [cube])
    const file = join(root, entry.entry_id, 'entry.json')
    const good = readFileSync(file, 'utf8')
    const bad = (edit: (v: any) => void) => { const v = JSON.parse(good); edit(v); writeFileSync(file, JSON.stringify(v)) }
    // A keyed track without its extrapolate and key records: a project holding
    // it would not open again.
    bad((v) => { v.look.effects[0].params.amount = { mode: 'Keyframed', value: [{ t_us: 0, value: 10 }] } })
    expect((await library.list()).unreadable).toBe(1)
    const key = (id: string, t_us: number, extra: object = {}) => ({ id, t_us, value: 10, in: { x: 0, y: 0, mode: 'Auto' }, out: { x: 0, y: 0, mode: 'Auto' }, continuity: 'Smooth', segment: { kind: 'Linear' }, ...extra })
    const keyed = (keys: object[]) => ({ mode: 'Keyframed', value: keys, extrapolate: { before: 'Hold', after: 'Hold' } })
    const K1 = '00000000-0000-4000-8000-0000000000b1', K2 = '00000000-0000-4000-8000-0000000000b2'
    bad((v) => { v.look.effects[0].params.amount = keyed([key(K1, 0), key(K2, 40_000)]) })
    expect((await library.list()).unreadable).toBe(0)
    bad((v) => { v.look.effects[0].params.amount = keyed([key(K1, 0), key(K1, 40_000)]) })
    expect((await library.list()).unreadable).toBe(1)
    bad((v) => { v.look.effects[0].params.amount = keyed([key(K1, 0, { time_fraction: { num: 2, den: 4 } })]) })
    expect((await library.list()).unreadable).toBe(1)
    bad((v) => { v.look.effects[0].params.amount = keyed([key(K1, 40_000), key(K2, 0)]) })
    expect((await library.list()).unreadable).toBe(1)
    bad((v) => { v.look.effects[0].params.constructor = { mode: 'Static', value: 1 } })
    expect((await library.list()).unreadable).toBe(1)
    bad((v) => { delete v.meta.tags })
    expect((await library.list()).unreadable).toBe(1)
    bad((v) => { v.look.effects[0].mask = { shape: 'rect', x: { mode: 'Static', value: 0 }, y: { mode: 'Static', value: 0 }, w: { mode: 'Static', value: 9 }, h: { mode: 'Static', value: 1 }, rotation: { mode: 'Static', value: 0 }, feather: { mode: 'Static', value: 0 }, invert: { mode: 'Static', value: 0 } } })
    expect((await library.list()).unreadable).toBe(1)
    bad((v) => { v.filters.f0.params.amount.step = 'x' })
    expect((await library.list()).unreadable).toBe(1)
    writeFileSync(file, good)
    expect((await library.list()).unreadable).toBe(0)
  })

  it('refuses a library folder that is a link', async () => {
    const { root } = lib()
    const elsewhere = mkdtempSync(join(tmpdir(), 'lmcut-library-target-'))
    dirs.push(elsewhere)
    const linked = join(root, 'linked')
    symlinkSync(elsewhere, linked)
    const library = new FilterLibrary(linked, { trash: async () => {} })
    await expect(library.list()).rejects.toThrow(/not a plain folder/)
    await expect(library.save(filterDraft, [])).rejects.toThrow(/not a plain folder/)
  })

  it('refuses a linked entry folder and a linked file, and ids that are not uuids', async () => {
    const { root, library } = lib()
    const real = await library.save(filterDraft, [])
    const linked = '00000000-0000-4000-8000-00000000000a'
    symlinkSync(join(root, real.entry_id), join(root, linked))
    await expect(library.read(linked)).rejects.toThrow(/not a folder/)
    const other = await library.save(filterDraft, [])
    rmSync(join(root, other.entry_id, 'entry.json'))
    symlinkSync(join(root, real.entry_id, 'entry.json'), join(root, other.entry_id, 'entry.json'))
    await expect(library.read(other.entry_id)).rejects.toThrow()
    await expect(library.read('../etc')).rejects.toThrow(/no library entry/)
    expect((await library.list()).entries.map((e) => e.entry.entry_id)).toEqual([real.entry_id])
  })

  it('refuses a save past the entry cap, writing nothing', async () => {
    const { root, library } = lib()
    for (let i = 0; i < LIBRARY_ENTRIES_MAX; i++) mkdirSync(join(root, `00000000-0000-4000-8000-${i.toString(16).padStart(12, '0')}`))
    await expect(library.save(filterDraft, [])).rejects.toThrow(/at most 500 entries/)
  })

  it('refuses a draft whose look names a filter or LUT it does not carry', async () => {
    const { library } = lib()
    await expect(library.save({ ...lookDraft, filters: {} }, [cube])).rejects.toThrow(/names a filter that is not here/)
    await expect(library.save(lookDraft, [])).rejects.toThrow(/needs its table/)
  })

  it('lists an entry whose LUT file went missing as unreadable', async () => {
    const { root, library } = lib()
    const entry = await library.save(lookDraft, [cube])
    rmSync(join(root, entry.entry_id, 'lut-0.cube'))
    expect(await library.list()).toEqual({ entries: [], unreadable: 1 })
  })

  it('refuses a save or a thumbnail past the size cap, writing nothing', async () => {
    const { root, library } = lib()
    const entry = await library.save(filterDraft, [])
    // A sparse file stands for the rest of the library: sized, not written.
    const pad = join(root, entry.entry_id, 'pad.bin')
    writeFileSync(pad, '')
    truncateSync(pad, LIBRARY_BYTES_MAX)
    await expect(library.save(filterDraft, [])).rejects.toThrow(/at most 256 MB/)
    await expect(library.writeThumbnail(entry.entry_id, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).rejects.toThrow(/at most 256 MB/)
    expect((await library.list()).entries).toHaveLength(1)
    expect(await library.readThumbnail(entry.entry_id)).toBeNull()
  })

  it('keeps a thumbnail only when it is a JPEG, and reads it back', async () => {
    const { library } = lib()
    const entry = await library.save(filterDraft, [])
    await expect(library.writeThumbnail(entry.entry_id, new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).rejects.toThrow(/JPEG/)
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
    await library.writeThumbnail(entry.entry_id, jpeg)
    expect([...(await library.readThumbnail(entry.entry_id))!]).toEqual([...jpeg])
    expect((await library.list()).entries[0]!.thumbnail).toBe(true)
  })

  it('moves a deleted entry to the trash', async () => {
    const { root, library, trash } = lib()
    const entry = await library.save(filterDraft, [])
    await library.remove(entry.entry_id)
    expect(trash).toHaveBeenCalledWith(join(root, entry.entry_id))
    expect((await library.list()).entries).toEqual([])
  })
})
