// Main's door to the custom filter compiler (ADR 0174): the native `naga`
// path (`native/src/filters.rs`), cached by a hash of the source and its
// param declarations. Translations are derived, never stored in the project.
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import type { FilterParamDecl } from '../../shared/filters/contract'

/** A problem at a 1-based line and column of the author's source; 0 and 0
 *  when it is about the whole filter. */
export interface FilterDiagnostic { message: string; line: number; column: number }

export type FilterCompileResult =
  | { ok: true; hash: string; wgsl: string; glsl: string }
  | { ok: false; hash: string; errors: FilterDiagnostic[] }

export interface FilterCompilerNative { compileFilter(source: string, paramsJson: string): Promise<string> }

/** Compiled filters kept: a project's filters and an agent's recent drafts. */
export const FILTER_CACHE_MAX = 64

/** The cache key of a source and its declarations. */
export function filterSourceHash(source: string, decls: readonly FilterParamDecl[]): string {
  return createHash('sha256').update(JSON.stringify([source, decls.map((d) => [d.key, d.kind])])).digest('hex')
}

/** Answers the compiler gives for a load, not for the source: never cached. */
const TRANSIENT = [/too many filters are compiling/, /took longer than/, /could not start/]

export function createFilterCompiler(load: () => FilterCompilerNative = () => createRequire(import.meta.url)('@lmcut/core') as FilterCompilerNative) {
  const cache = new Map<string, Promise<FilterCompileResult>>()
  let native: FilterCompilerNative | null = null
  const run = async (hash: string, source: string, decls: readonly FilterParamDecl[]): Promise<FilterCompileResult> => {
    native ??= load()
    const raw = JSON.parse(await native.compileFilter(source, JSON.stringify(decls))) as {
      ok: boolean; wgsl?: string; glsl?: string; errors?: FilterDiagnostic[]
    }
    if (raw.ok && typeof raw.wgsl === 'string' && typeof raw.glsl === 'string') return { ok: true, hash, wgsl: raw.wgsl, glsl: raw.glsl }
    return { ok: false, hash, errors: raw.errors?.length ? raw.errors : [{ message: 'the filter did not compile', line: 0, column: 0 }] }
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
      const pending = run(hash, source, decls).then((r) => {
        if (!r.ok && r.errors.some((e) => TRANSIENT.some((t) => t.test(e.message)))) cache.delete(hash)
        return r
      }, (e: unknown) => {
        cache.delete(hash)
        throw e
      })
      cache.set(hash, pending)
      while (cache.size > FILTER_CACHE_MAX) cache.delete(cache.keys().next().value as string)
      return pending
    },
    /** Compiled entries held now. */
    size: () => cache.size,
  }
}

export type FilterCompiler = ReturnType<typeof createFilterCompiler>
