// The app filter library over MCP (ADR 0177): `save_to_library`,
// `list_library`, `use_from_library`, `delete_from_library` and the
// `filters://library` resource. The host serves them: the library is a folder
// beside the app, not part of a project, and only `use_from_library` writes
// to the project (through the actor, in one recorded step).
import type { ServerResult } from '@modelcontextprotocol/sdk/types.js'
import { mcpDef, McpArgError, type McpCallResult, type McpToolErrorJson } from '../state/mcp-commands'
import { toolRecord } from '../state/mcp-results'
import type { FilterParamDef, Project } from '../state/model'
import { FilterLibrary, LibraryError, type LibraryDraft, type LibraryEntry } from '../filters/library'
import { draftOfFilter, draftOfLook } from '../filters/libraryProject'
import { LOOKS_MAX, metaMatches } from '../filters/lookDefinition'
import { FILTERS_MAX } from '../state/schema6Shapes'
import { toolErrorResult } from './toolResult'

export interface LibraryToolHost {
  library: FilterLibrary | null
  /** The open project, or null on the start screen. */
  snapshot: () => Project | null
  /** The refusal for a source that does not compile, or null. */
  compile: (source: string, params: Record<string, FilterParamDef>) => Promise<ServerResult | null>
  /** A Lut item's file text, read through the pool. */
  lutText: (mediaId: string) => Promise<string | null>
  /** Imports `.cube` text as a Lut item and answers its media id. */
  importLut: (fileName: string, text: string) => Promise<string>
  /** Throws when the project changed since this was called (closed,
   *  replaced, an operation pending), so a write after an await is refused. */
  stillCurrent: () => () => void
  importEntry: (entry: LibraryEntry, lutMedia: readonly string[]) => McpCallResult
  refusal: (err: McpToolErrorJson) => McpToolErrorJson
}

const err = (code: McpToolErrorJson['code'], message: string, data?: Record<string, unknown>) => toolErrorResult({ code, message, ...(data ? { data } : {}) } as McpToolErrorJson)

/** An entry as `list_library` answers it. */
export function libraryRecord(entry: LibraryEntry, extra: { thumbnail?: boolean } = {}): Record<string, unknown> {
  return {
    entry_id: entry.entry_id, type: entry.type, name: entry.name, written_by: 'library', meta: entry.meta, saved_at: entry.saved_at,
    filters: Object.values(entry.filters).map((f) => ({ name: f.name, category: f.category, params: f.params })),
    effects: entry.look ? entry.look.effects.map((t) => t.kind.startsWith('custom.') ? `custom:${entry.filters[t.kind.slice(7)]?.name ?? '?'}` : t.kind) : [],
    luts: entry.luts.map((l) => l.name),
    ...(extra.thumbnail !== undefined ? { thumbnail: extra.thumbnail } : {}),
  }
}

/** `filters://library` and `list_library {}`: every readable entry. */
export async function libraryListing(library: FilterLibrary, f: { query?: string; tags?: string[]; type?: 'filter' | 'look' } = {}): Promise<Record<string, unknown>> {
  const { entries, unreadable } = await library.list()
  const kept = entries.filter(({ entry }) => (!f.type || entry.type === f.type) && metaMatches(entry.name, entry.meta as unknown as Parameters<typeof metaMatches>[1], f.query, f.tags))
  return { entries: kept.map(({ entry, thumbnail }) => libraryRecord(entry, { thumbnail })), ...(unreadable ? { unreadable } : {}) }
}

export async function runLibraryTool(name: string, args: Record<string, unknown>, host: LibraryToolHost): Promise<ServerResult> {
  const library = host.library
  if (!library) return err('internal', 'the filter library is unavailable')
  try {
    const a = mcpDef(name).parseDedicated!(args) as Record<string, unknown>
    switch (name) {
      case 'list_library':
        return toolRecord(await libraryListing(library, a as { query?: string; tags?: string[]; type?: 'filter' | 'look' })) as unknown as ServerResult
      case 'delete_from_library':
        await library.remove(a.entry_id as string)
        return toolRecord({ entry_id: a.entry_id, deleted: true, trashed: true }) as unknown as ServerResult
      case 'save_to_library': return await saveToLibrary(library, a, host)
      case 'use_from_library': return await useFromLibrary(library, a.entry_id as string, host)
    }
    return err('invalid_params', `unknown library tool '${name}'`)
  } catch (e) {
    if (e instanceof McpArgError) return toolErrorResult(e.toJson())
    if (e instanceof LibraryError) return err('invalid_params', e.message, { error: e.code === 'full' ? 'LibraryFull' : e.code === 'not_found' ? 'LibraryEntryNotFound' : 'LibraryEntryInvalid' })
    throw e
  }
}

async function saveToLibrary(library: FilterLibrary, a: Record<string, unknown>, host: LibraryToolHost): Promise<ServerResult> {
  const p = host.snapshot()
  if (!p) return err('invalid_params', 'no project is open')
  // The LUT files are read from the open project after awaits: one that was
  // closed or replaced meanwhile is refused, never read in its place.
  const check = host.stillCurrent()
  let draft: LibraryDraft, lutMedia: string[] = []
  if (a.filter_id !== undefined) {
    const d = draftOfFilter(p, a.filter_id as string)
    if (!d) return err('invalid_params', `unknown filter '${a.filter_id}' — effects://catalog lists the project's filters`)
    draft = d
  } else {
    const d = draftOfLook(p, a.look_id as string)
    if (!d) return err('invalid_params', `unknown look '${a.look_id}' — list_looks names the project's (a built-in is in every project already)`)
    draft = d.draft; lutMedia = d.lutMedia
  }
  // What the library keeps is checked as what it will hand back: every
  // source compiles and every LUT still parses.
  for (const f of Object.values(draft.filters)) {
    const refused = await host.compile(f.source_wgsl, f.params)
    if (refused) return refused
  }
  check()
  const texts: string[] = []
  for (const id of lutMedia) {
    const t = await host.lutText(id)
    check()
    if (t === null) return err('invalid_params', `the look reads LUT ${id}, whose file is missing or no longer a usable .cube`)
    texts.push(t)
  }
  const entry = await library.save(draft, texts)
  return toolRecord(libraryRecord(entry, { thumbnail: false })) as unknown as ServerResult
}

async function useFromLibrary(library: FilterLibrary, id: string, host: LibraryToolHost): Promise<ServerResult> {
  if (!host.snapshot()) return err('invalid_params', 'no project is open')
  const check = host.stillCurrent()
  const { entry, luts } = await library.read(id)
  check()
  // The caps before any LUT is imported (each import is its own step and
  // would stay behind a refusal), and again after the compiles below, which
  // other writes may overtake. importEntry checks them a last time.
  const overCap = (): ServerResult | null => {
    const p = host.snapshot()!
    if (Object.keys(p.filters).length + Object.keys(entry.filters).length > FILTERS_MAX) return err('invalid_params', `the project would hold more than ${FILTERS_MAX} filters — delete_filter some it no longer uses`)
    if (entry.look && Object.keys(p.looks).length >= LOOKS_MAX) return err('invalid_params', `a project holds at most ${LOOKS_MAX} looks — delete_look one it no longer uses`)
    return null
  }
  const over = overCap()
  if (over) return over
  // A library file is the user's folder, not this app's write: its sources
  // compile again before any reaches the project.
  for (const f of Object.values(entry.filters)) {
    const refused = await host.compile(f.source_wgsl, f.params)
    if (refused) return refused
  }
  check()
  const overAfter = overCap()
  if (overAfter) return overAfter
  const lutMedia: string[] = []
  for (const [i, text] of luts.entries()) {
    lutMedia.push(await host.importLut(`${entry.luts[i]!.name}.cube`, text))
    check()
  }
  const r = host.importEntry(entry, lutMedia)
  if (!r.ok) return toolErrorResult(host.refusal(r.error))
  return r.result as unknown as ServerResult
}
