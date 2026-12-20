// apps/desktop/src/main/mcp/server.search.test.ts
// `search_moments` as the host serves it: caption text to the word and cached
// descriptions placed through each clip, with how many sources are described;
// and as a bare actor serves it, text alone.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { handleCallTool } from './server'
import { createActor, type ActorHandle } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject } from '../state/model'
import { mediaItemTemplate } from '../state/mutations/media'
import { root } from '../state/__tests__/fixtures/project'

const RUST_CATALOG = readFileSync('fixtures/mcp/rust-catalog-snapshot.json', 'utf8')
const VIDEO = '00000000-0000-0000-0000-0000000000b1'
const SILENT = '00000000-0000-0000-0000-0000000000b2'

type Res = { isError?: boolean; content: Array<{ text: string }>; structuredContent?: Record<string, any> }
const body = <T,>(r: ReturnType<ActorHandle['mcpCall']>): T => { if (!r.ok) throw new Error(r.error.message); return JSON.parse(r.result.content[0].text) as T }

/** Two video clips (one source described as shots, one never described) and
 *  a caption whose words are timed. */
function host() {
  const ids = seededGen()
  const initial = blankProject(ids, 'search')
  initial.media_pool[VIDEO] = mediaItemTemplate(VIDEO, 'Video', 20_000_000)
  initial.media_pool[SILENT] = mediaItemTemplate(SILENT, 'Video', 20_000_000)
  const actor = createActor({ initial, idGen: ids, clock: () => '<TS>' })
  const aRoll = root(actor.snapshot()).tracks[0]!.id
  const [video] = body<{ layers: Array<{ layer_id: string }> }>(actor.mcpCall('add_layers', JSON.stringify({ layers: [
    { track_id: aRoll, t_start_us: 0, t_end_us: 10_000_000, content: { kind: 'video', media_id: VIDEO, src_in_us: 2_000_000 } },
    { track_id: aRoll, t_start_us: 10_000_000, t_end_us: 12_000_000, content: { kind: 'video', media_id: SILENT, src_in_us: 0 } },
  ] }))).layers.map((l) => l.layer_id)
  body(actor.mcpCall('apply_transcripts', JSON.stringify({ transcripts: [{ word_timing: 'exact', segments: [
    { text: 'we found the treasure', t_start_us: 1_000_000, t_end_us: 3_000_000, words: [
      { text: 'we', t_start_us: 1_000_000, t_end_us: 1_200_000 }, { text: 'found', t_start_us: 1_300_000, t_end_us: 1_600_000 },
      { text: 'the', t_start_us: 1_700_000, t_end_us: 1_800_000 }, { text: 'treasure', t_start_us: 2_400_000, t_end_us: 2_900_000 },
    ] },
  ] }] })))
  const ts = {
    actor, openedProject: () => ({ dir: '/home/u/search' }),
    mcpCall: (name: string, argsJson: string, client?: string) => actor.mcpCall(name, argsJson, client),
    hybridDeps: {}, motifTool: () => [], handleInvoke: async () => null, start: () => {}, stop: () => {},
  } as any
  const reads: string[] = []
  // The shot cache of VIDEO: source 6–8 s plays at 4–6 s on the clip.
  const shots = { covered_ranges: [], segments: [{ src_start_us: 6_000_000, src_end_us: 8_000_000, text: 'Aerial view over a harbour', tags: ['drone', 'wide'] }] }
  const backend = {
    mcpCallTool: async () => { throw new Error('rust must not be called') },
    mcpReadResource: async (uri: string) => {
      reads.push(uri)
      if (uri === `media://${VIDEO}/shot-description`) return JSON.stringify({ ok: true, result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(shots) }] } })
      return JSON.stringify({ ok: false, error: { code: 'not_found', message: `no description computed yet for media ${uri}` } })
    },
    mcpCatalog: async () => RUST_CATALOG,
  } as any
  const search = (args: Record<string, unknown>) => handleCallTool(backend, () => ts, 'search_moments', args) as Promise<Res>
  return { actor, video: video!, search, reads }
}

describe('search_moments, served by the host', () => {
  it('lands a caption hit on the spoken word', async () => {
    const h = host()
    const r = (await h.search({ query: 'TREASURE' })).structuredContent!
    expect(r.moments).toEqual([expect.objectContaining({ kind: 'caption', t_us: 2_400_000, t_end_us: 2_900_000, text: 'we found the treasure', score: 1, written_by: 'project' })])
  })

  it('finds a shot by a tag, placed through its clip, and says how many sources are undescribed', async () => {
    const h = host()
    const r = (await h.search({ query: 'drone' })).structuredContent!
    expect(r.moments).toEqual([{ kind: 'shot', composition_id: h.actor.snapshot().root_id, layer_id: h.video, t_us: 4_000_000, t_end_us: 6_000_000, text: 'Aerial view over a harbour', score: 0.6, written_by: 'model' }])
    expect(r).toMatchObject({ descriptions: 'searched', video_sources: 2, described_sources: 1, unreadable_sources: 0, hint: expect.stringContaining('describe_clip') })
  })

  it('reads no description cache when only text is asked for', async () => {
    const h = host()
    const r = (await h.search({ query: 'drone', kinds: ['caption', 'text'] })).structuredContent!
    expect(r).toMatchObject({ moments: [], total: 0, descriptions: 'not_searched' })
    expect(h.reads).toEqual([])
  })

  it('refuses a blank query, an unknown kind and an unknown composition by name', async () => {
    const h = host()
    for (const args of [{ query: '   ' }, { query: 'x', kinds: ['audio'] }, { query: 'x', limit: 0 }, { query: 'x', composition_id: '00000000-0000-4000-8000-00000000beef' }]) {
      const r = await h.search(args)
      expect(r.isError, JSON.stringify(args)).toBe(true)
      expect(r.content[0]!.text).toMatch(/invalid_params|query|kinds|limit|composition/)
    }
  })
})

describe('search_moments, served by a bare actor', () => {
  it('searches text and says descriptions were not searched', () => {
    const h = host()
    const r = body<Record<string, any>>(h.actor.mcpCall('search_moments', JSON.stringify({ query: 'found the' })))
    expect(r).toMatchObject({ moments: [{ kind: 'caption', t_us: 1_300_000, t_end_us: 1_600_000 }], descriptions: 'not_searched', hint: expect.stringContaining('Only text') })
  })
})
