// New-brief composer routing (`shell/ScreeningBriefBar.tsx` in Directing,
// `shell/BriefComposer.tsx` popover in Editing). Triggered by the `newBrief`
// action (N, the palette), Directing's lane range bar, lane context menu and
// "Add a new brief…" row, and Editing's selection bar `newBriefOnClip`.
// Session UI state: a project switch, close or mode switch shuts any open
// popover, since its anchors belong to the project and mode they came from.
import { create } from 'zustand'

import type { BriefAnchorKind } from '../shell/briefComposerModel'
import { useShell } from '../shell/shellStore'
import { useProjectStore } from './projectStore'

interface BriefComposerState {
  /** Whether Editing's new-brief popover is open. Always false in Directing,
   *  where the persistent inline bar below the lane strip owns brief entry. */
  open: boolean
  /** The place the opener asked for, used when it exists; null leaves the
   *  choice to `defaultAnchorKind`. */
  anchor: BriefAnchorKind | null
  /** Incremented on every `openBriefComposer` call in Directing so the inline
   *  bar focuses its text input and applies `anchor` when given. */
  focusRequest: number
}

export const useBriefComposer = create<BriefComposerState>(() => ({
  open: false,
  anchor: null,
  focusRequest: 0,
}))

/** Where focus was when Editing's popover opened: N has no trigger to return to. */
let returnFocus: HTMLElement | null = null

/** Open or focus the new-brief entry; nothing without a project to place a
 *  brief in. In Directing this focuses the persistent inline bar below the
 *  lane strip; in Editing it opens the popover. `anchor` asks for a place, as
 *  the selection bar asks for the selected clip or the range bar asks for the
 *  dragged range. */
export function openBriefComposer(options: { anchor?: BriefAnchorKind } = {}): void {
  if (useProjectStore.getState().summary === null) return
  if (useShell.getState().doc.mode === 'screening') {
    useBriefComposer.setState((s) => ({
      open: false,
      anchor: options.anchor ?? null,
      focusRequest: s.focusRequest + 1,
    }))
    return
  }
  if (useBriefComposer.getState().open) return
  const active = typeof document === 'undefined' ? null : document.activeElement
  returnFocus = active instanceof HTMLElement && active !== document.body ? active : null
  useBriefComposer.setState({ open: true, anchor: options.anchor ?? null })
}

/** The element focus goes back to when Editing's popover closes, if it is still
 *  in the page. */
export function composerReturnFocus(): HTMLElement | null {
  return returnFocus?.isConnected ? returnFocus : null
}

export function closeBriefComposer(): void {
  if (useBriefComposer.getState().open) useBriefComposer.setState({ open: false })
}

useProjectStore.subscribe((s, prev) => {
  if (s.summary?.project_id !== prev.summary?.project_id) closeBriefComposer()
})

useShell.subscribe((s, prev) => {
  if (s.doc.mode !== prev.doc.mode) closeBriefComposer()
})
