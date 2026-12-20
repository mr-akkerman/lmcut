// Agent presence (ADR 0167): where the active work session's agent is working
// or looking, derived from the activity rows the renderer already receives.
// Nothing here is declared by the agent, sent by main or stored.
//
// `derivePresence` is pure: the clock, the project indexes, the composition on
// screen and the spans seen so far all come in as arguments. The store below
// feeds it and owns the one interval that moves working → viewing → idle.
// Drawing the presence (playhead, outlines, pill) is not this module's.
import { useEffect } from 'react'
import { create } from 'zustand'
import type { AgentActivity, AgentActivitySnapshot, AgentWorkSession } from '../../shared/agent-activity'
import { useCompositionAnchorStore } from '../state/compositionAnchorStore'
import { compositionOrRoot, useProjectStore, type ProjectStoreState } from '../state/projectStore'
import { useAgentActivity } from './activityStore'

export type AgentPresenceState = 'working' | 'viewing' | 'idle'

/** A place on one composition's own clock. Group mapping onto an outer
 *  timeline is the drawing's job (ADR 0167 § Groups). */
export interface AgentPresencePlace {
  composition_id: string
  /** The agent playhead. Absent for a clip read, which names no time. */
  t_us?: number
  /** End of the focus span from `t_us`. */
  t_end_us?: number
  /** Layers to outline, nearest the playhead first, at most `PRESENCE_OUTLINE_LIMIT`. */
  layer_ids?: string[]
  /** The track the outlined layers share, when they share one. */
  track_id?: string
}

export interface AgentPresence {
  state: AgentPresenceState
  session_id: string
  /** The name the connection declared — unverified (ADR 0167 § Client name). */
  client: string
  connection_id: string
  brief_id?: string
  place: AgentPresencePlace | null
  /** The newest call's tool, while the agent is not idle. */
  step?: string
}

/** Where a layer sat when presence last saw it. */
export interface LayerSpan { composition_id: string; track_id: string; t_start_us: number; t_end_us: number }

export type PresenceIndex = Pick<ProjectStoreState, 'summary' | 'layerById' | 'trackIdByLayerId' | 'compositionIdByLayerId'>

export interface PresenceInput {
  snapshot: AgentActivitySnapshot | null
  index: PresenceIndex
  /** The composition on screen; it wins an operation's composition when it holds any of its layers. */
  shownCompositionId: string | null
  /** Spans of layers seen in earlier summaries (`rememberSpans`), for layers an operation deleted. */
  seen: ReadonlyMap<string, LayerSpan>
  /** The last presence derived; its place carries over within the same session. */
  previous: AgentPresence | null
  /** Epoch ms. */
  now: number
}

/** How long after its last call ended the agent still counts as working or
 *  viewing; past it, idle. A UI constant, not a contract (ADR 0167). */
export const PRESENCE_ACTIVE_MS = 4000
export const PRESENCE_OUTLINE_LIMIT = 12
/** How many layers gone from the summary `rememberSpans` keeps spans for, so
 *  `seen` stays bounded however many layers a long session deletes. A deleted
 *  layer is looked up within an activity update of its delete, long before
 *  this many later deletes push it out. */
export const PRESENCE_GONE_SPANS_LIMIT = 1024

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const at = (iso: string | null): number => {
  const t = iso === null ? NaN : Date.parse(iso)
  return Number.isFinite(t) ? t : -Infinity
}
const isWork = (a: AgentActivity) => a.kind !== 'read'

/** The arguments as an object, or null when `activityDetails` cut them to a
 *  preview: a truncated payload is never parsed. */
function readableArgs(args: unknown): Record<string, unknown> | null {
  if (!isRecord(args)) return null
  return args.truncated === true && typeof args.preview === 'string' ? null : args
}

function layerRefs(row: AgentActivity): string[] {
  return [...new Set(row.affected.filter(r => r.kind === 'Layer').map(r => r.id))]
}

interface Ctx { index: PresenceIndex; shown: string | null; seen: ReadonlyMap<string, LayerSpan> }

function currentSpan(id: string, index: PresenceIndex): (LayerSpan & { id: string }) | null {
  const layer = index.layerById.get(id)
  const composition_id = index.compositionIdByLayerId.get(id)
  const track_id = index.trackIdByLayerId.get(id)
  if (!layer || composition_id === undefined || track_id === undefined) return null
  return { id, composition_id, track_id, t_start_us: layer.t_start_us, t_end_us: layer.t_end_us }
}

/** A layer's span now, else — for a layer gone since — where it was last seen,
 *  on a composition that still exists. */
function spanOf(id: string, ctx: Ctx): (LayerSpan & { id: string }) | null {
  const now = currentSpan(id, ctx.index)
  if (now) return now
  const last = ctx.seen.get(id)
  return last && ctx.index.summary?.compositions[last.composition_id] ? { id, ...last } : null
}

/** The place a set of layer spans gives: the shown composition when it holds
 *  any, else the one holding most; the playhead at their earliest start; the
 *  focus the first contiguous run from there, so a ripple that moved every
 *  later clip does not stretch it to the end of the film. */
function focusOf(spans: Array<LayerSpan & { id: string }>, shown: string | null): AgentPresencePlace | null {
  if (spans.length === 0) return null
  const counts = new Map<string, number>()
  for (const s of spans) counts.set(s.composition_id, (counts.get(s.composition_id) ?? 0) + 1)
  let composition = shown !== null && counts.has(shown) ? shown : null
  if (composition === null) {
    let best = 0
    for (const [id, n] of counts) if (n > best) { best = n; composition = id }
  }
  const mine = spans.filter(s => s.composition_id === composition).sort((a, b) => a.t_start_us - b.t_start_us)
  const first = mine[0]!
  let end = first.t_end_us
  for (const s of mine.slice(1)) {
    if (s.t_start_us > end) break
    end = Math.max(end, s.t_end_us)
  }
  const outlined = mine.slice(0, PRESENCE_OUTLINE_LIMIT)
  const tracks = new Set(outlined.map(s => s.track_id))
  return {
    composition_id: first.composition_id,
    t_us: first.t_start_us,
    t_end_us: end,
    layer_ids: outlined.map(s => s.id),
    ...(tracks.size === 1 ? { track_id: first.track_id } : {}),
  }
}

/** An operation places presence only when it recorded something and was not
 *  reverted: refused calls, undo, redo and restores give none. */
function operationPlace(row: AgentActivity, ctx: Ctx): AgentPresencePlace | null {
  if (row.kind !== 'operation') return null
  // A long operation still running that has recorded nothing yet: the layer
  // its arguments name is where it works.
  if (row.effect === 'reverted') return null
  if (row.history_ids.length === 0) {
    return row.state === 'running' ? RUNNING_PLACES.get(row.tool)?.(row, ctx) ?? null : null
  }
  return focusOf(layerRefs(row).flatMap(id => spanOf(id, ctx) ?? []), ctx.shown)
}

/** Running operations whose target sits inside their arguments. */
const RUNNING_PLACES = new Map<string, (row: AgentActivity, ctx: Ctx) => AgentPresencePlace | null>([
  ['match_look', (row, ctx) => {
    const target = readableArgs(readableArgs(row.args)?.target)
    return typeof target?.layer_id === 'string' ? layerPlace(target.layer_id, ctx) : null
  }],
])

/** The read tools that name a place on a timeline, and how. The one place to
 *  extend: a tool missing here gives no place, never a guess from its name.
 *  Source times (`src_us`, `media_id`) are never mapped to the timeline. */
const READ_PLACES = new Map<string, (row: AgentActivity, ctx: Ctx) => AgentPresencePlace | null>([
  ['render_frames', renderFramesPlace],
  ['analyze_look', renderFramesPlace],
  ['preview_filter', clipPlace],
  ['describe_clip', clipPlace],
  ['analyze_clip', clipPlace],
])

/** `render_frames` (and `analyze_look`, which measures the same frames)
 *  samples the root timeline: its first `t_us`, or its root `layer_ids`, or
 *  the layer its `compare` names. */
function renderFramesPlace(row: AgentActivity, ctx: Ctx): AgentPresencePlace | null {
  const summary = ctx.index.summary
  const root = summary?.compositions[summary.root_id]
  if (!summary || !root) return null
  const args = readableArgs(row.args)
  const t = args && Array.isArray(args.t_us) ? args.t_us[0] : undefined
  if (typeof t === 'number' && Number.isInteger(t) && t >= 0 && t < root.duration_us) return { composition_id: root.id, t_us: t }
  let ids = layerRefs(row)
  if (ids.length === 0 && args && Array.isArray(args.layer_ids)) ids = args.layer_ids.filter((v): v is string => typeof v === 'string')
  const compared = readableArgs(args?.compare)?.layer_id
  if (ids.length === 0 && typeof compared === 'string') ids = [compared]
  const spans = ids.flatMap(id => currentSpan(id, ctx.index) ?? []).filter(s => s.composition_id === root.id)
  return focusOf(spans, root.id)
}

/** One layer: that clip, without a playhead time. */
function layerPlace(id: string, ctx: Ctx): AgentPresencePlace | null {
  const s = currentSpan(id, ctx.index)
  return s ? { composition_id: s.composition_id, layer_ids: [id], track_id: s.track_id } : null
}

/** A tool naming one `layer_id`: that clip, without a playhead time. */
function clipPlace(row: AgentActivity, ctx: Ctx): AgentPresencePlace | null {
  const args = readableArgs(row.args)
  const ids = layerRefs(row)
  if (ids.length === 0 && args && typeof args.layer_id === 'string') ids.push(args.layer_id)
  for (const id of ids) {
    const s = currentSpan(id, ctx.index)
    if (s) return { composition_id: s.composition_id, layer_ids: [id], track_id: s.track_id }
  }
  return null
}

function readPlace(row: AgentActivity, ctx: Ctx): AgentPresencePlace | null {
  if (row.kind !== 'read' || row.state === 'error') return null
  return READ_PLACES.get(row.tool)?.(row, ctx) ?? null
}

/** The active session, or null once it ended. */
function activeSession(snapshot: AgentActivitySnapshot | null): AgentWorkSession | null {
  const s = snapshot?.session
  return s && s.ended_at === null ? s : null
}

/** The session's retained rows, oldest first, by `ended_at ?? started_at`; a
 *  running operation outranks every read, so it sorts last. */
function sessionRows(snapshot: AgentActivitySnapshot, sessionId: string): AgentActivity[] {
  const key = (a: AgentActivity) => isWork(a) && a.state === 'running' ? Infinity : at(a.ended_at ?? a.started_at)
  return snapshot.activities
    .filter(a => a.session_id === sessionId)
    .map((a, i) => ({ a, i, k: key(a) }))
    .sort((x, y) => x.k - y.k || x.i - y.i)
    .map(x => x.a)
}

function stateOf(rows: AgentActivity[], now: number): AgentPresenceState {
  const recent = (a: AgentActivity) => a.ended_at !== null && now - at(a.ended_at) <= PRESENCE_ACTIVE_MS
  const running = (a: AgentActivity) => a.state === 'running'
  if (rows.some(a => isWork(a) && (running(a) || recent(a)))) return 'working'
  if (rows.some(a => running(a) || recent(a))) return 'viewing'
  return 'idle'
}

/** The active session agent's presence, or null when there is no active
 *  session. Pure. */
export function derivePresence(input: PresenceInput): AgentPresence | null {
  const session = activeSession(input.snapshot)
  if (!session || !input.snapshot) return null
  const rows = sessionRows(input.snapshot, session.id)
  const ctx: Ctx = { index: input.index, shown: input.shownCompositionId, seen: input.seen }
  let place: AgentPresencePlace | null = null
  if (input.index.summary) {
    for (let i = rows.length - 1; i >= 0 && place === null; i--) place = operationPlace(rows[i]!, ctx) ?? readPlace(rows[i]!, ctx)
  }
  // The newest row gave none: keep the last place this session had, while its
  // composition is still in the summary (another project's ids name nothing).
  if (place === null && input.previous?.session_id === session.id) {
    const last = input.previous.place
    place = last && (!input.index.summary || input.index.summary.compositions[last.composition_id]) ? last : null
  }
  const state = stateOf(rows, input.now)
  const newest = rows.at(-1)
  return {
    state,
    session_id: session.id,
    client: session.client,
    connection_id: session.connection_id,
    ...(typeof session.brief_id === 'string' ? { brief_id: session.brief_id } : {}),
    place,
    ...(state !== 'idle' && newest ? { step: newest.tool } : {}),
  }
}

/** `seen` with every layer of `index`'s summary at its current span, keeping
 *  the last span of at most `PRESENCE_GONE_SPANS_LIMIT` layers gone from it,
 *  the most recently gone first kept. */
export function rememberSpans(seen: ReadonlyMap<string, LayerSpan>, index: PresenceIndex): Map<string, LayerSpan> {
  // Gone layers first, in the order they went; present layers re-inserted
  // after them, so the oldest gone entry is always the first one in the map.
  const next = new Map<string, LayerSpan>()
  for (const [id, span] of seen) if (!index.layerById.has(id)) next.set(id, span)
  let excess = next.size - PRESENCE_GONE_SPANS_LIMIT
  for (const id of next.keys()) { if (excess-- <= 0) break; next.delete(id) }
  for (const id of index.layerById.keys()) {
    const s = currentSpan(id, index)
    if (s) next.set(id, { composition_id: s.composition_id, track_id: s.track_id, t_start_us: s.t_start_us, t_end_us: s.t_end_us })
  }
  return next
}

const samePresence = (a: AgentPresence | null, b: AgentPresence | null) => JSON.stringify(a) === JSON.stringify(b)

export const useAgentPresenceStore = create<{ presence: AgentPresence | null }>(() => ({ presence: null }))

/** How often time alone is re-checked, for working → viewing → idle. */
const PRESENCE_TICK_MS = 1000

/** Feed the store from the activity, project and anchor stores until the
 *  returned stop is called. Updates coalesce to one per animation frame. */
export function wireAgentPresence(now: () => number = Date.now): () => void {
  let seen: ReadonlyMap<string, LayerSpan> = new Map()
  let seenSummary: ProjectStoreState['summary'] = null
  let seenProject: string | null = null
  let scheduled = false
  let stopped = false
  const recompute = () => {
    scheduled = false
    if (stopped) return
    const snapshot = useAgentActivity.getState().snapshot
    const project = useProjectStore.getState()
    if (project.summary !== seenSummary) {
      // Keyed on the summary's own project, not the activity snapshot's: the
      // two stores switch projects at different moments, and the spans come
      // from the summary.
      const projectId = project.summary?.project_id ?? null
      if (projectId !== seenProject) { seen = new Map(); seenProject = projectId }
      seen = rememberSpans(seen, project)
      seenSummary = project.summary
    }
    const shownCompositionId = compositionOrRoot(project.summary, useCompositionAnchorStore.getState().focusedId)?.id ?? null
    const previous = useAgentPresenceStore.getState().presence
    const presence = derivePresence({ snapshot, index: project, shownCompositionId, seen, previous, now: now() })
    if (!samePresence(previous, presence)) useAgentPresenceStore.setState({ presence })
  }
  const schedule = () => {
    if (scheduled || stopped) return
    scheduled = true
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(recompute)
    else queueMicrotask(recompute)
  }
  // Only the summary and the focused composition feed presence: the anchor
  // store also ticks on every orphan-timeline scrub.
  const unsubs = [
    useAgentActivity.subscribe(schedule),
    useProjectStore.subscribe((s, prev) => { if (s.summary !== prev.summary) schedule() }),
    useCompositionAnchorStore.subscribe((s, prev) => { if (s.focusedId !== prev.focusedId) schedule() }),
  ]
  const timer = setInterval(schedule, PRESENCE_TICK_MS)
  recompute()
  return () => {
    stopped = true
    clearInterval(timer)
    for (const u of unsubs) u()
    useAgentPresenceStore.setState({ presence: null })
  }
}

let wired: { count: number; stop: () => void } | null = null

/** The active session agent's presence; null with no active session. The
 *  first enabled reader starts the feed, the last one disabled or unmounted
 *  stops it, so a surface mounted but not shown keeps nothing running. */
export function useAgentPresence(enabled = true): AgentPresence | null {
  useEffect(() => {
    if (!enabled) return
    if (wired) wired.count++
    else wired = { count: 1, stop: wireAgentPresence() }
    return () => {
      if (wired && --wired.count === 0) { wired.stop(); wired = null }
    }
  }, [enabled])
  return useAgentPresenceStore(s => s.presence)
}
