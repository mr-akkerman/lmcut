// "Open in Editing" from a brief card (ADR 0169 § What each mode shows): the
// Group is placed twice in the film and a brief sits inside it; after a press
// on the second instance's lane mark, the card's Open in Editing switches to
// Editing with the Group's timeline open through that instance and the
// playhead on the brief's place there. A clip brief's card selects its clip.
// The Group and its second instance come over MCP, the briefs through the
// user's IPC. A clip brief and an agent's change inside the Group go there
// through the instance the player is in.
import { expect, test } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import { invokeCmd, launchApp, newProject, rootSummary, summary, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const RED = { r: 200, g: 40, b: 40, a: 255 }
const BLUE = { r: 40, g: 40, b: 200, a: 255 }
/** On the 30 fps grid: the brief 1 s into the Group, the second instance at 4 s. */
const BRIEF_AT = 1_000_000
const SECOND_AT = 4_000_000

interface Root { root_id: string; tracks: Array<{ id: string; role?: string | null }> }
interface OpenComposition { id: string; crumbs: Array<{ layerId: string | null; compositionId: string }> }

test('Open in Editing takes a brief to its Group through the instance watched, and a clip brief to its clip', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launchApp()
  let client: Client | null = null
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-open-in-editing-'), name: 'open-in-editing', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    const inGroup = await invokeCmd<string>(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 2_000_000, color: RED })
    const onRoot = await invokeCmd<string>(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 7_000_000, durationUs: 1_000_000, color: BLUE })

    const info = await page.evaluate(() => (window as any).api.mcp.getInfo()) as { url: string; bearer_token: string }
    client = new Client({ name: 'Open in Editing test agent', version: '1.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.bearer_token}` } } }))
    const call = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
      const r = await client!.callTool({ name, arguments: args })
      expect(r.isError, `${name}: ${JSON.stringify(r.content)}`).not.toBe(true)
      return JSON.parse((r.content as Array<{ text: string }>)[0]!.text) as T
    }
    const group = await call<{ composition_id: string; layer_id: string }>('create_group', { layer_ids: [inGroup] })
    const second = (await call<{ layers: Array<{ layer_id: string }> }>('add_layers', {
      layers: [{ t_start_us: SECOND_AT, content: { kind: 'group', composition_id: group.composition_id } }],
    })).layers[0]!.layer_id
    await invokeCmd(page, 'brief_create', { text: 'Warm this shot', place: { kind: 'frame', composition_id: group.composition_id, t_us: BRIEF_AT } })
    await invokeCmd(page, 'brief_create', { text: 'Shorter', place: { kind: 'clip', composition_id: root.root_id, layer_id: onRoot } })

    const screening = page.getByRole('button', { name: 'Directing', exact: true })
    const editing = page.getByRole('button', { name: 'Editing', exact: true })
    await screening.click()
    await page.getByRole('tab', { name: 'Briefs' }).click()
    const list = page.getByRole('list', { name: 'Briefs and agent questions' })
    const card = (n: number) => list.getByRole('listitem').filter({ has: page.getByRole('button', { name: new RegExp(`^Brief ${n}, `) }) })
    const marks = page.getByRole('region', { name: 'Lanes' }).getByRole('group', { name: 'Briefs' })
      .getByRole('button', { name: /^Brief 1 at .*: Warm this shot$/ })
    await expect(marks).toHaveCount(2)
    await marks.nth(1).click()

    await card(1).getByRole('button', { name: 'Open in Editing' }).click()
    await expect(editing).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => page.evaluate(() => (window as any).__lmcutTest.getOpenComposition() as OpenComposition | null))
      .toEqual({ id: group.composition_id, crumbs: [{ layerId: second, compositionId: group.composition_id }] })
    await expect.poll(() => page.evaluate(() => (window as any).__lmcutTest.getPlayheadUs() as number)).toBe(SECOND_AT + BRIEF_AT)

    await screening.click()
    await card(2).getByRole('button', { name: 'Open in Editing' }).click()
    await expect(editing).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => page.evaluate(() => (window as any).__lmcutTest.getSelectedLayerId() as string | null)).toBe(onRoot)
    await expect.poll(() => page.evaluate(() => (window as any).__lmcutTest.getOpenComposition() as OpenComposition | null))
      .toMatchObject({ id: root.root_id })
  } finally {
    await client?.close()
    await app.close()
  }
})

test('Open in Editing takes a clip brief and a change inside a Group through the instance the player is in', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launchApp()
  let client: Client | null = null
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-open-in-editing-group-'), name: 'open-in-editing-group', canvas: CANVAS })
    await expect(page.locator('.editing-shell')).toBeVisible()
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    const inGroup = await invokeCmd<string>(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 1_000_000, color: RED })
    const tail = await invokeCmd<string>(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: BRIEF_AT, durationUs: 1_000_000, color: BLUE })

    const info = await page.evaluate(() => (window as any).api.mcp.getInfo()) as { url: string; bearer_token: string }
    client = new Client({ name: 'Open in Editing group test agent', version: '1.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.bearer_token}` } } }))
    const call = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
      const r = await client!.callTool({ name, arguments: args })
      expect(r.isError, `${name}: ${JSON.stringify(r.content)}`).not.toBe(true)
      return JSON.parse((r.content as Array<{ text: string }>)[0]!.text) as T
    }
    const group = await call<{ composition_id: string; layer_id: string }>('create_group', { layer_ids: [inGroup, tail] })
    const second = (await call<{ layers: Array<{ layer_id: string }> }>('add_layers', {
      layers: [{ t_start_us: SECOND_AT, content: { kind: 'group', composition_id: group.composition_id } }],
    })).layers[0]!.layer_id
    // The Group holds the two clips, the first over [0, 1 s), the second
    // over [1 s, 2 s).
    const groupLayers = (await summary(page)).compositions[group.composition_id]!.tracks
      .flatMap((t) => t.layers) as unknown as Array<{ id: string; t_start_us: number }>
    const [clipInGroup, tailInGroup] = [...groupLayers].sort((a, b) => a.t_start_us - b.t_start_us).map((l) => l.id)
    await invokeCmd(page, 'brief_create', { text: 'Shorter', place: { kind: 'clip', composition_id: group.composition_id, layer_id: clipInGroup } })

    // The agent's change: the second clip inside the Group trimmed.
    await call('begin_agent_session', { reason: 'Tighten the tail', lock: false })
    await call('trim_layer', { layer_id: tailInGroup, edge: 'out', t_edge_us: BRIEF_AT + 500_000 })
    const trimmed = tailInGroup!

    const screening = page.getByRole('button', { name: 'Directing', exact: true })
    const editing = page.getByRole('button', { name: 'Editing', exact: true })
    const openComposition = () => page.evaluate(() => (window as any).__lmcutTest.getOpenComposition() as OpenComposition | null)
    const selected = () => page.evaluate(() => (window as any).__lmcutTest.getSelectedLayerId() as string | null)
    const playheadUs = () => page.evaluate(() => (window as any).__lmcutTest.getPlayheadUs() as number)
    const parkIn = async (us: number) => {
      await page.evaluate((t) => (window as any).__lmcutTest.transportSeekUs(t), us)
      await expect.poll(playheadUs).toBe(us)
    }
    const throughSecond = { id: group.composition_id, crumbs: [{ layerId: second, compositionId: group.composition_id }] }

    // The clip brief, with the player in the second instance.
    await screening.click()
    await page.getByRole('tablist', { name: 'Briefs, versions and activity' }).getByRole('tab', { name: 'Briefs' }).click()
    await parkIn(SECOND_AT + 500_000)
    const card = page.getByRole('list', { name: 'Briefs and agent questions' }).getByRole('listitem')
      .filter({ has: page.getByRole('button', { name: /^Brief 1, / }) })
    await card.getByRole('button', { name: 'Open in Editing' }).click()
    await expect(editing).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(openComposition).toEqual(throughSecond)
    await expect.poll(selected).toBe(clipInGroup!)
    await expect.poll(playheadUs).toBe(SECOND_AT)

    // The change, the same way, from Activity > Changes.
    await screening.click()
    await page.getByRole('tablist', { name: 'Briefs, versions and activity' }).getByRole('tab', { name: 'Activity' }).click()
    await page.locator('.agent-panel-tabs').getByRole('tab', { name: /^Changes/ }).click()
    await parkIn(SECOND_AT + 1_200_000)
    await page.locator(`.agent-change[data-change-id="Layer:${trimmed}"]`).getByRole('button', { name: 'Open in Editing' }).click()
    await expect(editing).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(openComposition).toEqual(throughSecond)
    await expect.poll(selected).toBe(trimmed)
    await expect.poll(playheadUs).toBe(SECOND_AT + BRIEF_AT)
  } finally {
    await client?.close()
    await app.close()
  }
})
