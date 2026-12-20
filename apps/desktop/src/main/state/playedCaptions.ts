// apps/desktop/src/main/state/playedCaptions.ts
//
// The captions a render of the root shows, as timed cues on the root's
// timeline — what an export writes beside the video (`captionsFile`,
// docs/export.md § Captions). Pure over a project value; the cue range
// helper is shared with `export_captions`.
import { contentAt, localAtContent, sourceIn, sourceOut } from '../../renderer/layerTiming'
import { approximateTime, exactTime } from '../../renderer/timeMapping'
import type { FormatCue } from '../../shared/subtitleFormat'
import type { Composition, CompositionRefParams, Layer, Project, TextParams, Uuid } from './model'

export interface CueRange { t_start_us: number; t_end_us: number }

/** Cues of `range` only: edge cues clipped to it, all shifted so the range
 *  starts at 0 — the time base of a range export's output. */
export function cuesInRange(cues: readonly FormatCue[], range: CueRange): FormatCue[] {
  return cues.filter((c) => c.end_us > range.t_start_us && c.start_us < range.t_end_us)
    .map((c) => ({
      ...c,
      start_us: Math.max(c.start_us, range.t_start_us) - range.t_start_us,
      end_us: Math.min(c.end_us, range.t_end_us) - range.t_start_us,
    }))
}

/** Layers `playedCaptions` visits before it gives up. Generous for any real
 *  edit; it bounds the walk a crafted chain of Groups would make (each placing
 *  the one below several times) on the main thread. */
export const CAPTION_WALK_LIMIT = 200_000

/** The caption walk passed `CAPTION_WALK_LIMIT`. */
export class CaptionWalkTooLarge extends Error {
  constructor() { super(`the project nests more than ${CAPTION_WALK_LIMIT} layers into the exported span; no subtitle file was written`) }
}

/** Every Text layer on an enabled caption-role track of the root, and of the
 *  Groups the root plays, mapped onto the root timeline and sorted by start.
 *  Disabled tracks, layers and Group layers show nothing in a render, so they
 *  contribute nothing here; a Group contributes only the part of its
 *  composition its window plays. Empty texts are dropped. With `range`, Groups
 *  that play nothing inside it are not entered, which is what keeps a deep
 *  nest cheap; cues are still in root time (clip with `cuesInRange`). Throws
 *  `CaptionWalkTooLarge` past `CAPTION_WALK_LIMIT` visited layers. */
export function playedCaptions(project: Project, range?: CueRange): FormatCue[] {
  const out: FormatCue[] = []
  const visible: Span = range ? [range.t_start_us, range.t_end_us] : [-Infinity, Infinity]
  collect(project, project.root_id, visible, (c) => c, new Set(), out, { visited: 0 })
  return out.filter((c) => c.text.trim() !== '' && c.end_us > c.start_us)
    .sort((a, b) => a.start_us - b.start_us || a.end_us - b.end_us)
}

/** A half-open time span, in one composition's own time. */
type Span = [number, number]

function collect(project: Project, compId: Uuid, visible: Span, toRoot: (c: FormatCue) => FormatCue | null,
  open: Set<Uuid>, out: FormatCue[], budget: { visited: number }): void {
  const comp: Composition | undefined = project.compositions[compId]
  // A Group cannot contain itself (validation), but a malformed file must not
  // recurse forever.
  if (!comp || open.has(compId)) return
  open.add(compId)
  for (const track of comp.tracks) {
    if (!track.enabled) continue
    for (const layer of track.layers) {
      if (++budget.visited > CAPTION_WALK_LIMIT) throw new CaptionWalkTooLarge()
      if (!layer.enabled || layer.t_end_us <= visible[0] || layer.t_start_us >= visible[1]) continue
      if (layer.params.kind === 'Text' && track.role === 'Caption') {
        const cue = toRoot({ start_us: layer.t_start_us, end_us: layer.t_end_us, text: (layer.params as TextParams).content })
        if (cue) out.push(cue)
      } else if (layer.params.kind === 'CompositionRef') {
        const group = layer as Layer & { params: CompositionRefParams }
        const inner = innerSpan(group, visible)
        if (!inner) continue
        collect(project, group.params.composition, inner, (c) => {
          const here = throughGroup(group, c)
          return here && toRoot(here)
        }, open, out, budget)
      }
    }
  }
  open.delete(compId)
}

/** The part of a Group's composition that plays while the parent shows
 *  `visible`, or null when none does. Widened by a microsecond each side so
 *  rounding never prunes a cue the leaf mapping would keep. */
function innerSpan(group: Layer & { params: CompositionRefParams }, visible: Span): Span | null {
  const a = Math.max(group.t_start_us, visible[0]), b = Math.min(group.t_end_us, visible[1])
  if (b <= a) return null
  const at = (t: number): number => approximateTime(contentAt(group.params, exactTime(Math.round(t - group.t_start_us))))
  const [x, y] = [at(a), at(b)].sort((p, q) => p - q) as [number, number]
  return [x - 1, y + 1]
}
/** A cue in a Group's composition time, as its parent's timeline plays it, or
 *  null when the Group's window does not reach it. */
function throughGroup(group: Layer & { params: CompositionRefParams }, cue: FormatCue): FormatCue | null {
  const winIn = approximateTime(sourceIn(group.params))
  const winOut = approximateTime(sourceOut(group))
  const a = Math.max(cue.start_us, Math.min(winIn, winOut)), b = Math.min(cue.end_us, Math.max(winIn, winOut))
  if (b <= a) return null
  const at = (us: number): number => group.t_start_us + approximateTime(localAtContent(group.params, exactTime(Math.round(us))))
  const [x, y] = [at(a), at(b)].sort((p, q) => p - q) as [number, number]
  const start = Math.round(Math.max(x, group.t_start_us)), end = Math.round(Math.min(y, group.t_end_us))
  return end > start ? { ...cue, start_us: start, end_us: end } : null
}
