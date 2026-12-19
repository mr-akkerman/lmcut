// match_look's transfer: it moves a target toward a reference, leaves a
// picture matched to itself alone, keeps highlights out of clip, softens the
// change on skin, and scales with strength.
import { describe, expect, it } from 'vitest'
import { applyCube, parseCube } from './cube'
import { toLab } from './analyze'
import { fitTransfer, labSummary, lookDistance, lookSamples, MATCH_LUT_SIZE, samplesThroughCube, transferCube, transferLab } from './transfer'

/** A gradient picture: lightness across, a fixed tint on top. */
function picture(tint: [number, number, number], w = 64, h = 32) {
  const data = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = (x / (w - 1)) * 0.8 + (y / (h - 1)) * 0.2
    const i = (y * w + x) * 4
    for (let c = 0; c < 3; c++) data[i + c] = Math.round(Math.min(1, v * tint[c]!) * 255)
    data[i + 3] = 255
  }
  return { width: w, height: h, data }
}

const cool = picture([0.8, 0.95, 1.15])
const warm = picture([1.15, 0.95, 0.7])

describe('match_look transfer', () => {
  it('leaves a picture matched to itself unchanged', () => {
    const s = lookSamples(cool)
    const lut = parseCube(transferCube(fitTransfer(s, s, 1), 'self'))
    expect(lut.ok && lut.lut.size).toBe(MATCH_LUT_SIZE)
    if (!lut.ok) return
    for (const rgb of [[0.2, 0.4, 0.6], [0.5, 0.5, 0.5], [0.9, 0.3, 0.1]] as const) {
      const o = applyCube(lut.lut, rgb)
      for (let c = 0; c < 3; c++) expect(Math.abs(o[c]! - rgb[c]!)).toBeLessThan(0.03)
    }
  })

  it('moves a cool target toward a warm reference', () => {
    const t = lookSamples(cool), r = lookSamples(warm)
    const text = transferCube(fitTransfer(t, r, 1), 'warm')
    const before = labSummary(t), after = labSummary(samplesThroughCube(t, text)), ref = labSummary(r)
    expect(after.b_mean).toBeGreaterThan(before.b_mean)
    expect(lookDistance(after, ref)).toBeLessThan(lookDistance(before, ref) / 2)
  })

  it('scales with strength: none is identity, half lands between', () => {
    const t = lookSamples(cool), r = lookSamples(warm)
    const none = labSummary(samplesThroughCube(t, transferCube(fitTransfer(t, r, 0), 'none')))
    const half = labSummary(samplesThroughCube(t, transferCube(fitTransfer(t, r, 0.5), 'half')))
    const full = labSummary(samplesThroughCube(t, transferCube(fitTransfer(t, r, 1), 'full')))
    const before = labSummary(t)
    expect(Math.abs(none.b_mean - before.b_mean)).toBeLessThan(0.5)
    expect(half.b_mean).toBeGreaterThan(none.b_mean)
    expect(half.b_mean).toBeLessThan(full.b_mean)
  })

  it('keeps white below clip and eases the top of the range back to identity', () => {
    const dark = picture([0.5, 0.5, 0.5]), bright = picture([1.25, 1.25, 1.25])
    const m = fitTransfer(lookSamples(dark), lookSamples(bright), 1)
    expect(transferLab(m, 100, 0, 0)[0]).toBeCloseTo(100, 5)
    expect(transferLab(m, 96, 0, 0)[0]).toBeLessThan(100)
    expect(transferLab(m, 87, 0, 0)[0]).toBeLessThanOrEqual(95)
    // The midtones do lift toward the brighter reference.
    expect(transferLab(m, 40, 0, 0)[0]).toBeGreaterThan(40)
  })

  it('changes a skin tone less than a sky of the same shift', () => {
    const m = fitTransfer(lookSamples(warm), lookSamples(cool), 1)
    const skin = toLab(0.85, 0.62, 0.5), sky = toLab(0.45, 0.6, 0.85)
    const shift = (lab: [number, number, number]) => { const o = transferLab(m, ...lab); return Math.hypot(o[1] - lab[1], o[2] - lab[2]) }
    expect(shift(skin)).toBeLessThan(shift(sky))
  })

  it('keeps the lightness curve increasing over 0..100, whatever the pair', () => {
    const flat = { width: 16, height: 16, data: new Uint8Array(16 * 16 * 4).map((_, i) => (i % 4 === 3 ? 255 : 30)) }
    const pairs = [[picture([0.5, 0.5, 0.5]), picture([1.25, 1.25, 1.25])], [picture([1.25, 1.25, 1.25]), picture([0.4, 0.4, 0.4])], [cool, warm], [flat, warm]] as const
    for (const [t, r] of pairs) {
      const m = fitTransfer(lookSamples(t), lookSamples(r), 1)
      let prev = -1
      for (let L = 0; L <= 100; L += 0.5) {
        const y = transferLab(m, L, 0, 0)[0]
        expect(y, `L=${L}`).toBeGreaterThanOrEqual(prev - 1e-9)
        expect(y).toBeLessThanOrEqual(100)
        prev = y
      }
      expect(transferLab(m, 87, 0, 0)[0]).toBeLessThanOrEqual(95)
    }
  })

  it('maps a flat target to the reference median, not to its brightest quantile', () => {
    const grey = { width: 16, height: 16, data: new Uint8Array(16 * 16 * 4).map((_, i) => (i % 4 === 3 ? 255 : 119)) }
    const m = fitTransfer(lookSamples(grey), lookSamples(picture([1, 1, 1])), 1)
    const L = toLab(119 / 255, 119 / 255, 119 / 255)[0]
    expect(Math.abs(transferLab(m, L, 0, 0)[0] - 50)).toBeLessThan(12)
  })

  it('weighs the effect intensity into what the target looks like after', () => {
    const t = lookSamples(cool), text = transferCube(fitTransfer(t, lookSamples(warm), 1), 'w')
    const full = labSummary(samplesThroughCube(t, text)), half = labSummary(samplesThroughCube(t, text, 0.5)), none = labSummary(samplesThroughCube(t, text, 0))
    expect(none.b_mean).toBeCloseTo(labSummary(t).b_mean, 1)
    expect(half.b_mean).toBeGreaterThan(none.b_mean)
    expect(half.b_mean).toBeLessThan(full.b_mean)
  })

  it('reads a malformed picture as no pixels', () => {
    expect(lookSamples({ width: 4, height: 4, data: new Uint8Array(8) }).count).toBe(0)
    expect(labSummary({ rgb: new Float32Array(0), lab: new Float32Array(0), count: 0 }).l_mean).toBe(0)
  })

  it('refuses a region with too few opaque pixels', () => {
    const empty = { width: 8, height: 8, data: new Uint8Array(8 * 8 * 4) }
    expect(() => fitTransfer(lookSamples(empty), lookSamples(warm), 1)).toThrow(/target has 0 opaque pixels/)
  })
})
