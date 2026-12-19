// The params block a frame packs: slots in declaration order, colour as three
// channels, then the frame context; the seed is stable per effect id.
import { describe, expect, it } from 'vitest'
import { FILTER_PARAM_SLOTS, FILTER_UNIFORM_FLOATS, filterParamDecls, filterSeed, packFilterUniforms, storedKeyCollision, storedParamKeys } from './contract'

describe('custom filter contract', () => {
  it('keeps declaration order and stores a colour as three scalars', () => {
    const decls = filterParamDecls({ amount: { kind: 'number' }, tint: { kind: 'color3' }, invert: { kind: 'toggle' } })
    expect(decls.map((d) => d.key)).toEqual(['amount', 'tint', 'invert'])
    expect(storedParamKeys(decls[1]!)).toEqual(['tint_r', 'tint_g', 'tint_b'])
    expect(storedKeyCollision(decls)).toBeNull()
    expect(storedKeyCollision([{ key: 'tint', kind: 'color3' }, { key: 'tint_r', kind: 'number' }])).toBe('tint_r')
  })

  it('packs slots and the frame context where the wrapper reads them', () => {
    const decls = filterParamDecls({ amount: { kind: 'number' }, tint: { kind: 'color3' } })
    const values: Record<string, number> = { amount: 0.5, tint_r: 1, tint_g: 0.25, tint_b: Number.NaN }
    const out = packFilterUniforms(decls, (k) => values[k] ?? 0, { time_s: 2, frame: 48, width: 1920, height: 1080, seed: 77 })
    expect(out.length).toBe(FILTER_UNIFORM_FLOATS)
    expect([...out.slice(0, 8)]).toEqual([0.5, 0, 0, 0, 1, 0.25, 0, 0])
    const f = FILTER_PARAM_SLOTS * 4
    expect([...out.slice(f, f + 8)]).toEqual([2, 48, 77, 0, 1920, 1080, 0, 0])
  })

  it('keeps every packed value finite as a float and the seed a 24-bit integer', () => {
    const decls = filterParamDecls({ big: { kind: 'number' } })
    const out = packFilterUniforms(decls, () => 1e40, { time_s: 0, frame: 0, width: 1, height: 1, seed: -5.5 })
    expect(out.every((v) => Number.isFinite(v))).toBe(true)
    expect(out[0]).toBe(1e6)
    expect(out[FILTER_PARAM_SLOTS * 4 + 2]).toBe(5)
  })

  it('derives a stable 24-bit seed per effect id', () => {
    const a = filterSeed('00000000-0000-4000-8000-000000000001')
    expect(a).toBe(filterSeed('00000000-0000-4000-8000-000000000001'))
    expect(a).not.toBe(filterSeed('00000000-0000-4000-8000-000000000002'))
    expect(a).toBeLessThan(2 ** 24)
    expect(Math.fround(a)).toBe(a)
  })
})
