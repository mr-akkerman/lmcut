// apps/desktop/src/main/search/projectMoments.ts
//
// The searchable text of a project for `shared/momentSearch.ts`: every Text
// layer with its caption timing, and the cached clip and shot descriptions of
// every video clip, placed on its composition's timeline through the clip's
// source window. Reads caches only; never describes anything.
import type { DescriptionPurpose } from '../../shared/description'
import type { DescriptionSource, TextSource } from '../../shared/momentSearch'
import type { Composition, Layer, Project, TextParams, VideoClipParams } from '../state/model'
import { freshTiming, sourceInstantTimelineUs } from '../state/summary'

interface Segment { src_start_us: number; src_end_us: number; text: string; tags?: string[] }

/** The cached description of a source for a purpose, or null when there is
 *  none (never described, or no engine set up). Throws when the cache exists
 *  but cannot be read. */
export type DescriptionReader = (mediaId: string, purpose: DescriptionPurpose) => Promise<unknown | null>

export interface ProjectMoments {
  texts: TextSource[]
  descriptions: DescriptionSource[]
  /** Video sources placed in the project, and how many of them have any
   *  cached description, so a reader can tell "not found" from "not described". */
  video_sources: number; described_sources: number
  /** Sources whose cache could not be read: a fault, not "undescribed". */
  unreadable_sources: number
}

/** Description reads in flight at once; each is a backend round trip that
 *  reads and parses a cache file. */
const READ_CONCURRENCY = 8

/** Every Text layer of `project` (caption-role tracks as `caption`). */
export function projectTexts(project: Project, compositionId?: string): TextSource[] {
  const out: TextSource[] = []
  for (const comp of Object.values(project.compositions)) {
    if (compositionId !== undefined && comp.id !== compositionId) continue
    for (const track of comp.tracks) for (const layer of track.layers) {
      if (layer.params.kind !== 'Text') continue
      out.push({
        kind: track.role === 'Caption' ? 'caption' : 'text', composition_id: comp.id, layer_id: layer.id,
        t_start_us: layer.t_start_us, t_end_us: layer.t_end_us,
        content: (layer.params as TextParams).content, timing: freshTiming(project, layer),
      })
    }
  }
  return out
}

/** Texts plus the descriptions `read` finds, one read per source and purpose. */
export async function projectMoments(project: Project, read: DescriptionReader, opts: { compositionId?: string; descriptions?: boolean } = {}): Promise<ProjectMoments> {
  const texts = projectTexts(project, opts.compositionId)
  const clips: Array<{ comp: Composition; layer: Layer & { params: VideoClipParams } }> = []
  for (const comp of Object.values(project.compositions)) {
    if (opts.compositionId !== undefined && comp.id !== opts.compositionId) continue
    for (const track of comp.tracks) for (const layer of track.layers) {
      if (layer.params.kind === 'VideoClip') clips.push({ comp, layer: layer as Layer & { params: VideoClipParams } })
    }
  }
  const sources = [...new Set(clips.map((c) => c.layer.params.media))]
  if (opts.descriptions === false) return { texts, descriptions: [], video_sources: sources.length, described_sources: 0, unreadable_sources: 0 }
  const cache = new Map<string, { clip: Segment[]; shot: Segment[] }>()
  const unreadable = new Set<string>()
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < sources.length) {
      const id = sources[next++]!
      const [clip, shot] = await Promise.all([segmentsOf(read, id, 'clip'), segmentsOf(read, id, 'shot')])
      if (clip === null || shot === null) unreadable.add(id)
      cache.set(id, { clip: clip ?? [], shot: shot ?? [] })
    }
  }
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, sources.length) }, worker))
  const descriptions: DescriptionSource[] = []
  for (const { comp, layer } of clips) {
    const found = cache.get(layer.params.media)
    if (!found) continue
    for (const [kind, segments] of [['description', found.clip], ['shot', found.shot]] as const) {
      for (const seg of segments) {
        const placed = onTimeline(comp, layer, seg)
        if (placed) descriptions.push({ kind, composition_id: comp.id, layer_id: layer.id, ...placed, text: seg.text, tags: seg.tags ?? [] })
      }
    }
  }
  // Disjoint: a source with one cache unreadable counts as unreadable only,
  // so described + unreadable + undescribed is every source.
  const described = [...cache.entries()].filter(([id, c]) => !unreadable.has(id) && c.clip.length + c.shot.length > 0).length
  return { texts, descriptions, video_sources: sources.length, described_sources: described, unreadable_sources: unreadable.size }
}

/** The well-formed segments of one cache: [] when there is none, null when it
 *  could not be read. A malformed segment is skipped, never fatal. */
async function segmentsOf(read: DescriptionReader, mediaId: string, purpose: DescriptionPurpose): Promise<Segment[] | null> {
  let doc: { segments?: unknown } | null
  try {
    doc = await read(mediaId, purpose) as { segments?: unknown } | null
  } catch {
    return null
  }
  if (!doc || !Array.isArray(doc.segments)) return []
  const out: Segment[] = []
  for (const s of doc.segments as unknown[]) {
    if (!s || typeof s !== 'object') continue
    const v = s as Record<string, unknown>
    if (!Number.isFinite(v.src_start_us) || !Number.isFinite(v.src_end_us) || typeof v.text !== 'string') continue
    const tags = Array.isArray(v.tags) ? v.tags.filter((t): t is string => typeof t === 'string') : []
    out.push({ src_start_us: v.src_start_us as number, src_end_us: v.src_end_us as number, text: v.text, tags })
  }
  return out
}

/** A described source span as the clip plays it, on its composition's frame
 *  grid and within the clip, or null when the clip does not show it. The same
 *  source→timeline mapping `resolve_pointer` places descriptions with. */
function onTimeline(c: Composition, layer: Layer & { params: VideoClipParams }, seg: Segment): { t_start_us: number; t_end_us: number } | null {
  const lo = Math.max(seg.src_start_us, layer.params.src_in_us), hi = Math.min(seg.src_end_us, layer.params.src_out_us)
  if (!(hi > lo)) return null
  const x = sourceInstantTimelineUs(layer, { src_us: Math.round(lo) }, c.fps), y = sourceInstantTimelineUs(layer, { src_us: Math.round(hi) }, c.fps)
  const start = Math.max(Math.min(x, y), layer.t_start_us), end = Math.min(Math.max(x, y), layer.t_end_us)
  return end > start ? { t_start_us: start, t_end_us: end } : null
}
