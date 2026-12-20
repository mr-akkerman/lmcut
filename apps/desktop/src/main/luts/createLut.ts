// `create_lut { cube_text, name }` (ADR 0175): an agent with no file system
// makes a LUT from text. The text is parsed with the import's bounds before
// anything is written, the name is reduced to a safe file name, and the file
// goes through the ordinary import (copied into Media/, deduplicated).
import { createHash } from 'node:crypto'
import { mkdirSync, renameSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { CUBE_MAX_BYTES, parseCube } from '../../shared/look/cube'

/** Longest file stem `create_lut` writes, in characters and in UTF-8 bytes
 *  (a file name is at most 255 bytes, and the copy into Media/ adds to it). */
export const LUT_NAME_MAX = 80
export const LUT_NAME_MAX_BYTES = 150
/** Longest `name` argument read at all: past it the call is refused before
 *  any work is done on the string. */
export const LUT_NAME_ARG_MAX = 512

/** Names Windows reserves for devices, with or without an extension. */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i

/** `name` as a file stem: letters, digits, space, `-`, `_` and `.` only, no
 *  leading dot, no all-dot word, no trailing dot or space, at most 80
 *  characters and 150 UTF-8 bytes, never a Windows device name; `lut` when
 *  nothing is left. */
export function lutFileStem(name: string): string {
  // Path punctuation becomes a space, and a word of dots alone (`..`) goes.
  const words = name.slice(0, LUT_NAME_ARG_MAX).normalize('NFC').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').split(' ').filter((w) => w && !/^\.+$/.test(w))
  let stem = ''
  for (const ch of words.join(' ').replace(/^\.+/, '')) {
    if ([...stem].length >= LUT_NAME_MAX || Buffer.byteLength(stem + ch, 'utf8') > LUT_NAME_MAX_BYTES) break
    stem += ch
  }
  stem = stem.replace(/[. ]+$/, '')
  return !stem || WINDOWS_RESERVED.test(stem) ? 'lut' : stem
}

export type CubeTextCheck = { ok: true } | { ok: false; message: string }

/** Whether `text` is a `.cube` the import would take: within 8 MB and parsing
 *  as a table. Checked before anything is written. */
export function checkCubeText(text: string): CubeTextCheck {
  if (Buffer.byteLength(text, 'utf8') > CUBE_MAX_BYTES) return { ok: false, message: `cube_text is over ${CUBE_MAX_BYTES / 1048576} MB` }
  const parsed = parseCube(text)
  return parsed.ok ? { ok: true } : { ok: false, message: `cube_text is not a usable .cube LUT (${parsed.message})` }
}

/** Writes `text` to `<root>/<content hash>/<fileName>` (atomically, once per
 *  content) and returns the path. */
export async function stageGeneratedFile(root: string, fileName: string, text: string): Promise<string> {
  if (!fileName || /[/\\:\u0000-\u001f]/.test(fileName) || fileName.startsWith('.') || WINDOWS_RESERVED.test(fileName)) throw new Error(`unsafe generated file name ${fileName}`)
  const dir = join(root, createHash('sha256').update(text).digest('hex').slice(0, 32))
  const out = join(dir, fileName)
  if (existsSync(out)) return out
  mkdirSync(dir, { recursive: true })
  const tmp = `${out}.${process.pid}.tmp`
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, out)
  return out
}
