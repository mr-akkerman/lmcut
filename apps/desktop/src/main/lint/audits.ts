// apps/desktop/src/main/lint/audits.ts
//
// The host's memory of the last audit per composition (spec H1-D6): what lets
// `end_agent_session` and `start_export` say whether the composition has been
// checked since its last change, rather than trusting the agent's account.
// Runtime state for one project opening, like tacks — never saved, and
// cleared when another project opens.

import { filterParamDecls, filterVersionKey } from '../../shared/filters/contract'
import type { FilterCompileResult, FilterCompiler } from '../filters/compileFilter'
import type { Project } from '../state/model'
import type { MotifLookup, TasteView } from '../taste/view'
import { checkComposition, compositionRevision, type CheckResult, type Finding } from './checkComposition'
import { fontAvailability, fontRevision, type FilePresent } from '../fonts/listFonts'

/** What the font check reads from the host: this machine's font families
 *  (null until scanned) and whether a pool item's file is there. */
export interface FontFacts { installed: () => ReadonlySet<string> | null; present: FilePresent }

export type AuditState = 'fresh' | 'stale' | 'never'

export interface AuditSummary {
  composition_id: string
  state: AuditState
  /** Counts at the last audit; absent when there was none. */
  hard?: number
  warning?: number
  review?: number
}

export class AuditStore {
  private last = new Map<string, CheckResult>()
  private projectId: string | null = null

  /** `motif` gives the audit Motif manifests (built-in, installed and drafts
   *  alike): where a Motif layer sits and what text it shows. */
  constructor(private readonly motif?: MotifLookup, private readonly fonts?: FontFacts, private readonly filters?: FilterCompiler) {}

  /** What the audit reads besides the compositions: drawable fonts, present
   *  LUT files, and the project filters' versions. */
  private fontRevision(p: Project): string | undefined {
    // A filter's new source can break it without touching a composition.
    const filters = Object.entries(p.filters ?? {}).map(([id, f]) => `${id}:${filterVersionKey(f.source_wgsl, f.params)}`).sort().join('\0')
    if (!this.fonts) return filters ? `filters\0${filters}` : undefined
    // LUT files come and go outside the project too (lut-unavailable).
    const luts = Object.values(p.media_pool).filter((m) => m.kind === 'Lut' && this.fonts!.present(m)).map((m) => m.id).sort()
    return `${fontRevision(p, this.fonts.installed(), this.fonts.present)}\0luts\0${luts.join('\0')}\0filters\0${filters}`
  }

  /** Compiles every project filter, so the next `run` knows which do not
   *  compile (`filter-invalid`); a compile already cached costs nothing. */
  async prepare(p: Project): Promise<void> {
    const compiler = this.filters
    if (!compiler) return
    // Kept here, not read back from the compiler's cache, which may evict;
    // merged, so a concurrent prepare of the same project loses nothing.
    const keys = new Set<string>()
    await Promise.all(Object.values(p.filters ?? {}).map(async (f) => {
      const key = filterVersionKey(f.source_wgsl, f.params)
      keys.add(key)
      let r: FilterCompileResult | undefined
      // A busy answer (another compiler holds the native slots) asks again.
      for (let attempt = 0; attempt < 5; attempt++) {
        const got: FilterCompileResult = await compiler.compile(f.source_wgsl, filterParamDecls(f.params))
          .catch((e: unknown) => ({ ok: false as const, hash: key, errors: [{ message: `the compiler failed: ${e instanceof Error ? e.message : String(e)}`, line: 0, column: 0 }] }))
        r = got
        if (got.ok || !got.retry) break
        await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)))
      }
      this.compiled.set(key, r!)
    }))
    for (const key of [...this.compiled.keys()]) if (!keys.has(key)) this.compiled.delete(key)
  }

  private compiled = new Map<string, FilterCompileResult>()

  private filterProblem(p: Project): ((id: string) => string | null | undefined) | undefined {
    const compiler = this.filters
    if (!compiler) return undefined
    return (id) => {
      const f = Object.hasOwn(p.filters, id) ? p.filters[id]! : null
      if (!f) return undefined
      const r = this.compiled.get(filterVersionKey(f.source_wgsl, f.params)) ?? compiler.peek(f.source_wgsl, filterParamDecls(f.params))
      if (!r) return undefined
      if (!r.ok && r.retry) return 'the compiler was busy and could not check it — run check_composition again'
      return r.ok ? null : `it does not compile (${r.errors[0]?.line ? `line ${r.errors[0].line}:${r.errors[0].column}: ` : ''}${r.errors[0]?.message ?? 'unknown error'})`
    }
  }

  /** Forget everything when the project changes underneath. */
  private scope(p: Project) {
    if (p.project_id !== this.projectId) { this.last.clear(); this.projectId = p.project_id }
  }

  /** Check the whole composition, remember it, and answer the findings in
   *  `range` (all of them without one). */
  run(p: Project, compositionId: string, taste: TasteView | null, range?: [number, number]): CheckResult {
    this.scope(p)
    const fonts = this.fonts
    const fontAvailable = fonts ? fontAvailability(p, fonts.installed(), fonts.present) : undefined
    const filterProblem = this.filterProblem(p)
    const full = checkComposition(p, compositionId, taste, undefined, { motif: this.motif, fontAvailable, fontRevision: this.fontRevision(p), ...(fonts ? { filePresent: fonts.present } : {}), ...(filterProblem ? { filterProblem } : {}) })
    this.last.set(compositionId, full)
    if (!range) return full
    const findings = full.findings.filter((f: Finding) => f.range[0] < range[1] && f.range[1] > range[0])
    const counts = { hard: 0, warning: 0, review: 0 }
    for (const f of findings) counts[f.severity]++
    return { ...full, findings, counts }
  }

  summary(p: Project, compositionId: string, taste: TasteView | null): AuditSummary {
    this.scope(p)
    const comp = p.compositions[compositionId]
    const last = this.last.get(compositionId)
    if (!comp || !last) return { composition_id: compositionId, state: 'never' }
    const state: AuditState = compositionRevision(p, compositionId, taste, this.fontRevision(p)) === last.revision ? 'fresh' : 'stale'
    return { composition_id: compositionId, state, ...last.counts }
  }
}

/** `end_agent_session`'s answer when it keeps the session open for the audit
 *  it just ran: the hard and warning findings (the first `shown`), and what
 *  ends the session. */
export function heldForAudit(check: CheckResult, shown = 20): Record<string, unknown> {
  const findings = check.findings.filter((f) => f.severity !== 'review')
  return {
    ended: false,
    held: 'audit',
    audit: {
      composition_id: check.composition_id, state: 'fresh' as AuditState, ...check.counts,
      findings: findings.slice(0, shown), ...(findings.length > shown ? { more: findings.length - shown } : {}),
    },
    next: `The session is still open: the audit of your final state found ${check.counts.hard} hard and ${check.counts.warning} warning finding(s). Fix every hard one, fix each warning or leave a tack saying why not, then call end_agent_session again. With no edit in between, that call ends the session.`,
  }
}
