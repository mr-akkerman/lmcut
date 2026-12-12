// Screening's lane strip and right column point at each other (ADR 0169):
// every open tack is on the lane in its kind's look; the pointer or the
// keyboard focus on a lane mark lights its card or row, the pointer on a card
// or row lights its mark; a double-click on a mark seeks the player to it and
// selects its brief, tack or change, one at a time; a drag from a change bar
// selects a range. The agent's tacks and edit come over MCP.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import { invokeCmd, launchApp, newProject, rootSummary, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const RED = { r: 200, g: 40, b: 40, a: 255 }
/** On the 30 fps grid: frames 9, 27, 42 and 60. */
const BRIEF_AT = 300_000
const NOTE_AT = 900_000
const QUESTION_AT = 1_400_000
const EDIT_AT = 2_000_000

interface Root { root_id: string; tracks: Array<{ id: string; role?: string | null }> }

const columnTab = (page: Page, name: string) =>
  page.getByRole('tablist', { name: 'Briefs, versions and activity' }).getByRole('tab', { name })
const panelTab = (page: Page, name: RegExp) => page.locator('.agent-panel-tabs').getByRole('tab', { name })

/** `el` is lit as the counterpart of what is hovered. */
async function expectLit(el: Locator): Promise<void> {
  await expect(el).toHaveAttribute('data-hovered', /^(true|)$/)
}

test('lane marks and column cards light each other, and a double-click seeks and selects', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launchApp()
  let client: Client | null = null
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-lane-linking-'), name: 'lane-linking', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: EDIT_AT, color: RED })
    await invokeCmd(page, 'brief_create', { text: 'Tighten the open', place: { kind: 'frame', composition_id: root.root_id, t_us: BRIEF_AT } })

    // The agent: one edit in a work session, then a note and a question.
    const info = await page.evaluate(() => (window as any).api.mcp.getInfo()) as { url: string; bearer_token: string }
    client = new Client({ name: 'Linking test agent', version: '1.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.bearer_token}` } } }))
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client!.callTool({ name, arguments: args })
      expect(r.isError, `${name}: ${JSON.stringify(r.content)}`).not.toBe(true)
      return r
    }
    await call('begin_agent_session', { reason: 'Add a tail', lock: false })
    await call('add_layers', { layers: [{ track_id: aRoll.id, t_start_us: EDIT_AT, t_end_us: EDIT_AT + 1_000_000, content: { kind: 'color', color: { r: 28, g: 76, b: 128, a: 255 } } }] })
    await call('create_tacks', {
      tacks: [
        { label: 'Colour drifts here', body: '', kind: 'note', t_us: NOTE_AT, t_end_us: NOTE_AT + 200_000 },
        { label: 'Keep the breath?', body: '', kind: 'question', t_us: QUESTION_AT, t_end_us: QUESTION_AT + 200_000 },
      ],
    })

    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    const lanes = page.getByRole('region', { name: 'Lanes' })
    const briefsRow = lanes.getByRole('group', { name: 'Briefs' })
    const briefMark = briefsRow.getByRole('button', { name: /^Brief 1 at / })
    const noteMark = briefsRow.locator('[data-testid="lane-tack"][data-kind="note"]')
    const questionMark = briefsRow.locator('[data-testid="lane-tack"][data-kind="question"]')
    const changeMark = lanes.getByTestId('lane-change')
    const playhead = lanes.getByTestId('screening-playhead')

    // Every open tack is on the lane, each kind its own mark.
    await expect(noteMark).toHaveAccessibleName(/^Agent note at .*: Colour drifts here$/)
    await expect(questionMark).toHaveAccessibleName(/^Agent question at .*: Keep the breath\?$/)
    await expect(changeMark).toHaveCount(1)

    // Briefs tab: a brief's mark and card, a question's mark and card.
    await columnTab(page, 'Briefs').click()
    const list = page.getByRole('list', { name: 'Briefs and agent questions' })
    const briefCard = list.getByRole('listitem').filter({ has: page.getByRole('button', { name: /^Brief 1, / }) })
    const questionCard = page.getByTestId('question-card')
    await briefMark.hover()
    await expectLit(briefCard)
    await briefCard.hover()
    await expectLit(briefMark)
    await questionMark.hover()
    await expectLit(questionCard)
    await expect(briefCard).not.toHaveAttribute('data-hovered', /.*/)
    await questionCard.hover()
    await expectLit(questionMark)

    // Activity › Tacks: the note's mark and row; the keyboard focus is a hover.
    await columnTab(page, 'Activity').click()
    await panelTab(page, /^Tacks/).click()
    const noteRow = page.locator('.agent-tack').filter({ hasText: 'Colour drifts here' })
    await noteMark.hover()
    await expectLit(noteRow)
    await noteRow.hover()
    await expectLit(noteMark)
    await page.mouse.move(0, 0)
    await expect(noteRow).not.toHaveAttribute('data-hovered', /.*/)
    await noteMark.focus()
    await expectLit(noteRow)

    // Activity › Changes: the edit's mark and row.
    await panelTab(page, /^Changes/).click()
    const changeRow = page.locator('.agent-change')
    await expect(changeRow).toHaveCount(1)
    await changeMark.hover()
    await expectLit(changeRow)
    await changeRow.hover()
    await expectLit(changeMark)

    // A double-click on a mark seeks the player to it and selects it.
    await changeMark.dblclick()
    await expect(playhead).toHaveAttribute('data-t-us', String(EDIT_AT))
    await expect(changeMark).toHaveAttribute('data-selected', 'true')
    await expect(changeMark).toHaveAccessibleDescription('Enter again to seek')
    await expect(changeRow).toHaveAttribute('data-selected', 'true')

    await noteMark.dblclick()
    await expect(playhead).toHaveAttribute('data-t-us', String(NOTE_AT))
    await expect(noteMark).toHaveAttribute('aria-pressed', 'true')
    await expect(panelTab(page, /^Tacks/)).toHaveAttribute('aria-selected', 'true')
    await expect(noteRow).toHaveAttribute('data-selected', 'true')

    await questionMark.dblclick()
    await expect(playhead).toHaveAttribute('data-t-us', String(QUESTION_AT))
    await expect(questionMark).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.agent-tack').filter({ hasText: 'Keep the breath?' })).toHaveAttribute('data-selected', 'true')

    await briefMark.dblclick()
    await expect(playhead).toHaveAttribute('data-t-us', String(BRIEF_AT))
    await expect(briefMark).toHaveAttribute('aria-pressed', 'true')
    await columnTab(page, 'Briefs').click()
    await expect(list.getByRole('button', { name: /^Brief 1, / })).toHaveAttribute('aria-pressed', 'true')
    // One selection at a time: the brief let the question go.
    await expect(questionMark).toHaveAttribute('aria-pressed', 'false')

    // A drag that starts on a change bar selects a range, leaving the bar's
    // selection and the playhead alone.
    const bar = (await changeMark.boundingBox())!
    await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2)
    await page.mouse.down()
    await page.mouse.move(bar.x + bar.width / 2 - 80, bar.y + bar.height / 2, { steps: 5 })
    await page.mouse.up()
    await expect(lanes.getByTestId('screening-range')).toBeVisible()
    await expect(playhead).toHaveAttribute('data-t-us', String(BRIEF_AT))
    await expect(changeMark).not.toHaveAttribute('data-selected', /.*/)

    await call('end_agent_session')
  } finally {
    await client?.close().catch(() => {})
    await app.close()
  }
})
