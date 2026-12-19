// The karaoke highlight as Pixi tagged text over the plain text's own lines.
import { describe, expect, it } from 'vitest'
import { karaokeMarkup, karaokeTag } from './karaokeMarkup'

describe('karaokeMarkup', () => {
  it('wraps the lit span over the lines the plain text wraps into', () => {
    expect(karaokeMarkup('one two three', ['one two', 'three'], [4, 13], 'k')).toBe('one <k>two</k>\n<k>three</k>')
  })

  it('keeps a CJK caption on the lines it wrapped into unlit', () => {
    expect(karaokeMarkup('你好世界', ['你好', '世界'], [1, 2], 'k')).toBe('你<k>好</k>\n世界')
  })

  it('declines when a line is not part of the text, so the caller draws it unlit', () => {
    expect(karaokeMarkup('abc', ['xyz'], [0, 1], 'k')).toBeNull()
  })
})

describe('karaokeTag', () => {
  it('picks a tag the text cannot open or close', () => {
    expect(karaokeTag('plain')).toBe('k')
    expect(karaokeTag('a <k> b </k1>')).toBe('k2')
    // Pixi trims space inside the brackets, so these are tags `k` and `k1` too.
    expect(karaokeTag('hi < k>x</ k > <k1 >')).toBe('k2')
    expect(karaokeTag('a <kite> b')).toBe('k')
  })
})
