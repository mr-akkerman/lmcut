// apps/desktop/src/main/state/playedCaptions.ts
//
// The captions a render of the root shows, as timed cues on the root's
// timeline — what an export writes beside the video (`captionsFile`,
// docs/export.md § Captions). Pure over a project value; the cue range
// helper is shared with `export_captions`.
import { localAtContent, sourceIn, sourceOut } from '../../renderer/layerTiming'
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

/** Every Text layer on an enabled caption-role track of the root, and of the
 *  Groups the root plays, mapped onto the root timeline and sorted by start.
 *  Disabled tracks, layers and Group layers show nothing in a render, so they
 *  contribute nothing here; a Group contributes only the part of its
 *  composition its window plays. Empty texts are dropped. */
export function playedCaptions(project: Project): FormatCue[] {
  const out: FormatCue[] = []
  collect(project, project.root_id, (c) => c, new Set(), out)
  return out.filter((c) => c.text.trim() !== '' && c.end_us > c.start_us)
    .sort((a, b) => a.start_us - b.start_us || a.end_us - b.end_us)
}

function collect(project: Project, compId: Uuid, toRoot: (c: FormatCue) => FormatCue | null, open: Set<Uuid>, out: FormatCue[]): void {
  const comp: Composition | undefined = project.compositions[compId]
  // A Group cannot contain itself (validation), but a malformed file must not
  // recurse forever.
  if (!comp || open.has(compId)) return
  open.add(compId)
  for (const track of comp.tracks) {
    if (!track.enabled) continue
    for (const layer of track.layers) {
      if (!layer.enabled) continue
      if (layer.params.kind === 'Text' && track.role === 'Caption') {
        const cue = toRoot({ start_us: layer.t_start_us, end_us: layer.t_end_us, text: (layer.params as TextParams).content })
        if (cue) out.push(cue)
      } else if (layer.params.kind === 'CompositionRef') {
        const group = layer as Layer & { params: CompositionRefParams }
        collect(project, group.params.composition, (c) => {
          const here = throughGroup(group, c)
          return here && toRoot(here)
        }, open, out)
      }
    }
  }
  open.delete(compId)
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
