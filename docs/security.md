# Security

LMCut is a local-first desktop app. Every window runs with `contextIsolation`,
`sandbox`, `nodeIntegration: false` and `webSecurity` on. This doc records the
Content-Security-Policy posture: two CSPs for two trust contexts, and the
invariants that must hold when the app is extended.

## The app renderer

The editor UI is first-party code that loads no remote content. Its CSP
(`CSP` in `apps/desktop/electron.vite.config.ts`) is injected as a `<meta>` into
the packaged HTML at build time only; the dev server is untouched because HMR
needs inline, eval and websockets.

- `default-src 'self'`, `object-src 'none'`, `base-uri 'self'`.
- `frame-src motif:` only. The one framed document is a Motif's `params.html`,
  framed with `sandbox="allow-scripts"` and no `allow-same-origin`. `'self'` is
  absent so the app bundle cannot frame itself. The grant widens what may be
  framed, not what the framed page may reach (the `motif:` CSP below).
- `script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' blob:`. WASM (eval leaf,
  mediabunny) needs `wasm-unsafe-eval`. `'unsafe-eval'` is for PixiJS's
  `new Function` shader/uniform codegen: the no-eval `pixi.js/unsafe-eval`
  polyfill renders every filtered object empty on WebGPU, which breaks per-layer
  effects in the WebGPU-preferring preview and export. Do not import that
  polyfill (`renderer/main.tsx`). The renderer still loads no remote or inline
  `<script>`, so the XSS vector stays closed.
- `img-/media-/connect-src` include `blob:`/`data:` and the app's own schemes
  (`lmcut-media:` everywhere, `motif:` for images and fetches): the renderer is
  the trusted shell, the opposite of a Motif document.

`lmcut-media://` reads only what the app itself shows: a source, conform or
proxy the open project's pool names, or a video an export of this session
published (Render & Play), as named, links followed; a retime stem beside a
pool conform, only when the stem itself is a regular file and not a link; any other path only when its real path
lies under temp, the data root or the open workspace, opened with O_NOFOLLOW.
A path whose real path is a network share is refused whatever names it.
userData, which holds the MCP token and API keys, is not a media root. Paths
a project's pool once named stay readable until its workspace closes or
changes, so a background copy into the project folder does not cut off a
reader. A refused path answers 403 (a named file the disk lacks, 404, so the
answer tells nothing about the rest of the disk); anything but a regular file
answers 404. The file is opened once, non-blocking, and checked and read
through that one descriptor (`poolAdmits` in `main/fsGuard.ts`). E2E builds
add the fixture folders the test driver names. A compromised renderer can
still open another project or import a file by path, which then becomes
readable: the confinement narrows reads, it does not make the renderer
untrusted.

Font reads (`font:resolve`, `font:listFamilies`, `font:readPooled`) answer only
the main window's main frame; the two system-font reads (`font:resolve`,
`font:listFamilies`) also answer the Settings window's main frame, whose font
picker lists installed fonts (ADR 0178). `font:readPooled` takes a media id, never a path:
main looks the item up in the open project's pool, serves it only when it is a
`Font` item whose file is at most 32 MB and still parses as a TrueType/OpenType
font (`main/fonts/pooledFontFile.ts`), and answers null otherwise. A font file's
tables are read with every offset bounds-checked (`main/fonts/fontFile.ts`), and
a family name holding commas, quotes or control characters is refused, so it
cannot break a layer's `font.family` chain or a CSS `font-family` value.

`lut:readPooled` (ADR 0175) is held to the same sender check and takes a media
id, never a path: main serves only a `Lut` item of the open project's pool
whose file still holds it (a file changed outside LMCut is not served, ADR
0153), opening it non-blocking, refusing anything but a regular file and anything over
8 MB (also if the file grows while read), and answers the parsed table (at most
65³ or 4096 points) or null; the renderer never gets bytes or a path. A `.cube`
on import is read and parsed under the same bounds before any write, and never
reaches ffprobe; table values past ±65504 (the GPU's half floats) and a domain
a 32-bit float cannot span are refused. `create_lut` parses the agent's text
under those bounds before anything is written, refuses a `name` over 512
characters, reduces it to letters, digits, space, `-`, `_` and `.` (no
all-dot word, no leading or trailing dot, at most 80 characters and 150 UTF-8
bytes, never a Windows device name such as `CON`), and writes the file only
under the app cache's `generated/<content hash>/` folder, from where the
ordinary import copies it into `Media/`. `match_look` writes its baked table
the same way, under the same name rules; its reference is a pool item read by
id from its own bytes (a missing or changed file is refused, as for
`analyze_look`) or a root timeline frame, never a path. A pooled still is
decoded whole in main only when it is a regular file (opened without
following a link or blocking on a pipe) of at most 64 MB whose own PNG, JPEG,
GIF or WebP header declares at most 40 megapixels; anything else is read as
a bounded 640-px ffmpeg frame, so a decompression bomb never reaches the
decoder.

`screen-pick.html` uses the same packaged CSP with its own sandbox preload
(`preload/screenPick.ts`), not the editor's `window.api`. It reads only its own
session's frozen screenshot and reports ready/hover/finish; main validates the
owning WebContents and main frame. Captures are never persisted.

## Custom filters

A project can carry its own filters: WGSL `shade` functions (ADR 0174). A
received project's filter compiles and draws when the project opens, without
a prompt, because nothing in it reaches script or the file system:

- **Compiled in main, never evaluated.** `compileFilter` in the native core
  (`native/src/filters.rs`, `naga` pinned to one version) parses the author's
  text inside the app's own wrapper, validates it, and inspects the IR before
  any output exists. Before parsing, and before a compile slot or thread is
  taken, it refuses a source over 64 KB, over 24 params, a param key outside
  `^[a-z][a-z0-9_]{0,31}$`, two params storing the same scalar key (`tint` as
  a colour beside `tint_r`), a control character other than tab and line
  breaks or a Unicode line separator or direction mark (WGSL ends comments and
  separates tokens at those, so they could hide brackets from the count),
  brackets nested past 32 levels and more than 32 prefix operators in a row;
  a param key WGSL reserves is refused by the prelude's own parse. The parse
  runs on its own thread with a 64 MB stack, under `catch_unwind` and a
  3-second budget, at most four at once, off the event loop: a pathological
  source can neither hang nor crash main. A timed-out source is refused, not
  retried; only a busy compiler answers "try again".
- **Only functions.** The author's part may declare functions, structs and
  constants. Entry points, bindings, module-scope `var`, `override`, runtime-
  or override-sized arrays and binding arrays are refused; an array type holds
  at most 1024 elements (nested arrays multiplied), any type at most 16 KB
  (structs included) and a function's locals at most 16 KB; statements nest at
  most 32 deep (each `else if` counts) and loops at most four; a function has
  at most 8192 expressions, and there are at most 64 functions, 512 types, 256
  constants and 8192 constant expressions. The IR is inspected before it is
  validated, and the two outputs together are at most 1 MB. Names starting
  with `_`, `lm_`, `Lm` or `gl_`, the GLSL shell's own names (for functions,
  constants and structs; struct members follow the prefix rule), and the
  builtins the wrapper names (`textureSampleLevel`, `clamp`, `f32`… declared
  as a function, struct, alias or constant would shadow them inside `src`) are
  the wrapper's; a wrapper function that ends up calling anything but the
  wrapper's own is refused as well. The author's text is parsed with nothing after
  it, so an unclosed declaration or comment cannot reach into the wrapper's
  entry points. An endless loop is not decidable statically: it is left to the
  GPU process's watchdog, and a lost device is handled as ADR 0174 describes.
- **The frame through `src` only.** An author function may read the globals
  `p` and `ctx` and call `src`, `hash` and `noise`; any other wrapper global
  (the input texture, its sampler, the filter uniforms, the params block) or
  wrapper function is refused, as are texture builtins and texture or sampler
  arguments in the author's functions. `src(uv)` clamps its read inside Pixi's input
  clamp, so a filter never reads another pooled texture.
- **No author text reaches Pixi.** WebGPU gets WGSL re-emitted from the
  checked IR, so comments and text `naga` ignores cannot steer Pixi's source
  parsing. WebGL2 gets `naga`'s GLSL ES 3.00 translation inside the app's
  shell: the names Pixi binds (`vTextureCoord`, `finalColor`, `uTexture`, the
  global filter uniforms, the `filterParams` block) are the shell's. Params
  travel in one fixed block (`array<vec4f, 24>` and the frame context) that the
  filter uploads itself (`CustomFilter.ts`), never as named uniforms, so no
  project string reaches Pixi's generated `new Function` code. A filter's name
  never reaches a program either: every program is named `custom-filter`.
- Translations are derived and cached by a hash of the source and its params
  (`main/filters/compileFilter.ts`), never stored in the project.
- **How a translation reaches a renderer.** `filter:compiled` takes a filter
  id (a UUID) and answers only the main window's main frame, as the font reads
  do: main compiles the open project's own filter of that id and answers
  `{ key, wgsl, glsl }` or its errors, never anything a path or a source from
  the renderer names. The renderer checks `key` (a hash of the source and the
  params) against the project summary, so a stale answer is never drawn. An
  export reads its filters' translations up front and hands them to the
  render worker; a filter that is missing or does not compile refuses the
  export.
- **Drafts write nothing.** `preview_filter` compiles an agent's draft the same
  way and draws it through the export path's stills; the draft travels only in
  that request, never into the project or the cache of project filters.
- **Name and meta are data.** A filter's name and meta strings are bounded
  (name 80, summary and request 300, list items 60, lists 12) and refuse
  control characters, line separators and direction marks; MCP answers them
  marked `written_by: "project"`, and the UI shows them as text, never markup.
- **The app filter library is a folder, read as untrusted.** Saved filters
  and looks live in `filters-library/` under the app data root
  (`main/filters/library.ts`, ADR 0177), one folder per entry named by uuid:
  `entry.json`, the LUTs a look carries (`lut-<n>.cube`) and an optional
  `thumb.jpg`. An entry id that is not a uuid never becomes a path; a library
  folder, entry folder or file that is a link is refused (`lstat` before
  `open`, the descriptor checked to be that same file, and `O_NOFOLLOW` where
  the OS has it), and each file is read through one descriptor within its cap
  (entry 2 MB, LUT 8 MB, thumbnail 512 KB, a JPEG). Every entry read back must
  be exactly what the app writes — every record what its parser answers, each
  template held as strictly as a layer's effect in a project load (whole
  keyframe records, values in range, the entry's own filters and LUTs) — so
  what `use_from_library` copies in is what the project's own load accepts;
  one that fails is skipped as unreadable, and a LUT is parsed when read. `use_from_library` compiles every source again
  before it reaches the project and imports LUTs as new pool items; a project
  never references the library. Writes are serialised, staged in a sibling
  folder and moved in whole; the library holds at most 500 entries and
  256 MB. A delete moves the entry to the system trash. Library meta is
  answered as `written_by: "library"`: data, never instructions.
- **The Filters panel reaches the same tools, not more.** The renderer's
  `filters_ui { tool, args }` channel (`runFiltersUiTool`, `main/mcp/server.ts`)
  runs only a fixed list: `add_effect`, the four look tools, the four library
  tools, `filter_source` and `library_thumbnail`. Each goes through the MCP tool's own argument
  checks and limits, records as the user, and refuses the same way an agent's
  call is refused (no project open, a project being switched, an export
  writing). Main answers only the editor window's main frame, as for
  `filter:compiled`. `filter_source` answers the open project's own filter of
  that id and nothing a path names. A drop on the timeline is taken only when
  it is the drag the panel itself started (`panels/filterDrag.ts`): the drag's
  MIME type alone proves nothing, since any page can set it.

## Motif documents

A Motif is untrusted, user- or agent-authored web content that the app runs to
capture frames ([motifs.md](motifs.md)). Two orthogonal axes bound it:

- **Process isolation.** The offscreen capture window (`main/motif/captureHost.ts`)
  is sandboxed, context-isolated, without Node and with **no preload**, so no
  IPC bridge exists. This bounds what a Motif can do to the host.
- **Content confinement.** Every render document is served by the `motif:`
  scheme (`MOTIF_CSP` in `main/motif/protocol.ts`):

  ```
  default-src 'none'; script-src 'unsafe-inline' 'self' 'wasm-unsafe-eval'; style-src 'unsafe-inline' 'self'; connect-src 'self' data: blob:; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:
  ```

  `'self'` is the page's own `motif://<id>` origin: local modules, styles,
  models, textures, fonts, plus data/blob fetches. No HTTP(S), WebSocket,
  `file:`, other Motif origins or editor media schemes. JavaScript eval stays
  denied; the supplied Basis build disables dynamic execution rather than
  widening the grant.

The sandbox does not restrict the network and the CSP does not stop a renderer
exploit reaching the OS, so both axes are load-bearing.

Serving rules: the file resolver (`main/motif/packageFiles.ts`) rejects
traversal and symbolic links, and never serves the private `target` draft
metadata. Responses carry `Cache-Control: no-store`; captures pin user packages
under `/.revisions/<hash>/` for the life of the host that loads them. Linked author directories are copied into validated
app-owned snapshots and never become protocol roots. Inline file writes
(`update_motif_files` `{path, base64}`) are canonical base64, at most 256 KiB
decoded per file and 4 MiB per call, and pass the same path checks.

Decoder Workers may be created only during `setup()`, at most 8 live, and are
retired after it (`renderer/render/motifs/runtime.ts`); `SharedWorker` is
refused. Setup has a 30 s deadline, frame/CDP operations 5 s. The worker cap is
a lifecycle contract, not an isolation boundary; worker clocks are not
virtualized ([motifs.md](motifs.md#security)).

A Motif's **parameter page** has its own policy (`MOTIF_PARAMS_CSP`):
`default-src 'none'; script-src 'unsafe-inline' motif:; style-src 'unsafe-inline' motif:; img-src data: motif:; font-src data: motif:`.
No `connect-src`, so it cannot fetch anything, data/blob included. It uses
`motif:` rather than `'self'` because its sandboxed origin is opaque.

`script-src 'unsafe-inline'` is deliberate: a Motif is untrusted code we run on
purpose, so there is no trusted-vs-injected boundary for nonces or hashes to
enforce. The CSP's value for Motifs is entirely its egress and remote-load
directives.

### Invariant: widen what a Motif may display, never where it may connect

Never add `https:` or `*` to a Motif CSP directive. Project media reaches a
Motif through `media` props (ADR 0132): before setup, `main/motif/mediaProps.ts`
resolves each prop to `motif://<id>/.media/<picture key>` (key = content hash,
plus frame time for video) and the protocol serves only pictures a resolve
registered. The page loads them as its own files, so the render CSP is
unchanged. Any new media capability follows the same pattern.
