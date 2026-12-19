// apps/desktop/src/shared/momentSearch.ts
//
// Finding moments in a project by what is said and what is seen: caption and
// title text to the word, and clip and shot descriptions to the described
// span. One matcher for MCP `search_moments` and the search palette's seek, so
// an agent and a person land on the same instant. docs/features.md § Moment search.
import { karaokeWords, type KaraokeWord } from './karaoke'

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
  /** 1 for the exact phrase, lower when only every word is present. */
  score: number
}

/** Lower case, accents off, runs of space folded. Returns the folded string
 *  and, per folded character, the offset in `s` it came from, so a match in
 *  the folded text names a place in the original. */
function fold(s: string): { text: string; from: number[] } {
  let text = ''
  const from: number[] = []
  let i = 0
  let space = false
  for (const ch of s) {
    const base = ch.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    if (/^\s+$/u.test(base) || base === '') {
      if (/\s/u.test(ch) && !space && text !== '') { text += ' '; from.push(i); space = true }
    } else {
      for (const c of base) { text += c; from.push(i) }
      space = false
    }
    i += ch.length
  }
  return { text: text.trimEnd(), from }
}

/** Where `query` matches `haystack`: the offset in `haystack` of the match and
 *  its score, or null. The exact phrase scores 1; every query word present,
 *  in any order, scores 0.6 and points at the first word found. */
export function matchText(haystack: string, query: string): { at: number; score: number } | null {
  const q = fold(query).text.trim()
  if (q === '') return null
  const h = fold(haystack)
  const phrase = h.text.indexOf(q)
  if (phrase >= 0) return { at: h.from[phrase] ?? 0, score: 1 }
  const words = q.split(' ')
  if (words.length < 2) return null
  let first = Infinity
  for (const w of words) {
    const at = h.text.indexOf(w)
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

/** A tag hit counts as an every-word match: tags are keywords, not prose. */
function bestTag(tags: readonly string[], query: string): { at: number; score: number } | null {
  for (const tag of tags) if (matchText(tag, query)) return { at: 0, score: 0.6 }
  return null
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
