// A still's declared size comes from its own header bytes, for each format
// decoded whole, and anything unrecognised answers null.
import { describe, expect, it } from 'vitest'
import { jpegOrientation, orientRgba, stillDimensions } from './stillHeader'

const bytes = (...parts: Array<string | number[]>) => new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)))

describe('stillDimensions', () => {
  it('reads PNG, GIF, JPEG and WebP headers', () => {
    expect(stillDimensions(bytes([0x89], 'PNG', [13, 10, 26, 10, 0, 0, 0, 13], 'IHDR', [0, 0, 0x4e, 0x20, 0, 0, 0x4e, 0x20]))).toEqual({ width: 20000, height: 20000 })
    expect(stillDimensions(bytes('GIF89a', [0x40, 0x01, 0xf0, 0x00]))).toEqual({ width: 320, height: 240 })
    // SOI, an APP0 of 4 bytes, then SOF0: precision, height 480, width 640.
    expect(stillDimensions(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0x01, 0xe0, 0x02, 0x80, 3, 0, 0]))).toEqual({ width: 640, height: 480 })
    expect(stillDimensions(bytes('RIFF', [0, 0, 0, 0], 'WEBP', 'VP8X', [10, 0, 0, 0, 0, 0, 0, 0], [0x7f, 0x02, 0], [0xdf, 0x01, 0], [0, 0]))).toEqual({ width: 640, height: 480 })
  })

  it('answers null for anything else', () => {
    expect(stillDimensions(bytes('BM', [0, 0, 0, 0]))).toBeNull()
    expect(stillDimensions(new Uint8Array(0))).toBeNull()
  })
})

/** A JPEG prefix: SOI, an APP1 Exif segment declaring `o` in either byte
 *  order, then end of image. */
function exifJpeg(o: number, le = false): Uint8Array {
  const u16 = (v: number) => (le ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff])
  const u32 = (v: number) => (le ? [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24] : [v >>> 24, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff])
  const tiff = [...(le ? [0x49, 0x49, 0x2a, 0] : [0x4d, 0x4d, 0, 0x2a]), ...u32(8), ...u16(1), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(o), 0, 0, ...u32(0)]
  const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload, 0xff, 0xd9])
}

describe('jpegOrientation', () => {
  it('reads the EXIF orientation in either byte order, and 1 when there is none', () => {
    expect(jpegOrientation(exifJpeg(6))).toBe(6)
    expect(jpegOrientation(exifJpeg(8, true))).toBe(8)
    expect(jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBe(1)
    expect(jpegOrientation(exifJpeg(42))).toBe(1)
    // A segment length past the end is not followed.
    expect(jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 0x45]))).toBe(1)
  })
})

describe('orientRgba', () => {
  // A 3×2 image whose six pixels differ in every channel:
  //   0 1 2
  //   3 4 5
  const img = { width: 3, height: 2, data: new Uint8Array([0, 1, 2, 3, 4, 5].flatMap((n) => [n, 10 + n, 20 + n, 30 + n])) }
  const grid = (r: { width: number; height: number; data: Uint8Array }) =>
    Array.from({ length: r.height }, (_, y) => Array.from({ length: r.width }, (_, x) => {
      const i = (y * r.width + x) * 4
      const n = r.data[i]!
      // Every channel moved together with its pixel.
      expect([r.data[i + 1], r.data[i + 2], r.data[i + 3]]).toEqual([10 + n, 20 + n, 30 + n])
      return n
    }))
  // The upright picture for each EXIF orientation, drawn by hand.
  const upright: Record<number, number[][]> = {
    1: [[0, 1, 2], [3, 4, 5]],
    2: [[2, 1, 0], [5, 4, 3]], // mirrored
    3: [[5, 4, 3], [2, 1, 0]], // half turn
    4: [[3, 4, 5], [0, 1, 2]], // flipped
    5: [[0, 3], [1, 4], [2, 5]], // transposed
    6: [[3, 0], [4, 1], [5, 2]], // a quarter turn clockwise (a portrait phone photo)
    7: [[5, 2], [4, 1], [3, 0]], // transversed
    8: [[2, 5], [1, 4], [0, 3]], // a quarter turn counter-clockwise
  }
  for (const [o, want] of Object.entries(upright)) {
    it(`turns orientation ${o} upright`, () => {
      expect(grid(orientRgba(img, Number(o)))).toEqual(want)
    })
  }
  it('leaves 1 and any value outside 1–8 untouched', () => {
    for (const o of [1, 0, 9, 2.5, Number.NaN]) expect(orientRgba(img, o)).toBe(img)
  })
})
