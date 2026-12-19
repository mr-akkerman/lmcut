// The font library's list against the files that ship: every face exists,
// names its own family, draws Cyrillic and Latin, and every family carries
// its license.
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { FONT_CATEGORIES, FONT_LIBRARY, familyLeaves, libraryFamily, weightRange } from '../../shared/fontLibrary'

const DIR = path.resolve(__dirname, '../../../assets/fonts/library')

/** The sfnt tables of a TrueType/OpenType file: tag → [offset, length]. */
function tables(b: Buffer): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>()
  for (let i = 0; i < b.readUInt16BE(4); i++) {
    const at = 12 + 16 * i
    out.set(b.toString('latin1', at, at + 4), [b.readUInt32BE(at + 8), b.readUInt32BE(at + 12)])
  }
  return out
}

/** The Windows English typographic family (name 16), else the family (1). */
function familyName(b: Buffer): string {
  const [o] = tables(b).get('name')!
  const count = b.readUInt16BE(o + 2), strings = o + b.readUInt16BE(o + 4)
  const found = new Map<number, string>()
  for (let i = 0; i < count; i++) {
    const r = o + 6 + 12 * i
    if (b.readUInt16BE(r) !== 3 || b.readUInt16BE(r + 4) !== 0x409) continue
    const raw = b.subarray(strings + b.readUInt16BE(r + 10), strings + b.readUInt16BE(r + 10) + b.readUInt16BE(r + 8))
    found.set(b.readUInt16BE(r + 6), Buffer.from(raw).swap16().toString('utf16le'))
  }
  return found.get(16) ?? found.get(1)!
}

/** Whether the font maps every code point of `cps` (cmap format 4 or 12). */
function covers(b: Buffer, cps: number[]): boolean {
  const [o] = tables(b).get('cmap')!
  const ranges: Array<[number, number]> = []
  for (let i = 0; i < b.readUInt16BE(o + 2); i++) {
    const sub = o + b.readUInt32BE(o + 4 + 8 * i + 4), fmt = b.readUInt16BE(sub)
    if (fmt === 4) {
      const seg = b.readUInt16BE(sub + 6) / 2
      for (let k = 0; k < seg; k++) ranges.push([b.readUInt16BE(sub + 16 + 2 * seg + 2 * k), b.readUInt16BE(sub + 14 + 2 * k)])
    } else if (fmt === 12) {
      for (let k = 0; k < b.readUInt32BE(sub + 12); k++) ranges.push([b.readUInt32BE(sub + 16 + 12 * k), b.readUInt32BE(sub + 20 + 12 * k)])
    }
  }
  return cps.every((c) => ranges.some(([lo, hi]) => c >= lo && c <= hi))
}

const NEEDED = [...'AZaz', 'АЯаяЁё'].flatMap((x) => [...x].map((c) => c.codePointAt(0)!))
  .concat(Array.from({ length: 0x450 - 0x410 }, (_, i) => 0x410 + i))

describe('font library', () => {
  it('lists unique families in known categories, each with at least one face', () => {
    expect(new Set(FONT_LIBRARY.map((f) => f.family.toLowerCase())).size).toBe(FONT_LIBRARY.length)
    for (const f of FONT_LIBRARY) {
      expect(FONT_CATEGORIES).toContain(f.category)
      expect(f.faces.length).toBeGreaterThan(0)
      for (const face of f.faces) expect(face.weight[0]).toBeLessThanOrEqual(face.weight[1])
    }
    for (const c of FONT_CATEGORIES) expect(FONT_LIBRARY.some((f) => f.category === c)).toBe(true)
  })

  it('ships every listed file, and nothing unlisted', () => {
    const listed = FONT_LIBRARY.flatMap((f) => f.faces.map((x) => x.file)).sort()
    expect(readdirSync(DIR).filter((f) => f.endsWith('.ttf')).sort()).toEqual(listed)
  })

  it('every face names its own family and draws Latin and Cyrillic', () => {
    for (const f of FONT_LIBRARY) for (const face of f.faces) {
      const bytes = readFileSync(path.join(DIR, face.file))
      expect(familyName(bytes), face.file).toBe(f.family)
      expect(covers(bytes, NEEDED), face.file).toBe(true)
    }
  })

  it('every family carries its Open Font License', () => {
    for (const f of FONT_LIBRARY) {
      const text = readFileSync(path.join(DIR, 'licenses', `${f.family.replace(/ /g, '')}-OFL.txt`), 'utf8')
      expect(text).toContain('SIL OPEN FONT LICENSE')
    }
  })

  it('finds a family by name case aside, and the leaves of a fallback chain', () => {
    expect(libraryFamily(' montserrat ')?.family).toBe('Montserrat')
    expect(libraryFamily('Comic Sans')).toBeUndefined()
    expect(familyLeaves('"PT Sans", Liberation Sans, \'Noto Sans SC\'')).toEqual(['PT Sans', 'Liberation Sans', 'Noto Sans SC'])
    expect(weightRange(libraryFamily('PT Sans')!)).toEqual([400, 700])
  })
})
