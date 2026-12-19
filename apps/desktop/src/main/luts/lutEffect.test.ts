// The `lut` effect over MCP (ADR 0175): add_effect needs `asset` naming a Lut
// item and no other kind takes one; update_effect swaps the table and cannot
// clear it; create_lut checks the text before any write, reduces the name to
// a safe file stem and imports the staged file like any other.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createActor } from '../state/actor'
import { blankProject } from '../state/model'
import { seededGen } from '../state/ids'
import { createMediaImporter, type MediaImportDeps } from '../state/mediaImport'
import { McpArgError, mcpDef } from '../state/mcp-commands'
import { CUBE_MAX_BYTES, writeCube } from '../../shared/look/cube'
import { checkCubeText, lutFileStem, stageGeneratedFile } from './createLut'
import { checkComposition } from '../lint/checkComposition'
import { mediaRecord } from '../state/mcp-results'
import { parseProjectJson, serializeProjectToJson } from '../state/persistence'
import { validate } from '../state/validate'

const dir = mkdtempSync(join(tmpdir(), 'lut-fx-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const S = 1_000_000
let seq = 0
type Actor = ReturnType<typeof createActor>
type Answer = Record<string, unknown>

function harness() {
  const idGen = seededGen()
  const actor = createActor({ initial: blankProject(idGen, 'lut-fx'), idGen, clock: () => '<TS>' })
  const deps: MediaImportDeps = {
    statPath: () => ({ kind: 'file', readable: true }),
    compute: {
      probeMedia: async (p: string) => {
        const n = (++seq).toString(16).padStart(12, '0')
        const kind = p.endsWith('.cube') ? 'Lut' : 'Image'
        return JSON.stringify({ id: `00000000-0000-4000-8000-${n}`, label: basename(p), path_abs: p, path_rel: null, kind,
          metadata: { duration_us: null, video: kind === 'Image' ? { width: 64, height: 64, fps_num: 0, fps_den: 1, codec: 'png', pix_fmt: 'rgba' } : null, audio: null },
          decode_route: { route: 'bypass' }, waveform_path: null, conform_path: null, thumbnails_dir: null,
          file_hash_blake3: `pending-${n}`, file_size: 100, file_mtime: 1, imported_at: '<TS>' })
      },
      hashMediaSource: async (p: string) => JSON.stringify({ blake3_hex: Buffer.from(readFileSync(p)).toString('hex').padEnd(64, '0').slice(0, 64), size: 100, mtime: 1 }),
    },
    enqueueDerivatives: async () => {},
    enqueueWorkspaceCopy: async () => null,
    workspaceDir: () => null,
    actor,
    stageGenerated: (name, text) => stageGeneratedFile(join(dir, 'generated'), name, text),
  }
  return { actor, importer: createMediaImporter(deps) }
}

const call = (a: Actor, tool: string, args: Record<string, unknown>) => a.mcpCall(tool, JSON.stringify(args))
function ok(r: ReturnType<Actor['mcpCall']>): Answer {
  if (!r.ok) throw new Error(`refused: ${r.error.message}`)
  return r.result.structuredContent as Answer
}
function refused(r: ReturnType<Actor['mcpCall']>): string {
  if (r.ok) throw new Error('expected a refusal')
  return `${r.error.message} ${JSON.stringify(r.error.data ?? {})}`
}
function colorLayer(a: Actor): string {
  const trackId = a.snapshot().compositions[a.snapshot().root_id]!.tracks[0]!.id
  const r = ok(call(a, 'add_layers', { layers: [{ track_id: trackId, t_start_us: 0, t_end_us: 2 * S, content: { kind: 'color', color: { r: 128, g: 128, b: 128, a: 255 } } }] }))
  return (r.layers as Array<{ layer_id: string }>)[0]!.layer_id
}
const cubeFile = (name: string, scale: number) => { const p = join(dir, name); writeFileSync(p, writeCube(3, (r, g, b) => [r * scale, g, b])); return p }
const effectsOf = (a: Actor, layer: string) => a.snapshot().compositions[a.snapshot().root_id]!.tracks.flatMap((t) => t.layers).find((l) => l.id === layer)!.effects

describe('add_effect / update_effect with a LUT asset', () => {
  it('adds a lut effect reading a Lut item, then swaps its table', async () => {
    const { actor, importer } = harness()
    const warm = (await importer.ensureImported(cubeFile('warm.cube', 0.9))).mediaId
    const cool = (await importer.ensureImported(cubeFile('cool.cube', 0.7))).mediaId
    const layer = colorLayer(actor)
    const added = ok(call(actor, 'add_effect', { layer_id: layer, kind: 'lut', asset: { media_id: warm }, params: { intensity: 60 } }))
    const id = added.effect_id as string
    expect(added.asset).toEqual({ media_id: warm })
    expect(effectsOf(actor, layer).find((e) => e.id === id)?.asset).toEqual({ media_id: warm })
    ok(call(actor, 'update_effect', { layer_id: layer, effect_id: id, patch: { asset: { media_id: cool } } }))
    expect(effectsOf(actor, layer).find((e) => e.id === id)?.asset).toEqual({ media_id: cool })
  })

  it('refuses a lut effect without an asset, an asset on another kind, a non-Lut item, an unknown item, and clearing the asset', async () => {
    const { actor, importer } = harness()
    const lut = (await importer.ensureImported(cubeFile('a.cube', 0.8))).mediaId
    const png = join(dir, 'still.png'); writeFileSync(png, 'png')
    const image = (await importer.ensureImported(png)).mediaId
    const layer = colorLayer(actor)
    expect(refused(call(actor, 'add_effect', { layer_id: layer, kind: 'lut' }))).toMatch(/asset/)
    expect(refused(call(actor, 'add_effect', { layer_id: layer, kind: 'blur', asset: { media_id: lut } }))).toMatch(/reads no file/)
    expect(refused(call(actor, 'add_effect', { layer_id: layer, kind: 'lut', asset: { media_id: image } }))).toMatch(/Lut/)
    expect(refused(call(actor, 'add_effect', { layer_id: layer, kind: 'lut', asset: { media_id: '00000000-0000-4000-8000-00000000dead' } }))).toMatch(/MediaNotFound|no media/i)
    expect(effectsOf(actor, layer)).toEqual([])
    const id = ok(call(actor, 'add_effect', { layer_id: layer, kind: 'lut', asset: { media_id: lut } })).effect_id as string
    expect(refused(call(actor, 'update_effect', { layer_id: layer, effect_id: id, patch: { asset: null } }))).toMatch(/asset/)
    expect(effectsOf(actor, layer)[0]?.asset).toEqual({ media_id: lut })
  })
})

describe('create_lut', () => {
  it('reduces a name to a safe file stem', () => {
    expect(lutFileStem('../../etc/Teal & Orange!')).toBe('etc Teal Orange')
    expect(lutFileStem('...')).toBe('lut')
    expect(lutFileStem('Тёплый закат')).toBe('Тёплый закат')
    expect(lutFileStem('x'.repeat(200))).toHaveLength(80)
    expect(lutFileStem('CON')).toBe('lut')
    expect(lutFileStem('nul.cube')).toBe('lut')
    expect(lutFileStem('Console')).toBe('Console')
    expect(lutFileStem('name.. ')).toBe('name')
    expect(Buffer.byteLength(lutFileStem('漢'.repeat(80)), 'utf8')).toBeLessThanOrEqual(150)
  })

  it('refuses bad text and oversized text before anything is staged', () => {
    const parse = mcpDef('create_lut').parseDedicated!
    expect(() => parse({ cube_text: 'LUT_3D_SIZE 2\n0 0 0\n', name: 'x' })).toThrow(McpArgError)
    expect(checkCubeText('#'.repeat(CUBE_MAX_BYTES + 1))).toMatchObject({ ok: false, message: expect.stringMatching(/over 8 MB/) })
    expect(() => parse({ cube_text: writeCube(2, (r, g, b) => [r, g, b]), name: '  ' })).toThrow(/name/)
    expect(() => parse({ cube_text: writeCube(2, (r, g, b) => [r, g, b]), name: 'ok', path: '/x' })).toThrow(McpArgError)
    expect(() => parse({ cube_text: writeCube(2, (r, g, b) => [r, g, b]), name: 'n'.repeat(513) })).toThrow(/at most 512/)
  })

  it('stages under a content-hashed folder and imports it; the same text answers the same item', async () => {
    const { actor, importer } = harness()
    const text = writeCube(3, (r, g, b) => [b, g, r], 'Swap')
    const args = mcpDef('create_lut').parseDedicated!({ cube_text: text, name: '../Swap/RB' }) as { cube_text: string; name: string }
    const first = await importer.importGenerated(`${args.name}.cube`, args.cube_text)
    const item = actor.snapshot().media_pool[first.mediaId]!
    expect(item.kind).toBe('Lut')
    expect(mediaRecord(actor.snapshot(), first.mediaId)?.lut).toEqual({ dims: 3, size: 3, title: 'Swap' })
    expect(basename(item.path_abs)).toBe('Swap RB.cube')
    expect(dirname(dirname(item.path_abs))).toBe(join(dir, 'generated'))
    expect(readFileSync(item.path_abs, 'utf8')).toBe(text)
    const again = await importer.importGenerated(`${args.name}.cube`, args.cube_text)
    expect(again.mediaId).toBe(first.mediaId)
    expect(Object.keys(actor.snapshot().media_pool)).toHaveLength(1)
  })

  it('refuses an unsafe staged file name', async () => {
    for (const bad of ['../x.cube', '', 'a:b.cube', 'CON.cube', 'x\u0001.cube']) await expect(stageGeneratedFile(dir, bad, 'LUT_3D_SIZE 2')).rejects.toThrow(/unsafe/)
  })
})

describe('the lut-unavailable audit', () => {
  it('is a hard finding while an enabled lut effect reads a file that is not there, and clears when it is', async () => {
    const { actor, importer } = harness()
    const lut = (await importer.ensureImported(cubeFile('audit.cube', 0.5))).mediaId
    const layer = colorLayer(actor)
    const id = ok(call(actor, 'add_effect', { layer_id: layer, kind: 'lut', asset: { media_id: lut } })).effect_id as string
    const rule = (present: boolean) => checkComposition(actor.snapshot(), actor.snapshot().root_id, null, undefined, { filePresent: () => present })
      .findings.filter((f) => f.rule === 'lut-unavailable')
    expect(rule(true)).toEqual([])
    expect(rule(false)).toEqual([expect.objectContaining({ severity: 'hard', message: expect.stringMatching(/audit\.cube/) })])
    ok(call(actor, 'update_effect', { layer_id: layer, effect_id: id, patch: { enabled: false } }))
    expect(rule(false)).toEqual([])
  })
})

describe('a saved project with LUT data', () => {
  it('refuses on load a malformed metadata.lut, an asset on another kind, and a lut effect on a non-Lut item', async () => {
    const { actor, importer } = harness()
    const lut = (await importer.ensureImported(cubeFile('load.cube', 0.6))).mediaId
    const png = join(dir, 'load.png'); writeFileSync(png, 'png')
    const image = (await importer.ensureImported(png)).mediaId
    const layer = colorLayer(actor)
    ok(call(actor, 'add_effect', { layer_id: layer, kind: 'lut', asset: { media_id: lut } }))
    const saved = JSON.parse(serializeProjectToJson(actor.snapshot()))
    expect(() => parseProjectJson(JSON.stringify(saved))).not.toThrow()
    const deep = structuredClone(saved); deep.media_pool[lut].metadata.lut = { dims: 3, size: 3, title: null, extra: [[[[1]]]] }
    expect(() => parseProjectJson(JSON.stringify(deep))).toThrow(/metadata\.lut has unknown field extra/)
    const wrongKind = structuredClone(saved)
    const fx = (p: typeof saved) => (Object.values(p.compositions) as Array<{ tracks: Array<{ layers: Array<{ id: string; effects: Array<{ kind: string; asset?: unknown }> }> }> }>)
      .flatMap((c) => c.tracks.flatMap((t) => t.layers)).find((l) => l.id === layer)!.effects[0]!
    fx(wrongKind).kind = 'blur'
    expect(() => validate(parseProjectJson(JSON.stringify(wrongKind)).project)).toThrow(expect.objectContaining({ err: expect.objectContaining({ detail: expect.stringMatching(/reads no file/) }) }))
    const notLut = structuredClone(saved); fx(notLut).asset = { media_id: image }
    expect(() => validate(parseProjectJson(JSON.stringify(notLut)).project)).toThrow(expect.objectContaining({ err: expect.objectContaining({ detail: expect.stringMatching(/reads a Lut item/) }) }))
  })
})
