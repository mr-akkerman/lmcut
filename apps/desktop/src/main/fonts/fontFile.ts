// A font file a project imports: what it draws, read from its own tables,
// or why it cannot be a project font. docs/captions.md § Fonts; ADR 0173.
//
// Every read is bounds-checked against the buffer and the table it belongs
// to, so a truncated or hostile file answers a refusal, never a throw.

import { FONT_FAMILY_MAX, nameableFamily, type MediaFontMetadata } from '../../shared/pooledFont'

export type FontFaceMeta = MediaFontMetadata

export type FontFileRefusal = 'too_large' | 'web_font' | 'collection' | 'not_a_font' | 'no_family'
export type FontFileRead = { ok: true; font: FontFaceMeta } | { ok: false; reason: FontFileRefusal; message: string }

/** A project font past this is refused: real faces, CJK included, sit well under it. */
export const FONT_FILE_MAX_BYTES = 32 * 1024 * 1024

const refuse = (reason: FontFileRefusal, message: string): FontFileRead => ({ ok: false, reason, message })

/** Read a `.ttf` / `.otf` file's family, weights and slant. */
export function readFontFile(buf: Buffer): FontFileRead {
  if (buf.length > FONT_FILE_MAX_BYTES) return refuse('too_large', `the font file is ${Math.ceil(buf.length / 1048576)} MB; project fonts are limited to ${FONT_FILE_MAX_BYTES / 1048576} MB`)
  if (buf.length < 12) return refuse('not_a_font', 'the file is not a TrueType or OpenType font')
  const tag = buf.toString('latin1', 0, 4)
  if (tag === 'wOFF' || tag === 'wOF2') return refuse('web_font', 'WOFF / WOFF2 web fonts are not imported; convert the font to .ttf or .otf')
  if (tag === 'ttcf') return refuse('collection', 'a font collection (.ttc) holds several fonts; import one face as .ttf or .otf')
  if (tag !== 'true' && tag !== 'OTTO' && buf.readUInt32BE(0) !== 0x00010000) return refuse('not_a_font', 'the file is not a TrueType or OpenType font')

  const tables = new Map<string, { off: number; len: number }>()
  const count = buf.readUInt16BE(4)
  if (12 + count * 16 > buf.length) return refuse('not_a_font', 'the font file is truncated')
  for (let i = 0; i < count; i++) {
    const rec = 12 + i * 16
    const off = buf.readUInt32BE(rec + 8), len = buf.readUInt32BE(rec + 12)
    if (off + len <= buf.length) tables.set(buf.toString('latin1', rec, rec + 4), { off, len })
  }
  const family = readFamily(buf, tables.get('name'))
  if (!family) return refuse('no_family', 'the font names no family, so a layer could not name it')
  if (!nameableFamily(family)) return refuse('no_family', `the font's family name "${family.slice(0, FONT_FAMILY_MAX)}" cannot be named by a layer (no commas, quotes or control characters, at most ${FONT_FAMILY_MAX} characters)`)

  const os2 = tables.get('OS/2'), head = tables.get('head')
  let weight = 400, italic = false
  if (os2 && os2.len >= 64) {
    const w = buf.readUInt16BE(os2.off + 4)
    if (w >= 1 && w <= 1000) weight = w
    italic = (buf.readUInt16BE(os2.off + 62) & 1) !== 0
  } else if (head && head.len >= 46) {
    italic = (buf.readUInt16BE(head.off + 44) & 2) !== 0
  }
  return { ok: true, font: { family, weight: readWeightAxis(buf, tables.get('fvar')) ?? [weight, weight], italic } }
}

/** The typographic family (nameID 16) when present, else the family (1), so
 *  every weight of a family names one family; Windows records first. */
function readFamily(buf: Buffer, t: { off: number; len: number } | undefined): string | null {
  if (!t || t.len < 6) return null
  const end = t.off + t.len
  const count = buf.readUInt16BE(t.off + 2)
  const storage = t.off + buf.readUInt16BE(t.off + 4)
  if (t.off + 6 + count * 12 > end) return null
  const found = new Map<string, string>()
  for (let i = 0; i < count; i++) {
    const rec = t.off + 6 + i * 12
    const platform = buf.readUInt16BE(rec), nameId = buf.readUInt16BE(rec + 6)
    if (nameId !== 1 && nameId !== 16) continue
    // Decided before any decoding: a table may repeat a record 65535 times.
    const key = `${nameId}:${platform === 3 ? 'w' : 'o'}`
    if (found.has(key)) continue
    const len = buf.readUInt16BE(rec + 8), off = storage + buf.readUInt16BE(rec + 10)
    // A name past this could never be a family a layer names.
    if (off + len > end || len > NAME_BYTES_MAX) continue
    const text = (platform === 1 ? buf.toString('latin1', off, off + len) : utf16be(buf.subarray(off, off + len))).trim()
    if (text) found.set(key, text)
  }
  return found.get('16:w') ?? found.get('16:o') ?? found.get('1:w') ?? found.get('1:o') ?? null
}

/** A variable font's `wght` axis range, clamped to CSS weights. */
function readWeightAxis(buf: Buffer, t: { off: number; len: number } | undefined): [number, number] | null {
  if (!t || t.len < 16) return null
  const end = t.off + t.len
  const axesAt = t.off + buf.readUInt16BE(t.off + 4)
  const axisCount = buf.readUInt16BE(t.off + 8), axisSize = buf.readUInt16BE(t.off + 10)
  if (axisSize < 20) return null
  for (let i = 0; i < axisCount; i++) {
    const rec = axesAt + i * axisSize
    if (rec + 20 > end) return null
    if (buf.toString('latin1', rec, rec + 4) !== 'wght') continue
    const clamp = (v: number) => Math.min(1000, Math.max(1, Math.round(v)))
    const lo = clamp(buf.readInt32BE(rec + 4) / 65536), hi = clamp(buf.readInt32BE(rec + 12) / 65536)
    return lo <= hi ? [lo, hi] : null
  }
  return null
}

const NAME_BYTES_MAX = FONT_FAMILY_MAX * 4
const UTF16BE = new TextDecoder('utf-16be')

function utf16be(b: Buffer): string {
  return UTF16BE.decode(b.subarray(0, b.length & ~1)).replace(/\0/g, '')
}

/** A font file's bytes, or why there are none: read through one descriptor
 *  that must be a regular file within the cap, so a device, a FIFO or a file
 *  swapped after a check is never read without bound. */
export async function readFontBytes(path: string): Promise<{ ok: true; bytes: Buffer } | { ok: false; reason: FontFileRefusal; message: string }> {
  const { open } = await import('node:fs/promises')
  const { constants } = await import('node:fs')
  // Non-blocking, so opening a FIFO returns at once and is refused below.
  const fh = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
  try {
    const st = await fh.stat()
    if (!st.isFile()) return { ok: false, reason: 'not_a_font', message: 'the path is not a regular file' }
    if (st.size > FONT_FILE_MAX_BYTES) return { ok: false, reason: 'too_large', message: `the font file is ${Math.ceil(st.size / 1048576)} MB; project fonts are limited to ${FONT_FILE_MAX_BYTES / 1048576} MB` }
    // One byte past the cap tells a file that grew since the stat.
    const buf = Buffer.alloc(st.size + 1)
    let got = 0
    for (;;) {
      const { bytesRead } = await fh.read(buf, got, buf.length - got, got)
      if (bytesRead === 0) break
      got += bytesRead
      if (got === buf.length) return { ok: false, reason: 'too_large', message: 'the font file changed while it was read' }
    }
    return { ok: true, bytes: buf.subarray(0, got) }
  } finally {
    await fh.close()
  }
}

/** `readFontFile` on a file on disk, refusing an oversized one before reading it. */
export async function readFontPath(path: string): Promise<FontFileRead> {
  const read = await readFontBytes(path)
  return read.ok ? readFontFile(read.bytes) : read
}
