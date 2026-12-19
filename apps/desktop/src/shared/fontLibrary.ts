// The font library: the open-licensed families that ship with the app, so a
// Text layer set in one looks the same in preview, in export and on every
// machine. Lives in src/shared/ because the renderer loads the files, the main
// process answers `list_fonts` and checks a layer's family, and both must read
// one list. Files are in `assets/fonts/library/`, each family's SIL Open Font
// License beside them in `licenses/`. docs/captions.md § Fonts.

export type FontCategory = 'sans' | 'display' | 'handwriting' | 'serif' | 'mono'
export const FONT_CATEGORIES: readonly FontCategory[] = ['sans', 'display', 'handwriting', 'serif', 'mono']

/** One file of a family: a variable font covers a weight range, a static one
 *  a single weight (`[w, w]`). Every face is upright; italic is synthesized. */
export interface LibraryFace { file: string; weight: readonly [number, number] }

export interface LibraryFamily {
  family: string
  category: FontCategory
  faces: readonly LibraryFace[]
}

const v = (file: string, min: number, max: number): LibraryFace => ({ file, weight: [min, max] })
const s = (file: string, weight = 400): LibraryFace => ({ file, weight: [weight, weight] })

export const FONT_LIBRARY: readonly LibraryFamily[] = [
  { family: 'Inter', category: 'sans', faces: [v('Inter.ttf', 100, 900)] },
  { family: 'Montserrat', category: 'sans', faces: [v('Montserrat.ttf', 100, 900)] },
  { family: 'Manrope', category: 'sans', faces: [v('Manrope.ttf', 200, 800)] },
  { family: 'Rubik', category: 'sans', faces: [v('Rubik.ttf', 300, 900)] },
  { family: 'Nunito', category: 'sans', faces: [v('Nunito.ttf', 200, 1000)] },
  { family: 'Golos Text', category: 'sans', faces: [v('GolosText.ttf', 400, 900)] },
  { family: 'Onest', category: 'sans', faces: [v('Onest.ttf', 100, 900)] },
  { family: 'Raleway', category: 'sans', faces: [v('Raleway.ttf', 100, 900)] },
  { family: 'Jost', category: 'sans', faces: [v('Jost.ttf', 100, 900)] },
  { family: 'Roboto', category: 'sans', faces: [v('Roboto.ttf', 100, 900)] },
  { family: 'PT Sans', category: 'sans', faces: [s('PTSans.ttf'), s('PTSans-Bold.ttf', 700)] },
  { family: 'Oswald', category: 'display', faces: [v('Oswald.ttf', 200, 700)] },
  { family: 'Roboto Condensed', category: 'display', faces: [v('RobotoCondensed.ttf', 100, 900)] },
  { family: 'Alumni Sans', category: 'display', faces: [v('AlumniSans.ttf', 100, 900)] },
  { family: 'Unbounded', category: 'display', faces: [v('Unbounded.ttf', 200, 900)] },
  { family: 'Exo 2', category: 'display', faces: [v('Exo2.ttf', 100, 900)] },
  { family: 'Russo One', category: 'display', faces: [s('RussoOne.ttf')] },
  { family: 'Rubik Mono One', category: 'display', faces: [s('RubikMonoOne.ttf')] },
  { family: 'Comfortaa', category: 'handwriting', faces: [v('Comfortaa.ttf', 300, 700)] },
  { family: 'Caveat', category: 'handwriting', faces: [v('Caveat.ttf', 400, 700)] },
  { family: 'Lobster', category: 'handwriting', faces: [s('Lobster.ttf')] },
  { family: 'Marck Script', category: 'handwriting', faces: [s('MarckScript.ttf')] },
  { family: 'Pacifico', category: 'handwriting', faces: [s('Pacifico.ttf')] },
  { family: 'Amatic SC', category: 'handwriting', faces: [s('AmaticSC.ttf'), s('AmaticSC-Bold.ttf', 700)] },
  { family: 'Neucha', category: 'handwriting', faces: [s('Neucha.ttf')] },
  { family: 'Playfair Display', category: 'serif', faces: [v('PlayfairDisplay.ttf', 400, 900)] },
  { family: 'Lora', category: 'serif', faces: [v('Lora.ttf', 400, 700)] },
  { family: 'PT Serif', category: 'serif', faces: [s('PTSerif.ttf'), s('PTSerif-Bold.ttf', 700)] },
  { family: 'EB Garamond', category: 'serif', faces: [v('EBGaramond.ttf', 400, 800)] },
  { family: 'Cormorant', category: 'serif', faces: [v('Cormorant.ttf', 300, 700)] },
  { family: 'JetBrains Mono', category: 'mono', faces: [v('JetBrainsMono.ttf', 100, 800)] },
  { family: 'Fira Code', category: 'mono', faces: [v('FiraCode.ttf', 300, 700)] },
]

const BY_NAME = new Map(FONT_LIBRARY.map((f) => [f.family.toLowerCase(), f]))

/** The library family named `name` (case aside), or undefined. */
export function libraryFamily(name: string): LibraryFamily | undefined {
  return BY_NAME.get(name.trim().toLowerCase())
}

/** The families a `font.family` value names: a comma fallback chain, each leaf
 *  trimmed and unquoted. */
export function familyLeaves(value: string): string[] {
  return value.split(',').map((x) => x.trim().replace(/^(['"])(.*)\1$/, '$2').trim()).filter(Boolean)
}

/** The weights a family can draw without synthesis, lowest and highest. */
export function weightRange(f: LibraryFamily): readonly [number, number] {
  return [Math.min(...f.faces.map((x) => x.weight[0])), Math.max(...f.faces.map((x) => x.weight[1]))]
}
