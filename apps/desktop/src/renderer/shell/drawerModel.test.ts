// The drawer's tabs and the one routing table for "show panel X": the plan's
// tab order with Transitions next to Media, a first run open on Media, and
// each panel kind landing in its mode's home (ADR 0169).
import { describe, expect, it } from 'vitest'
import { shellDocumentDefaults } from '../../shared/shell'
import { PANEL_KINDS } from './panelKinds'
import { DRAWER_TABS, DRAWER_ZONE, drawerOpenOf, drawerTabOf, panelDestination } from './drawerModel'

describe('drawer tabs', () => {
  it('follow the plan: Media, Transitions, Filters, Captions, Markers, Mixer, Shots, Playhead, History', () => {
    expect(DRAWER_TABS).toEqual(['media', 'transitions', 'filters', 'caption', 'marker', 'role-mixer', 'shots', 'playhead', 'history'])
  })

  it('open on Media at a first run', () => {
    const doc = shellDocumentDefaults()
    expect(drawerTabOf(doc)).toBe('media')
    expect(drawerOpenOf(doc)).toBe(true)
  })

  it('read an unknown tab as Media and a collapsed zone as closed', () => {
    const doc = { ...shellDocumentDefaults(), drawer_tab: 'later-panel', zones: { [DRAWER_ZONE]: { collapsed: true } } }
    expect(drawerTabOf(doc)).toBe('media')
    expect(drawerOpenOf(doc)).toBe(false)
  })
})

describe('panelDestination', () => {
  it('sends every drawer panel to its tab in Editing', () => {
    for (const tab of DRAWER_TABS) expect(panelDestination(tab, 'editing')).toEqual({ to: 'drawer', tab })
  })

  it('sends Attribute to the inspector and Preview and Timeline to their zones', () => {
    expect(panelDestination('attribute', 'editing')).toEqual({ to: 'inspector' })
    expect(panelDestination('preview', 'editing')).toEqual({ to: 'zone', region: 'preview' })
    expect(panelDestination('timeline', 'editing')).toEqual({ to: 'zone', region: 'timeline' })
  })

  it('sends the Agent panel to Screening Activity, from either mode', () => {
    expect(panelDestination('agent', 'editing')).toEqual({ to: 'screening', tab: 'activity' })
    expect(panelDestination('agent', 'screening')).toEqual({ to: 'screening', tab: 'activity' })
  })

  it('sends History to Versions in Screening and leaves Editing-only panels alone there', () => {
    expect(panelDestination('history', 'screening')).toEqual({ to: 'screening', tab: 'versions' })
    expect(panelDestination('media', 'screening')).toEqual({ to: 'nowhere' })
  })

  it('gives every panel kind a home in Editing', () => {
    for (const kind of PANEL_KINDS) expect(panelDestination(kind, 'editing')).not.toEqual({ to: 'nowhere' })
  })
})
