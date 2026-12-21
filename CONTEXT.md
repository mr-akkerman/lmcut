# LMCut

LMCut is an Electron + napi-rs desktop video editor. This file is the
project's glossary: the canonical word for each domain concept, what it means,
and the words to avoid. Data shapes live in [`docs/data-model.md`](docs/data-model.md),
behavior in [`docs/features.md`](docs/features.md), decisions in [`docs/adr/`](docs/adr/).

**Model word vs UI word.** Several model words never appear in UI copy; where
they differ, the entry gives the UI word as en-US / ru-RU.

## Export

**Export preset**:
A named set of portable output parameters, available across projects. Applying
one copies its values; later preset edits do not change a project. Built-ins
are read-only; personal presets live in app settings. See [export.md](docs/export.md#export-presets).

**Export job**:
One app-session task that produces a rendered file, shared by the UI and MCP.
It holds the project edit lock while it runs; a disconnected agent can
reconnect to it.

**Finalization**:
Finishing an encoded export: muxing and publishing. A failed finalization can
be retried without re-encoding.

**Publication**:
The atomic step that makes a finished export visible at its final path. The
reported filename is the one publication used.

## Time remapping

**Time base**:
Which clock a time reads: the timeline (`t_*`, the owning composition's
clock), the source (`src_*`, the media file's own time) or the layer
(`local_*`, from its `t_start_us`). Every MCP time name carries its base; a
bare `_us` / `_s` is a duration. A source-time answer for a layer carries that
layer's **mapping** (`t_start_us`, `src_in_us`, `rate`, `source_phase`).
_Avoid_: absolute time (absolute on which clock?)

**Time remapping**:
The relationship between a clip's local time and its content's own time: a
constant rate over the selected content range. A clip's own animation keeps its
own local time.
_Avoid_: speed effect, transform animation

**Retime**:
An edit that changes the timeline duration of a selected content range,
keeping the range and scaling the clip's own keys. Requested as a rate or a
target duration. See ADR 0092.
_Avoid_: trim (changes the range), move (changes placement)

## Decode routing

**Decode Route**:
The persisted per-source answer to where preview and export read pixels from:
Bypass, DirectExport or Proxied. Distinct from *readiness* (whether the named
file exists yet).
_Avoid_: proxy plan, proxy mode, routing flags

**Bypass**: preview and export both read the original; no proxy is made.
_Avoid_: direct, no-proxy

**DirectExport**: export reads the original, preview reads a Quick proxy.
_Avoid_: original-export

**Proxied**: preview reads a Quick proxy, export reads an Export master.
_Avoid_: full-proxy, transcoded

**Quick proxy**:
A small short-GOP scrub copy of a source; a preview source only.
_Avoid_: preview proxy, proxy (unqualified)

**Export master**:
A source-resolution copy WebCodecs can decode; an export source only, built
when an export first needs it.
_Avoid_: full proxy, proxy (unqualified)

**Decode engine**:
The runtime overlay that resolves, per source, an engine (Standard or Lite)
and a source (original or proxy) from the decode-engine setting, the
Capability cache and the Decode Route. Preview re-resolves each session;
export resolves once at start and never mid-run. Only the user's intent
persists, never a resolution. See ADR 0030, ADR 0033.
_Avoid_: decode route (the persisted truth), tier, preset

**Standard engine**:
The FFmpeg engine (setting `ffmpeg`); decodes any original, choosing a
hardware or software lane privately. Needs the optional native-decode component.
_Avoid_: native engine, ffmpeg lane

**Lite engine**:
The WebCodecs engine (setting `webcodecs`); the always-present floor.
_Avoid_: webcodecs lane, browser decoder

**Automatic**:
The default setting (`auto`): Standard when its component is loaded and has
not failed for the source, else Lite; on macOS Lite first for what WebCodecs
decodes. A resolution rule, not an engine.
_Avoid_: auto engine

**Unsupported**:
The resolution state when the chosen engine cannot decode the chosen source.
Shown as a placeholder card with *Switch to Standard*; never a silent proxy swap.
_Avoid_: unplayable, black frame, fallback

**Capability cache**:
Machine-level probe verdicts per decode lane and format class, persisted by
main and wiped when the measuring environment (ffmpeg build, GPU/driver)
changes. A property of the machine, never of a project.
_Avoid_: session bridge, decode memo

**Session bridge** (retiring):
The per-session memo of whether WebCodecs decoded a source's original, which
the Decode engine still consults. Not the Capability cache.
_Avoid_: decode memo, probe cache

**Media actionability**:
Whether a source can be placed now, given an available source and the current
Decode engine resolution. Independent of copy and optimization progress. See [preview.md](docs/preview.md#actionability).

**Workspace copy**:
The import's copy of a source into the project's `Media/` folder. A file
already under `Media/` is recorded in place; a file the pool already holds (by
identity or bytes) is never imported twice. See ADR 0151, ADR 0153.
_Avoid_: managed media, consolidate

## Transitions

**Transition direction**:
The **motion** direction of a Wipe or Slide, never the reveal side: *Wipe
left* sweeps right-to-left; *Slide left* enters from the right. This is the
wire meaning. See ADR 0035.
_Avoid_: reveal side, wipe from, source edge

**Overlap placement**:
The default arrangement of `add_transition`: the incoming layer moves left by
the duration so both participants play exactly their trimmed ranges; the
user's cut is untouched. See ADR 0048.
_Avoid_: start-at-cut, auto-extend, silent extend fallback

**extended_us / borrowed handle**:
Per-transition µs borrowed from the outgoing tail; `0` = pure placement. The
outgoing layer's cut end is always `t_end_us − extended_us`, and removal
inverts by it. See ADR 0048.
_Avoid_: placement enum, extend flag

## Transform

**Position**:
The transform anchor's location in composition pixels (schema v4). XY and
Path animation both describe it; scale and rotation hold it fixed. See ADR 0112.
_Avoid_: top-left position

**Transform anchor**:
The normalized pivot within the source or Text box, default (0.5, 0.5).
Distinct from a tab Anchor and an anchored marker.

**Crop**:
The retained rectangle of a VideoClip, in normalized source coordinates before
the transform. Changes visibility only; null keeps the whole source. See
[features.md](docs/features.md#rectangular-video-crop).
_Avoid_: trim (time), resize (dimensions)

**Linked scale**:
A layer state (`Transform.scale_linked`) where the two scale tracks are edited
as one "Scale": a write to one axis writes both, in the UI and over MCP
(`update_layer_params { scale_linked }` sets it). Not a keyframe mode; any
write that diverges the pair clears it.
_Avoid_: uniform-scale mode, scale lock

## Keyframes

**Tangent**:
One side of a key's shape, `out` or `in`, as a point in its segment's unit
square plus a mode. `in` is stored as the cubic's own control point, never
mirrored. Read only by a Spline segment. See ADR 0058.
_Avoid_: handle (the drawn thing), influence, velocity

**Auto**:
The tangent mode whose numbers are solved (clamped monotone) when the track is
written; the other mode is **Free**. `update_keyframe { smooth: true }` means set Auto.
_Avoid_: smooth as a mode, auto-bezier

**Continuity**:
Whether a key's two sides share one slope (Smooth) or not (Broken); maintained
by the authoring layer, not enforced. Meaningful only between Spline segments.
_Avoid_: tangent lock, linked handles

**Segment**:
The span between two adjacent keys, with its class stored on the LEFT key:
Spline, Hold, Linear, Elastic or Bounce. A named preset is a Spline with known
tangents, not a class.
_Avoid_: interpolation as the stored thing, easing type; a layer a split produced

**Easing**:
The shape one argument writes onto one segment: a named preset or a raw kind
(Hold, Linear, Bezier, Elastic, Bounce). On a key it eases the segment leaving
that key — on the last key, the one arriving at it — so keys written in time
order each carry the move into them; a lone key has no segment and refuses one.
Stored as the segment class plus tangents, never as itself.
_Avoid_: interp, interpolation (the argument)

**Extrapolation**:
What a track does outside its first and last key (`extrapolate { before, after }`):
Hold (default), Loop, PingPong, Offset or Continue. A single key never extrapolates.
_Avoid_: cycle as the umbrella, repeat, clamp (that is Hold)

## Text box

**Text box**:
The rectangle a Text layer lays out in (`TextParams.box_w`/`box_h`). It lays
out and never magnifies; magnification is `scale`. See ADR 0049.
_Avoid_: text frame, bounding box, text bounds (the measured glyphs)

**Resize mode**:
Auto width, Auto height or Fixed, read off which box fields are set; never stored.
_Avoid_: resize enum, auto-size flag

**Shrink-to-fit**:
Fixed's answer to overrun: the largest font size that fits, with outline,
shadow, leading and tracking scaled alike. Derived at render, floored at 8 px,
never written back.
_Avoid_: auto-fit, effective font size (the derived number)

## Track placement

**Layer**:
One placed item in a track (`Track.layers`), with a kind: video, audio, image,
text, color, motif, group — the `kind`s `add_layers` places. The model word. UI
word: clip / клип, never *layer* or слой.
_Avoid_: layer / слой in UI strings; item, element, object

**Auto-pair**:
A video layer placed with its source's audio as a linked dialogue Audio layer
on the same track, in the same commit (`auto_pair_audio_on_import`; per call,
`add_layers` `audio: "linked" | "none"`).
_Avoid_: auto-link

**Track**:
The kind-agnostic container of layers (`Project.tracks`, bottom of z-stack
first). Tracks appear and disappear around placement; the user does not
provision them. See [data-model.md](docs/data-model.md#track).
_Avoid_: channel, timeline row (that is the lane)

**Lane**:
A track's rendered row in the timeline (`TrackLane.tsx`): the presentation,
not the object. Unrelated to a decode lane.
_Avoid_: lane as a synonym for track in model prose

**Reserved skeleton**:
The role-stamped tracks every project has: A roll, B roll and their audio-role
tracks. Never removed by cleanup. A `role` is what puts a track in it.
_Avoid_: default tracks, system tracks

**Track display**:
The app-level filter over shown lanes (`display_mode`): **A/B Roll** (default,
role-stamped tracks only) or **All Tracks** / Все дорожки.
_Avoid_: Show All, AB mode

**Transient**:
`Track.transient`, meaning *not in the reserved skeleton* (`transient == (role is None)`).
It marks a track eligible for cleanup, not temporary.
_Avoid_: temporary track, scratch track

**Derived name**:
A track's display name when it stores none: from its role, else a positional
number. Computed in the renderer (`trackName.ts`), never stored.
_Avoid_: auto label, default label

**Cleanup**:
With **Automatically delete empty tracks** / Автоматически удалять пустые дорожки on (default), a
transient unlocked track is removed when an edit empties it. Never a sweep.
_Avoid_: prune (the function), garbage collection

**Marker lane**:
The reserved row between the ruler and the drop strip that shows markers
(`MarkerLane.tsx`). Part of the ruler family, not a Lane; not a scrub surface.
UI word: Markers / Маркеры (header), marker lane.
_Avoid_: marker track, ruler markers, marker strip

**Drop strip**:
The reserved row above the top lane that turns a drag into a new track. Its
space is held even when idle.
_Avoid_: add-track row, ghost lane, phantom track

**Marquee**:
A box dragged from blank timeline space. The surface it starts on decides what
it selects (clips or keyframes), never its extent or a modifier. See
[features.md](docs/features.md#timeline-selection).
_Avoid_: lasso, rubber band

**Raise**:
Moving clips onto a fresh track at the top of the z-stack
(`move_layers_to_new_track`; drop strip or *Move to a new track*). One undo.
_Avoid_: promote, bring to front, restack

**Restack**:
Anchored z-reorder of one visual layer: `restack_layer(layer, above|below anchor)`,
used by the Playhead Panel. Anchors are layer or track identities, never
indices. Contract in [data-model.md](docs/data-model.md).
_Avoid_: raise (spawn-at-top), reorder tracks

**Playhead Panel**:
The A/B Roll context panel (kind id `playhead`), a **Library** panel (ADR 0169,
ADR 0170). *Now playing* is the visual stack under the playhead and the only
section that restacks; *Nearby* lists hidden clips within ±Δ (`delta_window_us`).
_Avoid_: Nearby Panel (Nearby is one section), playhead (bare: the transport position)

**Spawn**:
The `PlacementValidity` verdict *no track can take this, so make one*, beside
valid, collision and locked; ranked below collision.
_Avoid_: auto-create, overflow

**Ripple delete**:
Delete that also closes what it vacated (*Ripple delete* / Удалить со сдвигом,
`Shift+Delete`; bare `Delete` lifts). The **hole** is a deleted layer's
footprint on its own track; later layers on every track move left by the holes
ahead of them. See [features.md](docs/features.md#ripple-delete).
_Avoid_: ripple trim, implicit ripple

**Gap**:
The empty span on one track between two layer boundaries (or time 0 and a
layer). Trailing space is not a gap. Selectable; its `Delete` closes it via
ripple. UI word: Gap / промежуток; history *Closed gap* / Промежуток закрыт.
_Avoid_: hole (ripple's per-layer measure), blank space

**Insert move**:
A move that closes the moved set's span behind it and opens room at its
landing, on every track — a ripple delete and a ripple insert in one edit
(`move_layers { insert: true }`, agents only). The landing is read on the
closed timeline: where the set starts afterwards.
_Avoid_: ripple move (the trim), overwrite move, swap

**Slip**:
Moving a clip's source window under a fixed span: the span and the window's
length stay, what plays changes (`src_in_us` on VideoClip, Audio, Motif and
Group). Distinct from a trim (changes the span) and a retime (changes the rate).
_Avoid_: slide (moves the span), offset, source shift

## Markers

**Free marker**:
A marker with `anchor: null`: it marks the composition's own time and no edit
re-times it. The default.
_Avoid_: sequence marker, timeline marker, unanchored

**Anchored marker**:
A marker with `{ layer, src_us }`; its stored `t_us` is derived from the layer
on every commit, so it follows the clip and leaves with it. One field on the
one marker, not a second kind. UI word: Anchored / Привязан к клипу.
_Avoid_: clip marker, pinned marker; tab **Anchor**

**Hibernating**:
An anchored marker whose `src_us` is outside its layer's source window: kept,
not painted, revived when the window covers it. Derived, never stored. UI word:
Hibernating / Неактивен.
_Avoid_: lost, orphaned, dangling

**Detach / attach**:
The explicit operations that clear and set a marker's anchor; never implicit.
UI words: Attach to clip / Привязать к клипу, Detach / Отвязать.
_Avoid_: orphan, unlink, unpin; link (that is between layers)

**Pause**:
A stretch of an Audio layer's played audio whose peak stays under the
threshold (dBFS) for the minimum length, read from the peaks of what plays. A
VideoClip delegates to its linked Audio — the **audio subject** rule that
transcription and audio extraction share. UI word: Pauses / Паузы.
See [features.md](docs/features.md#pauses).
_Avoid_: silence, mute, gap, dead air

**Pause mark**:
An amber anchored region marker per pause, written by **Mark pauses** /
Отметить паузы; changes no timing. **Remove pauses** (`remove_pauses`) cuts them out.
_Avoid_: pause region as a marker kind, cut pauses (for the mark)

## Shots

**Shot**:
The span of one source between two accepted boundaries, in source time. Shot
reports belong to a source; applying (split, mark) belongs to a layer. UI word:
Shot / план.
_Avoid_: scene, segment, clip

**Candidate cut**:
One `cut_scores` entry: a source time whose frame-change score exceeded the
floor. A threshold decides which become **shot cuts** / склейки планов.
_Avoid_: cut (an edit), scene change, keyframe (`src_keyframe_us` is a cover frame)

**Floor scan**:
The one cached detection pass per source at `FLOOR_SENSITIVITY` (0.05); every
higher threshold derives from it. Warmed by *Analyze shots* / Анализ планов. See ADR 0057.
_Avoid_: analysis (`analyze_clip` is a different report), rescan

**Reduce**:
The pure Rust re-derivation of a shot list from a floor scan at a threshold and
minimum length; never re-implemented in TypeScript.
_Avoid_: filter, re-detect, refine

**Span measurement**:
The opt-in three-frame sample giving a shot span brightness, motion, sharpness
and flags; cached by span, not by detection parameters. UI word: Measure shots / Измерить планы.
_Avoid_: stats pass (in UI copy), re-measure

**Canonical cut list**:
The one list of source boundaries an apply verb consumes (detected or
reviewed), mapped and frame-snapped once, so split and mark land on the same frames.
_Avoid_: cut points, split points, detected cuts

**Threshold**:
The score a candidate must exceed. Stored as `sensitivity`, which reads
backwards (higher = fewer cuts), so no control is labelled with it.
_Avoid_: sensitivity in UI copy, granularity (minimum shot length)

## Inference models

**Model profile**:
A named speech or video-understanding model plus the configuration to run it.
Replacing weights or an endpoint makes an independent custom profile.
Credentials stay outside it.
_Avoid_: engine as the user's selection, automatic model

**Model preparation**:
Installing a profile's files and validating it with a small inference; only
success makes it current. A model is never silently replaced by another.
_Avoid_: download as a synonym for activation, silent model fallback

## Descriptions

**Description**:
What a video-understanding model said about a stretch of one source: segments
with prose and tags, cached per source, Description purpose and Description
view. Each describe call is a **run**; newer runs win where they overlap.
Read-only: never reviewed or edited. UI word: Describe clip content /
Описать содержимое клипа; none reads Not described / Нет описания.
_Avoid_: caption, subtitle, transcript; scene description in UI copy (`SceneDescription` in Rust)

**Clip summary**:
Two to four sentences over a whole clip-content run longer than one request;
leads the Shots **Library** panel's clip-content section. Cleared on re-describe. See
[mcp.md](docs/mcp.md#video-understanding-optional-user-supplied).
_Avoid_: description (the segments), synopsis

**Description view**:
The five inputs that key a cached description: engine, model, sampling rate,
focus, interface language. Changing one reads another view; nothing is deleted.
_Avoid_: default view, baseline

**Description purpose**:
What a description answers: clip content (`clip`) or individual-shot
identification (`shot`). Purposes have separate caches, jobs and progress and
never satisfy each other. See [mcp.md](docs/mcp.md#video-understanding-optional-user-supplied).

## Links and Groups

**Link**:
A flat set of two or more layers in one composition whose move, trim and split
fan out to every member (`Project.links`; a layer in at most one). No bounds,
no rendering. UI word: Link / Связь. See ADR 0052.
_Avoid_: group, bundle, pair

**Stitch**:
Pieces on one track joined across a cut into one fragment: members of one link
that sit end to start. Derived from the link, never stored. UI word: Stitch / Сшить.
_Avoid_: merge, join, glue (the pieces stay separate clips)

**Group**:
A composition placed as one layer in another (AE precomp, Premiere nest). Has
bounds, a duration and its own timeline (a tab of Editing's timeline zone); renders. UI word: Group / Группа.
_Avoid_: group for a link; nest, compound, precomp in UI copy

**Composition**:
A timeline: settings, tracks, markers, transitions, links. The root and every
Group share one shape. No UI word: the root is "the timeline", others are Groups.
_Avoid_: sub-composition, sequence, nested timeline; composition / композиция in UI copy

**Root composition**:
The composition export renders and a project opens on (`Project.root_id`).
_Avoid_: main composition, master sequence

**Group layer**:
The layer a Group occupies in its parent; its source is a composition. On
screen: the Group clip.
_Avoid_: nested clip, comp layer

**Pre-compose**:
The verb that turns a selection into a Group in place (`Mod+G`; Ungroup is
`Mod+Shift+G`). UI word: Group / Сгруппировать.
_Avoid_: nest, compound, precomp in UI copy; group (bare: the noun)

**Ungroup**:
Expanding a Group layer back into its members in place; the inverse of
Pre-compose, not dissolving a link. UI word: Ungroup / Разгруппировать.
_Avoid_: unlink, decompose, flatten

**Orphan**:
A composition no Group layer references (`ref_count === 0`). Legal; shown
dimmed in the media pool, its only removal surface. The root is never one. UI
word: isolated / без клипов.
_Avoid_: dangling composition, leaked comp, unused Group

**Render target**:
The composition Editing's preview zone draws:
*follow focus* (default) or one fixed composition. Screening always shows the
root. A preview choice, not a tab property. UI word: What the preview
shows / Что показывает превью.
_Avoid_: pinned comp, active composition

**Anchor**:
The `CompositionRef` a timeline tab was entered through, fixing where its
moment sits in the film when a Group is placed more than once. UI word: Switch
instance / Сменить экземпляр.
_Avoid_: path, breadcrumb, parent

**Moment**:
The single editor time, held in root time and read in each composition's own
coordinates. Session state. UI word: Current time / Текущее время. See ADR 0053.
_Avoid_: playhead (the line drawn for it), global time

**Link override**:
A session toggle under which every gesture acts as if `escape_link` were set:
linked clips edit alone without unlinking. UI word: Link override / Режим «Без связей».
_Avoid_: unlink mode, solo edit

## Position animation

See ADR 0060.

**XY mode**: Position authored as independent X and Y animation.
_Avoid_: pathless mode, simple mode

**Path mode**: Position authored as a spatial route plus a progress animation along it.
_Avoid_: linked XY, vector keyframes

**Motion path**: The spatial route a layer's Position follows, independent of timing.
_Avoid_: trajectory (observed motion), timing curve

**Path progress**: Distance along the motion path as a fraction of its length; its animation sets timing.
_Avoid_: node index, speed

**Position baking**: Explicit conversion of motion to XY keys at chosen samples; approximate between them.
_Avoid_: lossless conversion, unlinking

**Editable position conversion**:
The default Path → XY conversion: curves fitted within a pixel-error target,
sparse keys at motion changes. Frame baking is the explicit alternative.
_Avoid_: exact conversion, one key per sample

**Spatial node mode**: Corner, Smooth or Auto handles on a path node; spatial, not temporal easing.
_Avoid_: keyframe easing, interpolation mode (unqualified)

**Shape-preserving insertion**: Adding a path node by subdividing a segment without changing the route or progress.
_Avoid_: append point, re-smoothing

## Motifs

**Motif**:
A parameterized, time-varying overlay authored as a web page (manifest island +
`index.html`), served over `motif:` and captured frame by frame under a
harness-owned clock. Placed, it is a `Motif` layer whose props are its whole
state. One Motif draws one element ([motif-authoring.md](docs/motif-authoring.md#scope-one-element-or-one-interaction)).
See [motifs.md](docs/motifs.md), ADR 0017.
_Avoid_: template, overlay, animation preset

**Motif draft**: A retained, editable package, optionally linked to a working directory.
Agents reach its files by path or inline in `update_motif_files` (text, or base64 up to 256 KiB); there are no file handles.
_Avoid_: upload, file transfer

**Motif revision**: The content hash of a complete validated package; stale writes are rejected by it.

**Installed Motif**: A published copy with its own identity and version; publishing keeps the draft.
See [motif-workspaces.md](docs/motif-workspaces.md).

**Motif proposal**: An agent's request to publish one revision of a draft (`install_motif`), frozen
when made and pending until the user decides. It replaces an installed Motif at a stated version, or
takes a new id from the draft's name; a taken id is refused, never numbered. A newer proposal from
the same draft supersedes it. Its state rides the draft row as `publication` (a Motif field, not the
export sense of *Publication*). See ADR 0046.
_Avoid_: install request, pending install, publish request

**Approval**: The user's decision on a Motif proposal, made on its card in the Motifs panel:
approve publishes the frozen revision and rebinds the trial layers; reject keeps the draft with the
user's note. Only the app decides; no MCP tool approves. UI word: Approve / Одобрить, Reject / Отклонить.
_Avoid_: confirm, accept, review (a review is the tacks' word)

**Motif preparation**:
The Workspace session's background work that persists Motif frame ranges:
used ranges when *Pre-bake all motif content* is on, full content on *Pre-bake now*.
Ready = durable coverage; preview warming = volatile memory. See ADR 0108.
A committed preview frame also stores itself and counts toward coverage
(ADR 0158); that is not preparation and is never waited on.
_Avoid_: preview-owned bake queue

**Motif cover**:
A saved image of a Motif's default appearance for the library; derived from
the package, independent of placed props.
_Avoid_: preview bake

**Motif frame reader**:
The renderer's one way to read a stored Motif frame at a scale divisor; null
means not stored or invalid, a transport failure is never null. A live capture
is not a read. See ADR 0154.
_Avoid_: frame transport, cached-frame IPC

**Motif frame request**:
One ask for a Motif frame, with its priority (current, ahead, background), that
can be reprioritized or cancelled. Requests for the same frame share one job:
in the renderer per frame and divisor, in main per cache address. See ADR 0160.
_Avoid_: coalesce key, ticket (the capture queue's word), broker job

**Capture host**:
An offscreen window showing one Motif content version, which renders its frames
for capture; another version of the same Motif can replace it in the window.
Main keeps a pool of them, at most one per content version. See
[motifs.md](docs/motifs.md#capture-host).
_Avoid_: capture page

**Motif presence**:
What a preview tells main about its Motifs: the content versions visible at
the playhead, the next to enter, and whether it plays. While it plays, main
keeps those capture hosts from side traffic. See
[motifs.md](docs/motifs.md#capture-host).
_Avoid_: demand (the lookahead's word), visible set

**Props schema (data plane)**:
A Motif's `props_schema`: five typed variants (string, color, number, enum,
media). The data contract only, no presentation. See ADR 0045, ADR 0132.
_Avoid_: prop types, control schema

**Params page (UI plane)**:
An optional `params.html` beside `index.html` that owns the Motif's props
section, in a sandboxed offline frame speaking `motif:*` postMessage verbs. One
commit is one undo entry. See ADR 0045.
_Avoid_: params UI, plugin UI

**Fallback form**:
The props form the host generates from `props_schema` when there is no params
page. The default path, not a degraded one.
_Avoid_: generated panel, auto form

## Audio effects

**Source audio analysis**:
Local amplitude measurements of an imported source: waveform, onset candidates,
energy changes, in source time. Not beats or melody. Distinct from a Pause.
_Avoid_: beat detection, melody detection

**Audio effect**:
An `Effect` on an Audio layer with an `audio.*` kind, baked once offline into
a conform sibling, never evaluated per frame. Denoise is the one kind. UI
word: Effects / Эффекты, Denoise / Шумоподавление. See ADR 0063.
_Avoid_: audio filter (the ffmpeg graph), insert, plugin, realtime effect

**Effective chain**:
The enabled, catalogued, complete audio effects of a layer, in order; empty
means the raw conform plays.
_Avoid_: active chain, effect stack

**Chain signature**:
The hash over media hash, conform version and effective chain that names one
bake; equal signatures share one file.
_Avoid_: effect hash, cache key, fingerprint

**Bake**:
The ffmpeg run that writes the conform sibling a chain signature names, and
that file. Preview and export both read it. UI word: Processing… / Обработка….
_Avoid_: render, freeze, bounce

**Sample region**:
The source span a user marks as noise only, so Denoise can learn from it; the
effect still applies to the whole clip. UI word: Select region / Выбрать участок.
_Avoid_: noise selection, in/out marks, noise print

## Captions and subtitles

**Subtitle**:
A subtitle document (`.srt`, `.vtt`, `.ass`) held as a `Subtitle` pool item.
Applying it (`apply_subtitles` or a drag) lays copies of its cues as Captions.
_Avoid_: subtitle for a cue on the timeline, subtitle track

**Project font**:
A `.ttf` / `.otf` file held as a `Font` pool item; a Text layer uses it by
naming its family in `font.family`, and it travels with the project. Beside it,
the font library ships with the app. UI word: Project fonts / Шрифты проекта.
_Avoid_: custom font, uploaded font

**Caption**:
One cue on the timeline: an ordinary `Text` layer on a caption-role track. UI
word: caption / субтитры.
_Avoid_: subtitle, caption layer kind (there is none)

**Text correction**:
Reference-text-assisted correction and resegmentation of caption text, on new
transcripts or existing captions. Estimated word times stay marked as
estimates. An agent passes the **script** (the full verbatim transcript) per
call and corrects text only, never cue boundaries. UI word: Text correction /
Правка текста. See [captions.md](docs/captions.md).
_Avoid_: forced alignment (that is acoustic), script alignment

**Word highlight**:
A Text layer's `karaoke` style: its words light as they are spoken, the word
being spoken or everything so far, from the transcript's word timing while it
is current, else estimated by word length. UI word: Word highlight / Подсветка
слов. See [captions.md](docs/captions.md#karaoke-highlight) and ADR 0172.
_Avoid_: karaoke in UI copy (the model word)

**Moment search**:
Finding where words are said (caption and title text, to the word) or a thing
is shown (cached clip and shot descriptions, to the described span). MCP
`search_moments`; the search palette seeks caption hits the same way. UI word:
Search the video / Поиск по видео. See [features.md](docs/features.md#moment-search).
_Avoid_: semantic search (it matches words, not meaning)

## Performance resources

**Workspace session**:
One opening of a project, identified by a generation. Reopen, Save As and
Close end it; stale completions cannot reach a later session. See ADR 0102.
_Avoid_: cache lifetime

**Resource policy**:
App-wide intent: memory target, processing effort, temporary cache space,
background work during playback. One native authority admits work on every
platform; targets are cooperative, not OS caps. UI words: Memory target /
Целевой объём памяти, Processing effort / Интенсивность обработки, Temporary cache space /
Место для временного кэша.
See ADR 0101, ADR 0150.
_Avoid_: guaranteed RAM cap, CPU percentage cap

**Derivative state**:
How far one of a media item's background jobs is: `pending`, `running`,
`ready` or `failed` with the job's reason. The derivatives are waveform,
conform, thumbnails and proxy; shot detection is not one (the call that needs
it runs it). Read on `media://{id}`, `project://media` rows and the
`import_media` answer. See [mcp.md](docs/mcp.md#resources).
_Avoid_: not generated yet (for a job that failed)

**Holder**:
What holds part of the working budget, named when admission refuses someone
else: the work's kind (a derivative job, `export`, `editor`, `model`, …) and
the media it works on. A busy refusal (`ResourceBusy`) lists the holders; a
claim larger than the whole working allowance is `ResourceBudget` instead,
which no wait admits.

**Cache budget**:
The desired combined retention of video and animation pictures, thumbnails and
waveforms; active pictures may exceed it. Not the app's memory limit.
Diagnostic word: Preview cache / Кэш превью.
_Avoid_: RAM limit, total memory cap

**Shared graphics buffer budget**:
The allowance for buffers that carry pictures to preview over the shared-texture
transport. Diagnostic word: Shared texture transfer buffers / Общие буферы передачи текстур.
_Avoid_: total VRAM limit

**Performance policy**:
The legacy preview compatibility input; saved values cannot raise the app
ceiling. No UI; see ADR 0101 and
[performance-settings.md](docs/performance-settings.md#legacy-preview-budgets).

**Computer test profile**:
A saved experimental workload recommendation with its provenance. Saving does
not apply it. See [performance-settings.md](docs/performance-settings.md).
_Avoid_: hardware capacity, optimal configuration, certification

## Layout themes

**Layout theme**:
An app-wide preset of UI typography, dialog sizes and initial window size,
chosen as a size (`1080p`, `2K` or `4K`) plus a **Density** / Плотность
(`Standard` / Стандартная or `Relaxed` / Свободная). Not the color palette or
the shell's zones. UI word: Layout theme / Схема интерфейса. See [ui-tokens.md](docs/ui-tokens.md).
_Avoid_: zoom level, font-size setting, color theme

## Agent activity

**Work session**:
One explicitly begun batch of agent work with an ID, owning MCP connection
and reason. Ending it releases its undo lock; it cancels nothing. It **serves**
at most one brief, and every history entry it records carries its
`session_id` (ADR 0166; `begin_agent_session { brief }` names the brief).
_Avoid_: view mode, agent permission, execution lock

**Silent outcome**:
A call that answers success while it ignored, dropped or did not apply part of
what it was asked, or delivered less than asked. The MCP surface never has one:
the call refuses, or a typed field says what is missing. See ADR 0156.
_Avoid_: best effort, soft failure

**MCP connection**:
A registered protocol connection, identified independently of client name.
Transport close ends its work session; registration is not a heartbeat.
_Avoid_: online agent

**Agent activity**:
A structured record of an MCP call or checkpoint action in this opening: who,
work session, operation, state, duration, error, history IDs. Not persisted.
_Avoid_: log entry, history entry, transcript

**Tack**:
A time range an agent points the user at for review. Moves with the content it
covered; current while that range plays as it did, else outdated (Content changed / Содержимое изменилось).
Runtime-only, never in the project. UI word: Tack / Пометка. See ADR 0115, ADR 0117.
_Avoid_: annotation, agent marker, review marker, comment; stale or hibernating tack

**Review lane**:
The row below the marker lane that shows tacks; ruler family, not a scrub
surface. UI word: Tacks / Пометки (header), review lane.
_Avoid_: tack track, review track

**Review baseline**:
The project state the user last accepted, against which agent changes are
reviewed. Owned by history; reset on open, advanced only by Approve. Not a
listed checkpoint. UI word: review baseline / база ревью.
_Avoid_: base checkpoint, snapshot (unqualified)

**Unreviewed change**:
One entity-level difference from the review baseline that an agent commit
touched: added, removed or modified (Добавлено / Удалено / Изменено). No causal inference
between entities. UI word: Change / Изменение. See ADR 0116.
_Avoid_: diff entry, hunk, carried change; shifted / moved as classes

**Approve**:
Make the current state the review baseline, all at once (no per-change
approval). Records nothing. UI word: Approve all / Принять всё. See ADR 0115.
_Avoid_: accept, commit, apply

**Revert all**:
Restore the review baseline as one undoable user commit; the baseline stays.
UI word: Revert all / Откатить всё.
_Avoid_: reject, discard, rollback

**Review focus**:
The one tack or change Screening's Activity tab, brief cards and lane strip
and Editing's timelines point at together; scrolls into view, never seeks.
Runtime-only.
_Avoid_: selection (clips'), highlight (per-activity)

## Agent harness

What an agent knows about how a result should look and how a job runs, in
layers: etiquette, craft, style, TASTE, recipe. See ADR 0046, ADR 0126.

**Craft**:
Brand-agnostic production rules as numbers or thresholds (title-safe, minimum
hold, fades, loudness) plus anti-patterns, in the skill's `craft/`. A style
may tighten, never loosen them.
_Avoid_: best practices, taste

**Style**:
A named look as data (fonts, palette, type scale per graphic role, caption
style, transitions, timings), packaged with its Motifs and exemplars; a
project can pin it. Never prescribes order.
_Avoid_: theme (layout theme), template, preset, brand

**Project folder**:
The folder holding `project.json`; may be an agent's working directory.
`Media/` holds pooled files, `Cache/` is derived, `TASTE.md` is hand-edited.
Relative tool paths resolve against it. See ADR 0152.
_Avoid_: project directory

**TASTE**:
`TASTE.md` in the project: extends one style and overrides its fields. Always
capitals.
_Avoid_: taste (lowercase: judgment), project style

**Style Motif**:
A Motif that carries a style's shared prop keys (`ink`, `accent`,
`font_<slot>`, ...) so placing or restyling fills them from TASTE, and leaves
through its own `exit` prop. See ADR 0126.
_Avoid_: template, theme Motif

**Recipe**:
How one kind of agent job runs: an ordered subset of the stage catalog
(intake, plan, build, audit, look, critique, handoff) with an exit condition
in the signal vocabulary (audit.clean, critique.clear, user.confirmed, rounds).
One `recipes/<name>.md` per job kind. Never names a font or colour.
_Avoid_: pipeline, workflow, skill (the whole bundle)

**Graphic role**:
What a visual layer is for (`graphic_role` on text, Motif and image layers):
title, lower_third, callout, credit, logo, plate, illustration, none, or a
custom role. Captions carry none.
_Avoid_: role (a track's role, ADR 0023), kind

**Audit**:
`check_composition`'s pass over one composition against craft and TASTE.
**Findings** have severity `hard`, `warning` or `review`. An audit is
**fresh** while the composition and TASTE are unchanged.
_Avoid_: lint, validation (the model refusing a write), review (settling changes)

**Entrance and exit**:
A Text layer's `intro` / `outro` presets (fade, slide, typewriter), played
from its own start and into its own end. A Style Motif uses its `exit` prop.
_Avoid_: transition (joins two clips), animation (keyframes)

## Briefs and the shell

The user directs their own agent from the app: writes a brief at a place in
the film, the agent answers and edits, the user reviews. See ADR 0165–0170.

**Brief**:
The user's task for the agent, written at a place in the film. Stored in the
project file under its own `briefs` key, outside the Project model, history
and review: undo never touches it. Only the user writes its text and place;
the agent writes its status and reply (through `update_brief`).
UI word: Brief / Задача. See ADR 0165.
_Avoid_: task (in code: compute jobs; use Brief in en-US UI), note, comment,
request; tack (the agent's mark to the user), marker (film content)

**Place**:
Where a brief stands: a frame, a point in a frame, a range, or a clip. Derived
on every read against the current project, never cached.
_Avoid_: anchor (a marker's attachment, a transform's, a Group tab's),
position (a transform), location

**Follow anchor**:
The source instant a frame, point or range brief keeps of the topmost visual
layer with a source window under its start (for a range, else the topmost
audio one), so its place moves with that content across edits. None when no
such layer exists; the brief then keeps its own times.
_Avoid_: anchor (unqualified), binding, sticky

**Lost place**:
A brief whose followed layer no longer shows its source instant and no other
layer of the same media in that composition does, or a clip brief whose layer
was deleted. The read says `placed: false`, and the UI says so instead of
drawing the old time. UI word: Place lost / Место потеряно.
_Avoid_: hibernating (a marker's state), orphaned, stale (a reply)

**Brief status**:
`open`, `taken`, `done`, `closed`. The agent moves open → taken → done,
open → done when nothing needed doing, and done → taken when it resumes; the
user reopens or closes; an agent write on a closed brief is refused. UI words:
Waiting for agent / Ждёт агента, Agent working / Агент работает, Check it /
Проверь, Closed / Закрыта. Settling the work is not a status: see **Approve**
and **Brief revert**.
_Avoid_: Open / Открыта, Taken / Взята агентом (in UI copy), resolved,
completed, accepted, approved (as statuses)

**Brief revision**:
A counter that increases when the user edits a brief's text or place (not its
status). The agent's answer sends the
revision it read; a mismatch is refused (`BriefChanged`).
_Avoid_: version, Motif revision (a content hash)

**Stale reply**:
An agent reply written before the user's latest edit of the brief's text or
place; kept, marked `stale`, until the agent answers again.
_Avoid_: outdated (a tack's word), lost (a place's)

**Reply brief / revert brief**:
A brief written as the user's answer to an agent question (`reply_to`, a tack
id), or one asking the agent to put another brief's work back (`reverts`, a
brief id). Both are references: a missing target leaves the brief valid.
_Avoid_: thread, child brief

**Brief's changes**:
The unreviewed changes whose entities sessions serving the brief touched. An
entity also touched by another session is listed under each, marked
**shared**. Changes from sessions that serve no brief, and the user's own,
are listed under **No brief** / Без задачи. See ADR 0166. Served to agents as
`project://briefs/{id}/changes`; the card's list is not built yet.
_Avoid_: brief diff, the brief's edits (inferred)

**Brief revert**:
The card's Revert / Откатить. One path per case: Revert all when every
unreviewed change is this brief's; a restore to its **restore point** when it
is the latest brief; otherwise Ask the agent to revert / Попросить агента
вернуть, which writes a revert brief. The latest brief is decided by what the
restore would take (the operations the current state carries and the restore
point's does not), not by the entries after the restore point: another
session's operation among them refuses, the user's are listed as discarded.
A brief worked in an earlier opening of the project (answered, with no
session of this opening serving it) cannot be restored: its history went with
the reopen. On mixed changes the card offers
Approve all / Принять всё, never a per-brief approve. See ADR 0166.
_Avoid_: undo (one step), reject, discard

**Restore point**:
The history entry just before a brief's first entry since the review
baseline (an entry undone and dropped by a later commit, or already reverted,
is no longer the brief's work and is passed over); reverting the latest brief
records a restore of it. See ADR 0166.
_Avoid_: checkpoint (a named snapshot the user or a session made), baseline

**Agent presence**:
Where the active session's agent is working or looking, derived from its
activity: a second playhead, outlined layers, the **Agent pill** and the
current project row in **Projects**. Never declared by the agent, never stored;
gone when the session ends. States: working / работает, viewing / смотрит,
idle / ждёт. See ADR 0167, ADR 0170.
_Avoid_: agent cursor, agent focus, review focus

**Agent pill**:
The content-header control always shown in both modes: names the active
session's client, brief, current step and presence state — or connected
clients, *No agent* / Нет агента, or *MCP offline* / MCP отключён — plus the
undo-lock icon and unreviewed-changes count (*N to review* / На проверку: N)
when active. Pressing it opens its popover holding MCP status, connected
clients, **Unlock undo**, **End work session**, **Review changes** / Проверить,
**Open Directing** / **Open Activity** and **Connection settings**. UI word:
none (the client name or status). See ADR 0167, ADR 0170.
_Avoid_: agent badge, agent status bar, status-bar review badge

**Pointer**:
A pasteable address of a place by ids, `lmcut://<project_id>/<kind>/...`,
which the agent resolves with `resolve_pointer`; `project://session` names the
open project's id to check it against. A time pointer does not follow
content; a brief does. A pointer clicked outside LMCut opens the app at the
place, but only in the open or a recent project. UI word: Link for agent /
Ссылка агенту (header), Copy … for the agent / Скопировать … для агента (menus).
See ADR 0168.
_Avoid_: link (in code/docs: a set of layers that move together), URL, deep link, ref

**Sidebar**:
The single floating rounded card (`shell.sidebar`) framing the left of Splash,
Startup and the editor: holds macOS window traffic lights (or the `≡`
**Application menu** / Меню приложения button on Windows and Linux), the
collapse toggle (`Mod+Shift+B`), Search (`Mod+K`), the two mode rows,
**Library**, **Projects** and conditional footer status rows (hidden when
idle). Collapses to an icon rail; first keyboard focus region (ADR 0041,
ADR 0170). UI word: Sidebar / Боковая панель.
_Avoid_: left rail, icon rail (the collapsed state only), navigation drawer, menu bar

**Content header**:
The single quiet top bar of the content area: the project name dropdown (Save,
Save As…, Export…, Save and Close) on the left (wordmark on Startup), and the
**Agent pill**, **Link for agent** and **Export** on the right (plus window
buttons on Windows and Linux). Carries no in-window menu bar, mode switch,
search box or language button: language lives in Settings → General, and menus
live in the macOS system menu bar or the sidebar `≡` button. See ADR 0170.
_Avoid_: in-window menu bar, header toolbar, mode switch (in header), search box (in header), language toggle

**Library**:
The sidebar section listing Editing's eight secondary panels with icons and
labels (Media Pool, Transitions, Caption, Markers, Role Mixer, Shots, Playhead,
History). Choosing one opens it as a resizable column beside the sidebar in
Editing; choosing one from Directing switches to Editing on that panel. UI
word: Library / Библиотека. See ADR 0170.
_Avoid_: left drawer (code name `EditingDrawer`), drawer rail, icon rail

**Projects**:
The editor sidebar section listing the open project first (marked active, with
live agent presence on a second line) and recent projects below, plus `+` to
create one in a sheet (on Startup the same form renders inline in the content
area, never as a modal). Choosing another project swaps workspaces atomically
and remounts the editor, leaving the open project intact on failure; disabled
while an export is active. UI word: Projects / Проекты (on Startup: Recent /
Недавние). See ADR 0170.
_Avoid_: project switcher, workspace switcher, New project modal (on Startup)

**Screening**:
The shell mode for watching and reviewing: the rounded player with transport,
the lane strip, the **Brief bar** below it, and the collapsible **Right panel**
(Briefs, Versions, Activity, with the pinned **Approve all** / **Revert all**
review footer). Always shows the root composition and never edits the project
(Undo and Redo stay global). UI word: Directing / Режиссура. See ADR 0169, ADR 0170.
_Avoid_: Screening / Просмотр (in UI copy), agent mode, review mode, preview (Editing's zone)

**Lane strip**:
Screening's height-resizable card of six rows under the player: ruler, Markers
(read-only), Briefs (briefs and all open tacks), Film (video filmstrips), Audio
(waveforms) and Changes, plus the user's and agent's playheads and a draggable
range selection. Not a **Lane** (a track's row), not an editing timeline. UI
word: Lanes / Лента. See ADR 0169, ADR 0170.
_Avoid_: mini timeline, timeline

**Brief bar**:
Directing's persistent inline composer pinned below the lane strip: a place
pill (Frame, Point, Range or Clip), a single-line text field (`N` focuses it)
and Send. Editing uses the **brief popover** (`BriefComposer`) instead. UI
word: New brief / Новая задача. See ADR 0170.
_Avoid_: brief popup / popover (in Directing), prompt bar, chat input

**Right panel**:
The unified collapsible side-panel frame shared by both modes (title, trailing
icon actions, **Pill tabs**, body, optional pinned footer; collapses to a
narrow rail, persisted per mode in `shell.json`). Hosts Briefs / Versions /
Activity (with the pinned review footer while unreviewed changes exist) in
Directing, and the **Inspector** in Editing. UI word: Side panel / Правая
панель. See ADR 0170.
_Avoid_: right column (the old Screening-only layout), right drawer, Attribute Panel, Effect Panel

**Versions**:
Screening's tab listing checkpoints, the same list Editing's History panel
(Library) shows. UI word: Versions / Версии.
_Avoid_: history (the undo stack), snapshots

**Editing**:
The shell mode for editing by hand: the **Library** column, preview with its
transport tools, the collapsible right-panel **Inspector** (shown with a
selection) and the timeline with composition **Pill tabs** and **Selection
bar**, in one fixed layout. UI word: Editing / Монтаж. See ADR 0169, ADR 0170.
_Avoid_: editor mode, workspace (for the mode), timeline mode

**Inspector**:
Editing's **Right panel** (kind id `attribute`), shown while a clip, transition,
media item or Group is selected. Titles itself with the selected item's name
and organizes clip controls into four **Pill tabs** (**Frame / Time / Audio /
Effects** — Кадр / Время / Звук / Эффекты) of **Card groups**. UI word:
Inspector / Инспектор. See ADR 0170.
_Avoid_: Attribute Panel (code kind `attribute`), Effect Panel (merged into Effects), Properties panel

**Selection bar**:
Editing's segmented action strip pinned at the right of the timeline header
beside the composition **Pill tabs**, shown while clips are selected (Split,
Ripple delete, Link/Unlink, Group, Transition, Retime, New agent task, with
overflow in `…`). Never overlaps the ruler or lanes. UI word: Selection actions
/ Действия с выделением. See ADR 0169, ADR 0170.
_Avoid_: Quick Actions, floating toolbar, context bar

**Activity log**:
The on-demand slide-up diagnostic console at the bottom of the content area
(`` Mod+` ``, **View ▸ Activity log**, command palette, or the sidebar footer's
errors / background-jobs rows), recording command results, jobs, MCP calls and
errors. There is no persistent bottom status bar; separate from **Agent
activity**. UI word: Activity log / Журнал действий. See
[status-log.md](docs/status-log.md), ADR 0170.
_Avoid_: status bar, bottom bar, log ticker, Agent activity

**Card group**:
A rounded `--card` container holding label-left / control-right rows separated
by inset hairlines (`CardGroup` / `CardGroupRow`), used across Settings,
Export, the **Inspector**, Startup's inline New project form and secondary
dialogs. See ADR 0170.
_Avoid_: radio card, settings box

**Segmented control**:
A mutual-exclusion choice strip (`SegmentedControl`, `role="radiogroup"`) used
for short fixed option sets (density, resolution, frame rate, decode engine,
Editing's transport tools). Distinct from **Pill tabs** (tabbed views) and from
a keyframe **Segment**. See ADR 0170.
_Avoid_: segment (a keyframe span), tab bar

**Pill tabs**:
A rounded pill `tablist` (`PillTabs`, WAI-ARIA tabs) used for switching tabbed
views (Briefs / Versions / Activity, **Inspector** tabs, **Library** filters,
Editing's composition tabs). See ADR 0170.
_Avoid_: underlined tabs, segmented control (a value choice, not tabbed views)

**Shell zone**:
A fixed region of the shell (`shell.sidebar`, Screening's `lanes` and right
panel `column`, Editing's `drawer` Library column, `preview`, `inspector` and
`timeline`) whose size or collapsed state persists in `shell.json` and cannot
be rearranged; View ▸ Reset layout restores defaults. The **Sidebar** and
Editing's workspace zones are keyboard focus regions (ADR 0041, ADR 0170);
only Editing's workspace zones maximise on `` ` ``.
_Avoid_: panel (for the zones), pane, dock, workspace (for the layout), layout profile

**Panel kind**:
What a panel's content is (`media`, `preview`, `timeline`, `attribute`, …),
the name a shortcut scope, a focus region and a "show panel" request use. Each
kind has at most one home per mode: a **Library** panel (opened in Editing's
Library column), a workspace zone (`preview`, `timeline`, `attribute` in the
**Right panel**), or a tab of Screening's **Right panel** (`agent` → Activity;
`history` checkpoints → Versions).
_Avoid_: panel id, dock panel, View ▸ Panels
