# Render

The PixiJS renderer. One module (`apps/desktop/src/renderer/render/`)
produces every visual frame — in the preview surface and in the export
Worker — so preview pixels equal export pixels by construction.

Preview mount, clock, transport and decode engines: [`preview.md`](preview.md).
Audio: [`audio.md`](audio.md). Audio export and final mux: [`export.md`](export.md).
Motif capture and caching: [`motifs.md`](motifs.md).

## Boundaries

- **In scope:** visual compositing — video clips, images, text (caption cues
  are ordinary Text layers), color fills, Motifs, Groups, transforms,
  opacity, blend modes, per-layer effects, transitions.
- **Out of scope:** audio, muxing, probing / proxies / waveforms /
  thumbnails (Rust side).
- **Per-layer effects** are Pixi filter chains. Project state holds the
  instances and their keyframeable params; the renderer owns the catalog
  (`effects/effectRegistry.ts`: blur, chroma key, sharpen, brightness,
  contrast, highlights, saturation; the colour grades exposure, white
  balance, lift/gamma/gain, curves, HSL, vibrance, fade, split toning and
  black & white; and the stylise and optics kinds vignette, film grain,
  glow, halation, chromatic aberration, lens blur, tilt-shift, pixelate,
  posterize and dither; the built-in shader filters VHS, 8 and 16 mm film,
  CRT, duotone, glitch, halftone, night vision, thermal, comic and
  watercolour). Everything but blur, brightness, contrast and
  saturation is a shader authored here. The single-pass kinds share one
  filter (`effects/filters/shaderOps`): each kind's body is written once in a
  GLSL subset and its WGSL twin is derived from it; params at their neutral
  values pass the source through unchanged (black & white has none), and a
  CPU reference backs the tests and the local f16 gate. Spatial kinds read
  neighbours clamped to the filter's input, and lengths are composition
  pixels (Pixi's logical units, so a reduced preview resolution draws the
  same sizes; a layer scaled to half keeps the same pixel radius). Film grain
  is an integer hash of its cell, the layer time in whole milliseconds and a
  seed from the effect id, so a frame's grain is bit-identical in preview
  (WebGPU) and every export (WebGL2). Glow and halation
  are one multi-pass filter (`effects/filters/BloomFilter`): a bright pass,
  Pixi's blur and an additive tinted composite, padded by the blur so light
  can spread past the layer's edge.
  `EffectChain` caches filters per layer. See
  [ADR 0027](adr/0027-per-layer-effects-pixi-filter-chains.md).
  Adjacent per-pixel effects draw as one pass (`FusedPointFilter`): the
  straight shader ops and the brightness, contrast and saturation matrices
  (the matrix applied whole: a partial `alpha` or a non-identity alpha row
  keeps it alone). Each member's body runs in its own block, skipped at its
  identity, and bounds the colour as its own pass would: a shader op clamps
  what it reads and writes, the matrix clamps nothing, so a float export keeps
  a matrix's out-of-range values between members as separate passes do. In
  the 8-bit preview separate passes clamped at every intermediate texture;
  the fused pass clamps only where its members do, which is what the export
  draws. With every member at its identity the pass returns its input
  untouched. The pass copies the members' uniforms on every draw, so params,
  colour-pick overrides and timed noise reach the members as before. Any
  other effect ends the run (one that reads neighbours, such as blur, sharpen
  or bloom; a premultiplied op; a masked effect; highlights, chroma key, a
  LUT or a custom filter), as do the uniform budget (`FUSED_UNIFORM_LIMIT`)
  and the member bound (`FUSED_MEMBER_LIMIT`, 8). A captured effect input
  draws unfused. Each distinct run is a program shared through
  `customPrograms.ts` and freed with the last pass drawing it. The f16
  parity gate compares a run with its members applied one at a time.
- **Crop** is the last filter on a video sprite: after the effect chain,
  before transition capture, and applied even when preview effects are
  bypassed. One cached `CropFilter` per layer (`render/CropFilter.ts`,
  `CompositionNode.stageVisual`) multiplies premultiplied RGBA by an
  analytically antialiased coverage; export runs the same filter. Preview
  reads the in-progress draft from `cropEditingStore`.

## Directory layout

```
render/
  Compositor.ts          Pixi Application owner; shared services; per-frame composite
  CompositionNode.ts     one composition INSTANCE's sprites and Container
  compositionWalk.ts     THE recursive walk over a project's layers
  resolveView.ts         AnimTrack → scalar view per layer (incl. text presets)
  animated.ts            keyframe resolution via the shared eval wasm
  PlaybackEngine.ts      visual attachment to the session transport
  decoder/               preview decode (SourceDecoderPool, FrameRing, PacketPump,
                         MediaRangeSource, scrub) and export decode (ExportDecoderPool)
  sprite/                one Sprite per visual kind + CompositionRefSprite (Groups)
  effects/               filter catalog + chains
  transitions/           the two-input transition node + RT pool
  fonts/                 font registry, FontFace loading, CJK line-break hook
  motifs/                Motif frame reader, prewarm/bake planners, raster cache
  nv12/ tenbit/ yuv/     owned ingest shaders and export pack passes
  worker/                export Worker entry, encoder, protocol, native decode relay
  audio/                 preview audio (audio.md)
```

## Compositor

`Compositor` owns a Pixi `Application` (an `OffscreenCanvas` one in the export
Worker). It is constructed with the mode (`preview` | `export`) and media
resolvers (`resolveSource`, `proxyAssetUrl`, `originalAssetUrl`), and holds
what every node shares: the decoder pool, ingest shaders, Motif planners,
underrun accounting. Main entry points: `setProject(summary, openId?)`,
`compositeFrame(tUs)`, `setAnchorTime(tUs)`, `naturalSizeOf(layerId)`,
`textFitOf(layerId)`.

`setProject` with the same composition reconciles the node: removed layers
dispose their sprites, new layers spawn one on the next sweep, survivors are
patched in place. A different composition rebuilds the node, because every
sprite and decode session belonged to the timeline being left.

Each frame, every layer's `AnimTrack<T>` properties resolve at layer-local
time through `resolveView.ts` → `animated.ts` (`resolveAnimated`,
`resolveAnimatedColor` in OkLab with premultiplied alpha), both calling the
shared `lmcut-eval` wasm — the same crate Rust links natively, so preview,
export and Rust share one keyframe engine
([ADR 0025](adr/0025-shared-eval-wasm-leaf-crate.md)). The curve editor
samples through the same wasm. Golden fixtures (`animatedGolden.fixture.json`,
`animatedColorGolden.fixture.json`) are asserted by both the TS and Rust suites.

**Known limit:** the wasm evaluator holds at most 4096 keyframes per animated
property (`MAX_RESIDENT_KEYFRAMES`, `native/eval/src/lib.rs`). Beyond that the
preview truncates (one `console.warn`, `MAX_KEYFRAMES` in `renderer/eval`)
while native export evaluates every key, so the two would diverge; Path-to-XY
baking refuses a conversion past the bound.

Position resolves through one XY-or-Path interface. Paths flatten Line/Cubic
geometry to a distance table in the eval leaf (`path.rs`: 0.01 px target,
depth limit 9); the wasm adapter caches the table per immutable geometry. The
tolerance is a subdivision target, not a global error bound.

### Compositions: the recursive composite

A **Group** is a composition placed as one `CompositionRef` layer in another;
the root and every Group share one shape, so there is one drawing path
([ADR 0052](adr/0052-link-propagates-group-composes.md)).

- **One `CompositionNode` per Group layer**, not per composition: two
  placements of one composition show different frames at one playhead. Shared
  services key per instance with `instanceKey(path, layerId)` — the bare layer
  id at the root.
- **Render to texture.** `CompositionRefSprite` composites its child node
  into a `RenderTexture` of the composition's size and stages it through the
  same `stageVisual` as every other kind, so transform, opacity, blend,
  effects and transitions apply to one flat image. The target is 8-bit
  (`bgra8unorm` on WebGPU), so the 10-bit lane quantizes through a Group.
- **Time.** Child `t = parent t − t_start + src_in`, re-snapped to the shared
  lattice (`compositionLocalUs`) — without the re-snap a child layer starting
  on an anchor difference reads one frame late. Past the composition's
  `duration_us` the texture is transparent.
- **Audio** runs the same recursion (`native/src/audio/mix.rs`
  `for_each_audio_layer`, same offsets and window, same depth cap
  `MAX_COMPOSITION_DEPTH`); a disabled Group layer silences everything below.
- **Preview draws its render target** (`state/compositionAnchorStore.ts`): the
  locked composition, or the focused one by default. Frame size, fps and
  clock follow the target. **Export always draws the root.**
- Every flat walk that must see inside Groups goes through
  `compositionWalk.ts` (export decode set and emptiness gate in
  `activeVideoLayers.ts`, Motif pre-bake in `exportBake.ts`, font collection,
  Motif planners). It reports each leaf at its root-time placement, clipped to
  the entered Groups' windows, with the head/tail cut. The Compositor's own
  sweep recurses through child nodes instead, because it owns sprites per
  instance.

### Adjustment layers

An Adjustment layer ([ADR 0176](adr/0176-adjustment-layers-and-effect-masks.md))
draws nothing of its own. When the sweep reaches one, everything staged so far
in that composition (the picture beneath it) moves into the layer's container,
whose one `AdjustmentFilter` runs the layer's effect chain over the whole
composition frame (`filterArea`, so a frame-relative effect sits on the frame)
in pooled textures and mixes the result with the untouched input by the
layer's opacity. Layers above stage over it as usual; a second Adjustment
layer wraps the first. The pooled textures take the composite's format, so the
10-bit export grades in `rgba16float`; inside a Group the Group's 8-bit target
applies. With nothing beneath it, no enabled effect (`adjustment-empty` in
the audit) or an opacity of 0 the layer is skipped and nothing nests. At most
16 Adjustment passes run per composition per frame (`MAX_ADJUSTMENT_PASSES`);
a further one is skipped, in preview and export alike.
Clips' crop and effect filters run nested inside that pass; Pixi would clip
them to the canvas measured at the pass's resolution rather than the preview's,
so `nestedFilterViewport.ts` corrects the viewport it clips to.

### Effect masks

An effect with a `mask` ([ADR 0176](adr/0176-adjustment-layers-and-effect-masks.md))
draws through `MaskFilter`: the effect runs on a copy of its input (some effects,
Pixi's blur among them, draw into their input) into a pooled texture, and the
result is mixed back with the untouched input by the mask's coverage. Coverage
is measured in the layer's own frame through the sprite matrix the crop uses
(`calculateSpriteMatrix`), so the mask follows the layer's motion: a sprite's
texture frame around its anchor (a VideoClip's full source frame, before crop;
a Group's composition), a Text layer's box (its `naturalSize` around the
layer's anchor, the rectangle the gizmo draws), a Color layer's rectangle, an
Adjustment layer's composition, and for any other kind its local bounds. A box
of no width or height covers nothing. Rotation and feather work
in that frame's units, so they keep their shape on a non-square layer; the edge
is softened over the feather (a fraction of the box's shorter side, centred on
the edge) or at least one output pixel. Stored values are clamped to their
ranges per frame. The preview draws the mask's handles while it is being edited
(`MaskOverlay`); a drag previews through the effect overrides and lands as one
history entry.

### Keyframe easing authoring

User-facing behavior: [`features.md`](features.md#keyframe-curves). Mechanics:

- Focusing a property expands its sub-lane into a value graph
  (`timeline/KeyframeCurveGraph.tsx`) with a tangent handle per side of each
  Spline key. A drag rewrites one side via `setTangent` live and commits once
  on release. Auto sides draw greyed (`.kf-handle-auto`); grabbing one makes
  the key Free. With Smooth continuity the other side is rotated to the same
  slope during the drag; `ContinuityMenu` switches Smooth / Broken.
- Extrapolation outside the end keys is drawn dashed (`.kf-curve-extrap`),
  sampled through the same `resolveAnimated` the preview runs, with one mark
  beside the end key (`↻ ↔ ⤴ →`).
- `EasingMenu`: tier 1 is Linear / Hold / Ease In / Ease Out / Ease In-Out /
  Smooth (+ Extrapolate before/after on end keys); tier 2 is the preset
  gallery, thumbnails sampled through the wasm eval. Every row folds the
  selection per `(layerId, paramKey)` in `keyframeBatch.ts` and commits one
  `update_param_tracks_multi`. Arming or hovering a row previews through
  `easingPreviewStore`, which the curve graph and diamond row read in place of
  the committed track. Smooth marks keys Auto and leaves the numbers to main's
  write-time solve.
- Marker glyph = outgoing segment class (`interpGlyphClass`): diamond linear,
  square hold, circle eased.
- The sub-lane header carries the `◄ ◆ ►` navigator and a compact value field;
  inspector rows and this field are one control (`components/KeyframeField.tsx`),
  and editing it auto-keys at the playhead.
- A colour property draws a gradient strip (`timeline/ColorLane.tsx`): tiled
  canvas, one `resolveAnimatedColor` sample per device-pixel column, repainted
  only for visible tiles. No curve or tangent handles.

## Decoder pool

`SourceDecoderPool` holds one decode handle per **clip** (`layerId`): a
`SourceHandle` (WebCodecs, the Lite engine) or an `FfmpegSource` (native, the
Standard engine; [`preview.md`](preview.md#decode-engine)). WebCodecs handles
of one source share a refcounted `SourceMedia` (mediabunny `Input` +
`EncodedPacketSink` + decoder config) keyed by `mediaId`, but each owns its
`VideoDecoder`, `FrameRing` and `PacketPump`.

- A handle is created on first request and disposed 5 s after its last
  (`IDLE_DISPOSE_MS`), or 1 s after it once the preview's demand plan no
  longer names it (`RETIRED_DISPOSE_MS`, WebCodecs only); a handle that never
  served a request counts from its creation, unless it is still opening. At
  refcount 0 a ready `SourceMedia` is parked for 10 s (at most 4), so a cut
  back to a source re-opens only the decoder; any other is freed at once.
  Swap media are not parked, nor anything while main reports memory pressure;
  reuse needs the same URL, colour tags and start PTS.
- A failed open (most often a refused memory lease) is answered from cache
  for 1 s (`READY_RETRY_MS`), cleared early when another handle gives its
  lease back; `requestFrameAt` never rejects.
- `decoderFallback.ts`: a hardware error before any output downgrades the
  handle once to `prefer-software`; `"Codec reclaimed due to inactivity"`
  nulls the decoder, logs once, and rebuilds lazily.
- `FrameRing` keeps 1 s lookahead / 0.5 s lookbehind (with a 10-frame
  lookahead floor and a byte budget, `frameRingBudget.ts`). The fill also
  stops at the clip's out-point (`setSourceEnd`, ignored once at or behind the
  anchor), and a decoded frame already behind the window is closed before its
  `ImageBitmap` copy. A clip warming before its cut keeps a short ring (6 frames,
  `setWarming`) outside the byte budget's divisor until it plays.
- The ring stores `ImageBitmap` snapshots, not `VideoFrame`s: `SourceHandle`
  runs `createImageBitmap(frame)` and closes the frame, returning the hardware
  decoder's pool slot. Holding `VideoFrame`s would pin the pool (~13 slots)
  and stall the decoder silently. The native software lane rings
  `NativeNv12Frame`s, converted only in the compositor's owned `Nv12Ingest`
  pass (ADR 0032). The export `ExportFrameStore` keeps `VideoFrame`s because
  its consumer closes each one right after encoding.
- `decoder/decodedFrame.ts` owns the `DecodedFrame` union
  (`VideoFrame | ImageBitmap | TenBitFrame | NativeNv12Frame`) and its
  `BrowserConvertibleFrame` subset (`VideoFrame | ImageBitmap`), the only
  kinds `VideoClipSprite.updateFrame` accepts — routing a CPU-plane kind into
  the snapshot path is a compile error. Timing lives beside each frame
  (`ptsUs`/`durationUs`), never on it.

### Byte handling

The source is never resident in memory. `openMediaInput` (`mediaInput.ts`)
opens a mediabunny `Input` over `MediaRangeSource`, a `CustomSource` that
issues HTTP `Range` requests against the `lmcut-media://` protocol (16 MiB
mediabunny cache, network prefetch profile). `read` loops until it has
exactly the requested bytes, because the protocol caps each 206 body (~1 MB)
and a short read wedges mediabunny. mediabunny owns demux and byte caching;
`PacketPump` pulls via `getKeyPacket` / `getNextPacket`, which await uncached
reads. The reset decision (`decideReset`) is synchronous; only the
reset action fetches a key packet.

### Why per-clip decoders

Overlapping copies of one source (A/B roll, split screen) need independent
anchors. With one decoder per `mediaId`, N overlapping clips wrote N
conflicting anchors per tick, the ring evicted its own contents, and the
decoder reset every tick — no clip ever painted a stable frame. The cost is a
decode session per clip (native hardware sessions are capped by main's
admission budget, `PREVIEW_GPU_MAX_SESSIONS`, hence the pool's
retained-session reclaim) and a cold decoder at every cut (~100–300 ms first
frame).

## Scrub

`PlaybackEngine` composites every seek immediately and feeds a
`ScrubCoalescer` (`decoder/scrub.ts`; the engine configures 50 ms debounce,
180 ms max-wait), so an unbroken drag still re-targets the decoder a few times
a second. On a stable target the pump resets to the prior key packet and
decodes forward. `maxWaitMs` must exceed the worst decode time from a
keyframe, which the short-GOP proxy ([`preview.md`](preview.md#proxies)) bounds; with a ~1 s GOP every
fire would flush an unfinished decode.

## Playhead updates

The engine emits the playhead once per composition frame
(`PreviewAudioEngine.emitTime`) into `state/playheadStore.ts` (zustand), never
into React state above a leaf: a frame-rate value in App state re-renders the
tree 30–60×/s and, under the dev build, ratchets native renderer memory.

The store holds **root time** (ADR 0053). Conversion to a render target's or a
Panel's composition time happens only in `state/playheadProjection.ts`, over
`render/timeProjection.ts` (which reuses `compositionWalk.ts`'s `childFrame`
and `compositionLocalUs`). An edit "at the playhead" uses the composition's
clock; a drawn playhead uses the windowed reading and is absent where its
Group is not on screen. Resolving an anchor walks the summary, so per-frame
subscribers hoist it with `useAnchorFrame` and subscribe through
`subscribeLocalPlayhead`.

Consumers pick the cheapest tier (rules in the store header):

1. **Event-time read** — `playheadTimeUs()` in handlers. No subscription.
2. **Transient subscription** — `usePlayheadStore.subscribe` in an effect,
   mutating a DOM node via ref (playhead line, timecode). Zero React commits.
3. **Throttled hook** — `usePlayheadTimeUsThrottled()` for value-at-playhead
   panels; trailing edge, so a pause converges on the exact frame.
4. **Frame-rate hook** — `usePlayheadTimeUs()`, tiny leaf subtrees only.

A per-frame loop must never read layout: the playhead dirties `style.left`
each frame, so a `getBoundingClientRect()` in the same rAF forces a full
reflow. Preview overlays (gizmo, motion path, safe-area guides) read a cached
rect (`preview/layoutRectCache.ts`), hoist their anchor with
`useFocusedPlayheadReader`, and skip DOM writes when nothing moved.

Guard: `e2e/scripts/memory-ratchet.mjs [text|transitions|text-box|groups]`
(local only; needs the dev server on port 1420). It plays 90 s of a no-media
fixture and fails when the post-GC memory floor rises ≥ 30 MB. Run the
scenario whose allocation class your change touches.

## Sprite kinds

| Sprite | Source | Notes |
|---|---|---|
| `VideoClipSprite` | `FrameStore.frameAt` | Browser-convertible frames upload via the snapshot rule below; CPU-plane kinds (`NativeNv12Frame`, `TenBitFrame`) go through owned ingest shaders (ADR 0032). |
| `ImageOverlaySprite` | `ImageDecoder` / `createImageBitmap` | Raster types go to `sharedAnimatedImageCache` (`animatedImageCache.ts`) first: a multi-frame source is decoded once (capped at composition size, drawn back at natural size) and looped to fill the layer (`gifFrameIndexAt`). Single-frame and bmp/tiff/svg sources take a one-shot full-resolution `createImageBitmap`. The export Worker awaits `preloadImages()` before encoding. |
| `TextSprite` | Pixi `Text` | Outline = stroke, shadow = `dropShadow`. Box layout below. |
| `MotifSprite` | captured Motif frame | Binds the frame for the layer-relative time; see [`motifs.md`](motifs.md). |
| `ColorSprite` | Pixi `Graphics` | Animated fill. |
| `CompositionRefSprite` | child `CompositionNode` | See Compositions above. |

### Text entrance and exit presets

`TextParams.intro` (`FadeIn | SlideUp | SlideDown | Typewriter`) and `outro`
(`FadeOut | SlideUp | SlideDown`) are semantic presets, not keyframes: they
stay attached to the layer's start and end, so trims and moves keep them.
`shared/textAnimation.ts` (`textAnimationAt`) defines them and `resolveView.ts`
applies them, so preview and export play the same frames:

- an entrance/exit lasts 400 ms, or a third of the layer if shorter, ease-out
  cubic; fades multiply the layer's opacity;
- slides travel half the font size (`SlideUp` rises into place; on exit rises
  away);
- `Typewriter` reveals one character per 40 ms over at most half the layer.

`TextParams.karaoke` lights words as they are spoken; how the words are timed
and drawn is in [captions.md § Karaoke highlight](captions.md#karaoke-highlight).

Set through `update_layer_params` (`null` clears). The properties panel does
not expose them.

### Text layout: the box

Decision and rejected options: [ADR 0049](adr/0049-text-box-lays-out-glyphs-it-does-not-scale-them.md).

**Fonts.** Registration belongs to the document's or the export Worker's
`FontFaceSet`, not to a Compositor. `loadFontsIntoFaceSet` registers each
face (family, weight and style) once per set and shares in-flight loads; bytes come from
`fonts/registry.ts` (core Liberation Sans + Noto Sans SC, the project's own
font files, the font library's faces on demand, OS resolution otherwise;
[captions.md § Fonts](captions.md#fonts)). In the document, the project's
own faces are kept in step with the pool by `syncPooledFontsIntoDocument`
(one face per file content; a removed or replaced file's face is deleted, and
library faces of a project font's family are evicted). Every face that lands
or leaves bumps `fontGeneration()`, which text layout keys on. Re-adding a `FontFace` does not replace the old one and the
document keeps it alive, so reopening Preview reuses the document's fonts;
the export Worker installs its own before the encode loop.

**Mode** is read from `(box_w, box_h)`: `(null, null)` Auto width (no wrap),
`(set, null)` Auto height (wrap), `(set, set)` Fixed (wrap + shrink).
`TextSprite` coalesces `(null, set)`, bogus `align`/`valign` and non-finite
box/leading/tracking to safe values, because the failure would be a NaN
transform — a vanished layer.

**Placement in the box.** Pixi's block is `maxLineWidth` wide (plus stroke and
shadow), never `wordWrapWidth`, so `align` only distributes lines within the
block. `TextSprite.blockAnchorInBox` offsets the block inside the box from
`align`/`valign` and expresses it as a Pixi `anchor` — not `pivot`, which
would move the rotation/scale origin. With no box the anchor is unchanged.
`naturalSizeOf` reports the box, so the gizmo draws the box, not the glyphs;
a glyphless layer reports one em by one line.

**CJK.** `fonts/lineBreak.ts` (`installCjkLineBreaking`) is called
unconditionally in the `Compositor` constructor, outside the preview-only font
branch. Gate: `e2e/electron/text-box-cjk-export.spec.ts` exports one CJK
string auto-wrapped and once with explicit `\n`, and SSIM-compares the two.

**Shrink-to-fit** (Fixed only): `textBox.ts` `fitFontSize` binary-searches
whole-pixel sizes with `CanvasTextMetrics.measureText` — whole pixels so the
search needs no epsilon and Pixi's measurement cache stays bounded. Floor
`TEXT_BOX_MIN_PX` = 8 (also the `box_w` drag floor); an authored size below
it is never enlarged. The factor scales outline, shadow, leading and tracking
too (`line_height: 0` = font metrics, unaffected); scaling leading is what
lets the search converge when an absolute leading exceeds `box_h`. The search
runs inside `TextSprite`'s `appliedSig` gate, so an unchanged box costs no
re-measure; the winning probe's `TextStyle` is kept so the measurement cache
hits. `GizmoProbe.textFitOf` exposes the result.

### Rotated sources

A phone records a portrait clip as landscape pixels plus a display matrix
that tells players to turn it. The probe reads the matrix (or the legacy
`rotate` tag) into `metadata.video.rotation`, a clockwise quarter turn; the
stored `width`/`height` stay the coded size. Everything that places or sizes
the clip (`mediaExtent`, `MediaSummary.width/height`, the first-clip canvas
match) uses the upright size.

Every decoder hands frames over in coded orientation: WebCodecs, the native
lanes, and the proxies, which are transcoded with `-noautorotate` for that
reason. `VideoClipSprite` turns them by binding a groupD8-rotated view of the
frame's texture, so the turn costs nothing per frame and the snapshot and
ingest paths share it. Still images cut by the ffmpeg CLI (thumbnails,
filmstrip tiles, frames for agents) come out upright, because the CLI applies
the matrix itself. Media imported before rotation was read gets it backfilled
once when the project opens (`backfillVideoRotation`).

### Frame upload: the snapshot rule

**Never bind a raw `VideoFrame` to a Pixi texture.** Pixi's WebGPU upload
(`copyExternalImageToTexture`) ignores the frame's `colorSpace` and converts
with fixed BT.709 limited range — a destructive mis-convert for 601 or
full-range sources. Chromium's 2D-canvas paths honor a decoder-produced
frame's matrix and range, so:

- **Preview** converts at decode output (`createImageBitmap` in
  `SourceHandle`); the ring already holds correct RGB.
- **Export** keeps `VideoFrame`s, and `VideoClipSprite` draws each into its
  own `OffscreenCanvas` with `drawImage` before binding.

The sprite's canvas and texture are full-size. In preview a clip off the
playhead whose decoder the pool has retired drops them (`releasePicture`), so
an edited timeline does not keep one per clip ever played; a return is then a
cold cut, held like any other ([`preview.md`](preview.md) §Picture continuity).
A sprite the current scene still draws keeps its pixels.

Buffer-defined frames (native CPU planes) are converted by Chromium as BT.601
whatever their tag, so they never take this path: they ride
`NativeNv12Frame` / `TenBitFrame` through owned ingest shaders (ADR 0032),
enforced by the `BrowserConvertibleFrame` parameter type. This is one gated
chokepoint of the color model (ADR 0014, which also holds the evidence: the
perceptual gate scores ~22 without the export snapshot, ≈0 with it).

**Zero-copy (`importExternalTexture`) is parked.** It does honor the matrix,
but the blit it would remove costs ~0.03 ms/frame at 1080p and 4K
([measurement](notes/playback-perf-findings-2026-07.md#the-loop-is-not-the-bottleneck)),
while the replacement needs a bespoke per-frame external-texture pass, a
permanent WebGL dual path (export has no `navigator.gpu`) and a new
conformance pass. Only 4K export could justify it; measure
`__lmcutExportPerf.compositeMs` first.

## Export Worker

`worker/exportWorker.ts` receives a `start` request (`worker/protocol.ts`):
an `OffscreenCanvas`, an `ExportProjectSnapshot`, `[startUs, endUs)`, the
encoder config or native sink `pixFmt`, bit depth, the native-decode media
set, `allowHwExportDecode`, the font bytes, the parsed LUT tables and the
compiled programs of the project filters it draws (`customFilters`, read on
the main thread first, `exportFilters.ts`). It
mounts a `Compositor` in export mode on the **root** composition, installs the
fonts, makes every LUT a texture, refuses if a filter's programs are missing,
awaits `preloadImages()`, and walks the output grid with the exact rational fps
(`worker/frameGrid.ts`) so trims and 29.97-style rates neither drift nor
over-count. Motif frames arrive as bounded
`motif:frame` packets from the renderer and are credited back after use.
Output streams to the main thread as `chunk` events, each awaiting a
`chunk-ack`, so no export is bounded by a single `ArrayBuffer`; `done` carries
only perf counters. The main thread then runs the audio export and mux
([`export.md`](export.md)).

### Export decode pipelines (one per media × phase)

The Worker plans `ExportDecoderPool` ranges in 60-frame chunks
(`CHUNK_FRAMES`) and consumes concurrently via `ring.waitForPts` and
eviction. Each producer parks on a fixed window (`EXPORT_FRAME_WINDOW` = 24)
that counts pending packets, resident pictures and 10-bit copies together
([resource accounting](performance-settings.md)); a long GOP may span several
chunks. Blocks also split at source activation/deactivation, so rapid cuts do
not open all their decoders at once. Ranges on one handle are serialized.

Two handles implement `ExportDecodeSession`, chosen per media by the routing
table:

- **`ExportSourceHandle`** — in-worker `VideoDecoder`, no mid-export
  `flush()` (only true EOS drains the reorder tail; software decoders withhold
  trailing frames, e.g. macOS H.264 2–4, so every lane carries a reorder
  lead-in). Hardware decode is allowed only on Windows and macOS
  (`hwExportDecodeAllowed`, passed as `allowHwExportDecode`): on Linux/NVIDIA
  a hardware `VideoFrame` reads back as zeros with no error. The 10-bit lane
  always pins software.
- **`NativeExportSourceHandle`** (`worker/nativeExportSource.ts`) — a relay to
  a credit-windowed native `export_sw` session that decodes the **original**
  and streams NV12/I420P10 planes back in order, one credit returned per frame
  leaving the ring. `nd:rangeEnd` closes a range without an out-of-range proof
  frame; a backward range starts a new generation. Transport:
  [`export-ipc-transport.md`](export-ipc-transport.md); decision: ADR 0033.

Pipelines are keyed by `exportHandleKey` = `mediaId` + phase
(`src_in_us − t_start_us`), and each chunk dispatches one merged range per
key. Same phase (stacked copies, trims of one pass) shares one decoder; ring
eviction takes the group minimum. Different phases get separate pipelines,
because one ring holding the gap would exhaust the ~13-slot decoder pool and
deadlock. Keying by bare `mediaId` let overlapping clips race one packet
cursor and froze the export; gate: `e2e/electron/export_overlap_same_source.spec.ts`.
Source time per pipeline is monotonic in `t`, so export never seeks backward.

### Export source resolution

**Engine routing.** `resolveExportDecodeRouting` (`exportDecodeRouting.ts`)
runs once at export start (`app/useExportFlow.ts`) from the project's
`decodeEngine` setting, native-component presence, composite bit depth and
each medium's persisted Decode Route, and the table rides into the Worker.
Nothing re-resolves mid-run; a native session error aborts the export (ADR
0033). `auto`: WebCodecs-decodable sources stay in-worker, `native-sw` and
`proxied` routes decode the original natively (import builds no master, ADR
0011). `ffmpeg`: every source native. `webcodecs`:
every source in-worker. Without the component, `ffmpeg` degrades to `auto`
and nothing routes native. The dialog's "N from originals, M from lossy proxy"
line comes from the same table (`routingSourceCounts`), and native-routed
media skip proxy readiness (`proxyWaitScope`).

**WebCodecs readiness** (`exportReadiness.ts`). WebCodecs-routed clips read
their export source from the Decode Route (`resolveDecode`): the original for
DirectExport/bypassed sources, otherwise the full export master — never the
quick preview proxy. Import builds no master: `prepareExportMedia` asks for a
missing one with `ensure_full_proxy` and the export waits for it. DirectExport originals (`sourcesNeedingPreflight`) get a
main-thread pre-flight (`probeSourceDecodable`): configure, decode one key
packet, race against the error callback and a deadline (WebCodecs can stall
silently). A failure moves the source onto the proxy route with
`ensure_full_proxy`, and the export waits for its master: it passes the wait
only off the DirectExport route (`masterReady`), so the original it could not
decode is never read on a store that has not yet seen the move. A master that
fails ends the export with that error; the next export asks again. The probe memo is
shared with the import sweep, so an in-flight probe is awaited rather than
duplicated — concurrent probes contend for the decoder pool and false-negative.

### Encode exits

`resolveEncodeTarget` (`encodeTarget.ts`) returns `NativeTarget { pixFmt }`,
`WebCodecsTarget { workerCodec }`, or `unavailable`, from the settings and the
host's WebGL verdict (`rendererCapability.ts`). `auto` (default) resolves
native wherever WebGL exists; without it, WebCodecs for an 8-bit
H.264/HEVC/AV1 bitrate export, and `unavailable` (the export refuses before
any wait, naming `encoder_engine`) for everything else. A `webcodecs` pin is
WebCodecs on an 8-bit H.264/HEVC/AV1 export; the dialog disables conflicting
combinations and `mergeSettings` snaps a stale saved combo back to `auto`. If
the native sink fails to start under `auto` for an 8-bit non-intermediate,
the user is offered a WebCodecs retry; every other failure is a hard error.
The engine is chosen before the run and never swaps silently. Without WebGL,
native decode counts as unavailable too (its ingest passes are GL), so `auto`
keeps every source on WebCodecs.

**Renderer capability.** Preview, stills and the WebCodecs exit composite with
whatever Pixi picked when preferring WebGPU: WebGPU, WebGL, or the 2D-canvas
renderer, which skips every filter (effects, crop) and has no mesh pipe
(transitions). `rendererCapability()` asks Pixi's own detectors once;
`drawNeeds` lists the features a span holds and `cannotDraw` turns a gap into
`RendererCannotDraw`. `render_frames` and export refuse such spans before
drawing; the Worker re-checks with the renderer it actually got; the preview
shows a quiet status note while one is in view.

**Native (default).** The Worker forces WebGL2 (the pack shaders need GL; the
WebCodecs exit prefers WebGPU). A GPU pack pass — `PackYuvPlanar` for
yuv420p / yuv422p / yuv422p10le, `PackYuv420p10` for yuv420p10le — writes
rawvideo, read back asynchronously two frames deep (`yuv/pboReadback.ts`
`PboFrameReader`), and streams over `chunk`/`chunk-ack` to the native ffmpeg
sink (`native/src/export/videosink.rs`). The sink runs one `EncoderPlan` from
`export/encoder_registry.rs`, which maps codec intent to an adapter that
passed a real one-frame probe and owns every output argument (rate control,
GOP, pixel format/profile, `bt709`/`limited` tags). A missing encoder yields
structured `EncodeUnavailable` attempts, never a guessed encoder name.

**10-bit** (HEVC Main10 / AV1 10-bit, and ProRes) composites into an
`rgba16float` target; DNxHR is 8-bit. 10-bit-capable sources (Hi10P, AV1
10-bit; `tenBitExportCapable`) decode in software through a CPU-plane lane —
AV1 hardware decode emits opaque frames that cannot `copyTo`. `TenBitIngest`
uploads planes as `rg8unorm` and unpacks into the f16 target. Copies share the
24-frame window and hold their reservation until their input frames close.
The lane is labelled **experimental** and confirmed on click: preview stays
8-bit SDR and the path runs below realtime (ADR 0022).

**WebCodecs (a pin, or `auto` without WebGL).** `VideoEncoder` encodes the canvas frames
(`timestamp = tUs − startUs`, backpressure at `encodeQueueSize > 8`) and
mediabunny writes fMP4 slices over the same chunk loop. Color tags are the
encoder's defaults.

**Intermediates.** ProRes (`prores_ks`, proxy/lt/422/hq, yuv422p10le) and
DNxHR (`dnxhd`, lb/sq/hq, yuv422p) are native-only and MOV-only; the profile
fixes rate control, so bit-depth/CRF/preset/GOP controls are hidden.

Guard: `e2e/electron/export_codecs.spec.ts` (AV1/HEVC, 10-bit HEVC step
counts above the 8-bit ceiling, pinned-native H.264 tags, ProRes, DNxHR).

### LUT tables

A `lut` effect (ADR 0175) reads its table by media id from
`effects/filters/lutTextures.ts`; the renderer never names a path. In preview
the loader is main's parsed copy of the pooled file (`lut:readPooled`), the
effect draws as a pass-through until the table lands, and the Compositor
repaints when it does; `syncLutMedia` drops a table whose item moved, changed
or left the pool. A table is an `rgba16float` texture: a 3D LUT is its slices
tiled into an atlas (`cubeAtlas`) read trilinearly (bilinear inside a slice,
mixed across the two nearest slices), a 1D LUT is one row; `DOMAIN_MIN/MAX`
map the input first, and `intensity` mixes the graded colour with the source,
on unpremultiplied colour. Export has no IPC in its Worker, so `runExport`
reads every table the export's enabled `lut` effects use on the main thread
(Group layers' own chains included) and sends them in the `start` request;
one whose item is unavailable fails the export before audio is mixed, one
that cannot be read fails it before the Worker starts, and the Worker makes all of them textures
before its first frame. The pool card of a LUT is a swatch graded through the
table on the CPU (`lutSwatch`).

### Custom filters

The built-in shader filters are written in the same contract
(`shared/filters/builtin/*.wgsl`); the compiler's programs for them ship in
`generated.ts` (a test recompiles the sources and holds the file to them),
and `effects/filters/builtinFilters.ts` draws them with the same
`CustomFilter` and frame context, synchronously, with no IPC.

A `custom.<filter_id>` effect (ADR 0174) draws with the compiled programs of
that project filter, from `effects/filters/customFilters.ts`. The summary
names each filter's version (`FilterView.key`, a hash of its source and param
declarations); in preview the loader is main's compile of the open project's
filter (`filter:compiled`), checked against that key, and the Compositor
repaints when it lands. Until then, or when it does not compile, the effect
passes through. A new version reloads; new defaults or a new name on the
same programs rebuild the descriptor without a compile. `ctx.time_s` and
`ctx.frame` come from the root composition's clock (`frameIndexRound` on its
fps), `ctx.seed` from the effect id, `ctx.resolution` is the filter's input
frame, written by `CustomFilter.apply`. A GPU device or WebGL context lost
while drawing disables the versions of the filters the last drawn frames
held, names them in a notice and rebuilds the renderer (a loss no filter
explains is rebuilt at most three times). Export reads the programs on the
main thread before any wait (`compiledExportFilters`) and hands them to the
Worker; a missing, changed or failing filter stops it there, and the Worker
checks the device before and after each frame and before finishing.

## Preview canvas

The preview canvas's logical size is the composition; every transform, render
texture, filter frame and `containMap` speaks composition pixels. Only
`renderer.resize(w, h, resolution)` sizes the backing store, with
(`decoder/playbackResolution.ts`, `previewRenderResolution`):

```
resolution = min(1, scale, knob)   scale = zoom, or fit in Fit view
                                   fit   = min(room.w / width, room.h / height)
                                   knob  = Full 1 · 1/2 0.5 · 1/4 0.25
```

`room` is the host's (`.pixi-preview-host`) `ResizeObserver` box in whole
device pixels. The knob caps the fit rather than multiplying it: pixels above
the fit are never shown, while the knob's real saving — the decode divisor
(Full 1, 1/2 2, 1/4 4) — applies regardless; the fit never reaches
`OutScale`. Below a fit of 1, `fittedCanvasBox` writes the canvas box from the
Full buffer size, centred and device-pixel-snapped, so Pixi does the downscale
and `Text` (which follows `renderer.resolution`) rasterizes at display
density; a still text layer snaps its block to the buffer grid (preview only).
At a fit of 1 CSS contain-fit owns the canvas (`.pixi-preview-canvas`) — the
E2E gates' case. [ADR 0071](adr/0071-the-preview-backing-store-fits-the-display-box.md).

Zoom is that scale: device pixels per composition pixel, so 100 % is the
composition's own detail. `Fit` is a mode; the renderer publishes the resolved
fit into `previewViewStore`. Outside Fit, `fittedCanvasBox` writes the zoomed
box even past the host; pan is clamped per axis and stays on the device grid.
Pan moves only the DOM box; zoom also changes resolution; both invalidate the
cached canvas rect. Gestures: [`preview.md`](preview.md#interaction).

- **Composition size is the composition's.** Below a fit of 1 Pixi's logical
  size becomes `pixels / resolution`, so `PixiPreview` keeps the composition
  integers itself and never reads `app.screen` or `renderer.width/height`.
- **Readbacks render at `resolution: 1`** (colour picker `captureFrame`, E2E
  `sampleComposite`, conformance PNGs), so they are composition-sized at any
  fit or knob. Filter intermediates are allocated at resolution 1
  (`Filter.defaultOptions.resolution`), so texel-addressed kernels (sharpen)
  match between preview and export.

## Render & Play

The export-complete panel offers **Play**, which opens the exported file in a
secondary window (`useExportFlow.ts` `openRenderPlayPopup`): static
`/render-play.html`, with the asset URL, display path and localized title in
the URL hash (the page has no i18next); each window gets a unique
`render-play-<ts>` label. Beside it, a reveal button (`shell:reveal`) reads
"Reveal in Finder" / "Reveal in Explorer", and "Show in folder" on Linux,
where `main/openPath.ts` opens the containing folder through a detached
`xdg-open` because Electron's `showItemInFolder` wedges GTK file managers.
Main `stat`s the file first, since `showItemInFolder` ignores a missing file.

## Regression gates

Pixi is its own ground truth; there is no reference renderer. Rendering
regressions are caught by Playwright specs that export through the real app
and analyze the file against its sources — `conformance.spec.ts` (alignment +
SSIM), `color-conformance.spec.ts`, `transitions-wysiwyg.spec.ts`,
`group-export-*.spec.ts`, `text-box-cjk-export.spec.ts`. Suite layout and
analyzer: [`conformance.md`](conformance.md).
