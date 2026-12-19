// What a project font file draws, read from its own tables, and the files a
// project refuses as fonts.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { FONT_FILE_MAX_BYTES, readFontFile, readFontPath } from './fontFile'
import { readPooledFont } from './pooledFontFile'

const LIB = path.resolve(__dirname, '../../../assets/fonts/library')
const lib = (f: string) => readFileSync(path.join(LIB, f))

function tableAt(b: Buffer, tag: string): number {
  for (let i = 0; i < b.readUInt16BE(4); i++) if (b.toString('latin1', 12 + 16 * i, 16 + 16 * i) === tag) return b.readUInt32BE(12 + 16 * i + 8)
  throw new Error(`no ${tag}`)
}

describe('readFontFile', () => {
  it('reads a variable face as its family over the weight axis', () => {
    expect(readFontFile(lib('Inter.ttf'))).toEqual({ ok: true, font: { family: 'Inter', weight: [100, 900], italic: false } })
  })

  it('reads a static face at its own weight, under the family its other weights share', () => {
    expect(readFontFile(lib('PTSans-Bold.ttf'))).toEqual({ ok: true, font: { family: 'PT Sans', weight: [700, 700], italic: false } })
  })

  it('reads the italic bit', () => {
    const b = Buffer.from(lib('PTSans.ttf'))
    const os2 = tableAt(b, 'OS/2')
    b.writeUInt16BE(b.readUInt16BE(os2 + 62) | 1, os2 + 62)
    expect(readFontFile(b)).toMatchObject({ ok: true, font: { family: 'PT Sans', italic: true } })
  })

  it('refuses web fonts, collections, other files and truncated ones, naming why', () => {
    const woff2 = readFileSync(path.resolve(__dirname, '../../../assets/fonts/LiberationSans-Regular.woff2'))
    expect(readFontFile(woff2)).toMatchObject({ ok: false, reason: 'web_font' })
    expect(readFontFile(Buffer.concat([Buffer.from('ttcf'), Buffer.alloc(32)]))).toMatchObject({ ok: false, reason: 'collection' })
    expect(readFontFile(Buffer.from('not a font at all, just some text'))).toMatchObject({ ok: false, reason: 'not_a_font' })
    // A header that claims more tables than the file holds.
    const head = Buffer.alloc(12); head.writeUInt32BE(0x00010000, 0); head.writeUInt16BE(400, 4)
    expect(readFontFile(head)).toMatchObject({ ok: false, reason: 'not_a_font' })
    // Every byte after the table directory cut away: no table reads.
    const cut = lib('Inter.ttf').subarray(0, 12 + 16 * lib('Inter.ttf').readUInt16BE(4))
    expect(readFontFile(cut)).toMatchObject({ ok: false, reason: 'no_family' })
  })

  it('refuses a family name a layer could not name', () => {
    const b = Buffer.from(lib('Lobster.ttf'))
    const name = tableAt(b, 'name')
    const count = b.readUInt16BE(name + 2), storage = name + b.readUInt16BE(name + 4)
    for (let i = 0; i < count; i++) {
      const rec = name + 6 + i * 12
      if (b.readUInt16BE(rec + 6) !== 1 && b.readUInt16BE(rec + 6) !== 16) continue
      const off = storage + b.readUInt16BE(rec + 10)
      // A comma in place of the family's second character, in either encoding.
      if (b.readUInt16BE(rec) === 1) b.write(',', off + 1, 'latin1'); else b.writeUInt16BE(0x2c, off + 2)
    }
    expect(readFontFile(b)).toMatchObject({ ok: false, reason: 'no_family' })
  })

  it('refuses an oversized file before reading it', async () => {
    expect(readFontFile(Buffer.alloc(FONT_FILE_MAX_BYTES + 1))).toMatchObject({ ok: false, reason: 'too_large' })
    const dir = mkdtempSync(path.join(tmpdir(), 'font-size-'))
    try {
      const big = path.join(dir, 'big.ttf')
      writeFileSync(big, Buffer.alloc(FONT_FILE_MAX_BYTES + 1))
      expect(await readFontPath(big)).toMatchObject({ ok: false, reason: 'too_large' })
    } finally { rmSync(dir, { recursive: true }) }
  })
})

describe('readPooledFont', () => {
  const item = (over: Record<string, unknown>) => ({ id: 'm', kind: 'Font', path_abs: path.join(LIB, 'Lobster.ttf'), metadata: { font: { family: 'Lobster', weight: [400, 400], italic: false } }, ...over })

  it('serves a Font item\'s pooled file and nothing else', async () => {
    const pool = (m: Record<string, unknown>) => ({ media_pool: { m } }) as never
    expect((await readPooledFont(pool(item({}))!, 'm'))?.equals(lib('Lobster.ttf'))).toBe(true)
    expect(await readPooledFont(pool(item({})), 'other')).toBeNull()
    expect(await readPooledFont(pool(item({ kind: 'Image' })), 'm')).toBeNull()
    expect(await readPooledFont(pool(item({ metadata: { font: { family: 'a,b', weight: [400, 400], italic: false } } })), 'm')).toBeNull()
    // A Font item whose file is no longer a font (replaced outside the app).
    expect(await readPooledFont(pool(item({ path_abs: path.resolve(__dirname, 'fontFile.ts') })), 'm')).toBeNull()
    expect(await readPooledFont(pool(item({ path_abs: path.join(LIB, 'missing.ttf') })), 'm')).toBeNull()
    expect(await readPooledFont(null, 'm')).toBeNull()
    // A record naming another family than its file: never registered under the borrowed name.
    expect(await readPooledFont(pool(item({ metadata: { font: { family: 'Inter', weight: [400, 400], italic: false } } })), 'm')).toBeNull()
    // A FIFO: opened without waiting for a writer, then refused.
    const dir = mkdtempSync(path.join(tmpdir(), 'font-fifo-'))
    try {
      execFileSync('mkfifo', [path.join(dir, 'pipe.ttf')])
      expect(await readPooledFont(pool(item({ path_abs: path.join(dir, 'pipe.ttf') })), 'm')).toBeNull()
    } finally { rmSync(dir, { recursive: true }) }
    // Not a regular file: refused before any read.
    expect(await readPooledFont(pool(item({ path_abs: '/dev/zero' })), 'm')).toBeNull()
  })
})
