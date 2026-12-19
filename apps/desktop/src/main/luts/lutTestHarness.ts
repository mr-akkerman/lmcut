// Test helpers for the LUT tools: a real actor with a media importer whose
// probe and hash are fakes, so .cube and image imports run without native
// code, and the MCP call shorthands the LUT tests share.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { createActor } from '../state/actor'
import { blankProject } from '../state/model'
import { seededGen } from '../state/ids'
import { createMediaImporter, type MediaImportDeps } from '../state/mediaImport'
import { stageGeneratedFile } from './createLut'

export const S = 1_000_000
export type Actor = ReturnType<typeof createActor>
export type Answer = Record<string, unknown>

let seq = 0

export function harness(dir: string) {
  const idGen = seededGen()
  const actor = createActor({ initial: blankProject(idGen, 'lut-fx'), idGen, clock: () => '<TS>' })
  const deps: MediaImportDeps = {
    statPath: () => ({ kind: 'file', readable: true }),
    compute: {
      probeMedia: async (p: string) => {
        const n = (++seq).toString(16).padStart(12, '0')
        const kind = p.endsWith('.cube') ? 'Lut' : 'Image'
        return JSON.stringify({ id: `00000000-0000-4000-8000-${n}`, label: basename(p), path_abs: p, path_rel: null, kind,
          metadata: { duration_us: null, video: kind === 'Image' ? { width: 64, height: 64, fps_num: 0, fps_den: 1, codec: 'png', pix_fmt: 'rgba' } : null, audio: null },
          decode_route: { route: 'bypass' }, waveform_path: null, conform_path: null, thumbnails_dir: null,
          file_hash_blake3: `pending-${n}`, file_size: 100, file_mtime: 1, imported_at: '<TS>' })
      },
      // A digest of the whole file, so two files differing past their first
      // bytes are two items (generated tables share a long header).
      hashMediaSource: async (p: string) => JSON.stringify({ blake3_hex: createHash('sha256').update(readFileSync(p)).digest('hex'), size: 100, mtime: 1 }),
    },
    enqueueDerivatives: async () => {},
    enqueueWorkspaceCopy: async () => null,
    workspaceDir: () => null,
    actor,
    stageGenerated: (name, text) => stageGeneratedFile(join(dir, 'generated'), name, text),
  }
  return { actor, importer: createMediaImporter(deps) }
}

export const call = (a: Actor, tool: string, args: Record<string, unknown>) => a.mcpCall(tool, JSON.stringify(args))
export function ok(r: ReturnType<Actor['mcpCall']>): Answer {
  if (!r.ok) throw new Error(`refused: ${r.error.message}`)
  return r.result.structuredContent as Answer
}
export function colorLayer(a: Actor, t0 = 0): string {
  const trackId = a.snapshot().compositions[a.snapshot().root_id]!.tracks[0]!.id
  const r = ok(call(a, 'add_layers', { layers: [{ track_id: trackId, t_start_us: t0, t_end_us: t0 + 2 * S, content: { kind: 'color', color: { r: 128, g: 128, b: 128, a: 255 } } }] }))
  return (r.layers as Array<{ layer_id: string }>)[0]!.layer_id
}
