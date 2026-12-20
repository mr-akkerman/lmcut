// The captions an export writes beside the video: what a render of the root
// shows, Groups included, mapped onto the root timeline.
import { describe, expect, it } from 'vitest'
import { seededGen } from './ids'
import type { Composition, Layer, Project, Track } from './model'
import { CaptionWalkTooLarge, cuesInRange, playedCaptions } from './playedCaptions'
import { mkComposition, mkProject, root } from './__tests__/fixtures/project'

const gen = seededGen()
const text = (t0: number, t1: number, content: string, over: Partial<Layer> = {}): Layer => ({
  id: gen(), label: null, t_start_us: t0, t_end_us: t1, enabled: true, locked: false, metadata: {},
  params: { kind: 'Text', content } as Layer['params'], effects: [], ...over,
})
const track = (role: Track['role'], layers: Layer[], over: Partial<Track> = {}): Track => ({
  id: gen(), label: null, enabled: true, locked: false, muted: false, solo: false, removable: true,
  role, transient: false, height_px: 40, layers, ...over,
})
/** A root holding `tracks`, plus optional extra compositions. */
function project(tracks: Track[], extra: Composition[] = []): Project {
  const p = mkProject()
  root(p).tracks = tracks
  for (const c of extra) p.compositions[c.id] = c
  return p
}
const group = (composition: string, t0: number, t1: number, srcIn: number, srcOut: number, over: Partial<Layer> = {}): Layer => ({
  id: gen(), label: null, t_start_us: t0, t_end_us: t1, enabled: true, locked: false, metadata: {},
  params: { kind: 'CompositionRef', composition, src_in_us: srcIn, src_out_us: srcOut } as Layer['params'], effects: [], ...over,
})

describe('playedCaptions', () => {
  it('reads caption-role Text layers in time order and skips what a render does not show', () => {
    const p = project([
      track('Caption', [text(3_000_000, 4_000_000, 'Two'), text(1_000_000, 2_000_000, 'One'), text(5_000_000, 6_000_000, 'off', { enabled: false })]),
      track('Caption', [text(7_000_000, 8_000_000, 'muted lane')], { enabled: false }),
      track(null, [text(0, 1_000_000, 'a title, not a caption')]),
      track('Caption', [text(9_000_000, 9_500_000, '   ')]),
    ])
    expect(playedCaptions(p)).toEqual([
      { start_us: 1_000_000, end_us: 2_000_000, text: 'One' },
      { start_us: 3_000_000, end_us: 4_000_000, text: 'Two' },
    ])
  })

  it('maps a Group\'s captions through its window onto the root, clipped to what the window plays', () => {
    const g = mkComposition(gen)
    g.tracks = [track('Caption', [text(0, 1_000_000, 'before the window'), text(1_500_000, 3_000_000, 'straddles'), text(3_000_000, 3_500_000, 'inside')])]
    // The Group plays its 2 s – 4 s at root 10 s – 12 s.
    const p = project([track(null, [group(g.id, 10_000_000, 12_000_000, 2_000_000, 4_000_000)])], [g])
    expect(playedCaptions(p)).toEqual([
      { start_us: 10_000_000, end_us: 11_000_000, text: 'straddles' },
      { start_us: 11_000_000, end_us: 11_500_000, text: 'inside' },
    ])
  })

  it('maps a retimed Group\'s captions at its speed', () => {
    const g = mkComposition(gen)
    g.tracks = [track('Caption', [text(3_000_000, 4_000_000, 'fast'), text(5_000_000, 6_000_000, 'end')])]
    // Double speed: the Group's 2 s – 6 s plays at root 10 s – 12 s.
    const p = project([track(null, [group(g.id, 10_000_000, 12_000_000, 2_000_000, 6_000_000, {
      params: { kind: 'CompositionRef', composition: g.id, src_in_us: 2_000_000, src_out_us: 6_000_000, time_map: { kind: 'Affine', rate: { num: 2, den: 1 } } } as Layer['params'],
    })])], [g])
    expect(playedCaptions(p)).toEqual([
      { start_us: 10_500_000, end_us: 11_000_000, text: 'fast' },
      { start_us: 11_500_000, end_us: 12_000_000, text: 'end' },
    ])
  })

  it('a disabled Group layer contributes nothing', () => {
    const g = mkComposition(gen)
    g.tracks = [track('Caption', [text(0, 1_000_000, 'hidden')])]
    const p = project([track(null, [group(g.id, 0, 1_000_000, 0, 1_000_000, { enabled: false })])], [g])
    expect(playedCaptions(p)).toEqual([])
  })
})

describe('cuesInRange', () => {
  it('keeps cues that touch the range, clips edge cues and shifts the range to 0', () => {
    const cues = [
      { start_us: 0, end_us: 1_000_000, text: 'out' },
      { start_us: 1_500_000, end_us: 2_500_000, text: 'edge' },
      { start_us: 3_000_000, end_us: 3_500_000, text: 'in' },
      { start_us: 4_000_000, end_us: 5_000_000, text: 'after' },
    ]
    expect(cuesInRange(cues, { t_start_us: 2_000_000, t_end_us: 4_000_000 })).toEqual([
      { start_us: 0, end_us: 500_000, text: 'edge' },
      { start_us: 1_000_000, end_us: 1_500_000, text: 'in' },
    ])
  })
})

describe('playedCaptions over a deep nest', () => {
  // Each level places the one below twice, one after the other: rendering it
  // is cheap per frame, but visiting every path is 2^depth.
  function chain(depth: number): Project {
    const leaf = mkComposition(gen)
    leaf.tracks = [track('Caption', [text(0, 1_000, 'deep')])]
    const comps = [leaf]
    let below = leaf, span = 1_000
    for (let i = 0; i < depth; i++) {
      const c = mkComposition(gen)
      c.tracks = [track(null, [group(below.id, 0, span, 0, span), group(below.id, span, 2 * span, 0, span)])]
      comps.push(c); below = c; span *= 2
    }
    return project([track(null, [group(below.id, 0, span, 0, span)])], comps)
  }

  it('enters only the Groups that play inside the range', () => {
    const p = chain(20)
    const range = { t_start_us: 0, t_end_us: 2_000 }
    expect(cuesInRange(playedCaptions(p, range), range)).toEqual([
      { start_us: 0, end_us: 1_000, text: 'deep' },
      { start_us: 1_000, end_us: 2_000, text: 'deep' },
    ])
  })

  it('gives up with a typed error instead of walking without bound', () => {
    expect(() => playedCaptions(chain(20))).toThrow(CaptionWalkTooLarge)
  })
})
