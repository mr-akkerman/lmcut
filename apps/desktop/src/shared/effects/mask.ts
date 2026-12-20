// An effect mask (schema 6, ADR 0176): where an effect applies, as a rect or
// ellipse of the layer's own frame. One home for its fields, their ranges, the
// mask a new one starts as, and its keyframe path, shared by the command
// layer, the MCP surface, the renderer and the inspector.

export const MASK_SHAPES = ['rect', 'ellipse'] as const
export type MaskShape = (typeof MASK_SHAPES)[number]

/** The animated fields, in wire order. `x, y` are the top-left corner of the
 *  unrotated box and `w, h` its size, as fractions of the layer's frame (the
 *  crop rect's convention); `rotation` is degrees about the box centre,
 *  `feather` a fraction of the box's shorter side, `invert` 0 or 1. */
export const MASK_FIELDS = ['x', 'y', 'w', 'h', 'rotation', 'feather', 'invert'] as const
export type MaskField = (typeof MASK_FIELDS)[number]

/** What a value may be, inclusive. A box may run off the frame (a mask that
 *  slides in), so position and size reach past 0..1. */
export const MASK_RANGES: Readonly<Record<MaskField, readonly [number, number]>> = {
  x: [-1, 2], y: [-1, 2], w: [0, 2], h: [0, 2], rotation: [-3600, 3600], feather: [0, 1], invert: [0, 1],
}

/** A new mask: the middle half of the frame, hard-edged. */
export const MASK_DEFAULTS: Readonly<Record<MaskField, number>> = {
  x: 0.25, y: 0.25, w: 0.5, h: 0.5, rotation: 0, feather: 0, invert: 0,
}

/** `effects[<effect_id>].mask.<field>` → [effectId, field]; null otherwise. */
export function parseEffectMaskKey(key: string): [string, MaskField] | null {
  const m = /^effects\[([^\]]+)\]\.mask\.([a-z]+)$/.exec(key)
  return m && (MASK_FIELDS as readonly string[]).includes(m[2]!) ? [m[1]!, m[2] as MaskField] : null
}

export function effectMaskKey(effectId: string, field: MaskField): string {
  return `effects[${effectId}].mask.${field}`
}

/** Why `v` is not a value of `field`, or null. */
export function maskValueProblem(field: MaskField, v: number): string | null {
  const [lo, hi] = MASK_RANGES[field]
  if (!Number.isFinite(v)) return `mask.${field} must be a finite number`
  if (v < lo || v > hi) return `mask.${field} ${v} is outside ${lo}..${hi}`
  return null
}
