// Finding moments by what is said and what is seen.
import { describe, expect, it } from 'vitest'
import { matchText, searchMoments, textMomentAt, type DescriptionSource, type TextSource } from './momentSearch'

const caption = (content: string, over: Partial<TextSource> = {}): TextSource => ({
  kind: 'caption', composition_id: 'c', layer_id: 'L1', t_start_us: 10_000_000, t_end_us: 12_000_000, content, timing: null, ...over,
})
const shot = (text: string, over: Partial<DescriptionSource> = {}): DescriptionSource => ({
  kind: 'shot', composition_id: 'c', layer_id: 'V1', t_start_us: 3_000_000, t_end_us: 5_000_000, text, tags: [], ...over,
})

describe('matchText', () => {
  it('finds a phrase regardless of case, accents and spacing, at its place in the original', () => {
    expect(matchText('Café  au LAIT, please', 'cafe au lait')).toEqual({ at: 0, score: 1 })
    expect(matchText('Say Crème brûlée now', 'creme brulee')).toEqual({ at: 4, score: 1 })
  })
  it('matches from the start of a word, never inside one', () => {
    expect(matchText('concatenate the cat', 'cat')).toEqual({ at: 16, score: 1 })
    expect(matchText('scarred carpet', 'red car')).toBeNull()
    // A word still being typed finds its whole word, below a whole-word hit.
    expect(matchText('the treasure map', 'treas')).toEqual({ at: 4, score: 0.8 })
    // Unspaced scripts have a word edge at every character.
    expect(matchText('字幕第一行', '一行')).toEqual({ at: 3, score: 1 })
    expect(matchText('สวัสดีครับ ผมชื่อ', 'ครับ')).toEqual({ at: 6, score: 1 })
  })
  it('folds punctuation into space and ß, ς into ss, σ', () => {
    expect(matchText('Hello, world!', 'hello world')).toEqual({ at: 0, score: 1 })
    expect(matchText('Die Straße', 'strasse')).toEqual({ at: 4, score: 1 })
    expect(matchText('λόγος', 'λογοσ')).toEqual({ at: 0, score: 1 })
    // Compatibility characters fold to lower case too.
    expect(matchText('Perfume № 5', 'no 5')).toEqual({ at: 8, score: 1 })
  })
  it('scores every word present in any order below the exact phrase', () => {
    expect(matchText('the red big balloon', 'balloon red')).toEqual({ at: 4, score: 0.6 })
    expect(matchText('the bored balloon', 'balloon red')).toBeNull()
    expect(matchText('the red balloon', 'blue balloon')).toBeNull()
    expect(matchText('anything', '   ')).toBeNull()
  })
})

describe('textMomentAt', () => {
  it('uses words already timed, else estimates by word length', () => {
    const t = caption('ab cd', { t_start_us: 0, t_end_us: 1_000_000 })
    expect(textMomentAt(t, 'cd')).toEqual({ t_us: 500_000, t_end_us: 1_000_000 })
    expect(textMomentAt({ ...t, words: [{ from: 0, to: 2, start_us: 0, end_us: 100_000 }, { from: 3, to: 5, start_us: 900_000, end_us: 950_000 }] }, 'cd'))
      .toEqual({ t_us: 900_000, t_end_us: 950_000 })
    expect(textMomentAt(t, 'zz')).toBeNull()
  })
})

describe('searchMoments', () => {
  it('lands a caption hit on the spoken word, from the transcript timing', () => {
    const timing = { version: 1, text: 'we found the treasure', duration_us: 2_000_000, provenance: 'exact', words: [
      { text: 'we', start_us: 0, end_us: 200_000 }, { text: 'found', start_us: 300_000, end_us: 600_000 },
      { text: 'the', start_us: 700_000, end_us: 800_000 }, { text: 'treasure', start_us: 1_400_000, end_us: 1_900_000 },
    ] }
    expect(searchMoments('treasure', [caption('we found the treasure', { timing })], [])).toEqual([
      { kind: 'caption', composition_id: 'c', layer_id: 'L1', t_us: 11_400_000, t_end_us: 11_900_000, text: 'we found the treasure', score: 1 },
    ])
  })

  it('finds a shot by its prose or its tags, at the described span', () => {
    const hits = searchMoments('drone', [], [shot('Aerial view over a harbour', { tags: ['drone', 'wide'] }), shot('A cat on a sofa')])
    expect(hits).toMatchObject([{ kind: 'shot', layer_id: 'V1', t_us: 3_000_000, t_end_us: 5_000_000 }])
  })

  it('finds a description by two of its tags together', () => {
    expect(searchMoments('drone wide', [], [shot('Over a harbour', { tags: ['drone', 'wide'] })])).toMatchObject([{ kind: 'shot', score: 0.6 }])
  })

  it('ranks the exact phrase first, then by time, and honours kinds and limit', () => {
    const texts = [caption('red then balloon', { layer_id: 'A', t_start_us: 0, t_end_us: 1_000_000 }), caption('a red balloon', { layer_id: 'B', t_start_us: 5_000_000, t_end_us: 6_000_000 })]
    expect(searchMoments('red balloon', texts, []).map((m) => m.layer_id)).toEqual(['B', 'A'])
    expect(searchMoments('red balloon', texts, [], { limit: 1 })).toHaveLength(1)
    expect(searchMoments('red balloon', texts, [], { kinds: ['shot'] })).toEqual([])
  })
})
