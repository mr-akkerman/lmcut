// apps/desktop/src/shared/momentSearch.ts
//
// Finding moments in a project by what is said and what is seen: caption and
// title text to the word, and clip and shot descriptions to the described
// span. One matcher for MCP `search_moments` and the search palette's seek, so
// an agent and a person land on the same instant. docs/features.md § Moment search.
import { karaokeWords, type KaraokeWord } from './karaoke'

export const SEARCH_QUERY_MAX = 200
export const SEARCH_LIMIT_DEFAULT = 20
export const SEARCH_LIMIT_MAX = 100

export type MomentKind = 'caption' | 'text' | 'description' | 'shot'
export const MOMENT_KINDS: readonly MomentKind[] = ['caption', 'text', 'description', 'shot']

/** A Text layer to search: its text, span on its composition's timeline and
 *  the caption timing metadata, if any (`lmcut.caption_timing`). */
export interface TextSource {
  kind: 'caption' | 'text'
  composition_id: string; layer_id: string
  t_start_us: number; t_end_us: number
  content: string; timing: unknown
  /** Words already timed (a summary's `karaoke_words`), used instead of
   *  deriving them from `timing`. */
  words?: readonly KaraokeWord[] | null
}

/** A described span already placed on a composition timeline. */
export interface DescriptionSource {
  kind: 'description' | 'shot'
  composition_id: string; layer_id: string
  t_start_us: number; t_end_us: number
  text: string; tags: readonly string[]
}

export interface Moment {
  kind: MomentKind
  composition_id: string; layer_id: string
  /** Where the match is: the matched word's start for text, the described
   *  span's start (within the clip) for a description. */
  t_us: number
  /** The end of the matched word, or of the described span. */
  t_end_us: number
  /** The whole text or prose the match is in. */
  text: string
  /** 1 for the phrase in whole words, lower for a partial last word or for
   *  every word in any order (`matchText`). */
  score: number
}

/** Letters folded beyond case and accents, so a query typed either way finds
 *  the other. */
const SPECIAL: Readonly<Record<string, string>> = { 'ß': 'ss', 'ς': 'σ' }

/** How much of one text is searched. A caption or a description is a few
 *  hundred characters; this bounds what a pathological layer costs per call. */
export const SEARCH_TEXT_MAX = 20_000

/** Lower case, accents off, punctuation and runs of space folded into one
 *  space. Returns the folded string and, per folded character, the offset in
 *  `s` it came from, so a match in the folded text names a place in the
 *  original. */
function fold(s: string): { text: string; from: number[] } {
  let text = ''
  const from: number[] = []
  let i = 0
  let space = false
  for (const ch of s.length > SEARCH_TEXT_MAX ? s.slice(0, SEARCH_TEXT_MAX) : s) {
    const lower = ch.toLowerCase()
    const base = (SPECIAL[lower] ?? lower).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    if (base === '' || /^[\s\p{P}]+$/u.test(base)) {
      if (base !== '' && !space && text !== '') { text += ' '; from.push(i); space = true }
    } else {
      for (const c of base) { text += c; from.push(i) }
      space = false
    }
    i += ch.length
  }
  return { text: text.trimEnd(), from }
}

const WORD_RE = /[\p{L}\p{N}]/u
/** Scripts written without spaces: every character is a word edge. */
const UNSPACED_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}]/u

/** Whether a word may start or end between `text[p - 1]` and `text[p]`. */
function edge(text: string, p: number): boolean {
  const a = text[p - 1], b = text[p]
  if (a === undefined || b === undefined) return true
  return !WORD_RE.test(a) || !WORD_RE.test(b) || UNSPACED_RE.test(a) || UNSPACED_RE.test(b)
}

/** The first place `needle` sits in `text` starting a word (and, when
 *  `whole`, ending one), or -1. */
function findAtEdge(text: string, needle: string, whole: boolean): number {
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) {
    if (edge(text, at) && (!whole || edge(text, at + needle.length))) return at
  }
  return -1
}

/** Where `query` matches `haystack`: the offset in `haystack` of the match and
 *  its score, or null. Matches start at a word: the phrase in whole words
 *  scores 1, the phrase ending inside a word (a word still being typed) 0.8,
 *  every query word present in any order 0.6, pointing at the first found. */
export function matchText(haystack: string, query: string): { at: number; score: number } | null {
  const q = fold(query).text.trim()
  if (q === '') return null
  const h = fold(haystack)
  const whole = findAtEdge(h.text, q, true)
  if (whole >= 0) return { at: h.from[whole] ?? 0, score: 1 }
  const prefix = findAtEdge(h.text, q, false)
  if (prefix >= 0) return { at: h.from[prefix] ?? 0, score: 0.8 }
  const words = q.split(' ')
  if (words.length < 2) return null
  let first = Infinity
  for (const w of words) {
    const at = findAtEdge(h.text, w, false)
    if (at < 0) return null
    first = Math.min(first, at)
  }
  return { at: h.from[first] ?? 0, score: 0.6 }
}

export interface SearchOptions {
  kinds?: readonly MomentKind[]
  limit?: number
}

/** Every moment matching `query`, best first, then in timeline order. */
export function searchMoments(query: string, texts: readonly TextSource[], descriptions: readonly DescriptionSource[], opts: SearchOptions = {}): Moment[] {
  const kinds = new Set(opts.kinds ?? MOMENT_KINDS)
  const out: Moment[] = []
  for (const t of texts) {
    if (!kinds.has(t.kind)) continue
    const m = matchText(t.content, query)
    if (!m) continue
    const word = wordAt(t, m.at)
    out.push({ kind: t.kind, composition_id: t.composition_id, layer_id: t.layer_id, t_us: word.t_us, t_end_us: word.t_end_us, text: t.content, score: m.score })
  }
  for (const d of descriptions) {
    if (!kinds.has(d.kind)) continue
    const m = matchText(d.text, query) ?? bestTag(d.tags, query)
    if (!m) continue
    out.push({ kind: d.kind, composition_id: d.composition_id, layer_id: d.layer_id, t_us: d.t_start_us, t_end_us: d.t_end_us, text: d.text, score: m.score })
  }
  out.sort((a, b) => b.score - a.score || a.t_us - b.t_us || a.layer_id.localeCompare(b.layer_id))
  return opts.limit === undefined ? out : out.slice(0, opts.limit)
}

/** A hit in the tags, taken together so a query naming two of them finds
 *  both. It counts as an every-word match: tags are keywords, not prose. */
function bestTag(tags: readonly string[], query: string): { at: number; score: number } | null {
  return tags.length > 0 && matchText(tags.join(' '), query) ? { at: 0, score: 0.6 } : null
}

/** Where `query` lands in one text: the matched word's timeline span, or
 *  null when the text does not match. What the search palette seeks to. */
export function textMomentAt(t: TextSource, query: string): { t_us: number; t_end_us: number } | null {
  const m = matchText(t.content, query)
  return m ? wordAt(t, m.at) : null
}

/** The timeline span of the word of `t.content` that holds offset `at`. */
function wordAt(t: TextSource, at: number): { t_us: number; t_end_us: number } {
  const words = t.words ?? karaokeWords(t.content, t.t_end_us - t.t_start_us, t.timing)
  const w = words.find((x) => at < x.to) ?? words[words.length - 1]
  return w ? { t_us: t.t_start_us + w.start_us, t_end_us: t.t_start_us + w.end_us } : { t_us: t.t_start_us, t_end_us: t.t_end_us }
}
