// The library tools end to end over two projects (ADR 0177): a look saved
// from one project carries its filter and LUT; used in another it arrives as
// that project's own filter, Lut item and look, remapped, in one undo step.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FilterLibrary } from '../filters/library'
import { harness, call, ok, type Actor } from '../luts/lutTestHarness'
import { readPooledLutText } from '../luts/lutFile'
import { writeCube } from '../../shared/look/cube'
import { runLibraryTool, type LibraryToolHost } from './libraryTools'

const meta = { summary: 'Warm grade.', use_for: ['tests'], tags: ['warm'] }
const source = 'fn shade(color: vec4f, uv: vec2f) -> vec4f { return color * p.amount; }'
const dirs: string[] = []
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'lmcut-libtools-')); dirs.push(d); return d }
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

function host(actor: Actor, importer: ReturnType<typeof harness>['importer'], library: FilterLibrary): LibraryToolHost {
  return {
    library,
    snapshot: () => actor.snapshot(),
    compile: async () => null,
    lutText: (id) => readPooledLutText(actor.snapshot(), id),
    importLut: async (file, text) => (await importer.importGenerated(file, text)).mediaId,
    stillCurrent: () => () => {},
    importEntry: (entry, luts) => actor.importLibraryEntry(entry, luts),
    refusal: (e) => e,
  }
}
const json = (r: unknown) => (r as { structuredContent: Record<string, unknown> }).structuredContent

describe('library tools', () => {
  it('carries a look with its filter and LUT from one project into another', async () => {
    const library = new FilterLibrary(join(tmp(), 'lib'), { trash: async (p) => rmSync(p, { recursive: true }) })
    const a = harness(tmp())
    const filter = ok(call(a.actor, 'create_filter', { name: 'Gain', source_wgsl: source, params: { amount: { kind: 'number', default: 1, range: [0, 2] } }, meta }))
    const lut = await a.importer.importGenerated('warm.cube', writeCube(2, (r, g, b) => [r, g * 0.9, b * 0.8]))
    const look = ok(call(a.actor, 'save_look', { name: 'Warm', meta, effects: [{ kind: filter.kind, params: { amount: 1.5 } }, { kind: 'lut', asset: { media_id: lut.mediaId } }] }))
    const saved = json(await runLibraryTool('save_to_library', { look_id: look.look_id }, host(a.actor, a.importer, library)))
    expect(saved.type).toBe('look')
    expect(saved.written_by).toBe('library')

    const listed = json(await runLibraryTool('list_library', { tags: ['warm'] }, host(a.actor, a.importer, library)))
    expect((listed.entries as unknown[]).length).toBe(1)

    const b = harness(tmp())
    const before = b.actor.snapshot()
    const used = json(await runLibraryTool('use_from_library', { entry_id: saved.entry_id }, host(b.actor, b.importer, library)))
    const p = b.actor.snapshot()
    const [fid] = Object.keys(p.filters)
    expect(fid).toBeDefined()
    expect(fid).not.toBe(filter.filter_id)
    expect(p.filters[fid!]!.source_wgsl).toBe(source)
    const [lid] = Object.keys(p.looks)
    const effects = p.looks[lid!]!.effects
    expect(effects[0]!.kind).toBe(`custom.${fid}`)
    expect(effects[0]!.params.amount).toEqual({ mode: 'Static', value: 1.5 })
    const media = effects[1]!.asset!.media_id
    expect(p.media_pool[media]!.kind).toBe('Lut')
    expect((used.look as { look_id: string }).look_id).toBe(lid)
    // The filters and look are one step; the LUT import is its own.
    b.actor.dispatch('undo', {})
    expect(b.actor.snapshot().filters).toEqual(before.filters)
    expect(b.actor.snapshot().looks).toEqual({})
  })

  it('refuses an entry edited outside the app and a filter or look the project lacks', async () => {
    const root = join(tmp(), 'lib')
    const library = new FilterLibrary(root, { trash: async () => {} })
    const a = harness(tmp())
    const h = host(a.actor, a.importer, library)
    expect((await runLibraryTool('save_to_library', { filter_id: '00000000-0000-4000-8000-000000000001' }, h) as { isError?: boolean }).isError).toBe(true)
    const filter = ok(call(a.actor, 'create_filter', { name: 'Gain', source_wgsl: source, meta }))
    const saved = json(await runLibraryTool('save_to_library', { filter_id: filter.filter_id }, h))
    const file = join(root, saved.entry_id as string, 'entry.json')
    const v = JSON.parse(readFileSync(file, 'utf8'))
    v.filters.f0.params = { amount: { kind: 'number', default: 9, range: [0, 1] } }
    writeFileSync(file, JSON.stringify(v))
    const r = await runLibraryTool('use_from_library', { entry_id: saved.entry_id }, h) as { isError?: boolean; content: Array<{ text: string }> }
    expect(r.isError).toBe(true)
    expect(Object.keys(a.actor.snapshot().filters)).toEqual([filter.filter_id])
  })

  it('checks the look cap before importing any LUT, so a refusal leaves no Lut item behind', async () => {
    const library = new FilterLibrary(join(tmp(), 'lib'), { trash: async () => {} })
    const a = harness(tmp())
    const lut = await a.importer.importGenerated('warm.cube', writeCube(2, (r, g, b) => [r, g, b * 0.8]))
    const look = ok(call(a.actor, 'save_look', { name: 'Warm', meta, effects: [{ kind: 'lut', asset: { media_id: lut.mediaId } }] }))
    const saved = json(await runLibraryTool('save_to_library', { look_id: look.look_id }, host(a.actor, a.importer, library)))
    const b = harness(tmp())
    for (let i = 0; i < 64; i++) ok(call(b.actor, 'save_look', { name: `L${i}`, meta, effects: [{ kind: 'fade', params: { amount: 1 } }] }))
    const pool = Object.keys(b.actor.snapshot().media_pool).length
    const r = await runLibraryTool('use_from_library', { entry_id: saved.entry_id }, host(b.actor, b.importer, library)) as { isError?: boolean }
    expect(r.isError).toBe(true)
    expect(Object.keys(b.actor.snapshot().media_pool)).toHaveLength(pool)
  })
})
