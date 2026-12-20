// The searchable text of a project: Text layers and placed descriptions.
import { describe, expect, it } from 'vitest'
import { seededGen } from '../state/ids'
import type { Layer, Track } from '../state/model'
import { videoClipParams } from '../state/mutations/media'
import { textParamsDefault } from '../state/mutations/add'
import { mkProject, root } from '../state/__tests__/fixtures/project'
import { CAPTION_TIMING_KEY } from '../../shared/captionTiming'
import { sourceSignature } from '../state/mutations/textCorrection'
import { projectMoments } from './projectMoments'

const gen = seededGen()
const layer = (t0: number, t1: number, params: Layer['params']): Layer =>
  ({ id: gen(), label: null, t_start_us: t0, t_end_us: t1, enabled: true, locked: false, metadata: {}, params, effects: [] })
const track = (role: Track['role'], layers: Layer[]): Track =>
  ({ id: gen(), label: null, enabled: true, locked: false, muted: false, solo: false, removable: true, role, transient: false, height_px: 40, layers })

describe('projectMoments', () => {
  it('places each source description through the clip window, once per placement, and counts what is described', async () => {
    const p = mkProject()
    const comp = root(p)
    // The clip plays source 10 s – 14 s at timeline 2 s – 6 s.
    const clip = layer(2_000_000, 6_000_000, videoClipParams('M1', 10_000_000, 14_000_000))
    const title = layer(0, 1_000_000, textParamsDefault('Opening', comp))
    comp.tracks = [track(null, [clip]), track(null, [title])]
    const read = async (id: string, purpose: string) => id === 'M1' && purpose === 'shot'
      ? { segments: [
        { src_start_us: 0, src_end_us: 5_000_000, text: 'before the window', tags: [] },
        { src_start_us: 12_000_000, src_end_us: 20_000_000, text: 'a boat leaves the harbour', tags: ['boat'] },
      ] }
      : null
    const m = await projectMoments(p, read)
    expect(m.descriptions).toEqual([
      { kind: 'shot', composition_id: comp.id, layer_id: clip.id, t_start_us: 4_000_000, t_end_us: 6_000_000, text: 'a boat leaves the harbour', tags: ['boat'] },
    ])
    expect(m.texts).toMatchObject([{ kind: 'text', layer_id: title.id, content: 'Opening' }])
    expect([m.video_sources, m.described_sources, m.unreadable_sources]).toEqual([1, 1, 0])
  })

  it('skips malformed segments and tags, and counts a cache that cannot be read apart from an undescribed one', async () => {
    const p = mkProject()
    const comp = root(p)
    const a = layer(0, 4_000_000, videoClipParams('A', 0, 4_000_000))
    const b = layer(4_000_000, 8_000_000, videoClipParams('B', 0, 4_000_000))
    const c = layer(8_000_000, 12_000_000, videoClipParams('C', 0, 4_000_000))
    comp.tracks = [track(null, [a, b, c])]
    const read = async (id: string, purpose: string) => {
      if (id === 'C') return null
      // One cache unreadable and the other described: unreadable, counted once.
      if (id === 'B') { if (purpose === 'clip') throw new Error('cache file is corrupt'); return { segments: [{ src_start_us: 0, src_end_us: 1, text: 'b' }] } }
      return purpose === 'clip' ? { segments: [null, { src_start_us: 0, text: 'no end' }, { src_start_us: 0, src_end_us: 1_000_000, text: 'a dog runs', tags: [5, 'dog', null] }] } : null
    }
    const m = await projectMoments(p, read)
    expect(m.descriptions).toMatchObject([{ layer_id: a.id, text: 'a dog runs', tags: ['dog'] }])
    expect([m.video_sources, m.described_sources, m.unreadable_sources]).toEqual([3, 1, 1])
  })

  it('gives a caption its transcript timing only while the clip it came from is unchanged', async () => {
    const p = mkProject()
    const comp = root(p)
    const clip = layer(0, 4_000_000, videoClipParams('M1', 0, 4_000_000))
    const timing = (signature: string) => ({ version: 1, text: 'hi', duration_us: 1_000_000, provenance: 'exact', source: { id: clip.id, signature }, words: [{ text: 'hi', start_us: 0, end_us: 500_000 }] })
    const fresh = { ...layer(0, 1_000_000, textParamsDefault('hi', comp)), metadata: { [CAPTION_TIMING_KEY]: timing(sourceSignature(clip)) } }
    const stale = { ...layer(1_000_000, 2_000_000, textParamsDefault('hi', comp)), metadata: { [CAPTION_TIMING_KEY]: timing('the clip before a retime') } }
    comp.tracks = [track(null, [clip]), track('Caption', [fresh, stale])]
    const m = await projectMoments(p, async () => null, { descriptions: false })
    expect(m.texts.map((t) => t.timing === null ? 'estimate' : 'recorded')).toEqual(['recorded', 'estimate'])
  })
})
