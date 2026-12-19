// apps/desktop/src/shared/karaoke.ts
//
// Word-by-word caption highlight: which words a Text layer's `karaoke` style
// lights at a given time. One definition for the summary projection (where
// the words are timed) and the renderer (where they are lit), so preview and
// export agree. docs/captions.md § Karaoke highlight.
import { readCaptionTiming } from './captionTiming'

export type KaraokeMode = 'Word' | 'Fill'
export const KARAOKE_MODES: readonly KaraokeMode[] = ['Word', 'Fill']

/** `Word` lights the word being spoken; `Fill` lights every word spoken so
 *  far, the classic sing-along sweep. */
export interface KaraokeStyle { mode: KaraokeMode; color: { r: number; g: number; b: number; a: number } }

/** A word of the layer's `content`: UTF-16 offsets `[from, to)` into it and
 *  its span in layer-relative µs. */
export interface KaraokeWord { from: number; to: number; start_us: number; end_us: number }

const CJK_RE = /[⺀-䶿一-鿿가-힯豈-﫿︰-﹏＀-￯\u{20000}-\u{2FA1F}]/u
const SPACE_RE = /\s/u
const PUNCT_RE = /\p{P}/u

/** Units the estimate lights one at a time: whitespace-separated words, and
 *  each CJK character on its own, since unspaced CJK text has no words to
 *  split on. Offsets into `content`. */
function wordRanges(content: string): Array<[number, number]> {
  const out: Array<[number, number]> = []
  let start = -1
  let i = 0
  for (const ch of content) {
    const end = i + ch.length
    // Punctuation right after a unit belongs to it ("字。" lights as one), so
    // a full stop never takes a share of the time or lights alone.
    if (start < 0 && PUNCT_RE.test(ch) && out.length > 0 && out[out.length - 1]![1] === i) {
      out[out.length - 1]![1] = end
      i = end
      continue
    }
    if (SPACE_RE.test(ch)) {
      if (start >= 0) out.push([start, i])
      start = -1
    } else if (CJK_RE.test(ch)) {
      if (start >= 0) out.push([start, i])
      out.push([i, end])
      start = -1
    } else if (start < 0) start = i
    i = end
  }
  if (start >= 0) out.push([start, content.length])
  return out
}

/** Spoken words of `content` over a layer `durationUs` long. The caption's
 *  recorded word timing is used when it still describes this text and this
 *  length (a transcript wrote it and nothing has changed either since);
 *  otherwise the time is shared out by each word's length in characters. */
export function karaokeWords(content: string, durationUs: number, timing: unknown): KaraokeWord[] {
  if (!(durationUs > 0) || content.trim() === '') return []
  return recordedWords(content, durationUs, timing) ?? estimatedWords(content, durationUs)
}

/** The caption's recorded words when its timing still describes this text
 *  and this length, else null: the transcript's own timing, never an estimate. */
export function recordedWords(content: string, durationUs: number, timing: unknown): KaraokeWord[] | null {
  const t = readCaptionTiming(timing)
  if (!t || t.provenance === 'none' || t.words.length === 0 || t.duration_us !== durationUs) return null
  // Whitespace aside entirely: resegmenting lays line breaks, inside unspaced
  // words too, and every recorded word must still be found in order below.
  if (t.text.replace(/\s+/gu, '') !== content.replace(/\s+/gu, '')) return null
  const out: KaraokeWord[] = []
  let cursor = 0
  for (const w of t.words) {
    const found = findWord(content, w.text.trim(), cursor)
    if (!found) return null
    cursor = found[1]
    out.push({ from: found[0], to: found[1], start_us: w.start_us, end_us: Math.min(w.end_us, durationUs) })
  }
  return out
}

/** `[from, to)` of `word` in `content` at or after `cursor`. A line break
 *  laid inside an unspaced word (resegmented CJK) still finds it: whitespace
 *  in the content between the word's characters is skipped. */
function findWord(content: string, word: string, cursor: number): [number, number] | null {
  const exact = content.indexOf(word, cursor)
  if (exact >= 0) return [exact, exact + word.length]
  if (word === '') return null
  for (let from = content.indexOf(word[0]!, cursor); from >= 0; from = content.indexOf(word[0]!, from + 1)) {
    let i = from, j = 0
    while (i < content.length && j < word.length) {
      if (content[i] === word[j]) { i++; j++ } else if (j > 0 && SPACE_RE.test(content[i]!)) i++
      else break
    }
    if (j === word.length) return [from, i]
  }
  return null
}

function estimatedWords(content: string, durationUs: number): KaraokeWord[] {
  const ranges = wordRanges(content)
  const total = ranges.reduce((n, [a, b]) => n + (b - a), 0)
  let used = 0
  return ranges.map(([from, to]) => {
    const start_us = Math.round((used / total) * durationUs)
    used += to - from
    return { from, to, start_us, end_us: Math.round((used / total) * durationUs) }
  })
}

/** The span of `content` to light at layer-relative `tUs`, or null for none.
 *  A word stays lit through the pause after it, until the next one starts, so
 *  the highlight never blinks off mid-phrase. */
export function karaokeRange(words: readonly KaraokeWord[], mode: KaraokeMode, tUs: number): [number, number] | null {
  let current = -1
  for (let i = 0; i < words.length && words[i]!.start_us <= tUs; i++) current = i
  if (current < 0) return null
  const w = words[current]!
  return mode === 'Fill' ? [0, w.to] : [w.from, w.to]
}

const isChannel = (v: unknown): boolean => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 255

/** Why `value` is not a valid `TextParams.karaoke`, or null when it is: null,
 *  or exactly `{ mode, color }` with a known mode and 0–255 integer channels.
 *  The backstop for a hand-edited project, whose field nothing else checks. */
export function karaokeProblem(value: unknown): string | null {
  if (value === null) return null
  const bad = 'karaoke must be null or { mode: Word | Fill, color: { r, g, b, a } } with integer channels 0-255'
  if (typeof value !== 'object' || Array.isArray(value)) return bad
  const v = value as Record<string, unknown>
  if (Object.keys(v).some((k) => k !== 'mode' && k !== 'color')) return bad
  if (!KARAOKE_MODES.includes(v.mode as KaraokeMode)) return bad
  const c = v.color as Record<string, unknown> | null
  if (!c || typeof c !== 'object' || Array.isArray(c) || Object.keys(c).length !== 4) return bad
  return ['r', 'g', 'b', 'a'].every((k) => isChannel(c[k])) ? null : bad
}

/** A warm yellow, the usual sing-along highlight, until the user picks one. */
export const KARAOKE_DEFAULT_COLOR = { r: 255, g: 210, b: 0, a: 255 } as const
