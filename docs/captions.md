# Captions

Every caption cue is an independent **`Text` layer** on a caption-role track
(`TrackRole::Caption`). Captions render through `TextSprite` like any text, in
preview and in the export Worker, so burn-in is ordinary compositing and every
layer tool works on them. Why: [ADR 0026](adr/0026-captions-as-text-layers.md).
Tool contracts: [mcp.md](mcp.md); the Transcribe command:
[features.md](features.md) § Transcribe and voiceover.

## Ingestion

Two sources, one packing mutation (`add_caption_track`,
`main/state/mutations/captions.ts`), one history entry per apply (*Added
captions*).

- **Subtitle documents.** `.srt` / `.vtt` / `.ass` files enter the pool as
  `Subtitle` items (no derivatives; the workspace copies them like any source).
  `apply_subtitles { media_id, t_start_us? }` — or dragging the item onto the
  timeline, where only the drop *time* counts — reads the file, parses it with
  `subtitles::parse_subtitle_cues(body, None)` (format sniffed; the
  `parse_subtitles` compute), shifts every cue by `t_start_us` and packs the
  whole document. Cues are copies: removing the item leaves them; applying it
  twice lays it twice. No partial apply. Imported cues keep the file's styles.
- **Transcription.** `transcribe_clip` returns a normalized transcript with
  timeline-absolute times ([ADR 0036](adr/0036-pluggable-speech-backends-normalized-transcript.md));
  `apply_transcripts` lays it, keeping per-word timing as caption metadata
  (below). With a project style, transcript cues are born in its caption
  tokens and split to its caption limits (`project://taste` → `caption`);
  without one they land as transcribed. Cue times snap to the Text frame grid.
  A result whose source project, composition or clip signature changed since
  the read is refused.
- **Low-volume check (UI only).** Before a Transcribe press reads anything, the
  cached raw waveform of each source window is checked; a peak below −24 dBFS
  (or a missing waveform, "unchecked") prompts Cancel / Continue / Normalize
  and transcribe. Normalize applies constant gain toward −3 dBFS peak, capped
  at +24 dB, to a private per-run copy of the extracted WAV only
  (`normalize_audio` on the tool; `renderer/speech/transcriptionInput.ts`).

**Packing.** Candidates are the target composition's unlocked caption tracks
in track order. Each cue goes to the first whose layers leave its snapped span
free (the same overlap predicate every placement uses); a cue that collides
with all of them opens a new caption track, which joins the candidates. A
Group's captions never spill into the root's tracks. The mutation returns the
track the first cue landed on. So repeated transcriptions fill one caption
track, and a second lane appears only where cues truly overlap.

## Cue layout

`cue_to_text_params` (Rust, `subtitles/layout.rs`) and its TS twin
`cueToTextParams` build a cue's `TextParams`. A styleless cue gets white fill,
a black outline (6 % of size, at least 1 px), no shadow, size 5 % of
composition height, bottom-centre inside `SAFE_AREA_MARGIN` (8 %). A shadow
appears only when an ASS style asks for one (`Shadow` 0 gives none). Every cue
gets `box_w` = composition width less the margin on both sides and
`box_h = null` (Auto height: wraps without shrinking —
[ADR 0049](adr/0049-text-box-lays-out-glyphs-it-does-not-scale-them.md)), so a
one-line machine transcript wraps at its own size. Older captions without a
box load as Auto width unchanged.

ASS: V4+ styles plus `\an \pos \c/\1c \b \i \fs \fn \fad`; karaoke, drawings,
clips, `\t`/`\move`, rotations and blur are stripped with the text kept, and
`simplified: true` is reported. VTT is read at SRT level (region and cue
settings ignored).

## Fonts

Four sources, in the order a layer's `font.family` is looked up
(`renderer/render/fonts/registry.ts`; [ADR 0173](adr/0173-fonts-are-a-shipped-library-and-pool-items.md)).
Agents see them all through `list_fonts`:

- **Core.** Liberation Sans and Noto Sans SC are loaded into the preview
  (`document.fonts`) and the export Worker (`self.fonts`) before compositing.
  The default caption family is the chain `"Liberation Sans, Noto Sans SC"`.
- **Project.** A `.ttf` / `.otf` imported into the pool (`import_media`, the
  import dialog or a drop) is a `Font` item: copied into `Media/` like any
  file, its family, weight range (`OS/2` weight, or the `fvar` `wght` axis)
  and italic bit read from its own tables at import (`main/fonts/fontFile.ts`,
  bounds-checked; files over 32 MB, WOFF / WOFF2, collections and files that
  name no usable family are refused, nothing written). The renderer reads the
  pooled file by media id over `font:readPooled` (main resolves the path from
  the pool and serves only a file that still reads as a font) and registers it
  under that family with its weight and style: the export gets the project
  fonts its layers name, the preview every project font (removed or replaced
  files leave the preview too). A project font shadows a library or installed
  font of the same name; one named like a core family is never drawn. A
  project font a layer names whose file is missing or changed fails the
  export (relink it or choose another font) and is reported by
  `font-unavailable`, rather than drawn in another face. A Font item is never
  placed on the timeline (a drop is refused, `add_layers` names the family to
  set instead); `check_composition` reports `font-unavailable` for a family
  no source can draw.
- **Library.** Open-licensed families with Latin and Cyrillic ship in
  `assets/fonts/library/`, listed with their category (sans, display,
  handwriting, serif, mono) and weight range in `shared/fontLibrary.ts`; each
  family's SIL Open Font License is in `licenses/` beside them. A family is
  fetched only when something asks for it: the export gets the faces of the
  families its layers use, the preview loads them on each project snapshot,
  and the font picker (`FontSelect`) loads the whole library into the
  document when its list first opens, so each row shows in its own face.
  A library file that fails to load fails the export rather than
  rendering a different face (it ships with the app, so that is a broken
  build); the preview keeps the fallback and asks for that family again on a snapshot
  at least 30 s later; other families are not held back.
  A variable face registers with its weight range, so every weight
  between draws without synthesis; italic is synthesized. Text measured
  before a face landed is laid out again (`TextSprite` keys its layout on
  `fontGeneration()`, and Pixi's cached line metrics are cleared), and the
  preview repaints.
- **Installed.** Other families are resolved best-effort before the Worker
  starts (`resolveFontsForFamilies` → `font:resolve` →
  `main/fonts/resolveSystemFont.ts`, an sfnt `name`-table scan) and passed in
  as bytes; the Worker never resolves fonts.

Unresolved families fall back to the core chain. Core, project and library
fonts look the same on every machine; an installed font only where it is
installed.

## Caption panel

`CaptionsPanel` lists the cues of **every** caption-role track in the project,
flattened in time order. Activating a cue selects its layer, seeks to its
start and reveals it in the Timeline; inline text edits commit on blur via
`update_layer_params`. The style row (font, size, outline width, colour, word
highlight and its colour) calls
`restyle_captions` over all caption tracks in one undo step; outline width 0
stores `null` (no outline); colour commits are debounced. It is the panel's
channel, not an MCP tool: an agent changes the caption tokens and calls
`restyle_to_taste { captions: true }`. `merge_captions` folds
cues of one lane into the earliest; `export_captions` returns an SRT/VTT body
(MCP only), with `range` clipped to a range export's span and shifted to 0.

## Karaoke highlight

A Text layer's `karaoke` (`null` = off, [ADR 0172](adr/0172-karaoke-is-a-text-style-with-derived-words.md)) lights its words as they are
spoken: `Word` lights the word being spoken, `Fill` every word spoken so far.
A word stays lit through the pause after it until the next one starts. Any Text
layer may carry it; captions are what it is for.

The words are derived, never stored (`shared/karaoke.ts`). The caption's
`lmcut.caption_timing` words are used while that record still describes the
layer: same text (whitespace aside), same duration, provenance other than
`none`, and the clip it was transcribed from (`source`) still playing the same
source the same way — the rule § Text correction applies. A trim that moves the
cue's start and an extension that restores its length is not detected; the
words then light shifted, as text correction would read them. Otherwise — an imported subtitle, an edited or trimmed cue — the
layer's span is shared out by word length in characters; unspaced CJK text
lights one character at a time. Punctuation never takes its own share:
closing punctuation lights with the unit before it, opening brackets and
quotes with the unit after. The summary projection times the words
(`karaoke_words`, only while the highlight is on; `spoken_words` carries the
recorded words alone, highlight or not, for the search palette) and
`resolveView.ts` picks the lit span at each frame, so
preview and export light the same words.

Drawing (`render/karaokeMarkup.ts`, `TextSprite`): the lit span is Pixi tagged
text in its own fill over the exact lines the plain text wraps into, joined
with hard breaks, because Pixi's tagged layout wraps on spaces only and would
otherwise run a CJK caption off its box once lit. Only the fill changes, so the
box fit, outline and shadow are the plain text's. The tag name is chosen per
text so caption text cannot spell it. A typewriter entrance lights only what it
has typed.

Surfaces: the Inspector's **Word highlight** section (Off / Current word / Fill
as spoken, and a colour) on one layer; the caption panel's style card on every
caption (`restyle_captions`, one undo step). Over MCP, `update_layer_params`
`karaoke` on one layer, or the caption token `karaoke: { mode, color }` in
`TASTE.md` (a palette name or hex; `null` turns it off) and
`restyle_to_taste { captions: true }` for all of them; new captions take the
token as they are laid.

## Text correction

The panel's **Text correction** dialog edits one project manuscript
(`settings.correction_script`, unrecorded, saved with the project; clearing it
leaves captions alone). Applying is a separate recorded edit
(`correct_caption_text`; one undo restores the captions, keeps the manuscript).
Scope: selected captions, else all captions of the open composition; a locked
target refuses the whole run; inputs that changed while the dialog awaited a
save refuse rather than apply stale. Re-running on unchanged input records
nothing.

An agent's run (`correct_caption_text { script }`) passes the full verbatim
transcript per call; the manuscript setting is the dialog's and not on the MCP
surface. It corrects text only — each cue in place, never split, merged or
retimed (resegmentation below is the dialog's) — and refuses when under half
of the caption words align to the script (`CORRECTION_MIN_MATCH`), the sign of
notes or a glossary passed as one. It answers `changed`, `match_ratio` and up
to 20 `changes { layer_id, before, after }`.

Matching (`shared/textCorrection.ts`) aligns caption text to the manuscript
locally, with gaps on either side. It corrects context-supported Chinese
homophones, equivalent formatting, near sounds with confusable initials and
single misread Chinese numerals (五老师 / 吴老师) when two exact tokens match on
each side and the reference has one spelling. Quantity/ordinal contexts,
numeric targets, negation and ambiguous colloquial numbers are preserved;
extra speech stays, unmatched manuscript text is not inserted, conflicting
repeated contexts abstain. Latin-script words the ASR misheard are replaced
as a run: 1–4 unmatched caption words take the 1–4 unmatched script words
between the same anchors, two exact words on each side, in one sentence
("with the media" / "Wikimedia"); never when either run is empty or holds a
number word, digit or negation. No acoustic model, network or forced alignment.

A cue whose text changed is re-wrapped (`breakLines`) at the style's
`max_chars`; one whose text did not change, spacing aside, is left byte for
byte. Punctuation comes from the script, its line breaks never.

Resegmentation: manuscript line breaks and sentence-ending punctuation set
caption boundaries (ASR boundaries may join; pauses and length add none).
Cuts use the caption's `lmcut.caption_timing` metadata (version 1: text,
duration, provenance, caption-relative word spans, source id + signature;
`shared/captionTiming.ts`) when its words are usable; otherwise — imported or
edited captions, stale or zero-length words, a break inside a word — the cut is
estimated by character coverage within the original cue and recorded as
`interpolated_from_cue`. Cuts snap to the frame grid. Moves keep the metadata;
text/duration or source changes make it ineligible. Output that cannot fit as
valid non-overlapping captions keeps the original boundaries and updates text
only. Differing styles, positions or sources are not combined; animated,
linked, transitioned or marker-anchored captions keep their boundaries.

## Scope

An export burns captions in by default and can write them as an SRT or WebVTT
file beside the video instead of, or as well as, burning them in
([export.md § Captions](export.md#captions)); there is no soft-subtitle stream
muxed into the video. Not built: kinsoku line breaking, WOFF / WOFF2 and
`.ttc` project fonts (ADR 0173).
