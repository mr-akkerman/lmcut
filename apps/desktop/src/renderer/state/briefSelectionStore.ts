// Which brief the user has picked in Screening: a pin on the player sets it,
// the brief column reads it. Session UI state, never project state; the id
// may name a brief the list no longer holds, which readers treat as none.
// A project switch or close clears it: a copy of a project keeps its brief ids.
//
// The brief under the pointer or the keyboard focus lives here too: the lane
// strip's mark and the column's card name it to each other, so hovering one
// outlines the other without selecting anything.
import { create } from 'zustand'

import { useProjectStore } from './projectStore'

interface BriefSelectionState {
  selectedId: string | null
  /** Bumped by `revealBrief`: a press on a mark asks for its card even when
   *  the brief is already selected and the column has scrolled away from it. */
  revealed: number
  /** The brief whose lane mark or card is under the pointer or holds the
   *  keyboard focus. */
  hoveredId: string | null
}

export const useBriefSelection = create<BriefSelectionState>(() => ({ selectedId: null, revealed: 0, hoveredId: null }))

export function selectBrief(id: string | null): void {
  if (useBriefSelection.getState().selectedId === id) return
  useBriefSelection.setState({ selectedId: id })
}

/** Select `id` from a mark off the column (a pin, a lane mark) and ask the
 *  column to bring its card into view, a repeated press included. */
export function revealBrief(id: string): void {
  useBriefSelection.setState(s => ({ selectedId: id, revealed: s.revealed + 1 }))
}

export function selectedBriefId(): string | null {
  return useBriefSelection.getState().selectedId
}

export function useSelectedBriefId(): string | null {
  return useBriefSelection(s => s.selectedId)
}

export function useBriefRevealed(): number {
  return useBriefSelection(s => s.revealed)
}

/** Name the brief under the pointer or the keyboard focus. */
export function hoverBrief(id: string): void {
  if (useBriefSelection.getState().hoveredId === id) return
  useBriefSelection.setState({ hoveredId: id })
}

/** Let go of the hover only while it still names `id`: a leave that lands
 *  after another mark or card took the hover must not drop that one. */
export function unhoverBrief(id: string): void {
  if (useBriefSelection.getState().hoveredId === id) useBriefSelection.setState({ hoveredId: null })
}

export function useHoveredBriefId(): string | null {
  return useBriefSelection(s => s.hoveredId)
}

/** Whether `id` is the selected brief: a leaf's read, so a selection change
 *  re-renders only the mark or card it moves from and to. */
export function useIsBriefSelected(id: string): boolean {
  return useBriefSelection(s => s.selectedId === id)
}

/** Whether `id` is the hovered brief, read as `useIsBriefSelected` is. */
export function useIsBriefHovered(id: string): boolean {
  return useBriefSelection(s => s.hoveredId === id)
}

export function resetBriefSelection(): void {
  const s = useBriefSelection.getState()
  if (s.selectedId === null && s.hoveredId === null) return
  useBriefSelection.setState({ selectedId: null, hoveredId: null })
}

useProjectStore.subscribe((s, prev) => {
  if (s.summary?.project_id !== prev.summary?.project_id) resetBriefSelection()
})
