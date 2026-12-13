import { describe, expect, it, vi } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'

import type { MenuProjection } from '../shared/menu'
import { buildApplicationMenuTemplate, toSafeCommandAccelerator } from './appMenu'

function submenuOf(
  template: MenuItemConstructorOptions[],
  label: string,
): MenuItemConstructorOptions[] {
  const found = template.find((item) => item.label === label)?.submenu
  return Array.isArray(found) ? found : []
}

function choose(item: MenuItemConstructorOptions): void {
  ;(item.click as unknown as (() => void) | undefined)?.()
}

describe('macOS native View menu Activity log entry', () => {
  it('converts Mod+` to CommandOrControl+` and builds a checkable View item that dispatches toggleLog', () => {
    expect(toSafeCommandAccelerator('Mod+`')).toBe('CommandOrControl+`')

    const dispatchCommand = vi.fn()
    const makeProjection = (checked: boolean): MenuProjection => ({
      actions: {},
      labels: { 'menu.file': 'File', 'menu.view': 'View' },
      menus: {
        view: {
          label: 'View',
          entries: [
            {
              kind: 'command',
              id: 'toggleLog',
              label: 'Activity log',
              keys: ['Mod+`'],
              enabled: true,
              checked,
            },
          ],
        },
        undoTypingLabel: 'Undo typing',
        redoTypingLabel: 'Redo typing',
      },
    })

    const closedView = submenuOf(
      buildApplicationMenuTemplate({
        projection: makeProjection(false),
        dispatch: () => {},
        dispatchCommand,
        appName: 'LMCut',
      }),
      'View',
    )
    const closedItem = closedView.find((item) => item.label === 'Activity log')
    expect(closedItem).toMatchObject({
      type: 'checkbox',
      label: 'Activity log',
      accelerator: 'CommandOrControl+`',
      checked: false,
      enabled: true,
    })

    choose(closedItem!)
    expect(dispatchCommand).toHaveBeenCalledWith('toggleLog')

    const openView = submenuOf(
      buildApplicationMenuTemplate({
        projection: makeProjection(true),
        dispatch: () => {},
        dispatchCommand,
        appName: 'LMCut',
      }),
      'View',
    )
    expect(openView.find((item) => item.label === 'Activity log')?.checked).toBe(true)
  })
})
