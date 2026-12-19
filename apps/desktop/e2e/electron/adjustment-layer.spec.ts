// An Adjustment layer end to end (ADR 0176): its chain grades the picture
// beneath it and leaves a layer above it alone, its opacity mixes the grade
// with the untouched picture, and the preview and the export path agree.
import { test, expect } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { launchApp, tmpDir, waitForHook } from './helpers/driver'

type Rgb = [number, number, number]

test('an adjustment layer grades what lies beneath it, by its opacity, in preview and export', async () => {
  test.skip(process.env.LMCUT_E2E_NO_EXPORT === '1', 'draws through the export pipeline, which needs a real GPU not on headless CI; verified locally')
  test.setTimeout(240_000)
  const { app, page } = await launchApp()
  let client: Client | undefined
  try {
    const info = await page.evaluate(() => window.api.mcp.getInfo())
    client = new Client({ name: 'adjustment-e2e', version: '1' }, { capabilities: {} })
    await client.connect(new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.bearer_token}` } } }))
    const raw = (name: string, args: Record<string, unknown> = {}) => client!.callTool({ name, arguments: args })
    const json = (r: { content: unknown }) => JSON.parse((r.content as Array<{ type: string; text?: string }>).at(-1)!.text!) as any
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await raw(name, args)
      expect(r.isError, JSON.stringify(r).slice(0, 2000)).toBeFalsy()
      return (r.structuredContent ?? json(r)) as Record<string, any>
    }
    // Pixels at fractions of the frame from an encoded image (export path
    // JPEG or preview PNG).
    const sample = (b64: string, type: string, at: Array<[number, number]>) => page.evaluate(async ({ b64, type, at }) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type }))
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      return at.map(([fx, fy]) => {
        const d = ctx.getImageData(Math.floor(bitmap.width * fx), Math.floor(bitmap.height * fy), 1, 1).data
        return [d[0]!, d[1]!, d[2]!] as Rgb
      })
    }, { b64, type, at })
    const POINTS: Array<[number, number]> = [[0.6, 0.5], [0.1, 0.5]]
    const exported = async (): Promise<Rgb[]> => {
      const r = await raw('render_frames', { t_us: [500_000], sheet: false, width: 320 })
      expect(r.isError, JSON.stringify(r).slice(0, 2000)).toBeFalsy()
      const jpeg = (r.content as Array<{ type: string; data?: string }>).find((c) => c.type === 'image')!.data!
      return sample(jpeg, 'image/jpeg', POINTS)
    }
    const previewed = async (): Promise<Rgb[] | null> => {
      const png = await page.evaluate(async () => {
        const w = window as any
        if (typeof w.__lmcutTest?.capturePreviewFramePng !== 'function') return ''
        w.__lmcutTest.lmcutSeekUs(500_000)
        return (await w.__lmcutTest.capturePreviewFramePng()) as string
      }).catch(() => '')
      if (png.length < 1000) return null
      return sample(png.replace(/^data:image\/png;base64,/, ''), 'image/png', POINTS)
    }
    const grey = ([r, g, b]: Rgb) => Math.max(r, g, b) - Math.min(r, g, b) < 14
    const green = ([r, g]: Rgb) => g > r + 80

    await call('create_project', { parent_folder: tmpDir('lmcut-adjustment-'), name: 'Adjustment', width: 640, height: 360, fps: { num: 30, den: 1 } })
    await waitForHook(page, 'exportTimeline')
    const bottom = JSON.parse(((await client.readResource({ uri: 'project://tracks' })).contents[0] as { text: string }).text)[0].track_id as string
    const middle = (await call('add_track', {})).track_id as string
    const top = (await call('add_track', {})).track_id as string
    await call('add_layers', { layers: [{ track_id: bottom, t_start_us: 0, t_end_us: 1_000_000, content: { kind: 'color', color: { r: 200, g: 60, b: 40, a: 255 } } }] })
    const adj = (await call('add_layers', { layers: [{ track_id: middle, t_start_us: 0, t_end_us: 1_000_000, content: { kind: 'adjustment' } }] })).layers[0].layer_id as string
    const strip = (await call('add_layers', { layers: [{ track_id: top, t_start_us: 0, t_end_us: 1_000_000, content: { kind: 'color', color: { r: 40, g: 200, b: 60, a: 255 } } }] })).layers[0].layer_id as string
    await call('update_layer_params', { layer_id: strip, patch: { kind: 'Color', width: 160 } })

    // With no effect it changes nothing, and the audit says so.
    const [plain] = await exported()
    expect(plain![0]).toBeGreaterThan(150)
    expect((await call('check_composition', {})).findings.filter((f: { rule: string }) => f.rule === 'adjustment-empty')).toHaveLength(1)

    // Black & white on it: the red beneath goes grey, the strip above stays green.
    await call('add_effect', { layer_id: adj, kind: 'black_white' })
    const [graded, above] = await exported()
    expect(grey(graded!), `graded ${graded}`).toBe(true)
    expect(green(above!), `above ${above}`).toBe(true)
    await expect.poll(async () => {
      const p = await previewed()
      return p !== null && grey(p[0]!) && green(p[1]!)
    }, { timeout: 40_000, message: 'the preview grades beneath and not above' }).toBe(true)

    // Half opacity: halfway between the red and its grey, in both paths.
    await call('update_layer_params', { layer_id: adj, patch: { kind: 'Adjustment', opacity: 0.5 } })
    const [half] = await exported()
    const mid = (graded![0] + plain![0]) / 2
    expect(Math.abs(half![0] - mid), `half ${half} between ${graded} and ${plain}`).toBeLessThan(20)
    await expect.poll(async () => {
      const p = await previewed()
      return p !== null && Math.abs(p[0]![0] - mid) < 20 && green(p[1]!)
    }, { timeout: 40_000, message: 'the preview mixes by opacity' }).toBe(true)
  } finally {
    await client?.close()
    await app.close()
  }
})
