// @vitest-environment jsdom
// The App frame's content header (ADR 0169, ADR 0170): project name and agent
// pill (which leads to Screening only when pressed). The mode switch lives in
// the floating sidebar (`ModeSwitch.test.tsx`), not in the header.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import i18n from '../i18n'
import type { AgentPresence } from '../agent/presence'

const mocks = vi.hoisted(() => ({
  presence: null as AgentPresence | null,
}))
vi.mock('../agent/presence', async (importActual) => ({
  ...await importActual<typeof import('../agent/presence')>(), useAgentPresence: () => mocks.presence,
}))
vi.mock('../state/briefsStore', async (importActual) => ({
  ...await importActual<typeof import('../state/briefsStore')>(), useBriefsConsumer: () => {},
}))
vi.mock('../components/WindowControls', () => ({ WindowControls: () => null }))

import { AppMenuBar } from '../app/AppMenuBar'
import { resetShellForTests, useShell } from './shellStore'

function renderHeader(onOpenAgent = vi.fn()) {
  render(
    <AppMenuBar
      pong="ok"
      projectName="Holiday cut"
      onOpenAgent={onOpenAgent}
    />,
  )
  return onOpenAgent
}

beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  resetShellForTests()
  mocks.presence = null
})
afterEach(() => cleanup())

describe('shell header', () => {
  it('renders the project name and omits retired chrome (brand, mode switch, search field, locale toggle)', () => {
    renderHeader()
    expect(screen.getByText('Holiday cut')).toBeTruthy()
    expect(document.querySelector('.app-brand')).toBeNull()
    expect(document.querySelector('.header-search')).toBeNull()
    expect(document.querySelector('.locale-toggle')).toBeNull()
    expect(screen.queryByRole('group', { name: 'Mode' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Directing' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Editing' })).toBeNull()
  })

  it('shows the agent pill while a session is active; pressing it is the only way it acts', () => {
    const onOpen = renderHeader()
    expect(document.querySelector('.app-header .agent-pill')).toBeNull()
    cleanup()
    mocks.presence = { state: 'working', session_id: 's-1', client: 'Test agent', connection_id: 'c-1', place: null, step: 'split_layer' }
    renderHeader(onOpen)
    const pill = document.querySelector<HTMLButtonElement>('.app-header button.agent-pill')
    expect(pill?.textContent).toContain('Test agent')
    expect(onOpen).not.toHaveBeenCalled()
    expect(useShell.getState().doc.mode).toBe('editing')
    fireEvent.click(pill!)
    expect(onOpen).toHaveBeenCalledOnce()
  })
})
