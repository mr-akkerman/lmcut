// The Screening loop end to end (ADR 0165, ADR 0166): the user writes a brief
// with N, an agent over the app's own MCP server reads it, takes it in a work
// session serving it, edits, answers done with a reply and ends the session;
// the card shows the reply and offers the review of that one brief. Approve
// leaves nothing to review; Revert, after its confirmation, takes the edit
// out as one undo step. With two briefs worked by two sessions, the older
// brief's Revert goes through history and is refused because the later
// session's work would go with it, offering to ask the agent instead, while
// the latest brief reverts alone; Approve all on either card settles both.
// A brief the user closes after the agent is done keeps its review buttons.
import { expect, test, type Page } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import { invokeCmd, launchApp, newProject, rootSummary, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const RED = { r: 200, g: 40, b: 40, a: 255 }
const AGENT = 'Brief flow test agent'
/** The user's clip ends here; the agent's clips start at it. */
const USER_CLIP_END = 2_000_000

interface Root { root_id: string; tracks: Array<{ id: string; role?: string | null; layers: Array<{ id: string }> }> }
interface WireBrief { brief_id: string; text: string; status: string; revision: number; reply: { text: string; by: { session_id: string | null; client: string } } | null }
interface BriefChanges { brief_id: string; sessions: string[]; changes: Array<{ id: string }> }
interface ReviewView { version: { session: number; revision: number; baseline_revision: number }; has_baseline: boolean; unreviewed: Array<{ id: string }> }

const layerIds = async (page: Page) =>
  (await rootSummary<Root>(page)).tracks.flatMap((t) => t.layers.map((l) => l.id))
const reviewView = (page: Page) => invokeCmd<ReviewView>(page, 'review_view', {})
const unreviewedIds = async (page: Page) => (await reviewView(page)).unreviewed.map((c) => c.id)

async function connectAgent(page: Page): Promise<Client> {
  const info = await page.evaluate(() => (window as any).api.mcp.getInfo()) as { url: string; bearer_token: string }
  const client = new Client({ name: AGENT, version: '1.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.bearer_token}` } } }))
  return client
}

/** A tool call that must succeed; answers its JSON. */
async function call<T = any>(client: Client, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = await client.callTool({ name, arguments: args })
  const text = (r.content as Array<{ type: string; text?: string }>)[0]?.text ?? ''
  expect(r.isError, `${name} refused: ${text}`).not.toBe(true)
  return JSON.parse(text) as T
}

async function read<T = any>(client: Client, uri: string): Promise<T> {
  const r = await client.readResource({ uri })
  return JSON.parse((r.contents[0] as { text: string }).text) as T
}

/** The user's brief from Directing: N focuses the inline bar on the frame
 *  under the playhead, text, Place. */
async function writeBrief(page: Page, text: string) {
  await page.keyboard.press('n')
  const bar = page.getByTestId('screening-brief-bar')
  const input = bar.getByTestId('screening-brief-input')
  await expect(input).toBeFocused()
  await input.fill(text)
  await bar.getByTestId('screening-brief-submit').click()
  await expect(input).toHaveValue('')
  await expect(input).not.toBeFocused()
}

/** The agent's whole turn on one brief, as the server instructions tell it:
 *  read it from `project://briefs`, begin a session serving it, take it, add
 *  one clip on `trackId`, answer done with `reply`, end the session. Answers
 *  the added layer's id from `add_layers`' committed record, and the session
 *  `begin_agent_session` answered, which signs the reply. */
async function workBrief(client: Client, text: string, trackId: string, span: [number, number], reply: string) {
  const briefs = await read<WireBrief[]>(client, 'project://briefs')
  const brief = briefs.find((b) => b.text === text)
  expect(brief, `the agent sees "${text}"`).toBeDefined()
  expect(brief!.status).toBe('open')
  const session = await call<{ id: string }>(client, 'begin_agent_session', { reason: `Brief: ${text}`, brief: brief!.brief_id })
  const taken = await call<WireBrief>(client, 'update_brief', { brief_id: brief!.brief_id, revision: brief!.revision, status: 'taken' })
  expect(taken.status).toBe('taken')
  const added = await call<{ layers: Array<{ layer_id: string }> }>(client, 'add_layers', { layers: [{ track_id: trackId, t_start_us: span[0], t_end_us: span[1], content: { kind: 'color', color: { r: 40, g: 40, b: 200, a: 255 } } }] })
  expect(added.layers).toHaveLength(1)
  const layerId = added.layers[0]!.layer_id
  const tracks = await read<Array<{ layers?: Array<{ layer_id: string }> }>>(client, 'project://tracks')
  expect(tracks.flatMap((t) => (t.layers ?? []).map((l) => l.layer_id))).toContain(layerId)
  const done = await call<WireBrief>(client, 'update_brief', { brief_id: brief!.brief_id, revision: brief!.revision, status: 'done', reply })
  expect(done.status).toBe('done')
  expect(done.reply?.text).toBe(reply)
  expect(done.reply?.by.session_id).toBe(session.id)
  await call(client, 'end_agent_session')
  return { briefId: brief!.brief_id, layerId, sessionId: session.id }
}

async function openScreening(page: Page) {
  await page.getByRole('button', { name: 'Directing', exact: true }).click()
  await page.getByRole('tab', { name: 'Briefs' }).click()
}

const briefsList = (page: Page) => page.getByRole('list', { name: 'Briefs and agent questions' })
const card = (page: Page, n: number) => {
  const head = new RegExp(`^Brief ${n}, `)
  return briefsList(page).getByRole('listitem').filter({ has: page.getByRole('button', { name: head }) })
}

/** A project with the user's clip under the playhead, open in Screening on
 *  its Briefs tab. The agent's clips go after it on the same track. */
async function setup(page: Page, name: string) {
  await newProject(page, { parentFolder: tmpDir(`lmcut-${name}-`), name, canvas: CANVAS })
  const aRoll = (await rootSummary<Root>(page)).tracks.find((t) => t.role === 'a-roll')!
  expect(aRoll.layers).toEqual([])
  await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: USER_CLIP_END, color: RED })
  const userLayers = (await rootSummary<Root>(page)).tracks.find((t) => t.id === aRoll.id)!.layers
  expect(userLayers).toHaveLength(1)
  await openScreening(page)
  return { trackId: aRoll.id, userLayerId: userLayers[0]!.id }
}

/** Two briefs, each worked by its own session, both pending review. */
async function workTwoBriefs(page: Page, client: Client, trackId: string) {
  const first = await workBrief(client, 'Add a blue card at the start', trackId, [USER_CLIP_END, USER_CLIP_END + 1_000_000], 'First card added.')
  const second = await workBrief(client, 'Add a blue card after it', trackId, [USER_CLIP_END + 1_000_000, USER_CLIP_END + 2_000_000], 'Second card added.')
  expect(second.sessionId).not.toBe(first.sessionId)
  // Each brief's work is pending beside the other's: the review is mixed,
  // and the approve button says it approves all.
  for (const n of [1, 2]) {
    const review = card(page, n).locator('.brief-card-review')
    await expect(review).toHaveAttribute('data-review-scope', 'mixed')
    await expect(review.getByRole('button', { name: 'Approve all', exact: true })).toBeVisible()
  }
  return { first, second }
}

/** The agent's work reaches the card: status, reply signed by the agent, and
 *  the one-brief review (scope own: Approve and Revert are Approve all and
 *  Revert all). The brief's changes are the added clip, touched by the
 *  session that served it. */
async function expectDoneCard(page: Page, client: Client, work: { briefId: string; layerId: string; sessionId: string }, reply: string) {
  const c = card(page, 1)
  await expect(c).toHaveAttribute('data-status', 'done')
  await expect(c).toContainText('Check it')
  await expect(c).toContainText(`Agent reply · ${AGENT}`)
  await expect(c).toContainText(reply)
  const review = c.locator('.brief-card-review')
  await expect(review).toHaveAttribute('data-review-scope', 'own')
  await expect(review.getByRole('button', { name: 'Approve', exact: true })).toBeVisible()
  await expect(review.getByRole('button', { name: 'Revert', exact: true })).toBeEnabled()
  const changes = await read<BriefChanges>(client, `project://briefs/${work.briefId}/changes`)
  expect(changes.sessions).toContain(work.sessionId)
  // Change ids are entity keys (`Layer:<id>`).
  expect(changes.changes.map((ch) => ch.id)).toEqual([`Layer:${work.layerId}`])
}

test('a brief written in Screening is worked by the agent and approved from its card', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launchApp()
  let client: Client | null = null
  try {
    const { trackId } = await setup(page, 'brief-flow-approve')
    await expect(page.getByText('No briefs yet')).toBeVisible()
    await writeBrief(page, 'Add a blue card here')
    await expect(card(page, 1)).toContainText('Waiting for agent')
    // The user's own clip is no review's business: until an agent works
    // there is no baseline to review against.
    expect((await reviewView(page)).has_baseline).toBe(false)

    client = await connectAgent(page)
    const reply = 'Added a blue card after your clip.'
    const work = await workBrief(client, 'Add a blue card here', trackId, [USER_CLIP_END, USER_CLIP_END + 1_000_000], reply)
    expect(await layerIds(page)).toContain(work.layerId)
    await expectDoneCard(page, client, work, reply)

    await card(page, 1).getByRole('button', { name: 'Approve', exact: true }).click()
    // Nothing of the brief is left to review: the buttons go, and neither the
    // review nor the brief's changes list anything.
    await expect(card(page, 1).locator('.brief-card-review')).toHaveCount(0)
    await expect(card(page, 1).getByRole('alert')).toHaveCount(0)
    const view = await invokeCmd<{ unreviewed: unknown[] }>(page, 'review_view', {})
    expect(view.unreviewed).toEqual([])
    expect((await read<BriefChanges>(client, `project://briefs/${work.briefId}/changes`)).changes).toEqual([])
    // Approval keeps the edit and the agent's answer.
    expect(await layerIds(page)).toContain(work.layerId)
    await expect(card(page, 1)).toContainText(reply)
    const briefs = await read<WireBrief[]>(client, 'project://briefs')
    expect(briefs.map((b) => [b.text, b.status])).toEqual([['Add a blue card here', 'done']])
  } finally {
    await client?.close().catch(() => {})
    await app.close()
  }
})

test('Revert on the card takes the agent\'s edit out after a confirmation, and one undo brings it back', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launchApp()
  let client: Client | null = null
  try {
    const { trackId, userLayerId } = await setup(page, 'brief-flow-revert')
    await writeBrief(page, 'Add a blue card here')
    client = await connectAgent(page)
    const reply = 'Added a blue card after your clip.'
    const work = await workBrief(client, 'Add a blue card here', trackId, [USER_CLIP_END, USER_CLIP_END + 1_000_000], reply)
    await expectDoneCard(page, client, work, reply)

    // Revert asks first; Cancel keeps the edit: the review view, which any
    // commit moves, is the one read before the click.
    const held = (await reviewView(page)).version
    await card(page, 1).getByRole('button', { name: 'Revert', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Revert brief 1?' })
    await expect(dialog).toContainText('The project goes back to the review baseline')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    expect((await reviewView(page)).version).toEqual(held)
    expect(await layerIds(page)).toContain(work.layerId)
    await expect(card(page, 1).locator('.brief-card-review')).toHaveAttribute('data-review-scope', 'own')

    await card(page, 1).getByRole('button', { name: 'Revert', exact: true }).click()
    await dialog.getByRole('button', { name: 'Revert', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect.poll(() => layerIds(page)).not.toContain(work.layerId)
    // The project the agent reads lost it too, and nothing is left to review.
    const tracks = await read<Array<{ layers?: Array<{ layer_id: string }> }>>(client, 'project://tracks')
    expect(tracks.flatMap((t) => (t.layers ?? []).map((l) => l.layer_id))).not.toContain(work.layerId)
    await expect(card(page, 1).locator('.brief-card-review')).toHaveCount(0)
    expect((await reviewView(page)).unreviewed).toEqual([])
    // Back to the baseline, not to before the user's own clip.
    expect(await layerIds(page)).toContain(userLayerId)
    // The revert settles the work, not the brief: its reply stays.
    await expect(card(page, 1)).toContainText(reply)

    // The user's undo key in Screening brings the edit back, and with it the
    // review of the brief.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => layerIds(page)).toContain(work.layerId)
    expect(await layerIds(page)).toContain(userLayerId)
    expect(await unreviewedIds(page)).toEqual([`Layer:${work.layerId}`])
    await expect(card(page, 1).locator('.brief-card-review')).toHaveAttribute('data-review-scope', 'own')
  } finally {
    await client?.close().catch(() => {})
    await app.close()
  }
})

test('with two briefs worked by two sessions, the older one is refused through history and offers asking the agent', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launchApp()
  let client: Client | null = null
  try {
    const { trackId } = await setup(page, 'brief-flow-mixed')
    await writeBrief(page, 'Add a blue card at the start')
    await writeBrief(page, 'Add a blue card after it')
    await expect(briefsList(page).getByRole('listitem')).toHaveCount(2)

    client = await connectAgent(page)
    const { first, second } = await workTwoBriefs(page, client, trackId)

    // The older brief: the later session's work would go with it.
    await card(page, 1).getByRole('button', { name: 'Revert', exact: true }).click()
    const refusal = card(page, 1).locator('.brief-card-review-note')
    await expect(refusal).toContainText('Another agent session edited after this brief')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await layerIds(page)).toEqual(expect.arrayContaining([first.layerId, second.layerId]))

    // Asking the agent instead writes a brief whose `reverts` names the older one.
    await refusal.getByRole('button', { name: 'Ask the agent to revert' }).click()
    await card(page, 1).getByRole('button', { name: 'Send to agent' }).click()
    await expect(briefsList(page).getByRole('listitem')).toHaveCount(3)
    await expect(card(page, 3)).toContainText('Waiting for agent')
    const briefs = await invokeCmd<Array<{ id: string; reverts: string | null }>>(page, 'briefs_list')
    expect(briefs.map((b) => b.reverts)).toEqual([null, null, first.briefId])

    // The latest brief reverts through history alone.
    await card(page, 2).getByRole('button', { name: 'Revert', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Revert brief 2?' })
    await expect(dialog).toContainText("The project goes back to just before this brief's work.")
    await dialog.getByRole('button', { name: 'Revert', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect.poll(() => layerIds(page)).not.toContain(second.layerId)
    expect(await layerIds(page)).toContain(first.layerId)
  } finally {
    await client?.close().catch(() => {})
    await app.close()
  }
})

test('with two briefs worked by two sessions, Approve all on the older card settles both and keeps both edits', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launchApp()
  let client: Client | null = null
  try {
    const { trackId, userLayerId } = await setup(page, 'brief-flow-approve-all')
    await writeBrief(page, 'Add a blue card at the start')
    await writeBrief(page, 'Add a blue card after it')
    client = await connectAgent(page)
    const { first, second } = await workTwoBriefs(page, client, trackId)
    expect(await unreviewedIds(page)).toEqual(expect.arrayContaining([`Layer:${first.layerId}`, `Layer:${second.layerId}`]))

    await card(page, 1).getByRole('button', { name: 'Approve all', exact: true }).click()
    for (const n of [1, 2]) await expect(card(page, n).locator('.brief-card-review')).toHaveCount(0)
    expect((await reviewView(page)).unreviewed).toEqual([])
    expect(await layerIds(page)).toEqual(expect.arrayContaining([userLayerId, first.layerId, second.layerId]))
  } finally {
    await client?.close().catch(() => {})
    await app.close()
  }
})

test('a brief the user closes after the agent is done keeps its review, and Revert takes the edit out', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launchApp()
  let client: Client | null = null
  try {
    const { trackId, userLayerId } = await setup(page, 'brief-flow-closed')
    await writeBrief(page, 'Add a blue card here')
    client = await connectAgent(page)
    const reply = 'Added a blue card after your clip.'
    const work = await workBrief(client, 'Add a blue card here', trackId, [USER_CLIP_END, USER_CLIP_END + 1_000_000], reply)
    await expectDoneCard(page, client, work, reply)

    // Closing withdraws the brief; the agent's edit still awaits review, so
    // the card keeps Approve and Revert, and one Ask the agent to revert.
    await card(page, 1).getByRole('button', { name: 'Close', exact: true }).click()
    await expect(card(page, 1)).toHaveAttribute('data-status', 'closed')
    const review = card(page, 1).locator('.brief-card-review')
    await expect(review).toHaveAttribute('data-review-scope', 'own')
    await expect(review.getByRole('button', { name: 'Approve', exact: true })).toBeVisible()
    await expect(card(page, 1).getByRole('button', { name: 'Ask the agent to revert' })).toHaveCount(1)

    await review.getByRole('button', { name: 'Revert', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Revert brief 1?' })
    await dialog.getByRole('button', { name: 'Revert', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect.poll(() => layerIds(page)).not.toContain(work.layerId)
    expect(await layerIds(page)).toContain(userLayerId)
    await expect(card(page, 1).locator('.brief-card-review')).toHaveCount(0)
    expect((await reviewView(page)).unreviewed).toEqual([])
    await expect(card(page, 1)).toHaveAttribute('data-status', 'closed')
  } finally {
    await client?.close().catch(() => {})
    await app.close()
  }
})
