// @vitest-environment jsdom
// MCP status & agent connection migration (ADR 0169, ADR 0170):
// - Directing's column (`ScreeningMode` with `showAgentConnectionChrome={false}`)
//   omits the "No agent connected" banner on Briefs/Versions and omits the MCP
//   status row, connection details, undo-lock bar and inline connect dialog
//   from the Activity tab without polling `agent_connections`.
// - Settings → Agent (`AgentSection`) surfaces live MCP service status, URL,
//   connected clients, active work session (End work session) and undo lock
//   (Unlock undo) in both locales without breaking existing section contracts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import i18n from '../i18n'
import type {
  AgentActivity,
  AgentActivitySnapshot,
  AgentConnectionSnapshot,
  AgentWorkSession,
} from '../../shared/agent-activity'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  getMcpInfo: vi.fn(),
  resetMcpToken: vi.fn(),
  reinstallSkills: vi.fn(),
}))

vi.mock('@/bridge/ipc', () => ({ invoke: mocks.invoke }))
vi.mock('@/bridge/shell', () => ({ reveal: vi.fn(async () => {}) }))
vi.mock('../preview/PreviewSurface', async () => {
  const { forwardRef } = await import('react')
  return {
    PreviewSurface: forwardRef(function Stub() {
      return <canvas data-testid="player" />
    }),
  }
})
vi.mock('./BriefColumn', () => ({ BriefColumn: () => <div data-testid="brief-column" /> }))
vi.mock('./VersionsColumn', () => ({ VersionsColumn: () => <div data-testid="versions-column" /> }))
vi.mock('./ScreeningLanes', () => ({ ScreeningLanes: () => null }))
vi.mock('../ipc', async (importActual) => ({
  ...(await importActual<typeof import('../ipc')>()),
  getMcpInfo: mocks.getMcpInfo,
  resetMcpToken: mocks.resetMcpToken,
  reinstallSkills: mocks.reinstallSkills,
  shellGet: vi.fn(),
  shellSet: vi.fn(async (d: unknown) => d),
}))

import { useAgentActivity } from '../agent/activityStore'
import { resetReviewForTests } from '../agent/reviewStore'
import { AgentSection } from '../settings/AgentSection'
import { ScreeningMode } from './ScreeningMode'
import { resetShellForTests, setScreeningTab } from './shellStore'

const READY_EMPTY: AgentConnectionSnapshot = {
  available: true,
  url: 'http://127.0.0.1:4711/mcp',
  connections: [],
}

const READY_CLIENT: AgentConnectionSnapshot = {
  available: true,
  url: 'http://127.0.0.1:4711/mcp',
  connections: [
    {
      id: 'conn-1',
      client: 'Agent Alpha',
      version: '3.0',
      connected_at: '2026-09-10T09:00:00Z',
      last_activity_at: '2026-09-10T09:10:00Z',
    },
  ],
}

const MCP_INFO = {
  url: 'http://127.0.0.1:4711/mcp',
  bearer_token: 'tok-test',
  exe_path: '/home/u/LMCut',
  appimage: null,
  user_data: '/home/u/.config/lmcut',
  shim_path: '/home/u/.config/lmcut/cli/lmcut-mcp.cjs',
  skills: { state: 'current' as const, dir: '/home/u/.config/lmcut/skills' },
}

const SESSION: AgentWorkSession = {
  id: 'work-1',
  connection_id: 'conn-1',
  client: 'Agent Alpha',
  reason: 'Polish sound bed',
  started_at: '2026-09-10T09:05:00Z',
  ended_at: null,
  end_reason: null,
  checkpoint_id: 'cp-1',
}

function makeCheckpointActivity(): AgentActivity {
  return {
    id: 'act-cp',
    session_id: SESSION.id,
    connection_id: 'conn-1',
    client: 'Agent Alpha',
    tool: 'create_checkpoint',
    kind: 'checkpoint',
    started_at: '2026-09-10T09:05:00Z',
    ended_at: '2026-09-10T09:05:00Z',
    state: 'done',
    duration_ms: 50,
    message: 'Before audio polish',
    affected: [],
    entity_labels: [],
    history_ids: [],
    effect: null,
    args: {},
    error: null,
    checkpoint_id: 'cp-1',
  }
}

function seedActivity(patch: Partial<AgentActivitySnapshot> = {}): void {
  const prev = useAgentActivity.getState().snapshot
  useAgentActivity.getState().receive({
    workspace_id: 'project',
    revision: (prev?.revision ?? 0) + 1,
    session: null,
    sessions: [],
    activities: [],
    evicted: 0,
    lock_reason: null,
    checkpoints: [],
    tacks: [],
    ...patch,
  })
}

const settle = () =>
  act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })

beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  resetShellForTests()
  setScreeningTab('briefs')
  mocks.invoke.mockReset().mockResolvedValue(READY_EMPTY)
  mocks.getMcpInfo.mockReset().mockResolvedValue(MCP_INFO)
  mocks.resetMcpToken.mockReset()
  mocks.reinstallSkills.mockReset()
  useAgentActivity.setState({
    snapshot: null,
    ready: false,
    expanded: {},
    filter: 'all',
    anchor: null,
    following: true,
    tab: 'activity',
  })
})

afterEach(() => {
  cleanup()
  resetReviewForTests()
  resetShellForTests()
})

describe('Directing column without embedded MCP status chrome', () => {
  it('omits connect banner, MCP status row, connection details and lock bar across Briefs, Versions and Activity without polling agent_connections', async () => {
    seedActivity({
      session: SESSION,
      sessions: [SESSION],
      activities: [makeCheckpointActivity()],
      checkpoints: [{ id: 'cp-1', label: 'Before audio polish' }],
      lock_reason: 'Agent session active',
    })

    render(<ScreeningMode hasContent showAgentConnectionChrome={false} />)
    await settle()

    // Briefs tab: no connect banner.
    expect(screen.getByTestId('brief-column')).toBeTruthy()
    expect(screen.queryByTestId('screening-agent-connect')).toBeNull()

    // Versions tab: no connect banner.
    act(() => setScreeningTab('versions'))
    await settle()
    expect(screen.getByTestId('versions-column')).toBeTruthy()
    expect(screen.queryByTestId('screening-agent-connect')).toBeNull()

    // Activity tab: real AgentPanel renders sub-tabs & activity entries cleanly
    // without MCP status row, connect hint, connection details or unlock bar.
    act(() => setScreeningTab('activity'))
    await settle()
    expect(document.querySelector('.agent-status-row')).toBeNull()
    expect(screen.queryByTestId('agent-not-connected')).toBeNull()
    expect(document.querySelector('.agent-connection-details')).toBeNull()
    expect(document.querySelector('.agent-history-lock')).toBeNull()

    const panel = document.querySelector<HTMLElement>('.agent-activity-panel')!
    expect(panel).toBeTruthy()
    expect(within(panel).getByRole('tab', { name: 'Activity' })).toBeTruthy()
    expect(within(panel).getByRole('tab', { name: 'Tacks' })).toBeTruthy()
    expect(within(panel).getByRole('tab', { name: 'Changes' })).toBeTruthy()
    expect(within(panel).getByText('Before audio polish')).toBeTruthy()

    // Checkpoint restore still enforces the lock state even though the unlock
    // bar moved to the agent pill and Settings.
    const restore = screen.getByRole('button', { name: 'Restore' }) as HTMLButtonElement
    expect(restore.disabled).toBe(true)

    // No redundant agent_connections IPC poll from the column.
    expect(mocks.invoke.mock.calls.filter(([ch]) => ch === 'agent_connections')).toHaveLength(0)
  })
})

describe('Settings → Agent live MCP connection status', () => {
  it('shows MCP status, URL, registered clients, End work session and Unlock undo while keeping existing section contracts', async () => {
    mocks.invoke.mockImplementation((channel: string) => {
      if (channel === 'agent_connections') return Promise.resolve(READY_CLIENT)
      return Promise.resolve(null)
    })
    seedActivity({
      session: SESSION,
      sessions: [SESSION],
      activities: [makeCheckpointActivity()],
      lock_reason: 'Audio pass in progress',
    })

    render(<AgentSection />)
    const status = await screen.findByTestId('agent-status-section')
    await settle()

    expect(within(status).getByText('Connection status')).toBeTruthy()
    expect(within(status).getByText('MCP service ready')).toBeTruthy()
    expect(within(status).getByText(READY_CLIENT.url)).toBeTruthy()
    expect(within(status).getByText('Agent Alpha 3.0')).toBeTruthy()
    expect(within(status).getByText('Polish sound bed')).toBeTruthy()
    expect(within(status).getByText(/1 activities/)).toBeTruthy()
    expect(within(status).getByText('Audio pass in progress')).toBeTruthy()

    // Invariants expected by existing AgentSection contracts.
    expect(screen.queryByText(/installed/i)).toBeNull()
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1)

    const unlockButton = within(status).getByRole('button', { name: 'Unlock undo' }) as HTMLButtonElement
    fireEvent.click(within(status).getByRole('button', { name: 'End work session' }))
    await vi.waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith('agent_session_end')
      expect(unlockButton.disabled).toBe(false)
    })

    fireEvent.click(unlockButton)
    await vi.waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith('agent_unlock_history')
      expect(unlockButton.disabled).toBe(false)
    })
  })

  it('shows no registered clients and offline status, localized in Russian', async () => {
    await i18n.changeLanguage('ru-RU')
    mocks.invoke.mockResolvedValue({ available: false, url: '', connections: [] })

    render(<AgentSection />)
    const status = await screen.findByTestId('agent-status-section')
    await settle()

    expect(within(status).getByText('Состояние подключения')).toBeTruthy()
    expect(within(status).getByText('Сервис MCP не работает')).toBeTruthy()
    expect(within(status).getByText('Нет зарегистрированных клиентов')).toBeTruthy()
    // Falls back to info.url when connections.url is empty.
    expect(within(status).getByText(MCP_INFO.url)).toBeTruthy()
  })
})
