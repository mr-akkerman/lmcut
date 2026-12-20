// The pixel size an encoded still declares in its own header, read before
// anything decodes it: a received project's still can be a small file that
// inflates to gigabytes ("decompression bomb"), and the pool's metadata is
// the sender's word. Only the formats a pooled still decodes whole here are
// recognised; anything else answers null and takes the bounded ffmpeg read.

/** Width and height from a PNG, JPEG, GIF or WebP header, or null. */
export function stillDimensions(b: Uint8Array): { width: number; height: number } | null {
  const u16be = (i: number) => (b[i]! << 8) | b[i + 1]!
  const u16le = (i: number) => b[i]! | (b[i + 1]! << 8)
  const u24le = (i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16)
  const u32be = (i: number) => ((b[i]! << 24) >>> 0) + ((b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!)
  const ascii = (i: number, s: string) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0))
  // PNG: the IHDR chunk is first, its size at bytes 16..24.
  if (b.length >= 24 && b[0] === 0x89 && ascii(1, 'PNG') && ascii(12, 'IHDR')) return { width: u32be(16), height: u32be(20) }
  if (b.length >= 10 && (ascii(0, 'GIF87a') || ascii(0, 'GIF89a'))) return { width: u16le(6), height: u16le(8) }
  if (b.length >= 30 && ascii(0, 'RIFF') && ascii(8, 'WEBP')) {
    if (ascii(12, 'VP8X')) return { width: u24le(24) + 1, height: u24le(27) + 1 }
    if (ascii(12, 'VP8L') && b[20] === 0x2f) {
      const v = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24)
      return { width: (v & 0x3fff) + 1, height: ((v >>> 14) & 0x3fff) + 1 }
    }
    if (ascii(12, 'VP8 ') && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff }
    return null
  }
  // JPEG: walk the markers to the first start-of-frame.
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null
      const m = b[i + 1]!
      if (m === 0xff) { i++; continue }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue }
      const sof = m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc
      if (sof) return { width: u16be(i + 7), height: u16be(i + 5) }
      if (m === 0xd9 || m === 0xda) return null
      i += 2 + u16be(i + 2)
    }
  }
  return null
}

/** The EXIF orientation (1–8) a JPEG declares in its APP1 segment, or 1 when
 *  it declares none. Electron's image decoder ignores the tag, so a portrait
 *  phone photo decodes lying on its side unless the pixels are turned. */
export function jpegOrientation(b: Uint8Array): number {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return 1
  const u16 = (i: number, le: boolean) => (le ? b[i]! | (b[i + 1]! << 8) : (b[i]! << 8) | b[i + 1]!)
  const u32 = (i: number, le: boolean) => (le ? (b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16)) + b[i + 3]! * 0x1000000 : b[i]! * 0x1000000 + ((b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!))
  let i = 2
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return 1
    const m = b[i + 1]!
    if (m === 0xff) { i++; continue }
    if (m === 0xd9 || m === 0xda) return 1
    // Markers with no length field.
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue }
    const len = u16(i + 2, false)
    if (len < 2 || i + 2 + len > b.length) return 1
    // APP1 "Exif\0\0", then a TIFF header and its first IFD.
    if (m === 0xe1 && len >= 16 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66 && b[i + 8] === 0 && b[i + 9] === 0) {
      const t = i + 10, end = i + 2 + len
      const le = b[t] === 0x49 && b[t + 1] === 0x49
      if (!le && !(b[t] === 0x4d && b[t + 1] === 0x4d)) return 1
      const ifd = t + u32(t + 4, le)
      if (ifd + 2 > end) return 1
      const n = u16(ifd, le)
      for (let k = 0; k < n; k++) {
        const e = ifd + 2 + k * 12
        if (e + 12 > end) return 1
        if (u16(e, le) === 0x0112) {
          const v = u16(e + 8, le)
          return v >= 1 && v <= 8 ? v : 1
        }
      }
      return 1
    }
    i += 2 + len
  }
  return 1
}

/** RGBA pixels turned upright for an EXIF orientation: 2–4 mirror or turn
 *  half way, 5–8 swap width and height. */
export function orientRgba(img: { width: number; height: number; data: Uint8Array }, orientation: number): { width: number; height: number; data: Uint8Array } {
  if (!Number.isInteger(orientation) || orientation < 2 || orientation > 8) return img
  const { width: w, height: h, data } = img
  const swap = orientation >= 5
  const W = swap ? h : w, H = swap ? w : h
  const out = new Uint8Array(data.length)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // The source pixel each upright pixel comes from (EXIF 2.32, 4.6.4).
      let sx: number, sy: number
      switch (orientation) {
        case 2: sx = w - 1 - x; sy = y; break
        case 3: sx = w - 1 - x; sy = h - 1 - y; break
        case 4: sx = x; sy = h - 1 - y; break
        case 5: sx = y; sy = x; break
        case 6: sx = y; sy = h - 1 - x; break
        case 7: sx = w - 1 - y; sy = h - 1 - x; break
        default: sx = w - 1 - y; sy = x; break
      }
      const s = (sy * w + sx) * 4, d = (y * W + x) * 4
      out[d] = data[s]!; out[d + 1] = data[s + 1]!; out[d + 2] = data[s + 2]!; out[d + 3] = data[s + 3]!
    }
  }
  return { width: W, height: H, data: out }
}
