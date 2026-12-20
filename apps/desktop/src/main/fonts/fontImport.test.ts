// A font file comes into the pool as a Font item carrying the faces read from
// it; a font the renderer could not register is refused before any write.
import { describe, expect, it } from 'vitest'
import { createActor } from '../state/actor'
import { blankProject } from '../state/model'
import { seededGen } from '../state/ids'
import { createMediaImporter, type MediaImportDeps } from '../state/mediaImport'

function harness(over: Partial<MediaImportDeps> = {}) {
  const probed: string[] = []
  const idGen = seededGen()
  const actor = createActor({ initial: blankProject(idGen, 'fonts'), idGen, clock: () => '<TS>' })
  const deps: MediaImportDeps = {
    statPath: () => ({ kind: 'file', readable: true }),
    compute: {
      // The native probe: a font is never handed to ffprobe; its kind is Font.
      probeMedia: async (p: string) => {
        probed.push(p)
        return JSON.stringify({ id: '00000000-0000-4000-8000-0000000000f1', label: 'Brand.ttf', path_abs: p, path_rel: null, kind: 'Font',
          metadata: { duration_us: null, video: null, audio: null }, decode_route: { route: 'bypass' }, waveform_path: null, conform_path: null,
          thumbnails_dir: null, file_hash_blake3: 'pending-f1', file_size: 1000, file_mtime: 1, imported_at: '<TS>' })
      },
      hashMediaSource: async () => JSON.stringify({ blake3_hex: 'f'.repeat(64), size: 1000, mtime: 1 }),
    },
    enqueueDerivatives: async () => {},
    enqueueWorkspaceCopy: async () => null,
    workspaceDir: () => null,
    actor,
    readFont: async () => ({ ok: true, font: { family: 'Brand Sans', weight: [300, 800], italic: false } }),
    ...over,
  }
  return { deps, actor, probed }
}

describe('importing a font', () => {
  it('pools a .ttf as a Font item with the faces read from the file', async () => {
    const { deps, actor } = harness()
    const out = await createMediaImporter(deps).ensureImported('/w/Brand.ttf')
    const item = actor.snapshot().media_pool[out.mediaId]!
    expect(item.kind).toBe('Font')
    expect(item.metadata.font).toEqual({ family: 'Brand Sans', weight: [300, 800], italic: false })
  })

  it('refuses web fonts and collections before reading or probing them', async () => {
    const read: string[] = []
    const { deps, actor, probed } = harness({ readFont: async (p) => { read.push(p); throw new Error('must not read') } })
    await expect(createMediaImporter(deps).ensureImported('/w/Brand.woff2')).rejects.toThrow(/WOFF \/ WOFF2 .* convert the font to \.ttf or \.otf/)
    await expect(createMediaImporter(deps).ensureImported('/w/Brand.ttc')).rejects.toThrow(/font collection/)
    // The same check runs over a whole import_media batch before any file is imported.
    expect(() => createMediaImporter(deps).checkPath('/w/Brand.otc', 'paths[1]')).toThrow(/font collection/)
    expect(read).toEqual([])
    expect(probed).toEqual([])
    expect(actor.snapshot().media_pool).toEqual({})
  })

  it('refuses a file that reads as no font, saying why, and writes nothing', async () => {
    const { deps, actor, probed } = harness({ readFont: async () => ({ ok: false, reason: 'not_a_font', message: 'the file is not a TrueType or OpenType font' }) })
    await expect(createMediaImporter(deps).ensureImported('/w/fake.otf')).rejects.toThrow(/not a TrueType or OpenType font\. Nothing was imported/)
    expect(probed).toEqual([])
    expect(actor.snapshot().media_pool).toEqual({})
  })
})
