// THE font authority: all runtime font acquisition — bundled bytes, OS
// resolution, and the hand-out-copies transfer policy — lives in this module.
// Don't grow private font loaders at use sites. Deliberate exception: motif
// capture host pages load their own fonts via explicit document.fonts.load
// (they run in a separate CDP browser context this module can't reach, and
// their explicit-load discipline carries the deterministic-capture guarantee).
//
// Bundled fonts are loaded into BOTH the preview Compositor (main thread,
// document.fonts) and the export Worker (self.fonts) so burned-in captions
// render identically — this carries the cross-OS determinism guarantee.
// Vite `?url` resolves each asset to a same-origin URL at build time.
import notoCjkUrl from "../../../../assets/fonts/NotoSansSC-VF.ttf?url";
import liberationUrl from "../../../../assets/fonts/LiberationSans-Regular.woff2?url";

import { BUNDLED_FONT_FAMILIES } from "../../../shared/fonts";
import { FONT_LIBRARY, familyLeaves, libraryFamily } from "../../../shared/fontLibrary";
import { evictFamilies, loadFontsIntoFaceSet, noteFontsChanged, type FontSource } from "./loadFontsIntoFaceSet";
export { BUNDLED_FONT_FAMILIES } from "../../../shared/fonts";

// Re-exported, not defined here: the main process stamps this family onto every
// new Text layer and cannot import from renderer/. See src/shared/fonts.ts.
export { DEFAULT_CAPTION_FONT_FAMILY } from "../../../shared/fonts";

const FONT_URLS: Record<string, string> = {
  "Liberation Sans": liberationUrl,
  "Noto Sans SC": notoCjkUrl,
};

/// Memoized fetch cache. Bundled fonts are immutable build assets, so each
/// realm (main thread and the export Worker import separate module instances)
/// pays the fetches once instead of twice per export. Reset on rejection so a
/// transient fetch failure doesn't poison the session — the next call retries.
let bundledFontBytesCache: Promise<Record<string, ArrayBuffer>> | null = null;

/// The library's files by name (`shared/fontLibrary.ts`), as same-origin URLs.
/// Lazy: a file is fetched only when something asks for its family, never at
/// startup — the library is megabytes nobody may use.
const LIBRARY_URLS: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob("../../../../assets/fonts/library/*.ttf", { query: "?url", import: "default", eager: true }) as Record<string, string>)
    .map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1), url]),
);

/// Per-file fetch cache, reset on rejection like the bundled cache. Same
/// hand-out-copies LANDMINE: the export transfers what it is given.
const libraryFileCache = new Map<string, Promise<ArrayBuffer>>();

/// The faces of every library family `families` name (fallback chains
/// included), with their weight descriptors. Unknown families are skipped:
/// they are the OS's or the project's to resolve.
export async function libraryFontSources(families: readonly string[], pooled: ReadonlySet<string> = NONE): Promise<FontSource[]> {
  const wanted = new Map<string, NonNullable<ReturnType<typeof libraryFamily>>>();
  for (const value of families) {
    for (const leaf of familyLeaves(value)) {
      const lib = libraryFamily(leaf);
      // A project font of the same name is the project's choice: it wins.
      if (lib && !pooled.has(lib.family.toLowerCase())) wanted.set(lib.family, lib);
    }
  }
  // Every fetch starts before any is awaited, so files arrive in parallel.
  const pending: Array<Promise<FontSource>> = [];
  for (const lib of wanted.values()) {
    for (const face of lib.faces) {
      const url = LIBRARY_URLS[face.file];
      if (!url) throw new Error(`font library file missing from the build: ${face.file}`);
      let p = libraryFileCache.get(face.file);
      if (!p) {
        const attempt: Promise<ArrayBuffer> = fetch(url).then(async (res) => {
          if (!res.ok) throw new Error(`failed to load library font ${face.file}: ${res.status}`);
          return res.arrayBuffer();
        }).catch((err: unknown) => {
          if (libraryFileCache.get(face.file) === attempt) libraryFileCache.delete(face.file);
          throw err;
        });
        libraryFileCache.set(face.file, attempt);
        p = attempt;
      }
      const [lo, hi] = face.weight;
      pending.push(p.then((bytes) => ({ family: lib.family, bytes: bytes.slice(0), weight: lo === hi ? String(lo) : `${lo} ${hi}` })));
    }
  }
  return Promise.all(pending);
}

/// Register every library face into the document, for the font picker's
/// samples. Main thread only; loads are shared with the preview's.
let documentLibraryLoad: Promise<void> | null = null;
export function loadLibraryFontsIntoDocument(): Promise<void> {
  // Once per window: every picker shares one load, and a failure is retried.
  documentLibraryLoad ??= libraryFontSources(FONT_LIBRARY.map((f) => f.family))
    .then((faces) => loadFontsIntoFaceSet(document.fonts, faces))
    .then(() => { evictShadowedInDocument(); })
    .catch((err: unknown) => { documentLibraryLoad = null; throw err; });
  return documentLibraryLoad;
}

/// Register the library faces one `font.family` value names into the
/// document, without the rest of the library. Main thread only.
export async function loadLibraryFamilyIntoDocument(value: string): Promise<void> {
  const faces = await libraryFontSources([value], documentShadowed);
  if (faces.length === 0) return;
  await loadFontsIntoFaceSet(document.fonts, faces);
  evictShadowedInDocument();
}

/// Fetch every bundled font's bytes. Used to FontFace-register them into a
/// face set (document.fonts for preview, self.fonts for the export Worker).
/// LANDMINE: always returns fresh copies of the cached buffers — the export
/// harness posts these to the Worker as TRANSFERABLES (runExport's
/// postMessage), which DETACHES the sender's copy. Handing out the cache
/// directly would detach it on the first export and silently blank the fonts
/// of every later export.
export async function loadBundledFontBytes(): Promise<FontSource[]> {
  if (!bundledFontBytesCache) {
    const p = fetchBundledFontBytes().catch((err: unknown) => {
      // Only clear if no newer attempt has replaced the slot meanwhile.
      if (bundledFontBytesCache === p) bundledFontBytesCache = null;
      throw err;
    });
    bundledFontBytesCache = p;
  }
  const cached = await bundledFontBytesCache;
  return Object.entries(cached).map(([family, buf]) => ({ family, bytes: buf.slice(0) }));
}

async function fetchBundledFontBytes(): Promise<Record<string, ArrayBuffer>> {
  const out: Record<string, ArrayBuffer> = {};
  for (const [family, url] of Object.entries(FONT_URLS)) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`failed to load bundled font ${family}: ${res.status}`);
    out[family] = await res.arrayBuffer();
  }
  return out;
}

const NONE: ReadonlySet<string> = new Set();

/// A project's own font as the summary carries it (a `Font` pool item).
export interface PooledFontRef {
  id: string;
  font?: { family: string; weight: [number, number]; italic: boolean } | null;
  content_hash?: string | null;
  available?: boolean;
}

const CORE = new Set(BUNDLED_FONT_FAMILIES.map((f) => f.toLowerCase()));

/// Whether a pool item is a project font the renderer draws from: its file is
/// there, and its family is not a core one (core is looked up first).
const drawsPooled = (m: PooledFontRef): m is PooledFontRef & { font: NonNullable<PooledFontRef["font"]> } =>
  !!m.font && m.available !== false && !CORE.has(m.font.family.toLowerCase());

/// The families the project's own fonts draw, lowercased: they take
/// precedence over a library or installed font of the same name.
export function pooledFontFamilies(media: readonly PooledFontRef[]): Set<string> {
  return new Set(media.filter(drawsPooled).map((m) => m.font.family.toLowerCase()));
}

/// Per-item cache of a project font's bytes, keyed on its content so a
/// relinked file is read again. Same hand-out-copies LANDMINE as above.
const pooledFileCache = new Map<string, Promise<ArrayBuffer | null>>();

/// The faces of the project's own fonts, all of them or those whose family
/// `families` name. MAIN-THREAD ONLY: the bytes come over `font:readPooled`.
export async function pooledFontSources(media: readonly PooledFontRef[], families?: readonly string[]): Promise<FontSource[]> {
  const asked = families && new Set(families.flatMap((f) => familyLeaves(f).map((l) => l.toLowerCase())));
  const pending: Array<Promise<FontSource | null>> = [];
  for (const m of media) {
    if (!drawsPooled(m)) continue;
    const font = m.font;
    if (asked && !asked.has(font.family.toLowerCase())) continue;
    const key = `${m.id}\u0000${m.content_hash ?? ""}`;
    let p = pooledFileCache.get(key);
    if (!p) {
      const attempt: Promise<ArrayBuffer | null> = window.api.font.readPooled(m.id).then((bytes) =>
        bytes && bytes.byteLength > 0 ? (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer) : null,
      );
      // A miss (file missing for now) or a failure is asked again next time.
      void attempt.then((b) => { if (!b && pooledFileCache.get(key) === attempt) pooledFileCache.delete(key); }, () => { if (pooledFileCache.get(key) === attempt) pooledFileCache.delete(key); });
      pooledFileCache.set(key, attempt);
      p = attempt;
    }
    const [lo, hi] = font.weight;
    pending.push(p.then((bytes) => bytes && { family: font.family, bytes: bytes.slice(0), weight: lo === hi ? String(lo) : `${lo} ${hi}`, style: font.italic ? "italic" as const : "normal" as const }));
  }
  return (await Promise.all(pending)).filter((f): f is FontSource => f !== null);
}

/// The project's own faces in the document, by item and content. The preview
/// keeps them in step with the pool: a font removed or replaced leaves the
/// document, and a library face of a project font's family is evicted, so the
/// face the preview draws is the one the export draws.
const documentPooled = new Map<string, FontFace>();
/// Files that answered no font at this content; asked again once it changes.
const documentPooledUnread = new Set<string>();
let documentShadowed: ReadonlySet<string> = NONE;
let documentSync: Promise<boolean> = Promise.resolve(false);

/// Evict the library faces of the families the project's own fonts draw.
function evictShadowedInDocument(): void {
  evictFamilies(document.fonts, documentShadowed, new Set(documentPooled.values()));
}

/// Bring `document.fonts` in step with the project's own fonts. Answers
/// whether any face came or went. Calls run one after another, in order.
/// MAIN-THREAD ONLY.
export function syncPooledFontsIntoDocument(media: readonly PooledFontRef[]): Promise<boolean> {
  const run = documentSync.catch(() => false).then(() => syncDocument(media));
  documentSync = run;
  return run;
}

async function syncDocument(media: readonly PooledFontRef[]): Promise<boolean> {
  const wanted = new Map<string, PooledFontRef>(media.filter(drawsPooled).map((m) => [`${m.id}\u0000${m.content_hash ?? ""}`, m] as const));
  let changed = false;
  for (const [key, face] of documentPooled) {
    if (wanted.has(key)) continue;
    document.fonts.delete(face);
    documentPooled.delete(key);
    changed = true;
  }
  for (const key of documentPooledUnread) if (!wanted.has(key)) documentPooledUnread.delete(key);
  const shadowed = pooledFontFamilies(media);
  // A family no longer shadowed lost its evicted library face: the picker's
  // next open loads the library again.
  if ([...documentShadowed].some((f) => !shadowed.has(f))) documentLibraryLoad = null;
  documentShadowed = shadowed;
  await Promise.all([...wanted].filter(([key]) => !documentPooled.has(key) && !documentPooledUnread.has(key)).map(async ([key, m]) => {
    try {
      const [src] = await pooledFontSources([m]);
      if (!src) { documentPooledUnread.add(key); return; }
      const face = new FontFace(src.family, src.bytes, { ...(src.weight ? { weight: src.weight } : {}), ...(src.style ? { style: src.style } : {}) });
      await face.load();
      document.fonts.add(face);
      documentPooled.set(key, face);
      changed = true;
    } catch (err: unknown) {
      // Not remembered: a failed read or load is tried on the next sync.
      console.warn("[fonts] project font load failed", err);
    }
  }));
  evictShadowedInDocument();
  if (changed) noteFontsChanged();
  return changed;
}

/// Library faces registered into the document after a project font: evicted
/// again when their family is the project's. MAIN-THREAD ONLY.
export function settleShadowedLibraryFaces(): void {
  if (typeof document !== "undefined") evictShadowedInDocument();
}

/// The project fonts `families` name that `faces` did not bring: their file
/// is missing, changed or unreadable. An export refuses rather than drawing
/// another face under the project's name, as for a library file.
export function unreadProjectFonts(media: readonly PooledFontRef[], families: readonly string[], faces: readonly FontSource[]): string[] {
  const named = new Set(families.flatMap((f) => familyLeaves(f).map((l) => l.toLowerCase())));
  const drawn = new Set(faces.map((f) => f.family.toLowerCase()));
  const out = new Map<string, string>();
  for (const m of media) {
    const family = m.font?.family;
    // A core-named project font is never drawn, so it is never missed.
    if (family && !CORE.has(family.toLowerCase()) && named.has(family.toLowerCase()) && !drawn.has(family.toLowerCase())) out.set(family.toLowerCase(), family);
  }
  return [...out.values()];
}

/// Per-family OS-resolution cache (main-thread realm). A session's verdict for
/// a family is stable, so hits cache the pristine bytes and misses cache the
/// null verdict — an absent font stops re-paying the IPC round-trip on every
/// export. Rejections reset the slot (a transient IPC failure must not poison
/// the session). Same hand-out-copies LANDMINE as the bundled cache above.
const resolvedFontCache = new Map<string, Promise<ArrayBuffer | null>>();

/// Resolve OS fonts for non-bundled families used in a project (best-effort).
/// Bundled and library families are skipped (the app ships them). Unresolved families are
/// omitted so the renderer falls back to the bundled default chain (no tofu).
/// MAIN-THREAD ONLY: touches window.api — never call from the export Worker
/// (which has no window; the Worker only consumes the already-resolved bytes).
export async function resolveFontsForFamilies(families: string[], pooled: ReadonlySet<string> = NONE): Promise<Record<string, ArrayBuffer>> {
  const bundled = new Set(BUNDLED_FONT_FAMILIES as readonly string[]);
  const out: Record<string, ArrayBuffer> = {};
  const seen = new Set<string>();
  for (const family of families) {
    // A family field may be a comma fallback chain; resolve each leaf.
    for (const leaf of familyLeaves(family)) {
      if (bundled.has(leaf) || libraryFamily(leaf) || pooled.has(leaf.toLowerCase()) || seen.has(leaf)) continue;
      seen.add(leaf);
      let p = resolvedFontCache.get(leaf);
      if (!p) {
        const attempt: Promise<ArrayBuffer | null> = resolveOsFontBytes(leaf).catch((err: unknown) => {
          // Only clear if no newer attempt has replaced the slot meanwhile.
          if (resolvedFontCache.get(leaf) === attempt) resolvedFontCache.delete(leaf);
          throw err;
        });
        resolvedFontCache.set(leaf, attempt);
        p = attempt;
      }
      const pristine = await p;
      if (pristine) out[leaf] = pristine.slice(0);
    }
  }
  return out;
}

async function resolveOsFontBytes(leaf: string): Promise<ArrayBuffer | null> {
  const bytes = await window.api.font.resolve(leaf);
  if (bytes && bytes.byteLength > 0) {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }
  return null;
}
