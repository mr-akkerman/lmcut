// The Filters panel in the real app (filters plan 21.14): a built-in kind
// clicked onto the selected clip, a look dragged onto empty lane landing on
// a new Adjustment layer at the drop point, a project filter's card in the inspector named by
// the filter, and the before/after toggle.
import { test, expect } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { launchApp, tmpDir, waitForHook } from './helpers/driver'

const SOURCE = 'fn shade(color: vec4f, uv: vec2f) -> vec4f { return vec4f(color.rgb * p.amount, color.a); }'

test('the Filters panel applies by click and by drag', async () => {
  test.setTimeout(180_000)
  const { app, page } = await launchApp()
  let client: Client | undefined
  try {
    const info = await page.evaluate(() => window.api.mcp.getInfo())
    client = new Client({ name: 'filters-panel-e2e', version: '1' }, { capabilities: {} })
    await client.connect(new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.bearer_token}` } } }))
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client!.callTool({ name, arguments: args })
      expect(r.isError, JSON.stringify(r).slice(0, 2000)).toBeFalsy()
      return r.structuredContent as Record<string, any>
    }
    const layersNow = async () => {
      const tracks = JSON.parse(((await client!.readResource({ uri: 'project://tracks' })).contents[0] as { text: string }).text) as Array<{ track_id: string; layers?: Array<{ layer_id: string; kind: string; t_start_us: number }> }>
      return tracks
    }

    await call('create_project', { parent_folder: tmpDir('lmcut-filters-panel-'), name: 'Filters panel', width: 640, height: 360, fps: { num: 30, den: 1 } })
    await waitForHook(page, 'exportTimeline')
    const trackId = (await layersNow())[0]!.track_id
    const placed = await call('add_layers', { layers: [{ track_id: trackId, t_start_us: 0, t_end_us: 2_000_000, content: { kind: 'color', color: { r: 40, g: 90, b: 200, a: 255 } } }] })
    const layerId = placed.layers[0].layer_id as string
    const filter = await call('create_filter', { name: 'Dimmer', category: 'color', source_wgsl: SOURCE, params: { amount: { kind: 'number', default: 0.5, range: [0, 1] } }, meta: { summary: 'Darkens the frame.', use_for: ['tests'] } })

    // Open the panel and select the clip.
    await page.locator('[data-drawer-tab="filters"]').first().click()
    await expect(page.getByTestId('filters-panel')).toBeVisible()
    await page.locator(`[data-layer-id="${layerId}"]`).first().click()

    // A built-in kind, clicked, joins the selected clip's chain.
    await page.getByTestId('filters-row-contrast').locator('button').first().click()
    await expect.poll(async () => JSON.stringify(await layersNow())).toContain('"contrast"')

    // The project filter in its tab, and its card in the inspector by name.
    await page.getByRole('tab', { name: /^Project$/ }).click()
    await expect(page.getByText('Darkens the frame.')).toBeVisible()
    await page.getByTestId(`filters-row-${filter.filter_id}`).locator('button').first().click()
    await expect(page.getByTestId('filters-status')).toContainText('Dimmer')
    await page.getByRole('tab', { name: /^Effects$/ }).click()
    await expect(page.locator('.prop-effect-name', { hasText: 'Dimmer' })).toBeVisible()
    // Its params are fields like a built-in kind's.
    const dimmerRow = page.locator('.prop-effect-row', { has: page.locator('.prop-effect-name', { hasText: 'Dimmer' }) })
    await expect(dimmerRow.locator('[data-testid$="-amount"]')).toBeVisible()

    // A built-in look dragged onto empty lane lands on a new Adjustment layer.
    await page.getByRole('tab', { name: /^Looks$/ }).click()
    const noir = page.getByTestId('filters-row-builtin.noir').locator('button').first()
    await expect(noir).toBeVisible()
    const clip = page.locator(`[data-layer-id="${layerId}"]`).first()
    const lane = page.locator('.bg-track-lane', { has: clip }).first()
    const clipBox = (await clip.boundingBox())!
    const laneBox = (await lane.boundingBox())!
    // Right of the clip on its own lane: empty timeline.
    await noir.dragTo(lane, { force: true, targetPosition: { x: Math.round(clipBox.x - laneBox.x + clipBox.width + 60), y: Math.round(laneBox.height / 2) } })
    await expect.poll(async () => {
      const tracks = await layersNow()
      return tracks.flatMap((t) => t.layers ?? []).filter((l) => l.kind === 'Adjustment').length
    }).toBe(1)
    // On a fresh track of its own (mcp.md, apply_look), starting where it was
    // dropped: after the clip.
    const tracks = await layersNow()
    const adjustment = tracks.flatMap((t) => t.layers ?? []).find((l) => l.kind === 'Adjustment')
    expect(adjustment!.t_start_us).toBeGreaterThanOrEqual(2_000_000)
    // Its fresh lane has no role, which the A/B Roll view hides: the drop
    // reveals it and selects the layer.
    await expect(page.locator(`[data-layer-id="${adjustment!.layer_id}"]`).first()).toBeVisible()

    // Before/after toggles and returns.
    const toggle = page.getByTestId('preview-before-after')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  } finally {
    await client?.close().catch(() => {})
    await app.close()
  }
})
