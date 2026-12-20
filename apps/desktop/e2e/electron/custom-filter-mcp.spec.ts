// A project filter end to end over MCP (ADR 0174): a source that does not
// compile is refused with line and column and nothing written; a draft is
// tried with preview_filter; create_filter → add_effect draws it on the
// layer through the export path, and an export with it completes.
import { test, expect } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { statSync } from 'node:fs'
import path from 'node:path'
import { launchApp, tmpDir, waitForHook } from './helpers/driver'

const RED = 'fn shade(color: vec4f, uv: vec2f) -> vec4f { return vec4f(mix(color.rgb, vec3f(1.0, 0.0, 0.0), p.amount), color.a); }'
const PARAMS = { amount: { kind: 'number', default: 1, range: [0, 1] } }
const META = { summary: 'Floods the frame red', use_for: ['tests'] }

test('a custom filter is checked, previewed, created, applied and exported over MCP', async () => {
  test.skip(process.env.LMCUT_E2E_NO_EXPORT === '1', 'draws through the export pipeline, which needs a real GPU not on headless CI; verified locally')
  test.setTimeout(240_000)
  const { app, page } = await launchApp()
  let client: Client | undefined
  try {
    const info = await page.evaluate(() => window.api.mcp.getInfo())
    client = new Client({ name: 'custom-filter-e2e', version: '1' }, { capabilities: {} })
    await client.connect(new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.bearer_token}` } } }))
    const raw = (name: string, args: Record<string, unknown> = {}) => client!.callTool({ name, arguments: args })
    const json = (r: { content: unknown }) => JSON.parse((r.content as Array<{ type: string; text?: string }>).at(-1)!.text!) as any
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await raw(name, args)
      expect(r.isError, JSON.stringify(r).slice(0, 2000)).toBeFalsy()
      return (r.structuredContent ?? json(r)) as Record<string, any>
    }
    const images = (r: { content: unknown }) => (r.content as Array<{ type: string; data?: string }>).filter((c) => c.type === 'image').map((c) => c.data!)
    const centre = (b64s: string[]) => page.evaluate(async (b64s: string[]) => Promise.all(b64s.map(async (b64) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }))
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      const d = ctx.getImageData(bitmap.width >> 1, bitmap.height >> 1, 1, 1).data
      return [d[0]!, d[1]!, d[2]!]
    })), b64s)

    await call('create_project', { parent_folder: tmpDir('lmcut-custom-filter-'), name: 'Custom filter', width: 640, height: 360, fps: { num: 30, den: 1 } })
    await waitForHook(page, 'exportTimeline')
    const trackResource = await client.readResource({ uri: 'project://tracks' })
    const trackId = JSON.parse((trackResource.contents[0] as { text: string }).text)[0].track_id as string
    const placed = await call('add_layers', { layers: [{ track_id: trackId, t_start_us: 0, t_end_us: 1_000_000, content: { kind: 'color', color: { r: 40, g: 120, b: 200, a: 255 } } }] })
    const layerId = placed.layers[0].layer_id as string

    // A source that does not compile: refused with where, nothing written.
    const bad = await raw('create_filter', { name: 'Broken', source_wgsl: 'fn shade(color: vec4f, uv: vec2f) -> vec4f { return colour; }', params: {}, meta: META })
    expect(bad.isError).toBe(true)
    expect(bad.structuredContent).toMatchObject({ code: 'invalid_params', error: 'FilterCompileError' })
    expect((bad.structuredContent as any).errors[0].line).toBeGreaterThan(0)
    expect((await call('read_project', { view: 'effects' })).project_filters).toEqual([])

    // A draft tried on the layer: without | with it, nothing written.
    const tried = await raw('preview_filter', { source_wgsl: RED, params: PARAMS, layer_id: layerId, t_us: [500_000], compare: true, sheet: false, width: 320 })
    expect(tried.isError, JSON.stringify(tried).slice(0, 2000)).toBeFalsy()
    expect(json(tried).frames.map((f: { variant: string }) => f.variant)).toEqual(['before', 'after'])
    const [before, after] = await centre(images(tried))
    expect(before![2]).toBeGreaterThan(before![0]!)
    expect(after![0]).toBeGreaterThan(200)
    expect(after![2]).toBeLessThan(60)
    expect((await call('read_project', { view: 'effects' })).project_filters).toEqual([])

    // Written, applied at half strength, drawn as export draws it.
    const filter = await call('create_filter', { name: 'Red wash', category: 'color', source_wgsl: RED, params: PARAMS, meta: META })
    expect(filter).toMatchObject({ kind: `custom.${filter.filter_id}`, revision: 1, written_by: 'project' })
    const effect = await call('add_effect', { layer_id: layerId, kind: filter.kind, params: { amount: 0.5 } })
    expect(effect.params).toMatchObject({ amount: 0.5 })
    const drawn = await raw('render_frames', { t_us: [500_000], sheet: false, width: 320 })
    expect(drawn.isError, JSON.stringify(drawn).slice(0, 2000)).toBeFalsy()
    const [half] = await centre(images(drawn))
    expect(half![0]).toBeGreaterThan(110)
    expect(half![0]).toBeLessThan(200)
    expect(half![2]).toBeLessThan(150)
    // A built-in shader filter takes the same path: duotone over the half
    // red wash lands on its default ramp (purple shadows to gold highlights).
    const duo = await call('add_effect', { layer_id: layerId, kind: 'duotone' })
    const [toned] = await centre(images(await raw('render_frames', { t_us: [500_000], sheet: false, width: 320 })))
    expect(toned![0]).toBeGreaterThan(toned![2]!)
    expect(Math.abs(toned![0]! - half![0]!) + Math.abs(toned![2]! - half![2]!)).toBeGreaterThan(20)
    await call('delete_effect', { layer_id: layerId, effect_id: duo.effect_id })
    const audit = await call('check_composition', {})
    expect(audit.findings.filter((f: { rule: string }) => f.rule === 'filter-invalid')).toEqual([])

    // A revision that does not compile is refused; the stored filter stays.
    const broken = await raw('update_filter', { filter_id: filter.filter_id, source_wgsl: 'fn shade(color: vec4f) -> vec4f { return color; }' })
    expect(broken.isError).toBe(true)
    expect((await call('read_project', { view: 'effects' })).project_filters[0].revision).toBe(1)
    // In use: delete is refused naming the layer.
    const inUse = await raw('delete_filter', { filter_id: filter.filter_id })
    expect(inUse.isError).toBe(true)
    expect(JSON.stringify(inUse.structuredContent)).toContain(layerId)

    const output = path.join(tmpDir('lmcut-custom-filter-out-'), 'filtered.mp4')
    const job = await call('start_export', { request_id: 'custom-filter', output_path: output, settings: { encoder_engine: 'native', hw_accel: 'software', include_audio: false } })
    await expect.poll(async () => (await call('get_export_status', { job_id: job.job_id })).job.state, { timeout: 120_000 }).toBe('completed')
    expect(statSync((await call('get_export_status', { job_id: job.job_id })).job.output_path).size).toBeGreaterThan(100)
  } finally {
    if (client) {
      const r = await client.callTool({ name: 'get_export_status', arguments: {} }).catch(() => null)
      const job = (r?.structuredContent as { job?: { job_id?: string } | null } | undefined)?.job
      if (job?.job_id) await client.callTool({ name: 'cancel_export', arguments: { job_id: job.job_id } }).catch(() => {})
      await client.close()
    }
    await app.close()
  }
})
