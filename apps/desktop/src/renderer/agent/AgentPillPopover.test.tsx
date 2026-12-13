// @vitest-environment jsdom
// Header agent pill popover (ADR 0169, ADR 0170): always visible when wired to
// Settings → Agent, reflects live MCP availability and registered clients, and
// owns MCP status, URL, connected clients, "Connect an agent…", operation
// count, End work session, Unlock undo and navigation to Directing's Activity.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import i18n from '../i18n'
import type {
  AgentActivity,
  AgentActivitySnapshot,
  AgentConnectionSnapshot,
  AgentWorkSession,
} from '../../shared/agent-activity'
import type { AgentPresence } from './presence'

const mocks = vi.hoisted(() => ({
  presence: null as AgentPresence | null,
  invoke: vi.fn(),
}))

vi.mock('@/bridge/ipc', () => ({ invoke: mocks.invoke }))
vi.mock('./presence', async (importActual) => ({
  ...(await importActual<typeof import('./presence')>()),
  useAgentPresence: () => mocks.presence,
}))
vi.mock('../state/briefsStore', async (importActual) => ({
  ...(await importActual<typeof import('../state/briefsStore')>()),
  useBriefsConsumer: () => {},
}))
vi.mock('../components/WindowControls', () => ({ WindowControls: () => null }))

import { AppMenuBar } from '../app/AppMenuBar'
import { resetShellForTests, setShellMode } from '../shell/shellStore'
import { useAgentActivity } from './activityStore'
import { AgentPill } from './AgentPill'

const READY_EMPTY: AgentConnectionSnapshot = {
  available: true,
  url: 'http://127.0.0.1:4711/mcp',
  connections: [],
}

const READY_ONE: AgentConnectionSnapshot = {
  available: true,
  url: 'http://127.0.0.1:4711/mcp',
  connections: [
    {
      id: 'conn-1',
      client: 'Agent Alpha',
      version: '2.1',
      connected_at: '2026-09-10T08:00:00Z',
      last_activity_at: '2026-09-10T08:15:30Z',
    },
  ],
}

const READY_TWO: AgentConnectionSnapshot = {
  available: true,
  url: 'http://127.0.0.1:4711/mcp',
  connections: [
    ...READY_ONE.connections,
    {
      id: 'conn-2',
      client: 'Agent Beta',
      version: '1.0',
      connected_at: '2026-09-10T08:05:00Z',
      last_activity_at: '2026-09-10T08:20:00Z',
    },
  ],
}

const OFFLINE: AgentConnectionSnapshot = {
  available: false,
  url: '',
  connections: [],
}

const SESSION: AgentWorkSession = {
  id: 'session-1',
  connection_id: 'conn-1',
  client: 'Agent Alpha',
  reason: 'Tighten intro pacing',
  started_at: '2026-09-10T08:30:15Z',
  ended_at: null,
  end_reason: null,
  checkpoint_id: 'cp-1',
}

function makeActivity(patch: Partial<AgentActivity> = {}): AgentActivity {
  return {
    id: 'act-1',
    session_id: SESSION.id,
    connection_id: 'conn-1',
    client: 'Agent Alpha',
    tool: 'split_layer',
    kind: 'operation',
    started_at: '2026-09-10T08:30:20Z',
    ended_at: '2026-09-10T08:30:21Z',
    state: 'done',
    duration_ms: 1000,
    message: 'Split clip',
    affected: [],
    entity_labels: [],
    history_ids: [],
    effect: 'applied',
    args: {},
    error: null,
    ...patch,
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
  mocks.presence = null
  mocks.invoke.mockReset().mockResolvedValue(READY_EMPTY)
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
  resetShellForTests()
})

describe('AgentPill popover', () => {
  it('stays visible in the header without a session and reflects absent, connected, multi-client and offline MCP states', async () => {
    const onOpenSettings = vi.fn()
    render(
      <AppMenuBar
        pong="pong"
        projectName="Rough cut"
        onOpenAgent={() => {}}
        onOpenAgentSettings={onOpenSettings}
      />,
    )
    await settle()

    const pill = screen.getByTestId('agent-pill')
    expect(pill.dataset.state).toBe('absent')
    expect(pill.textContent).toContain('No agent')

    // Connected single client.
    mocks.invoke.mockResolvedValue(READY_ONE)
    cleanup()
    render(<AgentPill onOpenSettings={onOpenSettings} />)
    await settle()
    expect(screen.getByTestId('agent-pill').dataset.state).toBe('ready')
    expect(screen.getByTestId('agent-pill').textContent).toContain('Agent Alpha')

    // Multiple connected clients.
    mocks.invoke.mockResolvedValue(READY_TWO)
    cleanup()
    render(<AgentPill onOpenSettings={onOpenSettings} />)
    await settle()
    expect(screen.getByTestId('agent-pill').dataset.state).toBe('ready')
    expect(screen.getByTestId('agent-pill').textContent).toContain('2 agents')

    // MCP service offline.
    mocks.invoke.mockResolvedValue(OFFLINE)
    cleanup()
    render(<AgentPill onOpenSettings={onOpenSettings} />)
    await settle()
    expect(screen.getByTestId('agent-pill').dataset.state).toBe('offline')
    expect(screen.getByTestId('agent-pill').textContent).toContain('MCP offline')
  })

  it('shows MCP status, URL, and "Connect an agent…" CTA when no client is registered, opening Settings → Agent', async () => {
    const onOpen = vi.fn()
    const onOpenSettings = vi.fn()
    render(<AgentPill onOpen={onOpen} onOpenSettings={onOpenSettings} />)
    await settle()

    const callsBeforeOpen = mocks.invoke.mock.calls.length
    fireEvent.click(screen.getByTestId('agent-pill'))
    await settle()

    // Opening triggers a fresh connection snapshot fetch.
    expect(mocks.invoke.mock.calls.length).toBeGreaterThan(callsBeforeOpen)

    const popover = await screen.findByTestId('agent-pill-popover')
    expect(within(popover).getByText('MCP service ready')).toBeTruthy()
    expect(within(popover).getByText(READY_EMPTY.url)).toBeTruthy()
    expect(within(popover).getByTestId('agent-popover-not-connected')).toBeTruthy()
    expect(within(popover).getByText('No agent connected')).toBeTruthy()
    // No duplicate settings button in the footer while the Connect CTA is shown.
    expect(within(popover).queryByRole('button', { name: 'Agent connection settings' })).toBeNull()

    fireEvent.click(within(popover).getByRole('button', { name: 'Connect an agent…' }))
    expect(onOpenSettings).toHaveBeenCalledOnce()
    expect(screen.queryByTestId('agent-pill-popover')).toBeNull()
  })

  it('lists registered clients and offers Connection settings in the footer when a client is connected', async () => {
    mocks.invoke.mockResolvedValue(READY_ONE)
    const onOpenSettings = vi.fn()
    render(<AgentPill onOpenSettings={onOpenSettings} />)
    await settle()

    fireEvent.click(screen.getByTestId('agent-pill'))
    const popover = await screen.findByTestId('agent-pill-popover')

    expect(within(popover).queryByTestId('agent-popover-not-connected')).toBeNull()
    expect(within(popover).getByText('Connected clients')).toBeTruthy()
    expect(within(popover).getByText('Agent Alpha 2.1')).toBeTruthy()
    expect(within(popover).getByText(/Last request/)).toBeTruthy()
    expect(within(popover).getByText(/Registered sessions do not guarantee/)).toBeTruthy()

    fireEvent.click(within(popover).getByRole('button', { name: 'Agent connection settings' }))
    expect(onOpenSettings).toHaveBeenCalledOnce()
    expect(screen.queryByTestId('agent-pill-popover')).toBeNull()
  })

  it('shows active session details, operation count, End work session and Unlock undo with re-entrancy protection', async () => {
    let resolveEnd: (() => void) | null = null
    mocks.invoke.mockImplementation((channel: string) => {
      if (channel === 'agent_connections') return Promise.resolve(READY_ONE)
      if (channel === 'agent_session_end') {
        return new Promise<void>(resolve => {
          resolveEnd = resolve
        })
      }
      if (channel === 'agent_unlock_history') return Promise.resolve(null)
      return Promise.resolve(null)
    })
    mocks.presence = {
      state: 'working',
      session_id: SESSION.id,
      client: SESSION.client,
      connection_id: SESSION.connection_id,
      place: null,
      step: 'split_layer',
    }
    seedActivity({
      session: SESSION,
      sessions: [SESSION],
      activities: [
        makeActivity({ id: 'a1' }),
        makeActivity({ id: 'a2', state: 'running', ended_at: null, duration_ms: null }),
      ],
      lock_reason: 'Editing rough cut',
    })

    render(<AgentPill onOpen={() => {}} onOpenSettings={() => {}} />)
    await settle()

    // Lock indicator rides on the pill trigger while undo is locked.
    const pill = screen.getByTestId('agent-pill')
    expect(pill.querySelector('.agent-pill-lock')).not.toBeNull()

    fireEvent.click(pill)
    const popover = await screen.findByTestId('agent-pill-popover')

    expect(within(popover).getByText('Tighten intro pacing')).toBeTruthy()
    expect(within(popover).getByText(/2 activities/)).toBeTruthy()
    expect(within(popover).getByText(/1 operations running/)).toBeTruthy()
    expect(within(popover).getByText('Editing rough cut')).toBeTruthy()

    const endBtn = within(popover).getByRole('button', { name: 'End work session' }) as HTMLButtonElement
    const unlockBtn = within(popover).getByRole('button', { name: 'Unlock undo' }) as HTMLButtonElement

    // In-flight End work session disables both action buttons against double submit.
    fireEvent.click(endBtn)
    expect(endBtn.disabled).toBe(true)
    expect(unlockBtn.disabled).toBe(true)
    fireEvent.click(endBtn)
    expect(mocks.invoke.mock.calls.filter(([ch]) => ch === 'agent_session_end')).toHaveLength(1)

    await act(async () => {
      resolveEnd?.()
      await Promise.resolve()
    })
    expect(unlockBtn.disabled).toBe(false)

    // Unlock undo invokes agent_unlock_history.
    fireEvent.click(unlockBtn)
    await vi.waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith('agent_unlock_history')
    })
  })

  it('offers Open Directing in Editing mode and Open Activity in Directing mode', async () => {
    const onOpen = vi.fn()
    setShellMode('editing')
    const { rerender } = render(<AgentPill onOpen={onOpen} onOpenSettings={() => {}} />)
    await settle()

    fireEvent.click(screen.getByTestId('agent-pill'))
    let popover = await screen.findByTestId('agent-pill-popover')
    fireEvent.click(within(popover).getByRole('button', { name: 'Open Directing' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('agent-pill-popover')).toBeNull()

    act(() => setShellMode('screening'))
    rerender(<AgentPill onOpen={onOpen} onOpenSettings={() => {}} />)
    fireEvent.click(screen.getByTestId('agent-pill'))
    popover = await screen.findByTestId('agent-pill-popover')
    fireEvent.click(within(popover).getByRole('button', { name: 'Open Activity' }))
    expect(onOpen).toHaveBeenCalledTimes(2)
    expect(screen.queryByTestId('agent-pill-popover')).toBeNull()
  })

  it('shows running and total operation counts outside a work session and localizes in Russian', async () => {
    await i18n.changeLanguage('ru-RU')
    mocks.invoke.mockResolvedValue(READY_TWO)
    seedActivity({
      activities: [
        makeActivity({ id: 'r1', session_id: null, state: 'running', ended_at: null, duration_ms: null }),
        makeActivity({ id: 'r2', session_id: null, state: 'done' }),
      ],
    })

    render(<AgentPill onOpen={() => {}} onOpenSettings={() => {}} />)
    await settle()

    const pill = screen.getByTestId('agent-pill')
    expect(pill.textContent).toContain('2 агента')

    fireEvent.click(pill)
    const popover = await screen.findByTestId('agent-pill-popover')
    expect(within(popover).getByText('Сервис MCP готов')).toBeTruthy()
    expect(within(popover).getByText('Подключённые клиенты')).toBeTruthy()
    expect(within(popover).getByText('Выполняется операций: 1')).toBeTruthy()
    expect(within(popover).getByText('Действий: 2')).toBeTruthy()
    expect(within(popover).getByRole('button', { name: 'Открыть «Режиссуру»' })).toBeTruthy()
    expect(within(popover).getByRole('button', { name: 'Настройки подключения агента' })).toBeTruthy()
  })

  it('closes on Escape and handles unavailable MCP status without crashing', async () => {
    mocks.invoke.mockRejectedValue(new Error('ipc offline'))
    render(<AgentPill onOpenSettings={() => {}} />)
    await settle()

    const pill = screen.getByTestId('agent-pill')
    expect(pill.dataset.state).toBe('absent')

    pill.focus()
    fireEvent.click(pill, { detail: 0 })
    const popover = await screen.findByTestId('agent-pill-popover')
    expect(within(popover).getByText('MCP status unavailable')).toBeTruthy()
    expect(within(popover).queryByTestId('agent-popover-not-connected')).toBeNull()

    fireEvent.keyDown(document.activeElement ?? popover, { key: 'Escape' })
    await settle()
    expect(screen.queryByTestId('agent-pill-popover')).toBeNull()
  })
})
