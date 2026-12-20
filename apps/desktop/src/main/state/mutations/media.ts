import type { AudioParams, LayerParams, MediaItem, Project, Track, Uuid } from '../model'
import type { DecodeRoute } from '../../../shared/decode-route'
import type { IdGen } from '../ids'
import { CommandFailure } from '../errors'
import { defaultTransform } from './add'
import { pruneEmptiedTrack, requireLayer } from './helpers'
import { eachLayer, videoDisplaySize } from '../model'

type Extent = { width: number; height: number }

/** Where new media lands (docs/data-model.md#transform): centred on the canvas
 *  and scaled uniformly so the whole picture shows. `fill` also enlarges media
 *  smaller than the canvas to that fit; without it a small picture keeps its own
 *  size, so a logo is not blown up to the frame. With no canvas or no probed
 *  size there is nothing to fit against: the transform stays the identity. */
export function mediaPlacement(size: Extent | undefined, canvas: Extent | undefined, fill: boolean) {
  if (!canvas) return defaultTransform((size?.width ?? 0) / 2, (size?.height ?? 0) / 2)
  const placed = defaultTransform(canvas.width / 2, canvas.height / 2)
  if (!size) return placed
  const fit = Math.min(canvas.width / size.width, canvas.height / size.height)
  const scale = fill ? fit : Math.min(1, fit)
  return { ...placed, scale_x: { mode: 'Static' as const, value: scale }, scale_y: { mode: 'Static' as const, value: scale } }
}
/** The canonical VideoClip layer shape. blend_mode
 *  default = Normal, transform per mediaPlacement. */
export function videoClipParams(media: Uuid, srcInUs: number, srcOutUs: number, size?: Extent, canvas?: Extent): LayerParams {
  return { kind: 'VideoClip', media, src_in_us: srcInUs, src_out_us: srcOutUs,
    transform: mediaPlacement(size, canvas, true), opacity: { mode: 'Static', value: 1 }, crop: null,
    flip_h: false, flip_v: false, blend_mode: 'Normal', fade_in_us: 0, fade_out_us: 0 }
}
/** Standalone Audio layer. AudioRole is
 *  #[serde(rename_all="kebab-case")] (audio_role.rs:14), so Rust AudioRole::Music
 *  serializes to the lowercase wire form "music" — the TS model's AudioRole. */
export function audioParams(media: Uuid, srcInUs: number, srcOutUs: number): AudioParams {
  return { kind: 'Audio', media, src_in_us: srcInUs, src_out_us: srcOutUs,
    gain_db: { mode: 'Static', value: 0 }, pan: { mode: 'Static', value: 0 },
    fade_in_us: 0, fade_out_us: 0, mute: false, role: 'music' }
}
/** Image overlay (no src range; validator checks
 *  only the media ref). Untagged unless the caller names a graphic role. */
export function imageOverlayParams(media: Uuid, size?: Extent, graphicRole: string | null = null, canvas?: Extent): LayerParams {
  return { kind: 'ImageOverlay', media, transform: mediaPlacement(size, canvas, false),
    opacity: { mode: 'Static', value: 1 }, blend_mode: 'Normal', fade_in_us: 0, fade_out_us: 0, graphic_role: graphicRole }
}

/** Fixed-defaults media-pool item. imported_at is reconciled against the
 *  regenerated oracle (the only Rust-DateTime-fragile field). path_abs uses
 *  forward slashes so Rust PathBuf serialization is platform-stable.
 *  withAudio fills state/media.rs AudioStreamMeta { sample_rate:0, channels:0, codec:"" }
 *  — the auto-pair predicate checks audio.is_some(), not the field values. */
export function mediaItemTemplate(id: Uuid, kind: MediaItem['kind'], durationUs: number | null, withAudio = false): MediaItem {
  return {
    id, label: null, path_abs: 'media/clip.bin', path_rel: null, kind,
    metadata: { duration_us: durationUs, video: null,
      audio: withAudio ? { sample_rate: 0, channels: 0, codec: '' } : null,
      container_format: null },
    file_hash_blake3: '0', file_size: 0, file_mtime: 0, imported_at: '2026-01-01T00:00:00Z',
    decode_route: { route: 'bypass' }, conform_path: null, waveform_path: null, thumbnails_dir: null,
  }
}

/** state/command.rs MediaDerivativesPatch — the wire patch a completed Rust job
 *  emits (`media:derivatives`). The route signals fold into `decode_route`:
 *   - `set_route` authoritatively replaces the variant (import decision /
 *     route-correction).
 *   - `quick_proxy_landed` is the tri-state quick-proxy slot (Option<Option<P>>
 *     in Rust → `'quick_proxy_landed' in patch` here; null = cleared); folded
 *     into DirectExport/Proxied, ignored on Bypass.
 *   - `full_proxy_landed` is a NAMED object `{ path, format_version }` (Rust
 *     `FullProxyLanded`, not a tuple/array); folded into Proxied only.
 *  waveform/conform/thumbnails are plain Option<T> (set-or-leave; never cleared). */
export interface MediaDerivativesPatch {
  set_route?: DecodeRoute
  quick_proxy_landed?: string | null
  full_proxy_landed?: { path: string; format_version: number } | null
  waveform_path?: string | null
  conform_path?: string | null
  thumbnails_dir?: string | null
}
export interface WorkspacePaths {
  path_abs: string; path_rel: string | null; file_hash_blake3: string; file_size: number; file_mtime: number
}

/** set_media_derivatives — patch one pool item's derivative fields, returning
 *  a new pool. MediaNotFound if absent. No validation. The caller replaces the
 *  pool everywhere + broadcasts unrecorded. */
export function applySetMediaDerivatives(pool: Record<string, MediaItem>, id: Uuid, patch: MediaDerivativesPatch): Record<string, MediaItem> {
  const item = pool[id]
  if (!item) throw new CommandFailure({ error: 'MediaNotFound', media: id })
  const next: MediaItem = { ...item }
  // Fold the route signals into decode_route (the locality hub): set_route
  // replaces the variant outright; the landings fold into whatever variant is
  // current. `'key' in patch` mirrors the Rust Option<Option<…>> tri-state.
  let route: DecodeRoute = next.decode_route
  if ('set_route' in patch && patch.set_route) route = patch.set_route
  if ('quick_proxy_landed' in patch) {
    const q = patch.quick_proxy_landed ?? null
    if (route.route === 'direct-export' || route.route === 'proxied' || route.route === 'native-sw') route = { ...route, quick_proxy: q }
    // Bypass: no quick slot — ignore (Rust never emits this; defensive).
  }
  if ('full_proxy_landed' in patch) {
    const f = patch.full_proxy_landed
    if (route.route === 'proxied' || route.route === 'native-sw') {
      route = { ...route, full_proxy: f?.path ?? null, format_version: f?.format_version ?? route.format_version }
    }
  }
  next.decode_route = route
  // plain Option<PathBuf> (Rust `if let Some(p)`): set only when present-and-non-null.
  if (patch.waveform_path != null) next.waveform_path = patch.waveform_path
  if (patch.conform_path != null) next.conform_path = patch.conform_path
  if (patch.thumbnails_dir != null) next.thumbnails_dir = patch.thumbnails_dir
  return { ...pool, [id]: next }
}

/** set_media_workspace_paths — set the workspace-relative path + file
 *  fingerprint after the import copy, or after an import relinks an item whose
 *  file was gone (path_rel null until that file is copied into Media/). */
export function applySetMediaWorkspacePaths(pool: Record<string, MediaItem>, id: Uuid, paths: WorkspacePaths): Record<string, MediaItem> {
  const item = pool[id]
  if (!item) throw new CommandFailure({ error: 'MediaNotFound', media: id })
  return { ...pool, [id]: { ...item, path_abs: paths.path_abs, path_rel: paths.path_rel,
    file_hash_blake3: paths.file_hash_blake3, file_size: paths.file_size, file_mtime: paths.file_mtime } }
}

/** Set ONLY the source content hash on a pool item — used by the hash-first
 *  import: the standalone BLAKE3 pass result replaces the provisional probe
 *  hash BEFORE any derivative job is enqueued. UNRECORDED, no validation
 *  (like the sibling setters). MediaNotFound if absent. */
export function applySetMediaHash(pool: Record<string, MediaItem>, id: Uuid, hash: string): Record<string, MediaItem> {
  const item = pool[id]
  if (!item) throw new CommandFailure({ error: 'MediaNotFound', media: id })
  return { ...pool, [id]: { ...item, file_hash_blake3: hash } }
}

/** Set the display rotation probed for a video item that was imported before
 *  rotation was read. UNRECORDED, like the sibling setters: a fact about the
 *  file, not an edit. MediaNotFound if absent; an item without a video
 *  stream is left as it is. */
export function applySetMediaRotation(pool: Record<string, MediaItem>, id: Uuid, rotation: number): Record<string, MediaItem> {
  const item = pool[id]
  if (!item) throw new CommandFailure({ error: 'MediaNotFound', media: id })
  const video = item.metadata.video
  if (!video) return pool
  return { ...pool, [id]: { ...item, metadata: { ...item.metadata, video: { ...video, rotation } } } }
}

/** Layer ids referencing this media, in composition-then-track-then-layer
 *  order, across EVERY composition — a Group's clip pins its media too.
 *  VideoClip/Audio/ImageOverlay only. */
/** The effects that read `id` as their asset (a LUT, ADR 0175), with their
 *  layers, and the looks whose templates do. */
export function assetReferences(p: Project, id: Uuid): { effects: Array<{ layer: Uuid; effect: Uuid }>; looks: string[] } {
  const effects: Array<{ layer: Uuid; effect: Uuid }> = []
  for (const { layer: l } of eachLayer(p)) for (const e of l.effects) if (e.asset?.media_id === id) effects.push({ layer: l.id, effect: e.id })
  const looks = Object.entries(p.looks).filter(([, look]) => look.effects.some((t) => t.asset?.media_id === id)).map(([key]) => key)
  return { effects, looks }
}

export function referencingLayers(p: Project, id: Uuid): Uuid[] {
  const out: Uuid[] = []
  for (const { layer: l } of eachLayer(p)) {
    const k = l.params.kind
    if ((k === 'VideoClip' || k === 'Audio' || k === 'ImageOverlay') && l.params.media === id) out.push(l.id)
  }
  return out
}

/** separate_audio — lift an Audio layer onto a fresh non-reserved track
 *  inserted directly BEFORE its source. The new-track id is minted AFTER the
 *  locate + kind checks (so LayerNotFound/WrongLayerKind burn no id) but
 *  BEFORE commit's op_id (the keystone). Track defaults == applyAddTrack.
 *  No autofit (no time change). */
export function applySeparateAudio(p: Project, idGen: IdGen, layerId: Uuid): Uuid {
  const { comp: c, track: source, layer, trackIndex: ti, layerIndex: li } = requireLayer(p, layerId)
  if (layer.params.kind !== 'Audio') throw new CommandFailure({ error: 'WrongLayerKind', layer: layerId, expected: 'Audio' })

  const newId = idGen() // after the checks, before commit's op_id (keystone)
  // THE ONE TRACK THAT KEEPS A STORED LABEL. Every other track leaves `label`
  // null and lets the renderer derive the name (docs/data-model.md#track) —
  // this one records WHICH source the audio was lifted from, and the display
  // layer cannot recompute that once the layer has moved on. Do not copy this
  // pattern.
  //
  // The exception is only earned when the source HAS a name to record. A source
  // on its own derived name gives nothing to quote, and quoting main's idea of
  // that name would write an untranslatable literal into the project file — so
  // the lane falls back to a derived name of its own. Blank counts as absent.
  const srcLabel = source.label?.trim()
  const label = srcLabel ? `${srcLabel} (audio)` : null
  const sourceTrackId = source.id // read before the splices; the prune names a lane, not an index
  source.layers.splice(li, 1)
  const newTrack: Track = { id: newId, label, enabled: true, locked: false, muted: false, solo: false,
    removable: true, role: null, transient: true, height_px: 64, layers: [layer] }
  c.tracks.splice(ti, 0, newTrack)
  // Lifting is a layer leaving a lane, so the one cleanup rule applies here too —
  // reachable only when the audio was that lane's last layer, which the usual
  // A/V-pair case never is. The lifted lane was inserted at the source's own
  // index, so it ends up occupying the slot the pruned lane vacated.
  pruneEmptiedTrack(c, sourceTrackId)
  return newId
}

/** Probed source pixels as displayed (rotation applied), never proxy dimensions. */
export function mediaExtent(item: MediaItem | undefined): { width: number; height: number } | undefined {
  return videoDisplaySize(item?.metadata.video)
}
