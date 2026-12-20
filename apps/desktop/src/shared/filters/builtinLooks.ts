// The app's built-in looks (ADR 0177): named chains of built-in effects an
// agent or the user applies in one step. Each is plain data in the template
// shape a project look stores, so `apply_look` copies one exactly as it copies
// a project's own. Values stay inside each kind's catalog range
// (`main/state/__tests__/looks.test.ts` checks them against `VISUAL_EFFECT_PARAMS`).

/** A built-in look's id prefix: `builtin.<key>`. A project look's id is a
 *  uuid, so the two never collide. */
export const BUILTIN_LOOK_PREFIX = 'builtin.'

export interface BuiltinLookTemplate { kind: string; params: Readonly<Record<string, number>> }

export interface BuiltinLook {
  /** The English name; the UI shows `looks.builtin.<key>`. */
  name: string
  effects: readonly BuiltinLookTemplate[]
  meta: {
    summary: string
    use_for: readonly string[]
    avoid_for: readonly string[]
    tags: readonly string[]
    mood: readonly string[]
    content: readonly string[]
    pairs_with: readonly string[]
    strength_hint: string
  }
}

/** Every built-in look by key, in the library's order. */
export const BUILTIN_LOOKS: Readonly<Record<string, BuiltinLook>> = {
  teal_orange: {
    name: 'Cinema: teal and orange',
    effects: [
      { kind: 'split_toning', params: { shadows_hue: 190, shadows_strength: 35, highlights_hue: 30, highlights_strength: 30, balance: 0 } },
      { kind: 'contrast', params: { amount: 12 } },
      { kind: 'vibrance', params: { amount: 10 } },
      { kind: 'curves', params: { master_shadows: -8, master_highlights: 6 } },
    ],
    meta: {
      summary: 'Blockbuster grade: teal shadows, warm skin and highlights, a little extra contrast.',
      use_for: ['action', 'trailers', 'travel', 'people outdoors'],
      avoid_for: ['scenes already blue or orange', 'documentary that must stay neutral'],
      tags: ['cinematic', 'color'], mood: ['epic', 'energetic'], content: ['skin', 'landscape', 'city'],
      pairs_with: ['film_grain', 'vignette'], strength_hint: 'Lower split_toning strengths for subtle work.',
    },
  },
  bleach_bypass: {
    name: 'Bleach bypass',
    effects: [
      { kind: 'saturation', params: { amount: -45 } },
      { kind: 'contrast', params: { amount: 30 } },
      { kind: 'curves', params: { master_darks: -10, master_lights: 10 } },
      { kind: 'film_grain', params: { amount: 12, size: 1, roughness: 50 } },
    ],
    meta: {
      summary: 'Silver-retained print: washed colour, hard contrast, a gritty edge.',
      use_for: ['war', 'drama', 'gritty action', 'music video'],
      avoid_for: ['soft beauty shots', 'children content', 'already low-contrast footage'],
      tags: ['film', 'desaturated'], mood: ['harsh', 'tense'], content: ['faces', 'interior', 'exterior'],
      pairs_with: ['vignette'], strength_hint: 'Ease contrast for skin-heavy shots.',
    },
  },
  noir: {
    name: 'Noir',
    effects: [
      { kind: 'black_white', params: { red: 40, green: 50, blue: 10 } },
      { kind: 'contrast', params: { amount: 35 } },
      { kind: 'vignette', params: { amount: -40, midpoint: 45, roundness: 0, feather: 60 } },
      { kind: 'film_grain', params: { amount: 18, size: 1.2, roughness: 50 } },
    ],
    meta: {
      summary: 'Black and white with deep blacks, a dark vignette and fine grain.',
      use_for: ['crime', 'mystery', 'flashback', 'stylised interview'],
      avoid_for: ['product colour', 'food', 'scenes that need colour cues'],
      tags: ['black and white', 'classic'], mood: ['moody', 'mysterious'], content: ['faces', 'night', 'interior'],
      pairs_with: ['film_16mm'], strength_hint: 'Raise black_white red to lighten skin.',
    },
  },
  warm_film: {
    name: 'Warm film',
    effects: [
      { kind: 'white_balance', params: { temperature: 25, tint: 5 } },
      { kind: 'fade', params: { amount: 15 } },
      { kind: 'halation', params: { threshold: 0.75, strength: 40, radius: 12 } },
      { kind: 'film_grain', params: { amount: 20, size: 1.4, roughness: 50 } },
      { kind: 'vignette', params: { amount: -20, midpoint: 50, roundness: 0, feather: 50 } },
    ],
    meta: {
      summary: 'Warm analogue print: lifted blacks, red glow around highlights, soft grain.',
      use_for: ['memories', 'weddings', 'lifestyle', 'golden hour'],
      avoid_for: ['cold or clinical tone', 'screen recordings'],
      tags: ['film', 'warm', 'vintage'], mood: ['nostalgic', 'cozy'], content: ['skin', 'sunset', 'interior'],
      pairs_with: ['film_8mm'], strength_hint: 'Drop fade for a cleaner image.',
    },
  },
  cold_thriller: {
    name: 'Cold thriller',
    effects: [
      { kind: 'white_balance', params: { temperature: -30, tint: -5 } },
      { kind: 'saturation', params: { amount: -20 } },
      { kind: 'contrast', params: { amount: 18 } },
      { kind: 'split_toning', params: { shadows_hue: 200, shadows_strength: 30, highlights_hue: 190, highlights_strength: 10, balance: 0 } },
      { kind: 'vignette', params: { amount: -30, midpoint: 50, roundness: 0, feather: 50 } },
    ],
    meta: {
      summary: 'Steel-blue, muted and tight: the tone of a tense thriller.',
      use_for: ['thriller', 'tech', 'corporate tension', 'night interiors'],
      avoid_for: ['warm human stories', 'food', 'beauty'],
      tags: ['cold', 'desaturated'], mood: ['tense', 'clinical'], content: ['interior', 'city', 'night'],
      pairs_with: ['film_grain'], strength_hint: 'Halve temperature for skin that still reads alive.',
    },
  },
  vhs_90s: {
    name: 'VHS 90s',
    effects: [
      { kind: 'vhs', params: { amount: 100, tracking: 40, bleed: 4, noise: 35 } },
      { kind: 'chromatic_aberration', params: { amount: 3 } },
      { kind: 'fade', params: { amount: 10 } },
    ],
    meta: {
      summary: 'Home tape from the 90s: tracking tears, colour bleed and noise.',
      use_for: ['nostalgia', 'found footage', 'retro music video', 'flashback'],
      avoid_for: ['text that must stay legible', 'clean product shots'],
      tags: ['retro', 'tape', 'glitch'], mood: ['nostalgic', 'playful'], content: ['home video', 'people'],
      pairs_with: ['crt'], strength_hint: 'Lower vhs amount for a hint of tape.',
    },
  },
  faded_summer: {
    name: 'Faded summer',
    effects: [
      { kind: 'fade', params: { amount: 30 } },
      { kind: 'white_balance', params: { temperature: 15, tint: 0 } },
      { kind: 'saturation', params: { amount: -10 } },
      { kind: 'split_toning', params: { shadows_hue: 200, shadows_strength: 10, highlights_hue: 45, highlights_strength: 25, balance: 10 } },
    ],
    meta: {
      summary: 'Sun-bleached and airy: lifted blacks, warm highlights, gentle colour.',
      use_for: ['summer', 'travel', 'lifestyle', 'vlogs'],
      avoid_for: ['night', 'drama', 'high-contrast action'],
      tags: ['warm', 'faded', 'pastel'], mood: ['light', 'carefree'], content: ['beach', 'outdoor', 'skin'],
      pairs_with: ['film_grain'], strength_hint: 'Fade above 40 starts to look washed out.',
    },
  },
  night_city: {
    name: 'Night city',
    effects: [
      { kind: 'white_balance', params: { temperature: -15, tint: 8 } },
      { kind: 'split_toning', params: { shadows_hue: 220, shadows_strength: 40, highlights_hue: 320, highlights_strength: 25, balance: 0 } },
      { kind: 'glow', params: { threshold: 0.7, strength: 40, radius: 20 } },
      { kind: 'vibrance', params: { amount: 25 } },
      { kind: 'contrast', params: { amount: 10 } },
    ],
    meta: {
      summary: 'Neon night: blue shadows, magenta highlights and glowing lights.',
      use_for: ['city at night', 'nightlife', 'cyberpunk', 'music video'],
      avoid_for: ['daylight', 'natural skin tones in close-up'],
      tags: ['neon', 'night', 'color'], mood: ['electric', 'dreamy'], content: ['city', 'night', 'lights'],
      pairs_with: ['chromatic_aberration'], strength_hint: 'Lower glow strength on bright frames.',
    },
  },
}

/** The built-in look for `id` (`builtin.<key>`), or null. */
export function builtinLook(id: string): BuiltinLook | null {
  if (!id.startsWith(BUILTIN_LOOK_PREFIX)) return null
  const key = id.slice(BUILTIN_LOOK_PREFIX.length)
  return Object.hasOwn(BUILTIN_LOOKS, key) ? BUILTIN_LOOKS[key]! : null
}
