// Which words a karaoke caption lights, and when.
import { describe, expect, it } from 'vitest'
import type { CaptionTiming } from './captionTiming'
import { karaokeRange, karaokeWords } from './karaoke'

const timing = (text: string, duration_us: number, words: CaptionTiming['words']): CaptionTiming =>
  ({ version: 1, text, duration_us, provenance: 'exact', words })

describe('karaokeWords', () => {
  it('uses the transcript timing while it still describes the text and the length', () => {
    const t = timing('Hello brave world', 3_000_000, [
      { text: 'Hello', start_us: 0, end_us: 400_000 },
      { text: 'brave', start_us: 1_500_000, end_us: 2_000_000 },
      { text: 'world', start_us: 2_100_000, end_us: 2_900_000 },
    ])
    expect(karaokeWords('Hello\nbrave world', 3_000_000, t)).toEqual([
      { from: 0, to: 5, start_us: 0, end_us: 400_000 },
      { from: 6, to: 11, start_us: 1_500_000, end_us: 2_000_000 },
      { from: 12, to: 17, start_us: 2_100_000, end_us: 2_900_000 },
    ])
  })

  it('falls back to spreading time by word length once the text or the length changed', () => {
    const t = timing('Hello world', 2_000_000, [
      { text: 'Hello', start_us: 0, end_us: 100_000 },
      { text: 'world', start_us: 1_900_000, end_us: 2_000_000 },
    ])
    const edited = karaokeWords('Hi world', 2_000_000, t)
    const trimmed = karaokeWords('Hello world', 1_000_000, t)
    // Estimated: each word's share of the span follows its character count.
    expect(edited).toEqual([
      { from: 0, to: 2, start_us: 0, end_us: 571_429 },
      { from: 3, to: 8, start_us: 571_429, end_us: 2_000_000 },
    ])
    expect(trimmed.map((w) => w.start_us)).toEqual([0, 500_000])
  })

  it('lights unspaced CJK text one character at a time', () => {
    expect(karaokeWords('你好', 1_000_000, null)).toEqual([
      { from: 0, to: 1, start_us: 0, end_us: 500_000 },
      { from: 1, to: 2, start_us: 500_000, end_us: 1_000_000 },
    ])
  })

  it('keeps the recorded timing when a line break was laid inside a word', () => {
    const timing = { version: 1, text: '東京タワー', duration_us: 1_000_000, provenance: 'exact', words: [{ text: '東京タワー', start_us: 100_000, end_us: 900_000 }] }
    expect(karaokeWords('東京\nタワー', 1_000_000, timing)).toEqual([{ from: 0, to: 6, start_us: 100_000, end_us: 900_000 }])
  })

  it('lights CJK punctuation with the character before it, an opening bracket with the one after', () => {
    expect(karaokeWords('字。好', 300_000, null).map((w) => [w.from, w.to])).toEqual([[0, 2], [2, 3]])
    expect(karaokeWords('字「好」', 300_000, null).map((w) => [w.from, w.to])).toEqual([[0, 1], [1, 4]])
    expect(karaokeWords('OK。好', 300_000, null).map((w) => [w.from, w.to])).toEqual([[0, 3], [3, 4]])
    expect(karaokeWords('say "hi" now', 300_000, null).map((w) => [w.from, w.to])).toEqual([[0, 3], [4, 8], [9, 12]])
  })

  it('drops the recorded timing once a space moved within Latin text', () => {
    const timing = { version: 1, text: 'the rapist', duration_us: 1_000_000, provenance: 'exact', words: [{ text: 'the', start_us: 0, end_us: 400_000 }, { text: 'rapist', start_us: 400_000, end_us: 1_000_000 }] }
    expect(karaokeWords('therapist', 1_000_000, timing)).toEqual([{ from: 0, to: 9, start_us: 0, end_us: 1_000_000 }])
  })

  it('keeps the recorded timing for a repeated word broken by a line', () => {
    const timing = { version: 1, text: '東京東京', duration_us: 1_000_000, provenance: 'exact', words: [{ text: '東京', start_us: 0, end_us: 500_000 }, { text: '東京', start_us: 500_000, end_us: 1_000_000 }] }
    expect(karaokeWords('東\n京東京', 1_000_000, timing).map((w) => [w.from, w.to, w.start_us])).toEqual([[0, 3, 0], [3, 5, 500_000]])
  })

  it('has no words for empty text or a zero-length layer', () => {
    expect(karaokeWords('   ', 1_000_000, null)).toEqual([])
    expect(karaokeWords('word', 0, null)).toEqual([])
  })
})

describe('karaokeRange', () => {
  const words = [
    { from: 0, to: 5, start_us: 0, end_us: 400_000 },
    { from: 6, to: 11, start_us: 1_000_000, end_us: 1_500_000 },
  ]
  it('Word lights the word being spoken and keeps it lit through the pause after it', () => {
    expect(karaokeRange(words, 'Word', 200_000)).toEqual([0, 5])
    expect(karaokeRange(words, 'Word', 700_000)).toEqual([0, 5])
    expect(karaokeRange(words, 'Word', 1_200_000)).toEqual([6, 11])
  })
  it('Fill lights everything spoken so far', () => {
    expect(karaokeRange(words, 'Fill', 1_200_000)).toEqual([0, 11])
  })
  it('lights nothing before the first word starts', () => {
    expect(karaokeRange([{ from: 0, to: 2, start_us: 500_000, end_us: 900_000 }], 'Word', 100_000)).toBeNull()
  })
})
