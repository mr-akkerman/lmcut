// A project's own font: a `Font` pool item's faces as the import read them
// from the file (`main/fonts/fontFile.ts`). Shared so the main process, the
// summary and the renderer apply one rule to what a project file says.
// docs/captions.md § Fonts; ADR 0173.

/** Rust `FontMeta`: the family, the weights it draws without synthesis
 *  (`[w, w]` static, the `wght` axis variable) and whether it is italic. */
export interface MediaFontMetadata { family: string; weight: [number, number]; italic: boolean }

export const FONT_FAMILY_MAX = 128
/** Characters a family name may not hold: a layer's `font.family` is a comma
 *  chain of (optionally quoted) names, and an invisible or direction-changing
 *  character would let one name pass for another in every list. */
const FORBIDDEN = /[,"'\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

const isWeight = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 1000

/** `value` when it is a well-formed font record, else null: the backstop for
 *  a hand-edited project, whose family would otherwise reach a FontFace. */
export function readFontMeta(value: unknown): MediaFontMetadata | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  const family = typeof v.family === 'string' ? v.family.trim() : ''
  if (!family || family.length > FONT_FAMILY_MAX || FORBIDDEN.test(family)) return null
  const w = v.weight
  if (!Array.isArray(w) || w.length !== 2 || !isWeight(w[0]) || !isWeight(w[1]) || w[0] > w[1]) return null
  if (typeof v.italic !== 'boolean') return null
  return { family, weight: [w[0], w[1]], italic: v.italic }
}

/** Whether `family` may be a font family name at all. */
export function nameableFamily(family: string): boolean {
  return family.trim() !== '' && family.length <= FONT_FAMILY_MAX && !FORBIDDEN.test(family)
}
