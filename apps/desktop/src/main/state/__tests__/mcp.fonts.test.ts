// Fonts over the MCP surface (ADR 0173): list_fonts by source, a Font item
// refused as a layer with the way to use it, and the audit naming a family
// nothing can draw.
import { describe, expect, it } from 'vitest'
import { createActor, type ActorHandle } from '../actor'
import { seededGen } from '../ids'
import { blankProject, type MediaItem, type TextParams } from '../model'
import { checkComposition } from '../../lint/checkComposition'
import { fontAvailability, fontRevision } from '../../fonts/listFonts'
import { root } from './fixtures/project'

const call = (a: ActorHandle, tool: string, args: Record<string, unknown>) => a.mcpCall(tool, JSON.stringify(args))
const body = <T,>(r: ReturnType<ActorHandle['mcpCall']>): T => { if (!r.ok) throw new Error(r.error.message); return JSON.parse(r.result.content[0].text) as T }
const FONT_ID = '00000000-0000-4000-8000-0000000000f1'

function withFont(installed: string[] | null = null) {
  const gen = seededGen()
  const p = blankProject(gen, 'fonts')
  p.media_pool[FONT_ID] = {
    id: FONT_ID, label: 'Brand.ttf', path_abs: '/w/Media/Brand.ttf', path_rel: 'Media/Brand.ttf', kind: 'Font',
    metadata: { duration_us: null, font: { family: 'Brand Sans', weight: [300, 800], italic: false } },
    decode_route: { route: 'bypass' } as MediaItem['decode_route'], conform_path: null, waveform_path: null, thumbnails_dir: null,
    file_hash_blake3: 'f'.repeat(64), file_size: 1000, file_mtime: 1, imported_at: '<TS>',
  }
  return createActor({ initial: p, idGen: gen, clock: () => '<TS>', installedFontNames: () => installed })
}

describe('list_fonts', () => {
  it('names every family by source, in lookup order, with what the project holds', () => {
    const out = body<{ default: string; core: string[]; project: unknown[]; library: Array<{ family: string; category: string; weight: number[] }>; installed: string[] | null }>(call(withFont(['Zed Grotesk', 'Example Serif']), 'list_fonts', {}))
    expect(out.core).toEqual(['Liberation Sans', 'Noto Sans SC'])
    expect(out.project).toEqual([{ family: 'Brand Sans', media_id: FONT_ID, weight: [300, 800], italic: false }])
    expect(out.library.find((f) => f.family === 'Montserrat')).toEqual({ family: 'Montserrat', category: 'sans', weight: [100, 900] })
    expect(out.installed).toEqual(['Example Serif', 'Zed Grotesk'])
  })

  it('narrows to a query, and says when the machine is not scanned', () => {
    const out = body<{ core: string[]; project: unknown[]; library: Array<{ family: string }>; installed: string[] | null }>(call(withFont(null), 'list_fonts', { query: 'brand' }))
    expect(out.project).toHaveLength(1)
    expect(out.library).toEqual([])
    expect(out.core).toEqual([])
    expect(out.installed).toBeNull()
    expect(call(withFont(), 'list_fonts', { family: 'x' }).ok).toBe(false)
  })
})

describe('a Font item on the timeline', () => {
  it('is refused as a layer, naming the family a text layer sets', () => {
    const a = withFont()
    const track = root(a.snapshot()).tracks[0]!.id
    for (const content of [{ kind: 'video', media_id: FONT_ID, src_in_us: 0 }, { kind: 'image', media_id: FONT_ID }, { kind: 'audio', media_id: FONT_ID, src_in_us: 0 }]) {
      const r = call(a, 'add_layers', { layers: [{ track_id: track, t_start_us: 0, t_end_us: 1_000_000, content }] })
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.error.message).toMatch(/is a font.*font_family "Brand Sans"/)
    }
  })
})

describe('the font-unavailable audit', () => {
  it('names a family nothing draws once, and passes core, project, library and installed fonts', () => {
    const a = withFont()
    const track = root(a.snapshot()).tracks[1]!.id
    const families = ['Nowhere Grotesk', 'Nowhere Grotesk', 'Brand Sans', 'Montserrat', 'Example Installed', '"Missing", Liberation Sans']
    const added = body<{ layers: Array<{ layer_id: string }> }>(call(a, 'add_layers', { layers: families.map((_, i) => ({ track_id: track, t_start_us: i * 1_000_000, t_end_us: (i + 1) * 1_000_000, content: { kind: 'text', content: `t${i}` } })) }))
    added.layers.forEach((l, i) => body(call(a, 'update_layer_params', { layer_id: l.layer_id, patch: { kind: 'Text', font_family: families[i] } })))
    const p = a.snapshot()
    const findings = checkComposition(p, p.root_id, null, undefined, { fontAvailable: fontAvailability(p, new Set(['example installed'])) }).findings.filter((f) => f.rule === 'font-unavailable')
    expect(findings).toHaveLength(1)
    expect(findings[0]!.layers).toEqual([added.layers[0]!.layer_id, added.layers[1]!.layer_id])
    expect(findings[0]!.message).toMatch(/"Nowhere Grotesk"/)
    // Without a scan of the machine, an installed font cannot be ruled out.
    const unknown = checkComposition(p, p.root_id, null, undefined, { fontAvailable: fontAvailability(p, null) }).findings
    expect(unknown.some((f) => f.rule === 'font-unavailable')).toBe(false)
    expect((root(p).tracks[1]!.layers[0]!.params as TextParams).font.family).toBe('Nowhere Grotesk')
    // A project font whose file is gone draws nothing: named, and the audit's revision moves.
    const gone = checkComposition(p, p.root_id, null, undefined, { fontAvailable: fontAvailability(p, new Set(['example installed']), () => false) }).findings
    expect(gone.filter((f) => f.rule === 'font-unavailable').map((f) => f.message.match(/"([^"]+)"/)?.[1])).toEqual(['Nowhere Grotesk', 'Brand Sans'])
    // Whatever else the chain names: the export of a chain naming it fails.
    expect(fontAvailability(p, new Set(), () => false)('Brand Sans, Liberation Sans')).toBe(false)
    expect(fontAvailability(p, new Set(), () => true)('Brand Sans, Liberation Sans')).toBe(true)
    expect(fontRevision(p, new Set(), () => false)).not.toBe(fontRevision(p, new Set(), () => true))
    expect(fontRevision(p, null, () => true)).not.toBe(fontRevision(p, new Set(), () => true))
  })

  it('passes a chain ending in a CSS generic family: the engine always maps it to a face', () => {
    const p = withFont().snapshot()
    const available = fontAvailability(p, new Set())
    expect(available('Nowhere Grotesk, sans-serif')).toBe(true)
    expect(available('"Nowhere Grotesk", Monospace')).toBe(true)
    // Quoted, it is a face of that literal name, not the generic family.
    expect(available('Nowhere Grotesk, "monospace"')).toBe(false)
    expect(available('Nowhere Grotesk')).toBe(false)
  })
})
