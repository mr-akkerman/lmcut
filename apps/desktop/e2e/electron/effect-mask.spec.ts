// An effect mask end to end (ADR 0176): the effect applies inside the mask
// and not outside it, a keyframed mask moves over time, invert flips it, the
// preview and the export path agree, and the inspector's mask row shows its
// handles on the canvas, where a drag moves the mask in one history entry.
import { test, expect } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { invokeCmd, launchApp, openInspectorTab, tmpDir, waitForHook } from './helpers/driver'

type Rgb = [number, number, number]

test('an effect mask limits the effect to its box, keyframes move it, and canvas handles drag it', async () => {
  test.skip(process.env.LMCUT_E2E_NO_EXPORT === '1', 'draws through the export pipeline, which needs a real GPU not on headless CI; verified locally')
  test.setTimeout(240_000)
  const { app, page } = await launchApp()
  let client: Client | undefined
  try {
    const info = await page.evaluate(() => window.api.mcp.getInfo())
    client = new Client({ name: 'mask-e2e', version: '1' }, { capabilities: {} })
    await client.connect(new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.bearer_token}` } } }))
    const raw = (name: string, args: Record<string, unknown> = {}) => client!.callTool({ name, arguments: args })
    const json = (r: { content: unknown }) => JSON.parse((r.content as Array<{ type: string; text?: string }>).at(-1)!.text!) as any
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await raw(name, args)
      expect(r.isError, JSON.stringify(r).slice(0, 2000)).toBeFalsy()
      return (r.structuredContent ?? json(r)) as Record<string, any>
    }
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
    const POINTS: Array<[number, number]> = [[0.1, 0.5], [0.5, 0.5], [0.9, 0.5]]
    const exported = async (tUs: number): Promise<Rgb[]> => {
      const r = await raw('render_frames', { t_us: [tUs], sheet: false, width: 320 })
      expect(r.isError, JSON.stringify(r).slice(0, 2000)).toBeFalsy()
      const jpeg = (r.content as Array<{ type: string; data?: string }>).find((c) => c.type === 'image')!.data!
      return sample(jpeg, 'image/jpeg', POINTS)
    }
    const previewed = async (tUs: number): Promise<Rgb[] | null> => {
      const png = await page.evaluate(async (t) => {
        const w = window as any
        if (typeof w.__lmcutTest?.capturePreviewFramePng !== 'function') return ''
        w.__lmcutTest.lmcutSeekUs(t)
        return (await w.__lmcutTest.capturePreviewFramePng()) as string
      }, tUs).catch(() => '')
      if (png.length < 1000) return null
      return sample(png.replace(/^data:image\/png;base64,/, ''), 'image/png', POINTS)
    }
    const grey = ([r, g, b]: Rgb) => Math.max(r, g, b) - Math.min(r, g, b) < 14
    const red = ([r, g]: Rgb) => r > g + 80
    // Which of the three points (left, middle, right) the effect turned grey.
    const pattern = (px: Rgb[]) => px.map((p) => (grey(p) ? 'G' : red(p) ? 'R' : '?')).join('')

    await call('create_project', { parent_folder: tmpDir('lmcut-mask-'), name: 'Mask', width: 640, height: 360, fps: { num: 30, den: 1 } })
    await waitForHook(page, 'exportTimeline')
    const track = JSON.parse(((await client.readResource({ uri: 'project://tracks' })).contents[0] as { text: string }).text)[0].track_id as string
    const layer = (await call('add_layers', { layers: [{ track_id: track, t_start_us: 0, t_end_us: 1_000_000, content: { kind: 'color', color: { r: 200, g: 60, b: 40, a: 255 } } }] })).layers[0].layer_id as string

    // A rectangle over the middle half: only the middle goes grey.
    const fx = await call('add_effect', { layer_id: layer, kind: 'black_white', mask: { shape: 'rect', x: 0.25, y: 0, w: 0.5, h: 1 } })
    const effect = fx.effect_id as string
    expect(fx.mask).toMatchObject({ shape: 'rect', x: 0.25, w: 0.5 })
    expect(pattern(await exported(500_000))).toBe('RGR')
    await expect.poll(async () => { const p = await previewed(500_000); return p && pattern(p) }, { timeout: 40_000, message: 'the preview masks the effect' }).toBe('RGR')

    // Inverted: everything but the middle.
    await call('update_effect', { layer_id: layer, effect_id: effect, patch: { mask: { invert: 1 } } })
    expect(pattern(await exported(500_000))).toBe('GRG')
    await call('update_effect', { layer_id: layer, effect_id: effect, patch: { mask: { invert: 0 } } })

    // Keyframed: the box slides from the left edge to the right edge.
    await call('update_effect', { layer_id: layer, effect_id: effect, patch: { mask: { w: 0.3 } } })
    await call('set_keyframe', { layer_id: layer, param_key: `effects[${effect}].mask.x`, t_us: 0, value: 0 })
    await call('set_keyframe', { layer_id: layer, param_key: `effects[${effect}].mask.x`, t_us: 900_000, value: 0.7 })
    expect(pattern(await exported(0))).toBe('GRR')
    expect(pattern(await exported(900_000))).toBe('RRG')
    await expect.poll(async () => { const p = await previewed(900_000); return p && pattern(p) }, { timeout: 40_000, message: 'the preview follows the keyframes' }).toBe('RRG')

    // Canvas handles: select the layer, open its effect card, show the mask's
    // handles, and drag the box; the drag lands as one keyed edit.
    // A value sent through update_effect replaces the keys with one static x.
    await call('update_effect', { layer_id: layer, effect_id: effect, patch: { mask: { x: 0.1 } } })
    await page.evaluate(() => (window as any).__lmcutTest.lmcutSeekUs(500_000))
    await page.evaluate((id) => (window as any).__lmcutTest.revealLayer({ layerId: id }), layer)
    await openInspectorTab(page, 'Effects')
    await page.getByTestId('effect-mask-edit-0').click()
    const overlay = page.getByTestId('mask-overlay')
    await expect(overlay).toBeVisible()
    const outline = await overlay.locator('[data-mask-outline]').boundingBox()
    expect(outline).not.toBeNull()
    const cx = outline!.x + outline!.width / 2, cy = outline!.y + outline!.height / 2
    // The value at the playhead (500 ms), static or keyed.
    const maskAt = async (axis: 'x' | 'y'): Promise<number> => {
      const r = await call('get_param_track', { layer_id: layer, param_key: `effects[${effect}].mask.${axis}` }) as
        { track: { mode: string; value: number | Array<{ t_us: number; value: number }> } }
      const v = r.track.value
      if (typeof v === 'number') return v
      return [...v].sort((a, b) => Math.abs(a.t_us - 500_000) - Math.abs(b.t_us - 500_000))[0]!.value
    }
    const yBefore = await maskAt('y')
    // Diagonal, so the drag carries both axes of the canvas into the mask.
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    await page.mouse.move(cx + outline!.width, cy + outline!.height / 2, { steps: 6 })
    await page.mouse.up()
    await expect.poll(async () => {
      const r = await call('get_param_track', { layer_id: layer, param_key: `effects[${effect}].mask.x` })
      return JSON.stringify(r)
    }, { timeout: 20_000, message: 'the drag moved the mask' }).not.toMatch(/"value":0\.1[,}]/)
    // Right and down on the canvas is +x and +y in the mask.
    await expect.poll(() => maskAt('x'), { timeout: 20_000, message: 'the drag moved the mask right' }).toBeGreaterThan(0.1)
    await expect.poll(() => maskAt('y'), { timeout: 20_000, message: 'the drag moved the mask down' }).toBeGreaterThan(yBefore)
    // The whole drag is one history entry: one undo puts the mask back where
    // update_effect left it.
    await invokeCmd(page, 'project_undo', {})
    await expect.poll(async () => {
      const r = await call('get_param_track', { layer_id: layer, param_key: `effects[${effect}].mask.x` })
      return JSON.stringify(r)
    }, { timeout: 20_000, message: 'one undo reverts the whole drag' }).toMatch(/"value":0\.1[,}]/)
    await expect.poll(() => maskAt('y'), { timeout: 20_000, message: 'the same undo puts y back' }).toBe(yBefore)
    await page.keyboard.press('Escape')
    await expect(overlay).toHaveCount(0)
  } finally {
    await client?.close()
    await app.close()
  }
})
