// The searchable text of a project: Text layers and placed descriptions.
import { describe, expect, it } from 'vitest'
import { seededGen } from '../state/ids'
import type { Layer, Track } from '../state/model'
import { videoClipParams } from '../state/mutations/media'
import { textParamsDefault } from '../state/mutations/add'
import { mkProject, root } from '../state/__tests__/fixtures/project'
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
    expect([m.video_sources, m.described_sources]).toEqual([1, 1])
  })
})
