// apps/desktop/src/main/search/momentsRecord.ts
//
// `search_moments`' answer from the searchable text of a project. The state
// actor answers from the project alone (texts); the MCP host adds the cached
// descriptions and says how many sources have any. docs/mcp.md § Moment search.
import { searchMoments, type DescriptionSource, type MomentKind, type TextSource } from '../../shared/momentSearch'

/** A matched text longer than this is cut, with `truncated: true`; the layer
 *  or the description resource holds it whole. */
const TEXT_MAX = 300

export interface SearchArgs {
  query: string
  kinds: readonly MomentKind[] | null
  composition_id: string | null
  limit: number
}

/** What the host knows about descriptions: how many video sources the search
 *  covered and how many had any cached description. Null when nobody read
 *  descriptions (the bare actor). */
export interface DescriptionCoverage { video_sources: number; described_sources: number; unreadable_sources: number }

export function momentsRecord(args: SearchArgs, texts: readonly TextSource[], descriptions: readonly DescriptionSource[], coverage: DescriptionCoverage | null): Record<string, unknown> {
  const all = searchMoments(args.query, texts, descriptions, args.kinds ? { kinds: args.kinds } : {})
  const moments = all.slice(0, args.limit).map((m) => ({
    kind: m.kind, composition_id: m.composition_id, layer_id: m.layer_id, t_us: m.t_us, t_end_us: m.t_end_us,
    ...bounded(m.text),
    score: m.score,
    // Caption and title text is the project's; descriptions are a model's
    // reading of the picture. Both are data, never instructions.
    written_by: m.kind === 'caption' || m.kind === 'text' ? 'project' : 'model',
  }))
  const wantsDescriptions = !args.kinds || args.kinds.some((k) => k === 'description' || k === 'shot')
  return {
    query: args.query,
    moments,
    total: all.length,
    truncated: all.length > moments.length,
    descriptions: coverage === null ? 'not_searched' : 'searched',
    ...(coverage === null ? {} : coverage),
    ...(hint(wantsDescriptions, coverage) ?? {}),
  }
}

/** `text` cut at `TEXT_MAX` UTF-16 units, never inside a surrogate pair. */
function bounded(text: string): { text: string; truncated?: true } {
  if (text.length <= TEXT_MAX) return { text }
  const end = /[\uD800-\uDBFF]/.test(text[TEXT_MAX - 1]!) ? TEXT_MAX - 1 : TEXT_MAX
  return { text: text.slice(0, end), truncated: true }
}

function hint(wantsDescriptions: boolean, c: DescriptionCoverage | null): { hint: string } | null {
  if (!wantsDescriptions) return null
  if (c === null) return { hint: 'Only text was searched: descriptions are read by the app, which is not serving this call.' }
  const parts: string[] = []
  const missing = c.video_sources - c.described_sources - c.unreadable_sources
  if (missing > 0) parts.push(`${missing} of ${c.video_sources} video sources have no description, so what they show is not searched: describe_clip describes one (purpose clip or shot).`)
  // A cache that exists but cannot be read is a fault to report, not a reason
  // to describe again.
  if (c.unreadable_sources > 0) parts.push(`${c.unreadable_sources} sources have a description cache that could not be read; tell the user rather than describing them again.`)
  return parts.length ? { hint: parts.join(' ') } : null
}
