import { describe, expect, it } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'

import type { MenuProjection } from '../shared/menu'
import { buildApplicationMenuTemplate, sanitizeMenuProjection } from './appMenu'

function submenuOf(
  template: MenuItemConstructorOptions[],
  label: string,
): MenuItemConstructorOptions[] {
  const found = template.find((i) => i.label === label)?.submenu
  return Array.isArray(found) ? found : []
}

describe('appMenu IPC hardening for File/App actions and labels', () => {
  it('rejects bare and Shift-only accelerators on projected File and Settings actions', () => {
    const projection: MenuProjection = {
      actions: {
        importMedia: { label: 'Import media…', keys: ['I'] },
        save: { label: 'Save', keys: ['Shift+S'] },
        saveAs: { label: 'Save as…', keys: ['Mod+Shift+S'] },
        openSettings: { label: 'Settings…', keys: ['Comma'] },
      },
      labels: { 'menu.file': 'File', 'menu.view': 'View' },
    }

    const template = buildApplicationMenuTemplate({
      projection,
      dispatch: () => {},
      appName: 'LMCut',
    })

    const file = submenuOf(template, 'File')
    const app = submenuOf(template, 'LMCut')

    expect(file.find((i) => i.label === 'Import media…')?.accelerator).toBeUndefined()
    expect(file.find((i) => i.label === 'Save')?.accelerator).toBeUndefined()
    expect(file.find((i) => i.label === 'Save as…')?.accelerator).toBe('CommandOrControl+Shift+S')
    expect(app.find((i) => i.label === 'Settings…')?.accelerator).toBeUndefined()
  })

  it('drops whitespace-only or overlong strings and trims padding on actions and labels', () => {
    const tooLong = 'A'.repeat(201)
    const sanitized = sanitizeMenuProjection({
      actions: {
        importMedia: { label: '   ', keys: ['Mod+I'] },
        save: { label: tooLong, keys: ['Mod+S'] },
        export: { label: '  Export…  ', keys: ['Mod+E'] },
      },
      labels: {
        'menu.file': '\t  \n',
        'menu.view': tooLong,
      },
    })

    expect(sanitized.actions.importMedia).toBeUndefined()
    expect(sanitized.actions.save).toBeUndefined()
    expect(sanitized.actions.export).toEqual({ label: 'Export…', keys: ['Mod+E'] })
    expect(sanitized.labels['menu.file']).toBeUndefined()
    expect(sanitized.labels['menu.view']).toBeUndefined()

    const trimmedLabels = sanitizeMenuProjection({
      actions: {},
      labels: { 'menu.file': '  File  ', 'menu.view': ' View ' },
    })
    expect(trimmedLabels.labels).toEqual({ 'menu.file': 'File', 'menu.view': 'View' })
  })
})
