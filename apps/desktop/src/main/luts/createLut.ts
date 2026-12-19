// `create_lut { cube_text, name }` (ADR 0175): an agent with no file system
// makes a LUT from text. The text is parsed with the import's bounds before
// anything is written, the name is reduced to a safe file name, and the file
// goes through the ordinary import (copied into Media/, deduplicated).
import { createHash } from 'node:crypto'
import { mkdirSync, renameSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { CUBE_MAX_BYTES, parseCube } from '../../shared/look/cube'

/** Longest file stem `create_lut` writes. */
export const LUT_NAME_MAX = 80

/** `name` as a file stem: letters, digits, space, `-`, `_` and `.` only, no
 *  leading dot or all-dot word, at most 80 characters; `lut` when nothing is left. */
export function lutFileStem(name: string): string {
  // Path punctuation becomes a space, and a word of dots alone (`..`) goes.
  const words = name.normalize('NFC').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').split(' ').filter((w) => w && !/^\.+$/.test(w))
  const stem = [...words.join(' ').replace(/^\.+/, '')].slice(0, LUT_NAME_MAX).join('').trim()
  return stem || 'lut'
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
  if (fileName.includes('/') || fileName.includes('\\') || fileName.startsWith('.')) throw new Error(`unsafe generated file name ${fileName}`)
  const dir = join(root, createHash('sha256').update(text).digest('hex').slice(0, 32))
  const out = join(dir, fileName)
  if (existsSync(out)) return out
  mkdirSync(dir, { recursive: true })
  const tmp = `${out}.${process.pid}.tmp`
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, out)
  return out
}
