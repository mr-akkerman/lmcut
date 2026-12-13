// @vitest-environment jsdom
// Regression contracts for the header agent pill popover and Settings → Agent
// live MCP status: CSS cascade precedence over `.app-menu-list`, inactive-tab
// polling and no-project gating in `AgentSection`, offline MCP handling in
// `noAgentConnected` / `AgentPillPopover` / `AgentSection`, and accessible
// lock-reason and connection-state announcements in `AgentPill`.
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import i18n from '../i18n'
import type {
  AgentActivitySnapshot,
  AgentConnectionSnapshot,
  AgentWorkSession,
} from '../../shared/agent-activity'
import type { AgentPresence } from './presence'

const mocks = vi.hoisted(() => ({
  presence: null as AgentPresence | null,
  invoke: vi.fn(),
  getMcpInfo: vi.fn(),
  resetMcpToken: vi.fn(),
  reinstallSkills: vi.fn(),
}))

vi.mock('@/bridge/ipc', () => ({ invoke: mocks.invoke }))
vi.mock('@/bridge/shell', () => ({ reveal: vi.fn(async () => {}) }))
vi.mock('./presence', async (importActual) => ({
  ...(await importActual<typeof import('./presence')>()),
  useAgentPresence: () => mocks.presence,
}))
vi.mock('../state/briefsStore', async (importActual) => ({
  ...(await importActual<typeof import('../state/briefsStore')>()),
  useBriefsConsumer: () => {},
}))
vi.mock('../ipc', async (importActual) => ({
  ...(await importActual<typeof import('../ipc')>()),
  getMcpInfo: mocks.getMcpInfo,
  resetMcpToken: mocks.resetMcpToken,
  reinstallSkills: mocks.reinstallSkills,
}))

import { resetShellForTests } from '../shell/shellStore'
import { AgentSection } from '../settings/AgentSection'
import { noAgentConnected } from './agentConnections'
import { useAgentActivity } from './activityStore'
import { AgentPill } from './AgentPill'

const here = dirname(fileURLToPath(import.meta.url))

const MCP_INFO = {
  url: 'http://127.0.0.1:4711/mcp',
  bearer_token: 'tok-test',
  exe_path: '/home/u/LMCut',
  appimage: null,
  user_data: '/home/u/.config/lmcut',
  shim_path: '/home/u/.config/lmcut/cli/lmcut-mcp.cjs',
  skills: { state: 'current' as const, dir: '/home/u/.config/lmcut/skills' },
}

const CLIENT = {
  id: 'conn-1',
  client: 'Agent Alpha',
  version: '2.1',
  connected_at: '2026-09-10T08:00:00Z',
  last_activity_at: '2026-09-10T08:15:30Z',
}

const READY_EMPTY: AgentConnectionSnapshot = {
  available: true,
  url: 'http://127.0.0.1:4711/mcp',
  connections: [],
}

const READY_ONE: AgentConnectionSnapshot = {
  available: true,
  url: 'http://127.0.0.1:4711/mcp',
  connections: [CLIENT],
}

const OFFLINE: AgentConnectionSnapshot = {
  available: false,
  url: '',
  connections: [],
}

const OFFLINE_WITH_STALE_DATA: AgentConnectionSnapshot = {
  available: false,
  url: 'http://127.0.0.1:9999/stale',
  connections: [CLIENT],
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
  resetShellForTests()
})

describe('AgentPillPopover CSS cascade precedence', () => {
  it('qualifies .agent-pill-popover with .app-menu-list so padding and shadow win over styles/menu.css', () => {
    const activityCss = readFileSync(resolve(here, 'activity.css'), 'utf8')
    expect(activityCss).toMatch(
      /\.app-menu-list\.agent-pill-popover\s*\{[^}]*padding:\s*0;[^}]*box-shadow:\s*var\(--shadow-popover\)/,
    )
  })
})

describe('AgentSection tab-active polling and no-project gating', () => {
  it('skips agent_connections polling while inactive and polls once the Agent tab becomes active', async () => {
    mocks.invoke.mockResolvedValue(READY_ONE)
    const { rerender } = render(<AgentSection active={false} hasProject />)
    await screen.findByTestId('agent-status-section')
    await settle()

    expect(
      mocks.invoke.mock.calls.filter(([ch]) => ch === 'agent_connections'),
    ).toHaveLength(0)

    rerender(<AgentSection active hasProject />)
    await settle()

    expect(
      mocks.invoke.mock.calls.filter(([ch]) => ch === 'agent_connections'),
    ).toHaveLength(1)
    expect(await screen.findByText('Agent Alpha 2.1')).toBeTruthy()
  })

  it('hides stale project session and undo-lock controls when opened without an open project', async () => {
    mocks.invoke.mockResolvedValue(READY_ONE)
    seedActivity({
      session: SESSION,
      sessions: [SESSION],
      lock_reason: 'Editing rough cut',
    })

    const { rerender } = render(<AgentSection active hasProject={false} />)
    const status = await screen.findByTestId('agent-status-section')
    await settle()

    expect(within(status).queryByTestId('agent-status-session')).toBeNull()
    expect(within(status).queryByTestId('agent-status-lock')).toBeNull()
    expect(within(status).queryByRole('button', { name: 'End work session' })).toBeNull()
    expect(within(status).queryByRole('button', { name: 'Unlock undo' })).toBeNull()

    rerender(<AgentSection active hasProject />)
    await settle()
    expect(within(status).getByTestId('agent-status-session')).toBeTruthy()
    expect(within(status).getByTestId('agent-status-lock')).toBeTruthy()
  })
})

describe('Offline MCP service handling (available === false)', () => {
  it('noAgentConnected is false when the MCP service is offline', () => {
    expect(noAgentConnected(null, false)).toBe(false)
    expect(noAgentConnected(OFFLINE, false)).toBe(false)
    expect(noAgentConnected(READY_EMPTY, false)).toBe(true)
    expect(noAgentConnected(READY_EMPTY, true)).toBe(false)
  })

  it('AgentPillPopover does not show "No agent connected", stale URL or stale clients when MCP is offline and keeps Connection settings in the footer', async () => {
    mocks.invoke.mockResolvedValue(OFFLINE_WITH_STALE_DATA)
    const onOpenSettings = vi.fn()
    render(<AgentPill onOpen={() => {}} onOpenSettings={onOpenSettings} />)
    await settle()

    fireEvent.click(screen.getByTestId('agent-pill'))
    const popover = await screen.findByTestId('agent-pill-popover')

    expect(within(popover).getByText('MCP service offline')).toBeTruthy()
    expect(within(popover).queryByText(OFFLINE_WITH_STALE_DATA.url)).toBeNull()
    expect(within(popover).queryByTestId('agent-popover-not-connected')).toBeNull()
    expect(within(popover).queryByText('Agent Alpha 2.1')).toBeNull()

    const settingsButton = within(popover).getByRole('button', {
      name: 'Agent connection settings',
    })
    fireEvent.click(settingsButton)
    expect(onOpenSettings).toHaveBeenCalledOnce()
  })

  it('AgentSection filters out stale client entries when MCP is offline', async () => {
    mocks.invoke.mockResolvedValue(OFFLINE_WITH_STALE_DATA)
    render(<AgentSection active hasProject />)
    const status = await screen.findByTestId('agent-status-section')
    await settle()

    expect(within(status).getByText('MCP service offline')).toBeTruthy()
    expect(within(status).queryByText('Agent Alpha 2.1')).toBeNull()
    expect(within(status).queryByText(OFFLINE_WITH_STALE_DATA.url)).toBeNull()
    expect(within(status).getByText('No registered clients')).toBeTruthy()
  })
})

describe('AgentPill accessibility for undo lock and connection states', () => {
  it('surfaces undo-lock reason in the pill tooltip and screen-reader button text', async () => {
    mocks.invoke.mockResolvedValue(READY_ONE)
    seedActivity({ lock_reason: 'Batch color pass' })

    const { rerender } = render(<AgentPill onOpenSettings={() => {}} />)
    await settle()

    const pill = screen.getByTestId('agent-pill')
    expect(pill.title).toContain('Undo is locked: Batch color pass')
    expect(pill.textContent).toContain('Undo is locked: Batch color pass')

    // Empty lock_reason still reports the generic undo-locked label.
    act(() => seedActivity({ lock_reason: '' }))
    rerender(<AgentPill onOpenSettings={() => {}} />)
    expect(pill.title).toContain('Undo is locked')
    expect(pill.textContent).toContain('Undo is locked')
  })

  it('includes connection status in the ready pill accessible name and announces absent / ready / offline transitions in role="status"', async () => {
    // Unknown connections stay silent in the live region.
    mocks.invoke.mockRejectedValue(new Error('ipc offline'))
    const { unmount } = render(<AgentPill onOpenSettings={() => {}} />)
    await settle()
    expect(screen.getByRole('status').textContent).toBe('')
    unmount()

    // Absent -> announced as "no agent".
    mocks.invoke.mockResolvedValue(READY_EMPTY)
    render(<AgentPill onOpenSettings={() => {}} />)
    await settle()
    expect(screen.getByRole('status').textContent).toBe('no agent')
    cleanup()

    // Ready -> button text carries "connected" alongside the client name and live region announces it.
    mocks.invoke.mockResolvedValue(READY_ONE)
    render(<AgentPill onOpenSettings={() => {}} />)
    await settle()
    expect(screen.getByTestId('agent-pill').textContent).toContain('Agent Alpha')
    expect(screen.getByTestId('agent-pill').textContent).toContain('connected')
    expect(screen.getByRole('status').textContent).toBe('connected')
    cleanup()

    // Offline -> announced as "offline".
    mocks.invoke.mockResolvedValue(OFFLINE)
    render(<AgentPill onOpenSettings={() => {}} />)
    await settle()
    expect(screen.getByRole('status').textContent).toBe('offline')
    cleanup()

    // Russian localization for ready state.
    await i18n.changeLanguage('ru-RU')
    mocks.invoke.mockResolvedValue(READY_ONE)
    render(<AgentPill onOpenSettings={() => {}} />)
    await settle()
    expect(screen.getByTestId('agent-pill').textContent).toContain('подключён')
    expect(screen.getByRole('status').textContent).toBe('подключён')
  })
})
