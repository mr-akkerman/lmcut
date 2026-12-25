# Architecture

LMCut is an Electron desktop video editor with a Rust core loaded as a napi
addon. The Electron **main** process (TypeScript) owns the authoritative
project, persistence, config stores and the MCP host. The Rust core owns native
runtime services (derivative jobs, caches, ffmpeg, the export audio mixer and
video sink, speech/VLM backends, logs, resource admission) and receives the
project slice it needs as a call argument. The **renderer** hosts the React UI
and the PixiJS compositor that draws both preview and export. External agents
connect over MCP. The project folder *is* the project, and auto-save means
closing the app loses nothing ([data-model.md](data-model.md#on-disk-format-workspace-folder)).
Runtime choice and the stateless-Rust split:
[ADR 0024](adr/0024-desktop-runtime-electron-napi.md).

## Processes

Paths are under `apps/desktop/`.

| Process | Entry | Role |
|---|---|---|
| Main | `src/main/entry.ts` → `index.ts` | Registers the `lmcut-media:` and `motif:` schemes, loads `@lmcut/core`, runs the project actor, IPC routing, MCP host, export jobs, audio-effect baker and Motif capture. |
| Rust core (in main) | `native/` → `@lmcut/core` | `Backend.invoke(cmd, argsJson)` dispatch (`native/src/napi_backend.rs`); events return through a thread-safe function (`events.rs`). Never links libav. |
| Native decode (in main, optional) | `native/decode/` → `@lmcut/native-decode` | The only libav (ffmpeg-next) consumer: Standard-engine decode for preview and export. Loaded once in a try/catch (`src/main/native-decode.ts`); a failure only disables that engine ([ADR 0030](adr/0030-decode-engine-overlay-and-native-component.md)). |
| Renderer | `src/renderer/index.html`, preload `src/preload/index.ts` | React UI, PixiJS compositor, decoded-frame intake, Web Audio preview mixer. |
| Renderer workers | `render/worker/exportWorker.ts`, `render/motifs/motifReaderWorker.ts`, `render/positionConversion.worker.ts` | Export render and encode on an `OffscreenCanvas`; Motif frame reads; offline position conversion. |
| Utility processes | `src/main/motif-reader-host.ts`, `decode-probe-host.ts` (macOS), `hardware-probe-host.ts` (Linux) | Motif frame decode off main ([ADR 0154](adr/0154-motif-frames-are-read-at-preview-scale-through-one-reader.md)); crash-isolated hardware probes. |
| Hidden windows | `src/main/motif/captureHost.ts`, `svgRaster.ts`, `screenPick.ts` | Offscreen Motif capture over CDP ([ADR 0017](adr/0017-motifs-cdp-webcap-clock-takeover.md), [motifs.md](motifs.md#capture-host)); SVG rasterizing on import; screen color pick. |
| Child processes | `native/src/ffmpeg/`, `speech/`, `vlm/`, `native/reaper/` | ffmpeg/ffprobe via `ffmpeg-sidecar`; local speech (whisper.cpp, FunASR) and VLM engines as sidecars; on macOS and Linux the `lmcut-reaper` that ends ffmpeg children after the app ([ADR 0155](adr/0155-an-ffmpeg-child-never-outlives-the-app.md)). |
| `lmcut-mcp` shim | `src/cli/` | Stdio MCP server that bridges agent clients to the app's HTTP endpoint ([mcp.md](mcp.md#transport--deployment)). |

## Principles

### 1. Single writer

Every mutation, from a UI edit or an MCP tool call, goes through one TypeScript
actor in main (`src/main/state/`). It validates, commits a frozen snapshot to
history and broadcasts a `ChangeEvent`. Serialization, not locking, handles
concurrency. Rust never mutates the project: compute calls take the slice they
need, and derivative jobs emit write-back events the actor folds in
([data-model.md](data-model.md#concurrency-single-writer-actor)).

### 2. Preview = export pipeline

The export Worker constructs the same `Compositor` the preview uses, against an
`OffscreenCanvas`, so preview pixels equal export pixels by construction. The
pipeline is recursive: a Group is a composition drawn to a texture and staged
as one layer of its parent ([ADR 0052](adr/0052-link-propagates-group-composes.md)).
Preview draws its render target (the composition it is locked to, or the one
holding focus) on that composition's own clock
([ADR 0053](adr/0053-a-timeline-panel-is-one-composition.md)); export always
draws the root. Details: [render.md](render.md#compositions-the-recursive-composite).

Deterministic "what you see/hear" math (frame snap, keyframe evaluation, the
audio envelope, the role gate) lives once in the `lmcut-eval` crate
(`native/eval/`). Rust links it natively; the renderer and the main-process
actor load it as wasm from `src/renderer/eval/`
([ADR 0025](adr/0025-shared-eval-wasm-leaf-crate.md)).

### 3. ffmpeg never composites

ffmpeg runs as a subprocess for:

- **Import derivatives**: the quick proxy (preview), the full proxy (an H.264
  export master for sources WebCodecs can't decode), thumbnails, filmstrip
  tiles, waveforms, and the 48 kHz f32 audio conform both mixers read
  ([audio.md](audio.md#the-conform-cache), [preview.md](preview.md#proxies)).
- **Audio export**: Rust mixes (`native/src/audio/mix.rs`); ffmpeg applies the
  limiter and encodes.
- **Video export**: the native engine (default) streams GPU-packed rawvideo to
  an ffmpeg sink that owns the encode; the WebCodecs engine (explicit pin)
  encodes in the renderer instead ([render.md](render.md#encode-exits)).
- **Final mux**: stream copy into the user's container, never a re-encode
  ([export.md](export.md#pipeline)).

The binary main puts on `PATH` wins over an exe-adjacent one, and
`ffmpeg-sidecar`'s download is the clean-machine fallback on Windows and macOS
(`native/src/ffmpeg/mod.rs`; [setup.md](setup.md#ffmpeg-at-runtime),
[licensing.md](licensing.md)).

Every ffmpeg and ffprobe child is spawned and owned through
`native/src/ffmpeg/`, and ends one way: stdin EOF, SIGTERM, a 2 s grace, then a
kill (a SIGKILLed VideoToolbox session hangs the next one:
[note](notes/macos-runner-videotoolbox-kill-2026-10-31.md)). Every child is
also bounded: short commands by a timeout, transcodes by a progress watchdog
that stops a child showing no sign of life (no progress, no input taken, no
CPU use) for 60 s. The only exception is the one-time download's own version
check. No child outlives the app, however it exits: each is held from spawn to
reap by the `lmcut-reaper` process beside the addon (macOS, Linux), which
runs the same stop once the app's pipe to it closes, or by a kill-on-close job
(Windows) ([ADR 0155](adr/0155-an-ffmpeg-child-never-outlives-the-app.md)).

## Data flow: one edit

1. A UI command (`backend:invoke`) or an MCP tool call reaches the actor.
2. The actor validates. A failure returns a structured `CommandError`
   (`src/shared/commandErrors.ts`).
3. The actor commits a snapshot to history and broadcasts a `ChangeEvent`.
4. Subscribers react:
   - **Renderer**: main sends `evt:project:changed`. The renderer's publication
     client (`src/renderer/state/projectPublication.ts`) reads the newest
     version as a difference from the view it holds, unchanged branches keep
     their references, and the compositor updates its sprite tree in place.
     Command promises resolve after their receipt is applied
     ([ADR 0114](adr/0114-project-view-publication.md),
     [ADR 0157](adr/0157-a-publication-crosses-as-a-difference.md)).
   - **Autosave**: a debounced, atomically replaced write of `project.json`,
     bounded by the project's autosave interval under continuous edits, plus
     periodic `Backups/` copies (`src/main/state/autosave.ts`).

## Process boundaries

| From → To | Mechanism |
|---|---|
| Renderer → main | contextBridge capabilities (`src/preload/index.ts`), mostly `api.backend.invoke(channel, args)` → `ipcMain.handle('backend:invoke')` in `src/main/index.ts`. Main first intercepts channels that need main-held state (clip compute, audio effects, and the single-media and export channels, which get the project slice injected). `routeChannel` (`src/main/state/router.ts`) sends the rest to the TS host, or to `Backend.invoke` when pure-native. |
| Clip compute | `transcribe_clip`, `detect_pauses` and `describe_clip` from the UI call the MCP host's `callClipComputeTool` (`src/main/mcp/server.ts`), so the human and agent paths are one function. |
| Filters panel | `filters_ui { tool, args }` from the Filters panel (`add_effect`, the look and library tools, `filter_source`, `library_thumbnail`) runs the MCP host's own tool functions through `runFiltersUiTool` (`src/main/mcp/server.ts`), recorded as the user; main answers only the editor window's main frame. |
| Main → renderer | `webContents.send('evt:<event>', payload)`, received via `api.on(event, …)`. Carries actor events and Rust events relayed from the thread-safe function. |
| Renderer → files | `lmcut-media://localhost/<encoded-abs-path>` (privileged, fetch + stream, HTTP `Range`; async stat, 2 MiB read chunks) for media reads, confined to the open project's media and derivatives, this session's published exports, and real paths under temp, the data root and the workspace ([security.md](security.md)); `motif:` for Motif documents; `fs:*` IPC confined by `fsGuard.ts` to temp, userData, the data root and the open workspace. |
| Native decode → renderer | Windows hardware preview hands over persistent D3D11 shared textures (`src/main/previewGpu.ts`); other lanes copy frame bytes ([preview.md](preview.md#decode-engine)). |
| Agent → main | MCP streamable HTTP on `127.0.0.1` (`src/main/mcp/`, `@modelcontextprotocol/sdk` + express), bearer token in `<userData>/mcp_auth.json`. The catalog merges TS tool defs with Rust compute/hybrid tools (`mcpCatalog.ts`). |
| Rust → ffmpeg | `ffmpeg-sidecar` subprocesses resolved through `native/src/ffmpeg/mod.rs`. |

## Where things live

| Area | Code (under `apps/desktop/`) | Doc |
|---|---|---|
| Project model, actor, history, persistence, migration | `src/main/state/`; Rust serde model `native/src/state/` | [data-model.md](data-model.md) |
| Types shared by main and renderer | `src/shared/` | |
| Compositor, sprites, effects, transitions, export Worker | `src/renderer/render/` | [render.md](render.md) |
| Preview surface, decode engines, proxies | `src/renderer/preview/`, `render/decoder/`, `src/main/previewGpu.ts`, `native/decode/` | [preview.md](preview.md), [platform-codecs.md](platform-codecs.md) |
| Export jobs, settings, finalization | `src/main/exportJobs.ts`, `src/renderer/app/exportRunner.ts`, `native/src/export/` | [export.md](export.md) |
| Audio: conform, mixers, baked effects | `native/src/audio/`, `src/renderer/render/audio/`, `src/main/audioFx/` | [audio.md](audio.md) |
| Derivative jobs and caches | `native/src/jobs/`, `native/src/cache/` (project `Cache/`; app-level cache under the data root) | [data-model.md](data-model.md#app-level-storage-the-data-root) |
| Motifs | `src/main/motif/`, `src/renderer/render/motifs/`, `native/src/motif_*.rs` | [motifs.md](motifs.md), [motif-authoring.md](motif-authoring.md) |
| MCP host, agent activity, tacks, audits, styles, moment search | `src/main/mcp/`, `src/main/agent/`, `src/main/lint/`, `src/main/taste/`, `src/main/search/`, `native/src/mcp/` | [mcp.md](mcp.md) |
| Speech, captions, video understanding | `native/src/speech/`, `subtitles/`, `vlm/`, `inference/`; clip-compute jobs `src/main/compute/` | [captions.md](captions.md), [mcp.md](mcp.md#video-understanding-optional-user-supplied) |
| Resource admission and performance | `native/src/resources.rs`, `src/main/resources.ts` | [performance-settings.md](performance-settings.md) |
| Logs and status | `native/src/logs/`, `src/renderer/logs/` | [status-log.md](status-log.md) |
| Security: CSP, protocols, Motif sandbox | `electron.vite.config.ts`, `src/main/windows.ts`, `src/main/motif/protocol.ts` | [security.md](security.md) |
| UI shell: modes, zones, panels, focus, widgets | `src/renderer/shell/`, `focus/`, `components/` | [ui-tokens.md](ui-tokens.md) (incl. [icons](ui-tokens.md#icons)), [ADR 0018](adr/0018-ui-widgets-on-base-ui-with-tailwind-tokens.md) |
| Build, packaging, releases | `electron.vite.config.ts`, `electron-builder.yml`, `scripts/` | [setup.md](setup.md), [releases.md](releases.md), [licensing.md](licensing.md) |

The Rust workspace (`native/Cargo.toml`) has three members besides the core:
`eval/` (shared math, native + wasm), `conversion/` (offline position
conversion, native + wasm) and `decode/`.

## Shell modes, zones and panels

The editor is two fixed modes, Screening and Editing
([ADR 0169](adr/0169-the-shell-is-two-fixed-modes-not-a-dock.md)), each one
layout owned by code (`src/renderer/shell/`). Panel content is named by
**kind** (`src/renderer/shell/panelKinds.ts`); `shell/drawerModel.ts` routes a
"show panel" request to the kind's home in the current mode: a tab of Editing's
drawer, its preview, inspector or timeline zone, or a tab of Screening's column.
Editing's zone roots are the units of keyboard focus. An action's `scope` names
kinds, so `scope: "timeline"` resolves to the timeline zone, whose region also
names the composition it shows
([ADR 0041](adr/0041-focus-regions-are-panels-and-scope-the-keyboard.md)). The
timeline zone holds one tab per open composition
([ADR 0053](adr/0053-a-timeline-panel-is-one-composition.md)). Zone geometry and
the last mode are app-wide in `<userData>/shell.json`, which holds no
composition id; which compositions are open is the project's `view.json`
([data-model.md](data-model.md#viewjson-how-this-project-was-last-looked-at)).

## Internationalization

The UI ships `en-US` (default) and `ru-RU` through i18next
(`src/renderer/i18n/locales/*.ts`, registered in `i18n/index.ts`). A first
launch follows the OS: a `ru*` system gets `ru-RU`, anything else `en-US`. A
persisted language outside the supported set (the retired `zh-CN`) is replaced
the same way on boot. Rust logs and
MCP tool errors stay English. Actor refusals cross IPC as a `CommandError`
tagged by its `error` field, which the renderer parses
(`src/renderer/errors/parseCommandError.ts`) and localizes. Log lines may carry
`i18n_key` / `i18n_args` ([status-log.md](status-log.md#i18n)).

## See also

- [Features](features.md): the concrete behavior of each capability.
- [Conformance](conformance.md): media fixtures and E2E gates.
- Release scope and open work live in the GitHub issue tracker; docs describe
  what exists today.
