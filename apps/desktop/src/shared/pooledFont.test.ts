// The one rule every reader applies to a project file's font record.
import { describe, expect, it } from 'vitest'
import { nameableFamily, readFontMeta } from './pooledFont'

describe('readFontMeta', () => {
  it('accepts a well-formed record and trims its family', () => {
    expect(readFontMeta({ family: ' Brand Sans ', weight: [100, 900], italic: true })).toEqual({ family: 'Brand Sans', weight: [100, 900], italic: true })
  })

  it('refuses a record a hand edit made malformed', () => {
    for (const bad of [null, [], 'x', { family: '', weight: [400, 400], italic: false }, { family: 'A', weight: [500, 400], italic: false },
      { family: 'A', weight: [0, 400], italic: false }, { family: 'A', weight: [400, 400.5], italic: false }, { family: 'A', weight: [400], italic: false },
      { family: 'A', weight: [400, 400], italic: 'no' }, { family: 'x'.repeat(129), weight: [400, 400], italic: false }]) {
      expect(readFontMeta(bad)).toBeNull()
    }
  })

  it('refuses a family that would break a chain or pass for another name', () => {
    for (const family of ['A, B', 'A"B', "A'B", 'A\\B', 'A\nB', 'Inter​', '‮Inter', 'A B']) {
      expect(nameableFamily(family)).toBe(false)
      expect(readFontMeta({ family, weight: [400, 400], italic: false })).toBeNull()
    }
    expect(nameableFamily('Брендовый Гротеск')).toBe(true)
  })
})
