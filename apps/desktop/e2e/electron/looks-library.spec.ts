// Looks and the app filter library end to end over MCP (ADR 0177): a
// built-in look applied as an Adjustment layer grades the frame; a project
// filter saved to the library comes back into a second project as that
// project's own filter (real compiler, real data folder), and a delete
// empties the library.
import { test, expect } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { launchApp, tmpDir, waitForHook } from './helpers/driver'

const RED = 'fn shade(color: vec4f, uv: vec2f) -> vec4f { return vec4f(mix(color.rgb, vec3f(1.0, 0.0, 0.0), p.amount), color.a); }'
const META = { summary: 'Floods the frame red', use_for: ['tests'], tags: ['e2e-red'] }

test('a built-in look grades through an Adjustment layer; a filter travels through the library', async () => {
  test.skip(process.env.LMCUT_E2E_NO_EXPORT === '1', 'draws through the export pipeline, which needs a real GPU not on headless CI; verified locally')
  test.setTimeout(240_000)
  const { app, page } = await launchApp()
  let client: Client | undefined
  try {
    const info = await page.evaluate(() => window.api.mcp.getInfo())
    client = new Client({ name: 'looks-e2e', version: '1' }, { capabilities: {} })
    await client.connect(new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.bearer_token}` } } }))
    const raw = (name: string, args: Record<string, unknown> = {}) => client!.callTool({ name, arguments: args })
    const json = (r: { content: unknown }) => JSON.parse((r.content as Array<{ type: string; text?: string }>).at(-1)!.text!) as any
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await raw(name, args)
      expect(r.isError, JSON.stringify(r).slice(0, 2000)).toBeFalsy()
      return (r.structuredContent ?? json(r)) as Record<string, any>
    }
    const centre = async (name: string, args: Record<string, unknown>) => {
      // Right after a project opens the window may still be loading it.
      let r = await raw(name, args)
      for (let i = 0; i < 40 && r.isError && (r.structuredContent as { error?: string } | undefined)?.error === 'RendererUnavailable'; i++) {
        await page.waitForTimeout(250)
        r = await raw(name, args)
      }
      expect(r.isError, JSON.stringify(r).slice(0, 2000)).toBeFalsy()
      const b64 = (r.content as Array<{ type: string; data?: string }>).find((c) => c.type === 'image')!.data!
      return page.evaluate(async (b64: string) => {
        const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }))
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(bitmap, 0, 0)
        const d = ctx.getImageData(bitmap.width >> 1, bitmap.height >> 1, 1, 1).data
        return [d[0]!, d[1]!, d[2]!]
      }, b64)
    }
    const colorLayer = async (color: { r: number; g: number; b: number }) => {
      const trackId = JSON.parse(((await client!.readResource({ uri: 'project://tracks' })).contents[0] as { text: string }).text)[0].track_id as string
      const placed = await call('add_layers', { layers: [{ track_id: trackId, t_start_us: 0, t_end_us: 1_000_000, content: { kind: 'color', color: { ...color, a: 255 } } }] })
      return placed.layers[0].layer_id as string
    }

    // The library is the app's: listed before any project is open.
    const before = (await call('list_library', { tags: ['e2e-red'] })).entries as unknown[]

    await call('create_project', { parent_folder: tmpDir('lmcut-looks-a-'), name: 'Looks A', width: 640, height: 360, fps: { num: 30, den: 1 } })
    await waitForHook(page, 'exportTimeline')
    await colorLayer({ r: 200, g: 60, b: 40 })

    // Noir over everything: the red frame turns grey.
    const noir = await call('apply_look', { look_id: 'builtin.noir', adjustment: { t_start_us: 0, t_end_us: 1_000_000 } })
    expect(noir.adjustment_layer_id).toBeTruthy()
    const [r, g, b] = await centre('render_frames', { t_us: [500_000], sheet: false, width: 320 })
    expect(Math.max(r!, g!, b!) - Math.min(r!, g!, b!)).toBeLessThan(12)
    expect((await call('list_looks', { query: 'noir' })).looks.map((l: { look_id: string }) => l.look_id)).toEqual(['builtin.noir'])

    // A filter saved to the library...
    const filter = await call('create_filter', { name: 'Red wash', category: 'color', source_wgsl: RED, params: { amount: { kind: 'number', default: 1, range: [0, 1] } }, meta: META })
    const saved = await call('save_to_library', { filter_id: filter.filter_id })
    expect(saved).toMatchObject({ type: 'filter', name: 'Red wash', written_by: 'library' })

    // ...comes back into another project as its own.
    await call('create_project', { parent_folder: tmpDir('lmcut-looks-b-'), name: 'Looks B', width: 640, height: 360, fps: { num: 30, den: 1 } })
    await waitForHook(page, 'exportTimeline')
    // A blue layer: only the copied filter can turn it red.
    const target = await colorLayer({ r: 40, g: 60, b: 200 })
    const used = await call('use_from_library', { entry_id: saved.entry_id })
    const copy = used.filters[0]
    expect(copy.filter_id).not.toBe(filter.filter_id)
    await call('add_effect', { layer_id: target, kind: copy.kind })
    const [rr, gg, bb] = await centre('render_frames', { t_us: [500_000], sheet: false, width: 320 })
    expect(rr).toBeGreaterThan(230)
    expect(gg).toBeLessThan(25)
    expect(bb).toBeLessThan(25)

    await call('delete_from_library', { entry_id: saved.entry_id })
    expect((await call('list_library', { tags: ['e2e-red'] })).entries).toHaveLength(before.length)
  } finally {
    await client?.close().catch(() => {})
    await app.close()
  }
})
