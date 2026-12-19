// The GPU-free authority for visual effect parameter defaults, guidance ranges
// and editing steps. The realtime registry adds filter construction/apply;
// inspector fields and timeline channels derive their metadata from here.
// effectRegistry.test.ts checks that every declared parameter has a renderer.
//
// Ranges here are the same GUIDANCE the inspector draws its sliders from. The
// mutation layer deliberately enforces no range on stored effect params (a
// project written by a newer build stays openable, ADR 0027); the MCP parser is
// the one place that refuses, because an agent has no slider to see the bound.
// Audio kinds live in `../audioEffects/catalog.ts` and are merged by
// `effectParamSpecs` below.

import { AUDIO_EFFECTS } from '../audioEffects/catalog'

export interface EffectParamRange {
  default: number
  range: [number, number]
  step?: number
}

export const VISUAL_EFFECT_PARAMS: Readonly<Record<string, Readonly<Record<string, EffectParamRange>>>> = {
  blur: { strength: { default: 8, range: [0, 100], step: 1 } },
  chromakey: {
    keyR: { default: 0, range: [0, 1], step: 0.01 },
    keyG: { default: 1, range: [0, 1], step: 0.01 },
    keyB: { default: 0, range: [0, 1], step: 0.01 },
    balance: { default: 0.5, range: [0, 1], step: 0.01 },
    clipBlack: { default: 0, range: [0, 1], step: 0.01 },
    clipWhite: { default: 1, range: [0, 1], step: 0.01 },
    despill: { default: 1, range: [0, 1], step: 0.01 },
    feather: { default: 0, range: [0, 10], step: 0.5 },
    shrink: { default: 0, range: [-5, 5], step: 0.5 },
    viewMatte: { default: 0, range: [0, 1], step: 1 },
  },
  brightness: { amount: { default: 0, range: [-100, 100], step: 1 } },
  contrast: { amount: { default: 0, range: [-100, 100], step: 1 } },
  highlights: { amount: { default: 0, range: [-100, 100], step: 1 } },
  saturation: { amount: { default: 0, range: [-100, 100], step: 1 } },
  sharpen: { amount: { default: 0, range: [0, 100], step: 1 } },
  // Colour grading, catalogued like every built-in kind (ADR 0027). Each kind's maths lives in
  // render/effects/filters/colorOps; every param here is a uniform there.
  exposure: { stops: { default: 0, range: [-4, 4], step: 0.05 } },
  white_balance: {
    temperature: { default: 0, range: [-100, 100], step: 1 },
    tint: { default: 0, range: [-100, 100], step: 1 },
  },
  lift_gamma_gain: Object.fromEntries(
    (['lift', 'gamma', 'gain', 'offset'] as const).flatMap((group) => (['r', 'g', 'b'] as const).map((c): [string, EffectParamRange] => [
      `${group}_${c}`,
      group === 'gamma' ? { default: 1, range: [0.2, 5], step: 0.01 }
        : group === 'gain' ? { default: 1, range: [0, 4], step: 0.01 }
          : { default: 0, range: [-0.5, 0.5], step: 0.01 },
    ])),
  ),
  curves: Object.fromEntries(['master', 'red', 'green', 'blue'].flatMap((c) =>
    ['shadows', 'darks', 'lights', 'highlights'].map((z): [string, EffectParamRange] => [`${c}_${z}`, { default: 0, range: [-100, 100], step: 1 }]))),
  hsl: Object.fromEntries(['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'].flatMap((b) =>
    ['hue', 'sat', 'lum'].map((q): [string, EffectParamRange] => [`${b}_${q}`, { default: 0, range: [-100, 100], step: 1 }]))),
  vibrance: { amount: { default: 0, range: [-100, 100], step: 1 } },
  fade: { amount: { default: 0, range: [0, 100], step: 1 } },
  split_toning: {
    shadows_hue: { default: 210, range: [0, 360], step: 1 },
    shadows_strength: { default: 0, range: [0, 100], step: 1 },
    highlights_hue: { default: 40, range: [0, 360], step: 1 },
    highlights_strength: { default: 0, range: [0, 100], step: 1 },
    balance: { default: 0, range: [-100, 100], step: 1 },
  },
  black_white: {
    red: { default: 30, range: [-200, 300], step: 1 },
    green: { default: 59, range: [-200, 300], step: 1 },
    blue: { default: 11, range: [-200, 300], step: 1 },
  },
}

/** Every kind `add_effect` accepts: the visual catalog, then the `audio.*`
 *  catalog. Order is the advertised enum's order. */
export const EFFECT_KINDS: readonly string[] = [...Object.keys(VISUAL_EFFECT_PARAMS), ...Object.keys(AUDIO_EFFECTS)]

/** The params a KNOWN kind takes, with ranges, or null for a kind neither
 *  catalog describes — which stays permissive, because the project may have
 *  come from a build that knows more kinds than this one. */
export function effectParamSpecs(kind: string): Readonly<Record<string, EffectParamRange>> | null {
  const visual = VISUAL_EFFECT_PARAMS[kind]
  if (visual) return visual
  const audio = AUDIO_EFFECTS[kind]
  if (audio) {
    const out: Record<string, EffectParamRange> = {}
    for (const [k, spec] of Object.entries(audio.params)) out[k] = { default: spec.default, range: spec.range }
    return out
  }
  return null
}

/** What an unset param of a known kind stands for: its catalog default — the
 *  value the render and the inspector use — or null when there is none: a
 *  kind or key no catalog knows, or a sample-region bound, whose unset state
 *  means "no region yet" rather than any number. */
export function effectParamDefault(kind: string, key: string): number | null {
  const region = AUDIO_EFFECTS[kind]?.region
  if (region && (key === region.inKey || key === region.outKey)) return null
  return effectParamSpecs(kind)?.[key]?.default ?? null
}
