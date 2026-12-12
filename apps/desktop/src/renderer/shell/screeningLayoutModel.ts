// The geometry of Screening's fixed layout (ADR 0169): the lane strip's
// height along the splitter between it and the player. Same rules as
// Editing's zones (`editingLayoutModel.ts`): baseline px in shell.json, fitted
// to the room the window has now.
import type { ZoneBounds } from './editingLayoutModel'

/** Zone ids in shell.json's `zones` record, prefixed with the mode. */
export const SCREENING_ZONES = {
  /** The lane strip's height, along the splitter between it and the player. */
  lanes: 'screening.lanes',
} as const

/** The strip's floor holds its six rows at their base heights; the player
 *  keeps a picture with its transport. */
export const SCREENING_ZONE_BOUNDS: Readonly<Record<keyof typeof SCREENING_ZONES, ZoneBounds>> = {
  lanes: { defaultSize: 236, min: 176, otherMin: 200 },
}

/** Fallback height of the inline brief bar slot below the lane strip before
 *  ResizeObserver measures it, in baseline px. */
export const SCREENING_COMPOSER_HEIGHT = 72
