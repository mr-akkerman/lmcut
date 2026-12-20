// Main's door to the custom filter compiler (ADR 0174): the native `naga`
// path (`native/src/filters.rs`), cached by a hash of the source and its
// param declarations. Translations are derived, never stored in the project.
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { filterParamDecls, filterVersionKey, type FilterParamDecl } from '../../shared/filters/contract'

/** A problem at a 1-based line and column of the author's source; 0 and 0
 *  when it is about the whole filter. */
export interface FilterDiagnostic { message: string; line: number; column: number }

export type FilterCompileResult =
  | { ok: true; hash: string; wgsl: string; glsl: string }
  | { ok: false; hash: string; errors: FilterDiagnostic[]; retry?: true }

export interface FilterCompilerNative { compileFilter(source: string, paramsJson: string): Promise<string> }

/** Compiled filters kept: a project's filters and an agent's recent drafts. */
export const FILTER_CACHE_MAX = 80
/** Compiles one compiler runs at once: the native core's own bound
 *  (`native/src/filters.rs`), so callers wait for a slot instead of being
 *  told it is busy. */
export const FILTER_COMPILE_SLOTS = 4

/** The cache key of a source and its declarations. */
export function filterSourceHash(source: string, decls: readonly FilterParamDecl[]): string {
  return createHash('sha256').update(JSON.stringify([source, decls.map((d) => [d.key, d.kind])])).digest('hex')
}

export function createFilterCompiler(load: () => FilterCompilerNative = () => createRequire(import.meta.url)('@lmcut/core') as FilterCompilerNative) {
  const cache = new Map<string, Promise<FilterCompileResult>>()
  // The settled answers of the cached compiles, for a synchronous reader.
  const settled = new Map<string, FilterCompileResult>()
  let native: FilterCompilerNative | null = null
  let running = 0
  const waiting: Array<() => void> = []
  // A freed slot passes straight to the first waiter, so no caller arriving
  // meanwhile can take it as well.
  const slot = async (): Promise<() => void> => {
    if (running < FILTER_COMPILE_SLOTS) running++
    else await new Promise<void>((resolve) => waiting.push(resolve))
    return () => { const next = waiting.shift(); if (next) next(); else running-- }
  }
  const run = async (hash: string, source: string, decls: readonly FilterParamDecl[]): Promise<FilterCompileResult> => {
    native ??= load()
    const release = await slot()
    let text: string
    try { text = await native.compileFilter(source, JSON.stringify(decls)) } finally { release() }
    const raw = JSON.parse(text) as {
      ok: boolean; wgsl?: string; glsl?: string; errors?: FilterDiagnostic[]; retry?: boolean
    }
    if (raw.ok && typeof raw.wgsl === 'string' && typeof raw.glsl === 'string') return { ok: true, hash, wgsl: raw.wgsl, glsl: raw.glsl }
    const errors = raw.errors?.length ? raw.errors : [{ message: 'the filter did not compile', line: 0, column: 0 }]
    return raw.retry ? { ok: false, hash, errors, retry: true } : { ok: false, hash, errors }
  }
  return {
    /** Compiles `source` with its param declarations; the same pair answers
     *  from the cache, a pending compile included. */
    compile(source: string, decls: readonly FilterParamDecl[]): Promise<FilterCompileResult> {
      const hash = filterSourceHash(source, decls)
      const hit = cache.get(hash)
      if (hit) {
        // Most recently used last, so the oldest leaves first.
        cache.delete(hash)
        cache.set(hash, hit)
        return hit
      }
      // Only this compile's own entry leaves: a newer one for the same hash
      // may have taken its place after it was evicted.
      const forget = () => { if (cache.get(hash) === pending) { cache.delete(hash); settled.delete(hash) } }
      const pending: Promise<FilterCompileResult> = run(hash, source, decls).then((r) => {
        // A busy compiler is about this moment, not the source.
        if (!r.ok && r.retry) forget()
        else if (cache.get(hash) === pending) settled.set(hash, r)
        return r
      }, (e: unknown) => {
        forget()
        throw e
      })
      cache.set(hash, pending)
      while (cache.size > FILTER_CACHE_MAX) {
        const oldest = cache.keys().next().value as string
        cache.delete(oldest)
        settled.delete(oldest)
      }
      return pending
    },
    /** The answer a finished compile of this pair gave, or undefined when
     *  none is cached (not asked, still running, or evicted). */
    peek(source: string, decls: readonly FilterParamDecl[]): FilterCompileResult | undefined {
      return settled.get(filterSourceHash(source, decls))
    },
    /** Compiled entries held now. */
    size: () => cache.size,
  }
}

export type FilterCompiler = ReturnType<typeof createFilterCompiler>

let shared: FilterCompiler | null = null
/** The app's one compiler, so MCP, the renderer's reads and the audit share
 *  its cache and its four-at-once bound. */
export function sharedFilterCompiler(): FilterCompiler {
  shared ??= createFilterCompiler()
  return shared
}

/** A project filter compiled for the renderer: its programs under the
 *  version key the summary names, or why it does not compile. Null for an id
 *  the project does not hold. */
export async function compiledProjectFilter(
  p: { filters: Record<string, { source_wgsl: string; params: Record<string, { kind: FilterParamDecl['kind'] }> }> } | null,
  id: string,
  compiler: FilterCompiler = sharedFilterCompiler(),
): Promise<{ key: string; wgsl: string; glsl: string } | { key: string; errors: FilterDiagnostic[] } | null> {
  const f = p && Object.hasOwn(p.filters, id) ? p.filters[id]! : null
  if (!f) return null
  const key = filterVersionKey(f.source_wgsl, f.params)
  // Busy is about the moment (another compiler in the process holds the
  // native slots), not the source: asked again a few times.
  let r = await compiler.compile(f.source_wgsl, filterParamDecls(f.params))
  for (let i = 0; i < 5 && !r.ok && r.retry; i++) {
    await new Promise((resolve) => setTimeout(resolve, 200 * (i + 1)))
    r = await compiler.compile(f.source_wgsl, filterParamDecls(f.params))
  }
  return r.ok ? { key, wgsl: r.wgsl, glsl: r.glsl } : { key, errors: r.errors }
}
