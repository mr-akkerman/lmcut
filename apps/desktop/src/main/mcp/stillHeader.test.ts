// A still's declared size comes from its own header bytes, for each format
// decoded whole, and anything unrecognised answers null.
import { describe, expect, it } from 'vitest'
import { stillDimensions } from './stillHeader'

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
