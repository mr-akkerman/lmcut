// apps/desktop/src/main/mcp/momentTools.ts
// `search_moments` as the MCP host serves it: the project's text plus the
// cached clip and shot descriptions of every placed video source, under the
// app's current describe view. Reads caches only; never through the actor.
import type { ServerResult } from '@modelcontextprotocol/sdk/types.js'
import type { Project } from '../state/model.js'
import { mcpDef, McpArgError } from '../state/mcp-commands.js'
import { toolRecord } from '../state/mcp-results.js'
import { momentsRecord, type SearchArgs } from '../search/momentsRecord.js'
import { projectMoments, type DescriptionReader } from '../search/projectMoments.js'
import { toolErrorResult } from './toolResult.js'

/** `search_moments { query, kinds?, composition_id?, limit? }`. */
export async function runSearchMoments(project: Project, read: DescriptionReader, args: Record<string, unknown>): Promise<ServerResult> {
  let parsed: SearchArgs
  try {
    parsed = mcpDef('search_moments').parseDedicated!(args) as unknown as SearchArgs
  } catch (e) {
    if (e instanceof McpArgError) return toolErrorResult(e.toJson())
    throw e
  }
  if (parsed.composition_id !== null && !project.compositions[parsed.composition_id])
    return toolErrorResult({ code: 'invalid_params', message: `no composition ${parsed.composition_id} — project://compositions lists them` })
  // Only text asked for: no description reads, which can touch every source.
  const descriptions = !parsed.kinds || parsed.kinds.some((k) => k === 'description' || k === 'shot')
  const found = await projectMoments(project, read, { ...(parsed.composition_id ? { compositionId: parsed.composition_id } : {}), descriptions })
  const coverage = descriptions ? { video_sources: found.video_sources, described_sources: found.described_sources, unreadable_sources: found.unreadable_sources } : null
  return toolRecord(momentsRecord(parsed, found.texts, found.descriptions, coverage)) as unknown as ServerResult
}
