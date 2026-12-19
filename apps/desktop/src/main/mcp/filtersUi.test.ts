// The Filters panel's `filters_ui` channel: the look and library tools the
// MCP host serves, recorded as the user rather than an agent, and a filter's
// source for the read-only view.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FilterLibrary } from '../filters/library'
import { harness, call, ok } from '../luts/lutTestHarness'
import type { TsActorHost } from '../state/ts-actor-host'
import { runFiltersUiTool } from './server'

const meta = { summary: 'Warm grade.', use_for: ['tests'] }
const source = 'fn shade(color: vec4f, uv: vec2f) -> vec4f { return color * p.amount; }'
const dirs: string[] = []
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'lmcut-filtersui-')); dirs.push(d); return d }
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

function setup(open = true, switching = false) {
  const h = harness(tmp())
  const library = new FilterLibrary(join(tmp(), 'lib'), { trash: async (p) => rmSync(p, { recursive: true }) })
  const host = { actor: h.actor, filterLibrary: library, openedProject: () => (open ? {} : null), projectOperationPending: () => switching } as unknown as TsActorHost
  return { ...h, host, library }
}

function colorLayer(actor: ReturnType<typeof harness>['actor']): string {
  const r = ok(call(actor, 'add_layers', { layers: [{ t_start_us: 0, t_end_us: 1_000_000, content: { kind: 'color', color: { r: 0, g: 0, b: 255, a: 255 } } }] }))
  return (r.layers as Array<{ layer_id: string }>)[0]!.layer_id
}

describe('filters_ui', () => {
  it('refuses a tool it does not serve', async () => {
    const { host } = setup()
    await expect(runFiltersUiTool(host, { tool: 'delete_filter', args: {} })).rejects.toThrow(/unknown tool 'delete_filter'/)
    await expect(runFiltersUiTool(host, { tool: 42 })).rejects.toThrow(/unknown tool/)
  })

  it('records a look saved and applied from the panel as the user', async () => {
    const { host, actor } = setup()
    const layer = colorLayer(actor)
    ok(call(actor, 'add_effect', { layer_id: layer, kind: 'contrast', params: { amount: 20 } }))
    const saved = await runFiltersUiTool(host, { tool: 'save_look', args: { name: 'Punchy', layer_id: layer, meta } }) as { look_id: string }
    await runFiltersUiTool(host, { tool: 'apply_look', args: { look_id: saved.look_id, layer_ids: [layer] } })
    const ops = actor.historyView(2).ops
    expect(ops.map((o) => o.actor)).toEqual([{ kind: 'User' }, { kind: 'User' }])
    const listed = await runFiltersUiTool(host, { tool: 'list_looks' }) as { looks: Array<{ look_id: string; written_by: string }> }
    expect(listed.looks.some((l) => l.look_id === saved.look_id && l.written_by === 'project')).toBe(true)
  })

  it('answers a refusal as a throw with its sentence', async () => {
    const { host } = setup()
    await expect(runFiltersUiTool(host, { tool: 'apply_look', args: { look_id: 'builtin.nope', layer_ids: ['00000000-0000-4000-8000-000000000999'] } })).rejects.toThrow(/unknown look 'builtin\.nope'/)
  })

  it('adds a LUT effect with its table in one step', async () => {
    const { host, actor, importer } = setup()
    const layer = colorLayer(actor)
    const lut = await importer.importGenerated('warm.cube', 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n')
    const before = actor.historyStatus().len
    await runFiltersUiTool(host, { tool: 'add_effect', args: { layer_id: layer, kind: 'lut', asset: { media_id: lut.mediaId } } })
    expect(actor.historyStatus().len).toBe(before + 1)
    const effects = actor.snapshot().compositions[actor.snapshot().root_id]!.tracks.flatMap((t) => t.layers).find((l) => l.id === layer)!.effects
    expect(effects.at(-1)).toMatchObject({ kind: 'lut', asset: { media_id: lut.mediaId } })
  })

  it('hands a project filter its source, and refuses an unknown id', async () => {
    const { host, actor } = setup()
    const f = ok(call(actor, 'create_filter', { name: 'Gain', source_wgsl: source, params: { amount: { kind: 'number', default: 1, range: [0, 2] } }, meta }))
    await expect(runFiltersUiTool(host, { tool: 'filter_source', args: { filter_id: f.filter_id } })).resolves.toEqual({ filter_id: f.filter_id, name: 'Gain', source_wgsl: source })
    await expect(runFiltersUiTool(host, { tool: 'filter_source', args: { filter_id: 'nope' } })).rejects.toThrow(/unknown filter/)
  })

  it('lists the library with no project open, and refuses project tools then', async () => {
    const { host } = setup(false)
    await expect(runFiltersUiTool(host, { tool: 'list_library' })).resolves.toEqual({ entries: [] })
    await expect(runFiltersUiTool(host, { tool: 'list_looks' })).rejects.toThrow()
  })

  it('refuses project tools while the project is changing, and still lists the library', async () => {
    const { host } = setup(true, true)
    await expect(runFiltersUiTool(host, { tool: 'list_looks' })).rejects.toThrow(/changing/)
    await expect(runFiltersUiTool(host, { tool: 'list_library' })).resolves.toEqual({ entries: [] })
  })
})
