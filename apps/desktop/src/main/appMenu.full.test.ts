import { describe, expect, it, vi } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'

import type { MenuProjection } from '../shared/menu'
import {
  buildApplicationMenuTemplate,
  FORBIDDEN_MENU_ROLES,
  isNativeEditRoleChord,
  sanitizeMenuProjection,
  toSafeCommandAccelerator,
} from './appMenu'

function flatten(template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return template.flatMap((item) => [
    item,
    ...(Array.isArray(item.submenu) ? flatten(item.submenu) : []),
  ])
}

function submenuOf(
  template: MenuItemConstructorOptions[],
  label: string,
): MenuItemConstructorOptions[] {
  const found = template.find((i) => i.label === label)?.submenu
  return Array.isArray(found) ? found : []
}

function choose(item: MenuItemConstructorOptions): void {
  ;(item.click as unknown as (() => void) | undefined)?.()
}

function editorProjection(): MenuProjection {
  return {
    actions: {
      importMedia: { label: 'Import media…', keys: ['Mod+I'] },
      save: { label: 'Save', keys: ['Mod+S'] },
      saveAs: { label: 'Save as…', keys: ['Mod+Shift+S'] },
      closeProject: { label: 'Save and Close', keys: ['Mod+W'] },
      export: { label: 'Export…', keys: ['Mod+E'], enabled: false },
      openSettings: { label: 'Settings…', keys: ['Mod+Comma'] },
    },
    labels: { 'menu.file': 'File', 'menu.view': 'View' },
    menus: {
      edit: {
        label: 'Edit',
        entries: [
          { kind: 'command', id: 'undo', label: 'Undo', keys: [], enabled: true },
          { kind: 'command', id: 'redo', label: 'Redo', keys: [], enabled: false },
          { kind: 'separator' },
          { kind: 'command', id: 'splitAtPlayhead', label: 'Split at playhead', keys: [], enabled: true },
          { kind: 'command', id: 'clearRange', label: 'Clear in/out points', keys: ['Alt+X'], enabled: true },
        ],
      },
      view: {
        label: 'View',
        entries: [
          { kind: 'heading', label: 'Track display' },
          { kind: 'command', id: 'showAbRollTracks', label: 'A/B Roll', keys: [], enabled: true, checked: true },
          { kind: 'command', id: 'showAllTracks', label: 'All Tracks', keys: [], enabled: true, checked: false },
          { kind: 'separator' },
          { kind: 'command', id: 'resetLayout', label: 'Reset layout', keys: [], enabled: true },
        ],
      },
      insert: {
        label: 'Insert',
        entries: [
          { kind: 'command', id: 'addColorLayer', label: 'Color clip', keys: [], enabled: true },
          { kind: 'command', id: 'openMotifPicker', label: 'Motifs…', keys: [], enabled: true },
        ],
      },
      help: {
        label: 'Help',
        entries: [
          { kind: 'command', id: 'checkForUpdates', label: 'Check for Updates…', keys: [], enabled: true },
          { kind: 'separator' },
          { kind: 'command', id: 'openAbout', label: 'About LMCut', keys: [], enabled: true },
        ],
      },
      undoTypingLabel: 'Undo typing',
      redoTypingLabel: 'Redo typing',
    },
  }
}

describe('macOS full command-registry menus (ADR 0170)', () => {
  it('places App, File, Edit, View, Insert, Window, Help in macOS HIG order', () => {
    const template = buildApplicationMenuTemplate({
      projection: editorProjection(),
      dispatch: () => {},
      dispatchCommand: () => {},
      appName: 'LMCut',
    })
    expect(template.map((i) => i.label ?? i.role)).toEqual([
      'LMCut',
      'File',
      'Edit',
      'View',
      'Insert',
      'windowMenu',
      'Help',
    ])
    expect(template.find((i) => i.label === 'Help')?.role).toBe('help')
  })

  it('never declares forbidden Reload or DevTools roles even with full menus', () => {
    const template = buildApplicationMenuTemplate({
      projection: editorProjection(),
      dispatch: () => {},
      dispatchCommand: () => {},
      appName: 'LMCut',
    })
    const roles = flatten(template)
      .map((i) => i.role?.toLowerCase())
      .filter((r): r is string => Boolean(r))
    for (const forbidden of FORBIDDEN_MENU_ROLES) {
      expect(roles).not.toContain(forbidden.toLowerCase())
    }
    expect(roles).not.toContain('viewmenu')
  })

  it('preserves native text-editing roles in Edit without stripping their accelerators', () => {
    const template = buildApplicationMenuTemplate({
      projection: editorProjection(),
      dispatch: () => {},
      dispatchCommand: () => {},
      appName: 'LMCut',
    })
    const edit = submenuOf(template, 'Edit')
    const nativeRoles = edit.filter((i) => i.role !== undefined)
    expect(nativeRoles.map((i) => i.role)).toEqual([
      'undo',
      'redo',
      'cut',
      'copy',
      'paste',
      'selectAll',
    ])
    for (const roleItem of nativeRoles) {
      expect(roleItem.accelerator).toBeUndefined()
      expect(roleItem.registerAccelerator).toBeUndefined()
    }
    expect(nativeRoles[0]?.label).toBe('Undo typing')
    expect(nativeRoles[1]?.label).toBe('Redo typing')

    // Project Undo/Redo lead Edit and carry no native Electron accelerator.
    expect(edit[0]?.label).toBe('Undo')
    expect(edit[0]?.accelerator).toBeUndefined()
    expect(edit[0]?.enabled).toBe(true)
    expect(edit[1]?.label).toBe('Redo')
    expect(edit[1]?.accelerator).toBeUndefined()
    expect(edit[1]?.enabled).toBe(false)
    // Globally safe modifier chord (Alt+X) attaches cleanly.
    expect(edit.find((i) => i.label === 'Clear in/out points')?.accelerator).toBe('Alt+X')
  })

  it('appends togglefullscreen to View and preserves headings and checkbox states', () => {
    const template = buildApplicationMenuTemplate({
      projection: editorProjection(),
      dispatch: () => {},
      dispatchCommand: () => {},
      appName: 'LMCut',
    })
    const view = submenuOf(template, 'View')
    expect(view[0]).toEqual({ label: 'Track display', enabled: false })
    expect(view[1]).toMatchObject({ type: 'checkbox', label: 'A/B Roll', checked: true, enabled: true })
    expect(view[2]).toMatchObject({ type: 'checkbox', label: 'All Tracks', checked: false, enabled: true })
    expect(view.at(-2)).toEqual({ type: 'separator' })
    expect(view.at(-1)).toEqual({ role: 'togglefullscreen' })
  })

  it('honours enabled: false on File actions and dispatches projected commands via dispatchCommand', () => {
    const dispatch = vi.fn()
    const dispatchCommand = vi.fn()
    const template = buildApplicationMenuTemplate({
      projection: editorProjection(),
      dispatch,
      dispatchCommand,
      appName: 'LMCut',
    })

    const file = submenuOf(template, 'File')
    expect(file.find((i) => i.label === 'Export…')?.enabled).toBe(false)
    expect(file.find((i) => i.label === 'Save')?.enabled).toBeUndefined()

    choose(submenuOf(template, 'Edit').find((i) => i.label === 'Split at playhead')!)
    choose(submenuOf(template, 'Insert').find((i) => i.label === 'Motifs…')!)
    choose(submenuOf(template, 'Help').find((i) => i.label === 'About LMCut')!)
    expect(dispatchCommand.mock.calls).toEqual([
      ['splitAtPlayhead'],
      ['openMotifPicker'],
      ['openAbout'],
    ])
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('drops accelerators on File actions if rebound to a native Edit role chord', () => {
    const proj = editorProjection()
    proj.actions.save = { label: 'Save', keys: ['Mod+C'] }
    const file = submenuOf(
      buildApplicationMenuTemplate({
        projection: proj,
        dispatch: () => {},
        dispatchCommand: () => {},
        appName: 'LMCut',
      }),
      'File',
    )
    expect(file.find((i) => i.label === 'Save')?.accelerator).toBeUndefined()
  })
})

describe('native accelerator safety guards', () => {
  it('identifies every macOS native Edit role chord', () => {
    for (const chord of [
      'Mod+Z',
      'Mod+Shift+Z',
      'Cmd+X',
      'Command+C',
      'Meta+V',
      'Mod+A',
    ]) {
      expect(isNativeEditRoleChord(chord), chord).toBe(true)
      expect(toSafeCommandAccelerator(chord), chord).toBeNull()
    }
    expect(isNativeEditRoleChord('Mod+S')).toBe(false)
    expect(isNativeEditRoleChord('Ctrl+C')).toBe(false)
    expect(isNativeEditRoleChord('Mod+Shift+C')).toBe(false)
  })

  it('rejects bare keys and Shift-only keys for projected command items', () => {
    for (const chord of ['I', 'O', 'M', 'Z', 'H', 'Delete', 'Shift+T', 'Shift+Delete']) {
      expect(toSafeCommandAccelerator(chord), chord).toBeNull()
    }
    expect(toSafeCommandAccelerator('Alt+X')).toBe('Alt+X')
    expect(toSafeCommandAccelerator('Mod+Shift+E')).toBe('CommandOrControl+Shift+E')
  })
})

describe('sanitizeMenuProjection for command menus', () => {
  it('strips Dev menu when allowDevMenu is false (packaged builds)', () => {
    const raw = {
      ...editorProjection(),
      menus: {
        ...editorProjection().menus,
        dev: {
          label: 'Dev',
          entries: [{ kind: 'command', id: 'dev:performanceMonitor', label: 'Perf', keys: [], enabled: true }],
        },
      },
    }
    expect(sanitizeMenuProjection(raw, { allowDevMenu: true }).menus?.dev).toBeDefined()
    expect(sanitizeMenuProjection(raw, { allowDevMenu: false }).menus?.dev).toBeUndefined()
  })

  it('drops malformed entries, unknown roles and collapses dangling/duplicate separators', () => {
    const sanitized = sanitizeMenuProjection({
      actions: {
        export: { label: 'Export…', keys: ['Mod+E'], enabled: false },
      },
      labels: {},
      menus: {
        edit: {
          label: 'Edit',
          entries: [
            { kind: 'separator' },
            { kind: 'command', id: 'bad id with spaces', label: 'Bad', keys: [], enabled: true },
            { kind: 'command', id: 'undo', label: 'Undo', keys: ['Mod+Z', 123], enabled: true, role: 'toggleDevTools' },
            { kind: 'separator' },
            { kind: 'separator' },
            { kind: 'command', id: 'redo', label: '', keys: [], enabled: true },
            { kind: 'heading', label: 'Section' },
            { kind: 'separator' },
          ],
        },
        unknownSubmenu: { label: 'Injected', entries: [] },
      },
    })

    expect(sanitized.actions.export).toEqual({ label: 'Export…', keys: ['Mod+E'], enabled: false })
    expect(sanitized.menus?.edit).toEqual({
      label: 'Edit',
      entries: [
        { kind: 'command', id: 'undo', label: 'Undo', keys: ['Mod+Z'], enabled: true },
        { kind: 'separator' },
        { kind: 'heading', label: 'Section' },
      ],
    })
    expect('unknownSubmenu' in (sanitized.menus ?? {})).toBe(false)
  })
})
