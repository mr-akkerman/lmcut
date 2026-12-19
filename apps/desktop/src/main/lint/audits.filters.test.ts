// The audit's filter-invalid rule reads what `prepare` compiled, however many
// filters the project holds (more than the compiler runs at once), and a new
// source makes the audit stale.
import { describe, expect, it } from 'vitest'
import { AuditStore } from './audits'
import { createFilterCompiler, type FilterCompilerNative } from '../filters/compileFilter'
import { blankProject } from '../state/model'
import { seededGen } from '../state/ids'
import type { Project } from '../state/model'

const meta = { summary: 's', use_for: ['x'], avoid_for: [], tags: [], mood: [], content: [], pairs_with: [], strength_hint: '', created_at: 't' }

function project(n: number, bad: Set<number>): Project {
  const idGen = seededGen()
  const p = blankProject(idGen, 'audit-filters')
  const root = p.compositions[p.root_id]!
  const track = root.tracks[0]!
  for (let i = 0; i < n; i++) {
    const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
    p.filters[id] = { name: `f${i}`, category: 'color', source_wgsl: bad.has(i) ? `bad ${i}` : `good ${i}`, params: {}, meta, revision: 1 }
    track.layers.push({ id: `00000000-0000-4000-9000-${String(i).padStart(12, '0')}`, label: null, t_start_us: i * 1_000_000, t_end_us: (i + 1) * 1_000_000, enabled: true, locked: false, metadata: {},
      params: { kind: 'Color', color: { r: 0, g: 0, b: 0, a: 255 } } as never, effects: [{ id: `fx-${i}`, kind: `custom.${id}`, enabled: true, params: {} }] } as never)
  }
  return p
}

describe('AuditStore filter-invalid', () => {
  it('names every filter that does not compile, past the compiler slots, and goes stale on a new source', async () => {
    const native: FilterCompilerNative = { compileFilter: async (src) => {
      await new Promise((r) => setTimeout(r, 2))
      return JSON.stringify(src.startsWith('bad') ? { ok: false, errors: [{ message: 'nope', line: 1, column: 1 }] } : { ok: true, wgsl: 'W', glsl: 'G' })
    } }
    const store = new AuditStore(undefined, undefined, createFilterCompiler(() => native))
    const p = project(9, new Set([1, 7]))
    await store.prepare(p)
    const result = store.run(p, p.root_id, null)
    const bad = result.findings.filter((f) => f.rule === 'filter-invalid').map((f) => f.message)
    expect(bad).toHaveLength(2)
    expect(bad.join()).toMatch(/"f1".*line 1:1: nope/)
    expect(store.summary(p, p.root_id, null).state).toBe('fresh')
    const edited = structuredClone(p)
    Object.values(edited.filters)[0]!.source_wgsl = 'good again'
    expect(store.summary(edited, edited.root_id, null).state).toBe('stale')
  })
})
