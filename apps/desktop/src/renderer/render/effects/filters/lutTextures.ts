// The LUT tables the `lut` effect draws with, by media id (ADR 0175). The
// renderer never names a path: a loader (main's parsed copy of the pooled
// file) fills this cache, preview repaints when a table lands, and an export
// waits for every table it draws before its first frame.
import { BufferImageSource, Texture } from "pixi.js";
import { cubeAtlas, cubeTexels, type CubeLut } from "../../../../shared/look/cube";

/** A table as the shader takes it. */
export interface LutTexture {
  texture: Texture;
  dims: 1 | 3;
  size: number;
  cols: number;
  atlas: [number, number];
  domainMin: [number, number, number];
  domainMax: [number, number, number];
}

type Entry = { state: "loading"; done: Promise<void> } | { state: "ready"; lut: LutTexture } | { state: "missing" };

const entries = new Map<string, Entry>();
const listeners = new Set<(mediaId: string) => void>();
let loader: ((mediaId: string) => Promise<CubeLut | null>) | null = defaultLoader();
/** The pool's LUT items as the last `syncLutMedia` saw them: id → what the
 *  file is (path, content hash, availability). */
let known = new Map<string, string>();
/** What each loaded table was read from (the `known` key when its load
 *  began), so a relink or a change re-reads it. Null: loaded before any
 *  sync (the export Worker loads its tables first); the next sync adopts. */
const readFrom = new Map<string, string | null>();

/** The app's loader: main's parsed copy of the pooled file over IPC. */
function defaultLoader(): ((mediaId: string) => Promise<CubeLut | null>) | null {
  const api = (globalThis as { window?: { api?: { lut?: { readPooled?: (id: string) => Promise<CubeLut | null> } } } }).window?.api?.lut;
  return api?.readPooled ? (id) => api.readPooled!(id) : null;
}

/** Installs how a table is fetched by media id (the IPC read in the app, a
 *  stub in tests). Clears what an earlier loader fetched. */
export function setLutLoader(load: ((mediaId: string) => Promise<CubeLut | null>) | null): void {
  loader = load;
  known = new Map();
  clearLutTextures();
}

/** Called with a media id when its table lands or turns out missing. */
export function onLutChange(fn: (mediaId: string) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** IEEE half-float bits of `v` (round to nearest even, overflow to ±inf). */
export function toHalf(v: number): number {
  const f = new Float32Array([v]);
  const x = new Uint32Array(f.buffer)[0]!;
  const sign = (x >>> 16) & 0x8000;
  const exp = (x >>> 23) & 0xff;
  let mant = x & 0x7fffff;
  if (exp === 0xff) return sign | 0x7c00 | (mant ? 0x200 : 0);
  let e = exp - 127 + 15;
  if (e >= 0x1f) return sign | 0x7c00;
  if (e <= 0) {
    if (e < -10) return sign;
    mant |= 0x800000;
    const shift = 14 - e;
    let half = mant >> shift;
    const rem = mant & ((1 << shift) - 1), mid = 1 << (shift - 1);
    if (rem > mid || (rem === mid && (half & 1))) half++;
    return sign | half;
  }
  let half = (e << 10) | (mant >> 13);
  const rem = mant & 0x1fff;
  if (rem > 0x1000 || (rem === 0x1000 && (half & 1))) half++;
  return sign | half;
}

/** The GPU form of a parsed table: half-float texels, linear filtering
 *  (bilinear inside a tile is the r/g part of the trilinear lookup). */
export function lutTextureOf(lut: CubeLut): LutTexture {
  const { width, height, rgba } = cubeTexels(lut);
  const halves = new Uint16Array(rgba.length);
  for (let i = 0; i < rgba.length; i++) halves[i] = toHalf(rgba[i]!);
  const source = new BufferImageSource({
    resource: halves, width, height, format: "rgba16float",
    alphaMode: "no-premultiply-alpha", scaleMode: "linear", addressMode: "clamp-to-edge",
  });
  return {
    texture: new Texture({ source }), dims: lut.dims, size: lut.size,
    cols: lut.dims === 3 ? cubeAtlas(lut.size).cols : 1, atlas: [width, height],
    domainMin: [...lut.domain_min], domainMax: [...lut.domain_max],
  };
}

function load(mediaId: string): Entry {
  const existing = entries.get(mediaId);
  if (existing) return existing;
  if (!loader) { const e: Entry = { state: "missing" }; entries.set(mediaId, e); return e; }
  const fetch = loader;
  readFrom.set(mediaId, known.get(mediaId) ?? null);
  const done = fetch(mediaId).then(
    (lut) => { if (entries.get(mediaId) === entry) entries.set(mediaId, lut ? { state: "ready", lut: lutTextureOf(lut) } : { state: "missing" }); },
    () => { if (entries.get(mediaId) === entry) entries.set(mediaId, { state: "missing" }); },
  ).then(() => { for (const fn of listeners) fn(mediaId); });
  const entry: Entry = { state: "loading", done };
  entries.set(mediaId, entry);
  return entry;
}

/** The table for `mediaId` if it is ready; starts loading it otherwise
 *  (preview draws the effect as a pass-through until it lands). */
export function lutTexture(mediaId: string): LutTexture | null {
  const e = load(mediaId);
  return e.state === "ready" ? e.lut : null;
}

/** Waits for every table in `mediaIds`; answers the ones that could not be
 *  read. An export refuses on any (`lut-unavailable`) rather than draw a
 *  frame without its grade. */
export async function ensureLutTextures(mediaIds: Iterable<string>): Promise<string[]> {
  const ids = [...new Set(mediaIds)]
  await Promise.all(ids.map((id) => { const e = load(id); return e.state === "loading" ? e.done : undefined; }));
  return ids.filter((id) => entries.get(id)?.state !== "ready");
}

/** Drops the tables whose pool item left, moved or changed, given the
 *  pool as the project now has it (called on every project update). */
export function syncLutMedia(media: readonly { id: string; kind: string; path: string; content_hash?: string | null; available: boolean }[]): void {
  known = new Map(media.filter((m) => m.kind === "Lut").map((m) => [m.id, `${m.path}\n${m.content_hash ?? ""}\n${m.available}`]));
  for (const id of [...entries.keys()]) {
    const key = known.get(id);
    const from = readFrom.get(id);
    // A table loaded before any sync is adopted, unless its read failed: a
    // missing one is read again now that the pool says what the file is.
    if (key !== undefined && from === null && entries.get(id)?.state !== "missing") { readFrom.set(id, key); continue; }
    if (key === undefined || from !== key) { clearLutTextures(id); for (const fn of listeners) fn(id); }
  }
}

/** Forgets one table (its file changed or left the pool), or all of them. */
export function clearLutTextures(mediaId?: string): void {
  for (const [id, e] of entries) {
    if (mediaId !== undefined && id !== mediaId) continue;
    if (e.state === "ready") e.lut.texture.destroy(true);
    entries.delete(id);
    readFrom.delete(id);
  }
}
