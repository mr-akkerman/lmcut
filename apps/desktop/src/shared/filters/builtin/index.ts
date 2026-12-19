// The app's built-in shader filters (ADR 0174): WGSL sources in this folder,
// written in the custom filter contract and compiled by the same compiler as
// a project's filters, so each also stands as an example for agents. This
// module is their definition: kind, source, params and meta (ADR 0177,
// `written_by: 'app'`). `generated.ts` holds their compiled programs;
// `main/filters/builtinFilters.test.ts` checks it against these sources.
import type { FilterParamDefLike, FilterParamKind } from '../contract'

export interface BuiltinParamDef extends FilterParamDefLike {
  kind: FilterParamKind
  default: number | readonly [number, number, number]
  range: readonly [number, number]
  step?: number
}

/** What an agent reads to judge where a built-in filter fits. */
export interface BuiltinFilterMeta {
  summary: string
  use_for: readonly string[]
  avoid_for: readonly string[]
  tags: readonly string[]
  mood: readonly string[]
  content: readonly string[]
  pairs_with: readonly string[]
  strength_hint: string
}

export interface BuiltinFilter {
  /** The source file's stem: `<source>.wgsl` beside this module. */
  source: string
  category: 'color' | 'stylize'
  params: Readonly<Record<string, BuiltinParamDef>>
  meta: BuiltinFilterMeta
}

const amount: BuiltinParamDef = { kind: 'number', default: 100, range: [0, 100], step: 1 }
const pct = (d: number): BuiltinParamDef => ({ kind: 'number', default: d, range: [0, 100], step: 1 })

const film = (o: { grain: number; grain_size: number; weave: number; scratches: number; flicker: number; fade: number; vignette: number }) => ({
  amount,
  grain: pct(o.grain),
  grain_size: { kind: 'number', default: o.grain_size, range: [0.5, 4], step: 0.1 } as BuiltinParamDef,
  weave: pct(o.weave),
  scratches: pct(o.scratches),
  flicker: pct(o.flicker),
  fade: pct(o.fade),
  vignette: pct(o.vignette),
})

/** Every built-in shader filter, by effect kind, in the picker's order.
 *  `amount` (0..100) mixes each with the clean frame: 0 passes it through. */
export const BUILTIN_FILTERS: Readonly<Record<string, BuiltinFilter>> = {
  vhs: {
    source: 'vhs',
    category: 'stylize',
    params: { amount, tracking: pct(40), bleed: { kind: 'number', default: 4, range: [0, 20], step: 0.5 }, noise: pct(35) },
    meta: {
      summary: 'A worn VHS tape: rows torn by tracking, colour smeared past edges, tape noise and dropouts.',
      use_for: ['home video', 'nostalgia', 'found footage', '80s and 90s'],
      avoid_for: ['clean product shots', 'text that must stay legible'],
      tags: ['retro', 'analog', 'tape', 'lo-fi'], mood: ['nostalgic', 'gritty'], content: ['people', 'events', 'b-roll'],
      pairs_with: ['crt', 'film_grain'], strength_hint: 'amount 40–70 reads as tape, 100 as a damaged one',
    },
  },
  film_8mm: {
    source: 'film',
    category: 'stylize',
    params: film({ grain: 70, grain_size: 2.2, weave: 60, scratches: 45, flicker: 50, fade: 55, vignette: 60 }),
    meta: {
      summary: 'Projected 8 mm home movie: heavy grain, strong gate weave and flicker, warm fade, scratches and dust.',
      use_for: ['home movie', 'memories', 'flashback', 'vintage family footage'],
      avoid_for: ['crisp modern look', 'fine detail'],
      tags: ['film', 'retro', 'analog', '8mm'], mood: ['nostalgic', 'tender', 'dreamy'], content: ['people', 'travel', 'family'],
      pairs_with: ['vignette', 'fade'], strength_hint: 'amount 60–100; less grain for close faces',
    },
  },
  film_16mm: {
    source: 'film',
    category: 'stylize',
    params: film({ grain: 40, grain_size: 1.3, weave: 25, scratches: 20, flicker: 25, fade: 30, vignette: 35 }),
    meta: {
      summary: 'Projected 16 mm film: finer grain, light weave and flicker, a gentle warm veil and the odd scratch.',
      use_for: ['documentary', 'indie drama', 'music video', 'archival feel'],
      avoid_for: ['screen recordings', 'graphics-heavy shots'],
      tags: ['film', 'analog', '16mm'], mood: ['warm', 'authentic', 'cinematic'], content: ['people', 'landscapes', 'interviews'],
      pairs_with: ['halation', 'split_toning'], strength_hint: 'amount 50–100 is subtle enough for a whole film',
    },
  },
  crt: {
    source: 'crt',
    category: 'stylize',
    params: { amount, curvature: pct(40), scanlines: pct(60), mask: pct(45) },
    meta: {
      summary: 'An old CRT screen: curved tube, scanlines, an RGB aperture mask and dark rounded corners.',
      use_for: ['screen within a screen', 'retro gaming', 'surveillance monitor', 'broadcast nostalgia'],
      avoid_for: ['full-length footage', 'small text'],
      tags: ['retro', 'screen', 'tv', 'monitor'], mood: ['nostalgic', 'techy'], content: ['screens', 'games', 'archive'],
      pairs_with: ['vhs', 'glow'], strength_hint: 'curvature 30–50 looks like a TV',
    },
  },
  duotone: {
    source: 'duotone',
    category: 'color',
    params: {
      amount,
      shadows: { kind: 'color3', default: [0.12, 0.05, 0.32], range: [0, 1], step: 0.01 },
      highlights: { kind: 'color3', default: [1, 0.82, 0.42], range: [0, 1], step: 0.01 },
      contrast: { kind: 'number', default: 0, range: [-100, 100], step: 1 },
    },
    meta: {
      summary: 'Two-ink duotone: brightness mapped onto a ramp from a shadow colour to a highlight colour.',
      use_for: ['titles and openers', 'brand colours', 'music visuals', 'poster look'],
      avoid_for: ['skin-tone accuracy', 'shots that need natural colour'],
      tags: ['graphic', 'colour', 'poster'], mood: ['bold', 'modern', 'stylish'], content: ['portraits', 'abstract', 'b-roll'],
      pairs_with: ['film_grain', 'halftone'], strength_hint: 'inks far apart in brightness; amount 100',
    },
  },
  glitch: {
    source: 'glitch',
    category: 'stylize',
    params: { amount, blocks: pct(50), shift: { kind: 'number', default: 6, range: [0, 40], step: 0.5 }, rate: { kind: 'number', default: 8, range: [0.5, 30], step: 0.5 } },
    meta: {
      summary: 'Digital glitch: bands jump sideways, RGB channels split and blocks corrupt in bursts.',
      use_for: ['transitions', 'tech and cyber themes', 'error or hacking moments', 'beat hits'],
      avoid_for: ['calm scenes', 'long holds'],
      tags: ['digital', 'glitch', 'distortion'], mood: ['tense', 'chaotic', 'energetic'], content: ['tech', 'music', 'titles'],
      pairs_with: ['chromatic_aberration', 'vhs'], strength_hint: 'short clips; keyframe amount on hits',
    },
  },
  halftone: {
    source: 'halftone',
    category: 'stylize',
    params: {
      amount,
      cell: { kind: 'number', default: 8, range: [2, 40], step: 0.5 },
      angle: { kind: 'number', default: 45, range: [0, 90], step: 1 },
      paper: { kind: 'color3', default: [0.96, 0.94, 0.88], range: [0, 1], step: 0.01 },
      ink: { kind: 'color3', default: [0.1, 0.1, 0.12], range: [0, 1], step: 0.01 },
      color: { kind: 'toggle', default: 0, range: [0, 1] },
    },
    meta: {
      summary: 'Halftone print: a rotated grid of dots sized by darkness, in ink on paper or in colour.',
      use_for: ['pop-art titles', 'print or newspaper look', 'graphic stills'],
      avoid_for: ['fine detail at small dot sizes', 'fast motion'],
      tags: ['print', 'graphic', 'pop-art'], mood: ['playful', 'bold'], content: ['portraits', 'titles', 'stills'],
      pairs_with: ['duotone', 'comic'], strength_hint: 'cell 6–12 px at 1080p; color 1 keeps colour',
    },
  },
  night_vision: {
    source: 'night_vision',
    category: 'stylize',
    params: { amount, gain: pct(50), noise: pct(40), vignette: pct(90) },
    meta: {
      summary: 'Night-vision scope: amplified green picture, intensifier noise and a round eyepiece.',
      use_for: ['military or surveillance', 'night scenes', 'point of view through a scope'],
      avoid_for: ['daylight beauty shots', 'colour-critical scenes'],
      tags: ['night', 'green', 'surveillance', 'pov'], mood: ['tense', 'covert'], content: ['action', 'exteriors', 'pov'],
      pairs_with: ['vignette'], strength_hint: 'amount 100; raise gain for dark footage',
    },
  },
  thermal: {
    source: 'thermal',
    category: 'stylize',
    params: { amount, contrast: pct(50), soft: { kind: 'number', default: 2, range: [0, 10], step: 0.5 } },
    meta: {
      summary: 'Thermal camera: brightness read as heat in an iron palette from black through purple and orange to white.',
      use_for: ['predator or sensor point of view', 'sci-fi', 'science explainers'],
      avoid_for: ['natural colour', 'readable faces'],
      tags: ['heat', 'sensor', 'false colour', 'pov'], mood: ['eerie', 'techy'], content: ['people', 'animals', 'action'],
      pairs_with: ['glitch'], strength_hint: 'amount 100; bright subjects read as hot',
    },
  },
  comic: {
    source: 'comic',
    category: 'stylize',
    params: {
      amount,
      levels: { kind: 'number', default: 5, range: [2, 12], step: 1 },
      ink: pct(80),
      line: { kind: 'number', default: 1.5, range: [0.5, 4], step: 0.1 },
      dots: pct(40),
    },
    meta: {
      summary: 'Comic book: flat saturated colour in a few levels, black ink outlines and a dot screen in shadows.',
      use_for: ['playful edits', 'cartoon or graphic-novel look', 'thumbnails and intros'],
      avoid_for: ['noisy low-light footage', 'serious tone'],
      tags: ['cartoon', 'graphic', 'ink'], mood: ['playful', 'bold', 'fun'], content: ['people', 'action', 'titles'],
      pairs_with: ['halftone', 'saturation'], strength_hint: 'clean, well-lit footage; raise line on 4K',
    },
  },
  watercolor: {
    source: 'watercolor',
    category: 'stylize',
    params: {
      amount,
      bleed: { kind: 'number', default: 6, range: [0, 20], step: 0.5 },
      wash: pct(50),
      edges: pct(50),
      paper: pct(60),
    },
    meta: {
      summary: 'Watercolour painting: bleeding pooled pigment, a light wash with darker dried edges on textured paper.',
      use_for: ['dreamy or poetic moments', 'travel and nature', 'storybook intros'],
      avoid_for: ['fast action', 'text-heavy shots'],
      tags: ['painting', 'artistic', 'paper'], mood: ['dreamy', 'soft', 'gentle'], content: ['landscapes', 'flowers', 'travel'],
      pairs_with: ['fade', 'vignette'], strength_hint: 'bleed 4–10 at 1080p; amount 70–100',
    },
  },
}

/** The built-in kinds, in the picker's order. */
export const BUILTIN_FILTER_KINDS: readonly string[] = Object.keys(BUILTIN_FILTERS)
