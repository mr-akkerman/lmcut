// @vitest-environment jsdom
// Editing's left drawer (ADR 0169): a vertical tablist in the plan's order,
// open on Media at a first run, each tab's panel the focus region of its kind,
// the arrow keys walking the tabs, a press on the open tab collapsing it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import i18n from '../i18n'
import type { PanelContracts } from '../panels/PanelBodies'

vi.mock('../panels/PanelBodies', () => {
  const body = (kind: string) => () => <div data-testid={`body-${kind}`} />
  return {
    MediaPanelBody: body('media'),
    TransitionsPanelBody: body('transitions'),
    FiltersPanelBody: body('filters'),
    CaptionPanelBody: body('caption'),
    MarkerPanelBody: body('marker'),
    RoleMixerPanelBody: body('role-mixer'),
    ShotsPanelBody: body('shots'),
    PlayheadPanelBody: body('playhead'),
    HistoryPanelBody: body('history'),
  }
})
vi.mock('../ipc', () => ({ shellGet: vi.fn(), shellSet: vi.fn(async (d: unknown) => d) }))

import { DrawerPanel, DrawerRail } from './EditingDrawer'
import { resetShellForTests, useDrawer } from './shellStore'

const contracts = {} as PanelContracts

function Drawer() {
  const { open } = useDrawer()
  return (
    <>
      <DrawerRail />
      {open && <DrawerPanel contracts={contracts} />}
    </>
  )
}

beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  resetShellForTests()
})
afterEach(() => cleanup())

const selected = () => screen.getAllByRole('tab').find(t => t.getAttribute('aria-selected') === 'true')?.getAttribute('aria-label')

describe('EditingDrawer', () => {
  it('lists the tabs in the plan order, Transitions next to Media, open on Media', () => {
    render(<Drawer />)
    expect(screen.getByRole('tablist').getAttribute('aria-orientation')).toBe('vertical')
    expect(screen.getAllByRole('tab').map(t => t.getAttribute('aria-label'))).toEqual([
      'Media Pool', 'Transitions', 'Filters', 'Caption', 'Markers', 'Role Mixer', 'Shots', 'Playhead', 'History',
    ])
    expect(selected()).toBe('Media Pool')
    const panel = screen.getByRole('tabpanel')
    expect(panel.getAttribute('data-focus-region')).toBe('media')
    expect(panel.contains(screen.getByTestId('body-media'))).toBe(true)
  })

  it('switches tabs, keeping the focus region the kind of the panel shown', () => {
    render(<Drawer />)
    fireEvent.click(screen.getByRole('tab', { name: 'History' }))
    expect(selected()).toBe('History')
    expect(screen.getByRole('tabpanel').getAttribute('data-focus-region')).toBe('history')
    expect(screen.queryByTestId('body-media')).toBeNull()
  })

  it('walks the tabs with the arrow keys, wrapping at the ends', () => {
    render(<Drawer />)
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Media Pool' }), { key: 'ArrowDown' })
    expect(selected()).toBe('Transitions')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Transitions' }))
    fireEvent.keyDown(document.activeElement!, { key: 'End' })
    expect(selected()).toBe('History')
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(selected()).toBe('Media Pool')
  })

  it('collapses on a press of the open tab and keeps the rail', () => {
    render(<Drawer />)
    fireEvent.click(screen.getByRole('tab', { name: 'Media Pool' }))
    expect(screen.queryByRole('tabpanel')).toBeNull()
    expect(screen.getAllByRole('tab')).toHaveLength(9)
    const toggle = screen.getByRole('button', { name: 'Expand the panels' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(screen.getByRole('tabpanel').getAttribute('data-focus-region')).toBe('media')
  })
})
