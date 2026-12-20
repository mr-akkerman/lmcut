import { describe, expect, it } from 'vitest'
import type { AgentActivity, AgentActivitySnapshot, AgentWorkSession } from '../../shared/agent-activity'
import type { CompositionSummary, LayerSummary, ProjectSummary, TrackSummary } from '../ipc'
import { ROOT_ID, compositionFixture, groupLayerFixture, summaryFixture } from '../testing/summaryFixture'
import { PRESENCE_ACTIVE_MS, PRESENCE_OUTLINE_LIMIT, derivePresence, rememberSpans, type AgentPresence, type LayerSpan, type PresenceIndex, type PresenceInput } from './presence'

const S = 1_000_000
const T0 = Date.parse('2026-01-01T00:00:00.000Z')
const iso = (ms: number) => new Date(T0 + ms).toISOString()

const layer = (id: string, start: number, end: number): LayerSummary => groupLayerFixture({ id, tStartUs: start, tEndUs: end })
const track = (id: string, layers: LayerSummary[]): TrackSummary => ({ id, kind: 'Video', label: null, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers })

/** Root: track `v1` with clips a [0,2s) b [2,4s) c [6,8s), track `v2` with d [1,3s).
 *  Group `grp`: track `g1` with clip `inner` [0,1s). Root lasts 10 s. */
function project(over: { root?: Partial<CompositionSummary> } = {}): ProjectSummary {
  return summaryFixture({
    root: {
      duration_us: 10 * S,
      tracks: [track('v1', [layer('a', 0, 2 * S), layer('b', 2 * S, 4 * S), layer('c', 6 * S, 8 * S)]), track('v2', [layer('d', S, 3 * S)])],
      ...over.root,
    },
    groups: [compositionFixture({ id: 'grp', duration_us: 5 * S, tracks: [track('g1', [layer('inner', 0, S)])] })],
  })
}

function indexOf(summary: ProjectSummary | null): PresenceIndex {
  const layerById = new Map<string, LayerSummary>(), trackIdByLayerId = new Map<string, string>(), compositionIdByLayerId = new Map<string, string>()
  for (const c of Object.values(summary?.compositions ?? {})) for (const t of c.tracks) for (const l of t.layers) {
    layerById.set(l.id, l); trackIdByLayerId.set(l.id, t.id); compositionIdByLayerId.set(l.id, c.id)
  }
  return { summary, layerById, trackIdByLayerId, compositionIdByLayerId }
}

const session = (over: Partial<AgentWorkSession> = {}): AgentWorkSession => ({
  id: 'sess-1', connection_id: 'conn-1', client: 'Example Agent', reason: 'r', started_at: iso(0), ended_at: null, end_reason: null, checkpoint_id: 'cp-1', ...over,
})

let rowId = 0
/** A finished row that ended at `endedMs` after T0. */
const row = (over: Partial<AgentActivity> & { endedMs?: number | null }): AgentActivity => {
  const { endedMs = 0, ...rest } = over
  return {
    id: `row-${++rowId}`, session_id: 'sess-1', connection_id: 'conn-1', client: 'Example Agent', tool: 'read_project', kind: 'read',
    started_at: iso((endedMs ?? 0) - 10), ended_at: endedMs === null ? null : iso(endedMs), state: endedMs === null ? 'running' : 'done',
    duration_ms: null, message: '', affected: [], entity_labels: [], history_ids: [], effect: null, args: {}, error: null, ...rest,
  }
}
const op = (layers: string[], over: Partial<AgentActivity> & { endedMs?: number | null } = {}) =>
  row({ tool: 'move_layers', kind: 'operation', affected: layers.map(id => ({ kind: 'Layer' as const, id })), history_ids: ['h-1'], effect: 'applied', ...over })

const snapshot = (activities: AgentActivity[], s: AgentWorkSession | null = session()): AgentActivitySnapshot => ({
  workspace_id: 'ws-1', revision: 1, session: s, sessions: s ? [s] : [], activities, evicted: 0, lock_reason: null, checkpoints: [], tacks: [],
})

function derive(activities: AgentActivity[], over: Partial<PresenceInput> = {}): AgentPresence | null {
  return derivePresence({ snapshot: snapshot(activities), index: indexOf(project()), shownCompositionId: ROOT_ID, seen: new Map(), previous: null, now: T0, ...over })
}

describe('state', () => {
  it('is working while an operation runs or just ended, then viewing, then idle as time passes', () => {
    expect(derive([op(['a'], { endedMs: null })])?.state).toBe('working')
    const rows = [row({ tool: 'render_frames', endedMs: 0, args: { t_us: [S] } }), op(['a'], { endedMs: 1000 })]
    expect(derive(rows, { now: T0 + 1000 + PRESENCE_ACTIVE_MS })?.state).toBe('working')
    // The operation is stale, but a read ended later is still fresh.
    const later = [op(['a'], { endedMs: 0 }), row({ tool: 'render_frames', endedMs: 3000, args: { t_us: [S] } })]
    expect(derive(later, { now: T0 + PRESENCE_ACTIVE_MS + 1 })).toMatchObject({ state: 'viewing', step: 'render_frames' })
    const idle = derive(later, { now: T0 + 3000 + PRESENCE_ACTIVE_MS + 1 })
    expect(idle?.state).toBe('idle')
    expect(idle?.step).toBeUndefined()
    // Idle keeps the place the agent last had.
    expect(idle?.place).toEqual({ composition_id: ROOT_ID, t_us: S })
  })

  it('is viewing while a read runs', () => {
    expect(derive([row({ tool: 'render_frames', endedMs: null, args: { t_us: [S] } })], { now: T0 + 60_000 })?.state).toBe('viewing')
  })

  it('is idle in a session that has not called anything yet', () => {
    expect(derive([])).toMatchObject({ state: 'idle', place: null, session_id: 'sess-1', client: 'Example Agent', connection_id: 'conn-1' })
  })
})

describe('place from a recorded operation', () => {
  it('sits at the earliest start, focuses the first contiguous run and outlines the layers', () => {
    // a, b and d touch or overlap; c starts after a gap.
    expect(derive([op(['c', 'b', 'a', 'd'])])?.place).toEqual({ composition_id: ROOT_ID, t_us: 0, t_end_us: 4 * S, layer_ids: ['a', 'd', 'b', 'c'] })
    expect(derive([op(['b'])])?.place).toEqual({ composition_id: ROOT_ID, t_us: 2 * S, t_end_us: 4 * S, layer_ids: ['b'], track_id: 'v1' })
  })

  it('outlines at most a dozen layers, nearest the playhead', () => {
    const many = Array.from({ length: 20 }, (_, i) => layer(`m${i}`, i * S, (i + 1) * S))
    const summary = project({ root: { duration_us: 30 * S, tracks: [track('v1', many)] } })
    const place = derive([op(many.map(l => l.id).reverse())], { index: indexOf(summary) })?.place
    expect(place?.layer_ids).toEqual(many.slice(0, PRESENCE_OUTLINE_LIMIT).map(l => l.id))
    expect(place).toMatchObject({ t_us: 0, t_end_us: 20 * S })
  })

  it('takes the composition holding most layers, or the one on screen when it holds any', () => {
    expect(derive([op(['inner', 'a'])], { shownCompositionId: 'grp' })?.place?.composition_id).toBe('grp')
    expect(derive([op(['inner'])], { shownCompositionId: ROOT_ID })?.place).toMatchObject({ composition_id: 'grp', t_us: 0, track_id: 'g1' })
  })

  it('uses the span last seen for a deleted layer, and gives none for one never seen', () => {
    const seen: ReadonlyMap<string, LayerSpan> = rememberSpans(new Map(), indexOf(project()))
    const after = indexOf(project({ root: { duration_us: 10 * S, tracks: [track('v1', [layer('a', 0, 2 * S)])] } }))
    expect(derive([op(['c'])], { index: after, seen })?.place).toEqual({ composition_id: ROOT_ID, t_us: 6 * S, t_end_us: 8 * S, layer_ids: ['c'], track_id: 'v1' })
    expect(derive([op(['never'])], { index: after, seen })?.place).toBeNull()
  })

  it('ignores refused, reverted and unrecorded operations, keeping the place before them', () => {
    const placed = op(['b'], { endedMs: 0 })
    for (const later of [op(['a'], { endedMs: 10, history_ids: [], state: 'error' }), op(['a'], { endedMs: 10, effect: 'reverted' }), row({ tool: 'undo', kind: 'operation', endedMs: 10, history_ids: ['h-2'] })]) {
      expect(derive([placed, later])?.place?.layer_ids).toEqual(['b'])
    }
  })

  it('lets a running operation outrank a read that ended later', () => {
    const running = op(['b'], { endedMs: null, started_at: iso(0) })
    const read = row({ tool: 'render_frames', endedMs: 50, args: { t_us: [9 * S] } })
    expect(derive([running, read])).toMatchObject({ state: 'working', step: 'move_layers', place: { t_us: 2 * S } })
  })
})

describe('place from a read tool', () => {
  it('render_frames: its first root time', () => {
    expect(derive([row({ tool: 'render_frames', args: { t_us: [3 * S, 5 * S] } })])?.place).toEqual({ composition_id: ROOT_ID, t_us: 3 * S })
  })

  it('render_frames: its root layers, through affected', () => {
    const r = row({ tool: 'render_frames', args: { layer_ids: ['ignored'] }, affected: [{ kind: 'Layer', id: 'c' }] })
    expect(derive([r])?.place).toEqual({ composition_id: ROOT_ID, t_us: 6 * S, t_end_us: 8 * S, layer_ids: ['c'], track_id: 'v1' })
  })

  it('analyze_look measures where render_frames looks; a compare alone names its layer', () => {
    expect(derive([row({ tool: 'analyze_look', args: { t_us: [3 * S] } })])?.place).toEqual({ composition_id: ROOT_ID, t_us: 3 * S })
    expect(derive([row({ tool: 'analyze_look', args: { layer_ids: ['c'] } })])?.place).toMatchObject({ layer_ids: ['c'], t_us: 6 * S })
    expect(derive([row({ tool: 'render_frames', args: { compare: { layer_id: 'b', without: 'effects' } } })])?.place).toMatchObject({ layer_ids: ['b'], t_us: 2 * S })
  })

  it('preview_filter: the clip it draws on', () => {
    expect(derive([row({ tool: 'preview_filter', args: { layer_id: 'd', source_wgsl: 'x' } })])?.place).toEqual({ composition_id: ROOT_ID, layer_ids: ['d'], track_id: 'v2' })
  })

  it('a running match_look: the target its arguments name, before it records anything', () => {
    const running = row({ tool: 'match_look', kind: 'operation', endedMs: null, args: { reference: { t_us: 0 }, target: { layer_id: 'inner' } } })
    expect(derive([running])?.place).toEqual({ composition_id: 'grp', layer_ids: ['inner'], track_id: 'g1' })
    // Another running operation still names nothing until it records.
    expect(derive([row({ tool: 'move_layers', kind: 'operation', endedMs: null, args: { layer_id: 'a' } })])?.place).toBeNull()
  })

  it('describe_clip and analyze_clip: the clip, without a time', () => {
    expect(derive([row({ tool: 'describe_clip', affected: [{ kind: 'Layer', id: 'inner' }] })])?.place).toEqual({ composition_id: 'grp', layer_ids: ['inner'], track_id: 'g1' })
    expect(derive([row({ tool: 'analyze_clip', args: { layer_id: 'd' } })])?.place).toEqual({ composition_id: ROOT_ID, layer_ids: ['d'], track_id: 'v2' })
  })

  it('gives no place for untrusted, truncated, source-only or unknown reads', () => {
    for (const r of [
      row({ tool: 'render_frames', args: { t_us: [11 * S] } }),
      row({ tool: 'render_frames', args: { t_us: [1.5] } }),
      row({ tool: 'render_frames', args: { t_us: ['1000000'] } }),
      row({ tool: 'render_frames', args: { truncated: true, preview: '{"t_us":[1000000]' } }),
      row({ tool: 'describe_clip', args: { media_id: 'media-1', src_start_us: 0 } }),
      row({ tool: 'describe_clip', args: { layer_id: 'gone' } }),
      row({ tool: 'compare_frames', args: { media_id: 'media-1' } }),
      row({ tool: 'some_future_layer_tool', args: { layer_id: 'a' }, affected: [{ kind: 'Layer', id: 'a' }] }),
      row({ tool: 'constructor', args: { layer_id: 'a' } }),
    ]) expect(derive([r])?.place).toBeNull()
  })
})

describe('session', () => {
  it('has no presence without an active session', () => {
    const rows = [op(['a'], { session_id: null })]
    expect(derivePresence({ snapshot: snapshot(rows, null), index: indexOf(project()), shownCompositionId: ROOT_ID, seen: new Map(), previous: null, now: T0 })).toBeNull()
    expect(derivePresence({ snapshot: snapshot(rows, session({ ended_at: iso(5) })), index: indexOf(project()), shownCompositionId: ROOT_ID, seen: new Map(), previous: null, now: T0 })).toBeNull()
    expect(derivePresence({ snapshot: null, index: indexOf(project()), shownCompositionId: ROOT_ID, seen: new Map(), previous: null, now: T0 })).toBeNull()
  })

  it('reads only the active session’s rows', () => {
    expect(derive([op(['b'], { session_id: 'sess-other' }), op(['c'], { session_id: null })])).toMatchObject({ state: 'idle', place: null })
  })

  it('keeps its last place within a session and resets on a switch', () => {
    const first = derive([op(['b'])])!
    expect(first.place).not.toBeNull()
    // The rows that gave the place were evicted; the place stays with the session.
    expect(derive([], { previous: first })?.place).toEqual(first.place)
    const next = derivePresence({ snapshot: snapshot([], session({ id: 'sess-2', client: 'Other Agent' })), index: indexOf(project()), shownCompositionId: ROOT_ID, seen: new Map(), previous: first, now: T0 })
    expect(next).toMatchObject({ session_id: 'sess-2', client: 'Other Agent', state: 'idle', place: null })
  })

  it('passes the session’s brief through when it has one', () => {
    expect(derive([])?.brief_id).toBeUndefined()
    const withBrief = derivePresence({ snapshot: snapshot([], session({ brief_id: 'brief-1' })), index: indexOf(project()), shownCompositionId: ROOT_ID, seen: new Map(), previous: null, now: T0 })
    expect(withBrief?.brief_id).toBe('brief-1')
  })
})
