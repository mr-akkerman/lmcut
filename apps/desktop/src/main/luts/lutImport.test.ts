// A `.cube` comes into the pool as a Lut item carrying its table shape; a file
// that is too big or not a valid table is refused before any write, and the
// renderer only ever gets a pooled LUT parsed, by media id (ADR 0175).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createActor } from '../state/actor'
import { blankProject } from '../state/model'
import { seededGen } from '../state/ids'
import { createMediaImporter, type MediaImportDeps } from '../state/mediaImport'
import { readLutPath, readPooledLut } from './lutFile'
import { CUBE_MAX_BYTES, writeCube } from '../../shared/look/cube'

const dir = mkdtempSync(join(tmpdir(), 'lut-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const file = (name: string, text: string) => { const p = join(dir, name); writeFileSync(p, text); return p }

function harness(over: Partial<MediaImportDeps> = {}) {
  const probed: string[] = []
  const idGen = seededGen()
  const actor = createActor({ initial: blankProject(idGen, 'luts'), idGen, clock: () => '<TS>' })
  const deps: MediaImportDeps = {
    statPath: () => ({ kind: 'file', readable: true }),
    compute: {
      // The native probe: a .cube is never handed to ffprobe; its kind is Lut.
      probeMedia: async (p: string) => {
        probed.push(p)
        return JSON.stringify({ id: '00000000-0000-4000-8000-0000000000c1', label: 'warm.cube', path_abs: p, path_rel: null, kind: 'Lut',
          metadata: { duration_us: null, video: null, audio: null }, decode_route: { route: 'bypass' }, waveform_path: null, conform_path: null,
          thumbnails_dir: null, file_hash_blake3: 'pending-c1', file_size: 100, file_mtime: 1, imported_at: '<TS>' })
      },
      hashMediaSource: async () => JSON.stringify({ blake3_hex: 'c'.repeat(64), size: 100, mtime: 1 }),
    },
    enqueueDerivatives: async () => {},
    enqueueWorkspaceCopy: async () => null,
    workspaceDir: () => null,
    actor,
    ...over,
  }
  return { deps, actor, probed }
}

describe('importing a LUT', () => {
  it('pools a .cube as a Lut item with its table shape', async () => {
    const path = file('warm.cube', writeCube(3, (r, g, b) => [r, g * 0.9, b * 0.8], 'Warm'))
    const { deps, actor } = harness()
    const out = await createMediaImporter(deps).ensureImported(path)
    const item = actor.snapshot().media_pool[out.mediaId]!
    expect(item.kind).toBe('Lut')
    expect(item.metadata.lut).toEqual({ dims: 3, size: 3, title: 'Warm' })
  })

  it('refuses a file that is not a valid table, saying which line, and writes nothing', async () => {
    const path = file('bad.cube', 'LUT_3D_SIZE 2\n0 0 0\n')
    const { deps, actor, probed } = harness()
    await expect(createMediaImporter(deps).ensureImported(path)).rejects.toThrow(/not a usable \.cube LUT \(1 table rows, 8 declared\)\. Nothing was imported/)
    expect(probed).toEqual([])
    expect(actor.snapshot().media_pool).toEqual({})
  })
})

describe('readLutPath', () => {
  it('refuses a file over the cap without parsing it', async () => {
    const path = file('huge.cube', '#'.repeat(CUBE_MAX_BYTES + 1))
    const r = await readLutPath(path)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.message).toMatch(/limited to 8 MB/)
  })

  it('refuses a directory as not a regular file', async () => {
    const r = await readLutPath(dir)
    expect(r).toEqual({ ok: false, message: 'the path is not a regular file' })
  })
})

describe('readPooledLut', () => {
  it('serves only a Lut item, by id, from the pool path', async () => {
    const path = file('pooled.cube', writeCube(2, (r, g, b) => [r, g, b]))
    const { deps, actor } = harness()
    const out = await createMediaImporter(deps).ensureImported(path)
    const project = actor.snapshot()
    const lut = await readPooledLut(project, out.mediaId)
    expect(lut).toMatchObject({ dims: 3, size: 2 })
    expect(await readPooledLut(project, '00000000-0000-4000-8000-0000000000ff')).toBeNull()
    expect(await readPooledLut(project, '__proto__')).toBeNull()
    const asFont = structuredClone(project)
    asFont.media_pool[out.mediaId]!.kind = 'Font'
    expect(await readPooledLut(asFont, out.mediaId)).toBeNull()
    // A file changed outside LMCut no longer holds the item: not served.
    expect(await readPooledLut(project, out.mediaId, async () => 'changed')).toBeNull()
    expect(await readPooledLut(project, out.mediaId, async () => 'present')).toMatchObject({ dims: 3 })
    rmSync(path)
    expect(await readPooledLut(project, out.mediaId)).toBeNull()
  })
})
