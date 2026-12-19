// The app's filter library (ADR 0177): filters and looks saved once and used
// in any project. Each entry is a folder `<root>/<entry_id>/` holding
// `entry.json`, the `.cube` files a look reads (`lut-<n>.cube`) and an
// optional `thumb.jpg`. An entry is self-contained: a look carries the
// filters and LUTs it uses under entry-local keys, which `use_from_library`
// remaps onto fresh project ids, so no project ever points into the library.
//
// Everything read back is checked again as strictly as an agent's input:
// the folder is the user's, and a file in it may have been edited or planted.
// Reads and writes stay inside the root, entry folders are named by uuid only,
// and a link anywhere in an entry is refused. docs/security.md.
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isInside } from '../fsGuard'
import { EFFECT_KINDS, effectParamSpecs } from '../../shared/effects/params'
import { isAudioKind } from '../../shared/audioEffects/catalog'
import { filterStoredSpecs } from '../../shared/filters/contract'
import { CUBE_MAX_BYTES, parseCube } from '../../shared/look/cube'
import type { CustomFilter, FilterMeta, EffectMask } from '../state/model'
import { effectMaskProblem, numberTrackProblem } from '../state/schema6Shapes'
import { parseFilterCategory, parseFilterMeta, parseFilterName, parseFilterParams, parseFilterSource } from './filterDefinition'
import { LOOK_EFFECTS_MAX } from './lookDefinition'

export const LIBRARY_ENTRIES_MAX = 500
export const LIBRARY_BYTES_MAX = 256 * 1024 * 1024
/** A filter's source is at most 64 KB and a look at most 16 filters. */
export const LIBRARY_ENTRY_JSON_MAX = 2 * 1024 * 1024
export const LIBRARY_THUMB_MAX = 512 * 1024
export const LIBRARY_ENTRY_FORMAT = 1

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const FILTER_KEY = /^f[0-9]{1,2}$/
const LUT_FILE = (n: number) => `lut-${n}.cube`
const ENTRY_FILE = 'entry.json'
const THUMB_FILE = 'thumb.jpg'

/** A filter as the library keeps it: a project filter without its revision. */
export type LibraryFilter = Omit<CustomFilter, 'revision'>

/** A look's template in the library: a project filter's kind is
 *  `custom.<key>` of the entry's `filters`, a LUT's asset `{ lut: <n> }` of
 *  its `luts`. */
export interface LibraryTemplate {
  kind: string
  enabled: boolean
  params: Record<string, import('../state/model').Animated<number>>
  asset?: { lut: number }
  mask?: EffectMask
}

export interface LibraryEntry {
  format: typeof LIBRARY_ENTRY_FORMAT
  entry_id: string
  type: 'filter' | 'look'
  name: string
  meta: FilterMeta
  saved_at: string
  filters: Record<string, LibraryFilter>
  look: { effects: LibraryTemplate[] } | null
  luts: Array<{ name: string }>
}

export type LibraryDraft = Omit<LibraryEntry, 'format' | 'entry_id' | 'saved_at'>

export class LibraryError extends Error {
  constructor(readonly code: 'not_found' | 'full' | 'invalid', message: string) { super(message) }
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** Why `v` is not a library entry stored in folder `id`, or null. */
export function libraryEntryProblem(v: unknown, id: string): string | null {
  try {
    if (!isObj(v)) return 'is not an object'
    const fields = ['format', 'entry_id', 'type', 'name', 'meta', 'saved_at', 'filters', 'look', 'luts']
    for (const k of Object.keys(v)) if (!fields.includes(k)) return `has an unknown field ${k}`
    if (v.format !== LIBRARY_ENTRY_FORMAT) return `format must be ${LIBRARY_ENTRY_FORMAT}`
    if (v.entry_id !== id) return 'entry_id does not match its folder'
    if (v.type !== 'filter' && v.type !== 'look') return 'type must be filter or look'
    parseFilterName(v.name)
    parseFilterMeta(v.meta, () => new Date(0), undefined, true)
    if (typeof v.saved_at !== 'string' || v.saved_at.length > 60) return 'saved_at must be a short string'
    if (!isObj(v.filters)) return 'filters must be an object'
    const keys = Object.keys(v.filters)
    if (keys.length > LOOK_EFFECTS_MAX) return `holds at most ${LOOK_EFFECTS_MAX} filters`
    for (const k of keys) {
      const f = v.filters[k]
      if (!FILTER_KEY.test(k) || !isObj(f)) return `filters.${k} is malformed`
      for (const fk of Object.keys(f)) if (!['name', 'category', 'source_wgsl', 'params', 'meta'].includes(fk)) return `filters.${k} has an unknown field ${fk}`
      parseFilterName(f.name); parseFilterCategory(f.category); parseFilterSource(f.source_wgsl)
      parseFilterParams(f.params); parseFilterMeta(f.meta, () => new Date(0), undefined, true)
    }
    if (!Array.isArray(v.luts) || v.luts.length > LOOK_EFFECTS_MAX) return `luts must be a list of at most ${LOOK_EFFECTS_MAX}`
    for (const [i, l] of v.luts.entries()) {
      if (!isObj(l) || Object.keys(l).length !== 1) return `luts[${i}] must be { name }`
      parseFilterName(l.name)
    }
    if (v.type === 'filter') {
      if (v.look !== null || keys.length !== 1 || v.luts.length !== 0) return 'a filter entry holds one filter, no look and no LUT'
      return null
    }
    if (!isObj(v.look) || Object.keys(v.look).length !== 1 || !Array.isArray(v.look.effects)) return 'look must be { effects }'
    const effects = v.look.effects
    if (effects.length === 0 || effects.length > LOOK_EFFECTS_MAX) return `look.effects holds 1..${LOOK_EFFECTS_MAX} templates`
    for (const [i, t] of effects.entries()) {
      const at = `look.effects[${i}]`
      if (!isObj(t)) return `${at} must be an object`
      for (const tk of Object.keys(t)) if (!['kind', 'enabled', 'params', 'asset', 'mask'].includes(tk)) return `${at} has an unknown field ${tk}`
      if (typeof t.kind !== 'string' || typeof t.enabled !== 'boolean' || !isObj(t.params)) return `${at} needs kind, enabled and params`
      let specs
      if (t.kind.startsWith('custom.')) {
        const key = t.kind.slice('custom.'.length)
        if (!Object.hasOwn(v.filters, key)) return `${at} names a filter the entry does not hold`
        specs = filterStoredSpecs((v.filters[key] as LibraryFilter).params)
      } else {
        if (!EFFECT_KINDS.includes(t.kind) || isAudioKind(t.kind)) return `${at}.kind is not a picture effect`
        specs = effectParamSpecs(t.kind)
      }
      for (const [pk, track] of Object.entries(t.params)) {
        const p = numberTrackProblem(track)
        if (p) return `${at}.params.${pk} ${p}`
        const spec = specs?.[pk]
        if (!spec) return `${at}.params.${pk} is not a param of ${t.kind}`
        const tr = track as { mode: string; value: number | Array<{ value: number }> }
        const values = tr.mode === 'Static' ? [tr.value as number] : (tr.value as Array<{ value: number }>).map((k) => k.value)
        if (values.some((x) => x < spec.range[0] || x > spec.range[1])) return `${at}.params.${pk} is outside its range`
      }
      if (t.kind === 'lut') {
        if (!isObj(t.asset) || Object.keys(t.asset).length !== 1 || !Number.isInteger(t.asset.lut) || (t.asset.lut as number) < 0 || (t.asset.lut as number) >= v.luts.length) return `${at}.asset must be { lut } naming one of luts`
      } else if (t.asset !== undefined) return `${at}: only kind lut reads an asset`
      if (t.mask !== undefined) { const m = effectMaskProblem(t.mask); if (m) return `${at}.mask: ${m}` }
    }
    return null
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
}

export interface LibraryDeps {
  /** Moves a folder to the system trash. */
  trash: (path: string) => Promise<void>
  now?: () => Date
}

export interface LibraryListing { entries: Array<{ entry: LibraryEntry; bytes: number; thumbnail: boolean }>; unreadable: number }

/// The library folder. Writes are serialised, so the entry and size caps hold
/// against two saves at once.
export class FilterLibrary {
  private queue: Promise<unknown> = Promise.resolve()
  constructor(private readonly root: string, private readonly deps: LibraryDeps) {}

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => undefined)
    return run
  }

  private entryDir(id: string): string {
    if (!UUID.test(id)) throw new LibraryError('not_found', `no library entry '${id}' — list_library names them`)
    const dir = join(this.root, id)
    if (!isInside(this.root, dir)) throw new LibraryError('not_found', `no library entry '${id}'`)
    return dir
  }

  /** Every entry that reads back whole; others count as unreadable. */
  async list(): Promise<LibraryListing> {
    const names = await this.entryNames()
    const entries: LibraryListing['entries'] = []
    let unreadable = 0
    for (const id of names) {
      try {
        const { entry, bytes, thumbnail } = await this.readEntry(id)
        entries.push({ entry, bytes, thumbnail })
      } catch { unreadable++ }
    }
    entries.sort((a, b) => (a.entry.saved_at < b.entry.saved_at ? 1 : a.entry.saved_at > b.entry.saved_at ? -1 : 0))
    return { entries, unreadable }
  }

  /** The entry and the text of each LUT it carries, each parsed again. */
  async read(id: string): Promise<{ entry: LibraryEntry; luts: string[] }> {
    const { entry } = await this.readEntry(id)
    const dir = this.entryDir(id)
    const luts: string[] = []
    for (let i = 0; i < entry.luts.length; i++) {
      const text = (await readBounded(join(dir, LUT_FILE(i)), CUBE_MAX_BYTES)).toString('utf8')
      const parsed = parseCube(text)
      if (!parsed.ok) throw new LibraryError('invalid', `library entry ${id}: ${LUT_FILE(i)} is not a usable .cube (${parsed.message})`)
      luts.push(text)
    }
    return { entry, luts }
  }

  async save(draft: LibraryDraft, lutTexts: readonly string[]): Promise<LibraryEntry> {
    return this.serial(async () => {
      if (lutTexts.length !== draft.luts.length) throw new LibraryError('invalid', 'every LUT the entry names needs its table')
      const entry: LibraryEntry = { format: LIBRARY_ENTRY_FORMAT, entry_id: randomUUID(), saved_at: (this.deps.now?.() ?? new Date()).toISOString(), ...draft }
      const problem = libraryEntryProblem(entry, entry.entry_id)
      if (problem) throw new LibraryError('invalid', `the entry is not one the library keeps: ${problem}`)
      for (const [i, t] of lutTexts.entries()) {
        if (Buffer.byteLength(t, 'utf8') > CUBE_MAX_BYTES || !parseCube(t).ok) throw new LibraryError('invalid', `LUT ${i} is not a usable .cube`)
      }
      const json = JSON.stringify(entry, null, 1)
      if (Buffer.byteLength(json, 'utf8') > LIBRARY_ENTRY_JSON_MAX) throw new LibraryError('invalid', 'the entry is too large for the library')
      const { entries, bytes } = await this.usage()
      if (entries >= LIBRARY_ENTRIES_MAX) throw new LibraryError('full', `the library holds at most ${LIBRARY_ENTRIES_MAX} entries — delete_from_library one first`)
      const adding = Buffer.byteLength(json, 'utf8') + lutTexts.reduce((n, t) => n + Buffer.byteLength(t, 'utf8'), 0)
      if (bytes + adding > LIBRARY_BYTES_MAX) throw new LibraryError('full', `the library holds at most ${LIBRARY_BYTES_MAX / 1048576} MB — delete_from_library an entry first`)
      await mkdir(this.root, { recursive: true })
      // Written aside, then moved in whole: a crash leaves no half entry.
      const staging = join(this.root, `.staging-${randomUUID()}`)
      await mkdir(staging)
      try {
        await writeFile(join(staging, ENTRY_FILE), json, { flag: 'wx' })
        for (const [i, t] of lutTexts.entries()) await writeFile(join(staging, LUT_FILE(i)), t, { flag: 'wx' })
        await rename(staging, this.entryDir(entry.entry_id))
      } catch (e) {
        await rm(staging, { recursive: true, force: true })
        throw e
      }
      return entry
    })
  }

  /** Moves the entry's folder to the system trash. */
  async remove(id: string): Promise<void> {
    return this.serial(async () => {
      const dir = this.entryDir(id)
      await this.checkDir(id, dir)
      await this.deps.trash(dir)
    })
  }

  /** The entry's thumbnail, written by the app (a JPEG within its cap). */
  async writeThumbnail(id: string, jpeg: Uint8Array): Promise<void> {
    return this.serial(async () => {
      if (jpeg.byteLength > LIBRARY_THUMB_MAX || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new LibraryError('invalid', 'a thumbnail is a JPEG of at most 512 KB')
      const dir = this.entryDir(id)
      await this.readEntry(id)
      const tmp = join(dir, `.${THUMB_FILE}-${randomUUID()}`)
      await writeFile(tmp, jpeg, { flag: 'wx' })
      await rename(tmp, join(dir, THUMB_FILE))
    })
  }

  async readThumbnail(id: string): Promise<Buffer | null> {
    const dir = this.entryDir(id)
    await this.checkDir(id, dir)
    try { return await readBounded(join(dir, THUMB_FILE), LIBRARY_THUMB_MAX) } catch { return null }
  }

  private async entryNames(): Promise<string[]> {
    let names: string[]
    try { names = await readdir(this.root) } catch { return [] }
    return names.filter((n) => UUID.test(n))
  }

  private async checkDir(id: string, dir: string): Promise<void> {
    let st
    try { st = await lstat(dir) } catch { throw new LibraryError('not_found', `no library entry '${id}' — list_library names them`) }
    if (st.isSymbolicLink() || !st.isDirectory()) throw new LibraryError('invalid', `library entry ${id} is not a folder`)
  }

  private async readEntry(id: string): Promise<{ entry: LibraryEntry; bytes: number; thumbnail: boolean }> {
    const dir = this.entryDir(id)
    await this.checkDir(id, dir)
    const raw = await readBounded(join(dir, ENTRY_FILE), LIBRARY_ENTRY_JSON_MAX)
    let v: unknown
    try { v = JSON.parse(raw.toString('utf8')) } catch { throw new LibraryError('invalid', `library entry ${id} is not JSON`) }
    const problem = libraryEntryProblem(v, id)
    if (problem) throw new LibraryError('invalid', `library entry ${id} ${problem}`)
    const { bytes, thumbnail } = await this.dirFacts(dir)
    return { entry: v as LibraryEntry, bytes, thumbnail }
  }

  private async dirFacts(dir: string): Promise<{ bytes: number; thumbnail: boolean }> {
    let bytes = 0, thumbnail = false
    for (const name of await readdir(dir)) {
      const st = await lstat(join(dir, name))
      if (st.isFile()) bytes += st.size
      if (name === THUMB_FILE && st.isFile()) thumbnail = true
    }
    return { bytes, thumbnail }
  }

  /** Entries and bytes the root holds, readable or not. */
  private async usage(): Promise<{ entries: number; bytes: number }> {
    const names = await this.entryNames()
    let bytes = 0
    for (const n of names) {
      try {
        const st = await lstat(join(this.root, n))
        if (st.isDirectory() && !st.isSymbolicLink()) bytes += (await this.dirFacts(join(this.root, n))).bytes
      } catch { /* gone meanwhile */ }
    }
    return { entries: names.length, bytes }
  }
}

/** A regular file read through one descriptor, never through a link, refused
 *  past `max` bytes or when it grows while read. */
async function readBounded(path: string, max: number): Promise<Buffer> {
  const fh = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const st = await fh.stat()
    if (!st.isFile()) throw new LibraryError('invalid', 'not a regular file')
    if (st.size > max) throw new LibraryError('invalid', `a file is over ${max} bytes`)
    const buf = Buffer.alloc(st.size + 1)
    let got = 0
    for (;;) {
      const { bytesRead } = await fh.read(buf, got, buf.length - got, got)
      if (bytesRead === 0) break
      got += bytesRead
      if (got === buf.length) throw new LibraryError('invalid', 'a file changed while it was read')
    }
    return buf.subarray(0, got)
  } finally {
    await fh.close()
  }
}
