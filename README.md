<p align="center">
  <img src="apps/desktop/src/renderer/public/icons/icon.svg" alt="LMCut" width="112" height="112" />
</p>

<h1 align="center">LMCut</h1>

<p align="center">
  <strong>The video editor you direct and your AI agent cuts.</strong><br/>
  A real desktop NLE with a built-in MCP server. Leave notes on the film,
  let Claude Code, Codex or any MCP client make the edit, then review it
  and approve or revert in one click.
</p>

<p align="center">
  <a href="https://github.com/mr-akkerman/lmcut/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/mr-akkerman/lmcut?style=flat-square&label=release&color=e5484d&labelColor=1c1d20" /></a>
  <img alt="macOS (Apple Silicon)" src="https://img.shields.io/badge/macOS-Apple%20Silicon-e5484d?style=flat-square&labelColor=1c1d20" />
  <img alt="MCP server built in" src="https://img.shields.io/badge/MCP-built%20in-e5484d?style=flat-square&labelColor=1c1d20" />
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-e5484d?style=flat-square&labelColor=1c1d20" /></a>
</p>

<p align="center">
  <a href="https://github.com/mr-akkerman/lmcut/releases/latest"><strong>Download for macOS</strong></a> ·
  <a href="#connect-your-agent">Connect your agent</a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="docs/architecture.md">Architecture</a>
</p>

![LMCut in Directing mode: a brief answered by the agent, its lower third on the frame, and the change waiting for review](docs/assets/directing.jpg)

<p align="center"><em>Directing mode. Brief 1 asked for a lower third; the agent added it, signed its reply,
and the change waits for Approve or Revert. Brief 2 is still waiting for the agent.</em></p>

## Why LMCut

Most editors bolt AI on as a button that generates something. LMCut does it the other way round: the
editor itself is the tool surface. A local MCP server exposes about a hundred editing tools (place, trim,
split, restyle, keyframe, caption, mix, export), and the agent you already use drives them on the very
project you have open. You watch every edit land on the timeline while the film plays.

- **Direct, don't micromanage.** Pin a brief to a frame, a point in the frame, a range or a clip. The agent
  reads it, does the work and answers on the card.
- **Every agent edit is reviewable.** Changes are listed against your last approved version, highlighted on
  the timeline, and approved or reverted as one undo step.
- **Nothing is lost.** A work session starts with a checkpoint you can restore in one click, and every edit
  the agent commits is a step in your own undo history.
- **A full editor underneath.** Every edit an agent makes, you can make by hand: timeline, keyframes,
  effects, captions, a role-based mixer, hardware-accelerated export.
- **Local-first.** Projects are folders on your disk. No account, no model weights in the installer, and
  nothing leaves your machine unless you pick a cloud provider. Transcription runs locally once you
  download an engine.
- **Looks on demand.** Ask for a grade by name, from a reference image or to match another shot. The
  agent combines built-in filters, builds a LUT or writes a new shader filter, and you tune it like any
  other effect.
- **Code as video.** Motifs are animated graphics written as web pages and rendered frame by frame, so an
  agent can write a brand-new title card instead of picking one from a catalog.

## Direct the film

One collapsible sidebar frames the whole app (`Shift+Cmd+B` folds it to an icon rail): switch between
**Directing** (`Cmd+1`) and **Editing** (`Cmd+2`), open **Library** panels, or jump between **Projects**
without leaving the editor. **Directing** is for watching the film and telling the agent what you want;
**Editing** is for cutting by hand.

In Directing you write **briefs** in the bar under the lane strip: press `N` on the frame under the
playhead, `Alt`-click a point on the frame, or drag a range on the lane strip, and describe what you want
in plain words. Each brief sits in the right panel with its status (*Waiting for agent*, *Agent working*,
*Check it*, *Closed*), the agent's reply, and buttons for what comes next: approve, revert, reopen, or ask
the agent to put it back. The agent's playhead and changes show on the lane strip as it works.

**Link for agent** in the header copies any place in the film as a short `lmcut://` line you can paste into
your agent's chat, so "this shot" means the same frame for both of you.

## Review what the agent did

![The Activity tab: each tool call of the agent's work session, its checkpoint with Restore, its tacks and changes](docs/assets/agent-activity.jpg)

The **Activity** tab follows the agent as it works: every tool call, grouped by work session, with the
checkpoint taken before the session began and a one-click **Restore**.

- **Changes** compares the project with the version you last approved. Additions, removals and edits are
  listed with before and after, and highlighted on the timeline. Whenever unreviewed changes exist,
  **Approve all** and **Revert all** stay pinned to the bottom of the right panel — one click to set a new
  baseline or restore the last one as a single undoable step.
- **Tacks** give the conversation a place. The agent leaves a note, issue or question on a time range
  ("the music swells under the voice, duck it?"); you play it, answer, resolve it or turn it into a marker.
  Tacks follow the content they cover and are marked outdated when what plays there changes.
- **Undo stays yours.** A work session locks undo for everyone but its agent, so a stray `Cmd+Z` doesn't
  land in the middle of its work. The header's agent pill shows the lock, its reason, and a one-click
  **Unlock**.
- **Several agents at once.** Sessions belong to connections, and every edit is attributed to the client
  that made it.

Try: *"Find the pauses in this interview and leave tacks on the ones worth cutting. Let me review them
before you edit."*

## A complete editor underneath

![Editing mode: media pool, preview with an animated title and a caption, and the timeline with caption, graphics and footage tracks](docs/assets/editing.jpg)

**Workspace.** Open any **Library** panel from the sidebar (Media Pool, Transitions, Filters, Caption,
Markers, Role Mixer, Shots, Playhead, History) beside the preview, and edit any selected clip in the collapsible
right-hand **Inspector** (*Frame*, *Time*, *Audio*, *Effects*).

**Timeline.** Filmstrips and waveforms, frame-accurate SMPTE editing, ripple delete, linked audio and
video that trim as one clip, cross-track groups and nested compositions.

**Keyframes.** Animate any parameter, with bézier easing, a curve editor, tangent control and motion paths.

**Titles, effects and transitions.** Styled text with outlines, per-layer effect chains including chroma key
with an eyedropper on the preview frame, and transitions between clips.

**Audio.** Role-based mixing (dialogue, music, SFX, voiceover) with live metering, gain, pan, fades and
denoise. **Pauses** finds dead air in a take and cuts it as one undoable edit, leaving enough room for
speech to breathe.

**Understanding the footage.** Shot detection with per-shot brightness, motion and sharpness, frame
comparison, and descriptions of what a clip contains, so an agent can cut on content rather than timecode.

**Find anything.** One `Cmd+K` palette over commands, media, groups, tracks, clips, captions, markers and
descriptions, down to the word that is spoken and the thing that is shown.

**Fonts.** A built-in library of 32 open-licence families with Cyrillic, grouped by style with a live
sample of each, plus your own `.ttf` and `.otf` files, which travel with the project.

## Filters, looks and masks

![The Filters panel with built-in looks, a warm film look on the glacier shot, and its effect chain in the inspector](docs/assets/filters.jpg)

Open **Filters** from the sidebar's Library and drag a filter or a look onto a clip, or onto an empty spot
of the timeline to make an **adjustment layer** that grades everything beneath it. Each effect sits in
*Inspector → Effects* with its own fields, keyframes and an optional rectangle or ellipse **mask** with
feathering and on-canvas handles.

- **Built in:** exposure, white balance, lift/gamma/gain, curves, HSL, split toning, black and white,
  vignette, film grain, glow, halation, chromatic aberration, lens and tilt-shift blur, and a shader
  library (VHS, film, CRT, duotone, glitch, halftone and more).
- **Looks:** ready-made chains such as *Cinema: teal and orange*, *Bleach bypass*, *Noir* and *Warm film*.
  Save any clip's chain as a look for this project, or to your library for every project.
- **Made by the agent:** it reads frame statistics, matches one shot to another through a LUT, imports
  `.cube` LUTs, and writes new filters as WGSL shaders that are checked and sandboxed before they run.

Try: *"Give the glacier shots a cold thriller look, but keep the skin in the interview warm."*

## Captions and speech

![A caption on the northern lights shot, with the caption track on the timeline](docs/assets/captions.jpg)

Transcribe a clip and get editable caption layers on your caption track, or import SRT, VTT and ASS files
and drop them where they start. Transcription runs through a cloud provider or entirely on your machine with
a local engine (whisper.cpp, FunASR) that the app downloads when you ask. Captions can light up word by
word as they are spoken (karaoke), and export writes them as an `.srt` or `.vtt` file beside the video.
Text-to-speech covers scratch voiceover, and an agent can pull a clip's raw audio to run its own model.

## Motifs: animated graphics as code

A **Motif** is an on-screen element written as a web page (HTML, CSS, SVG, canvas or WebGL) and placed on
the timeline like any other layer. The author declares its knobs, and the inspector builds the form from
that declaration. The title and the lower third in the screenshots above are built-in Motifs.

What makes it an editor feature rather than a screen recording: **a Motif renders as a pure function of
time.** The app owns the clock and drives the page to each frame, so the same moment always gives the same
pixels, in preview and in export, however you scrub.

```js
// The built-in Countdown's script, near enough verbatim.
motif.define({
  setup: async function (props, ctx) {
    _label = props.label != null ? String(props.label) : "GO";
    num.style.color = props.accent;
    ring.style.stroke = props.accent;
    ring.animate([{ strokeDashoffset: 0 }, { strokeDashoffset: C }],
      { duration: ctx.duration * 1000, easing: "linear", fill: "both" });
  },
  frame: function (t, ctx) {
    var n = Math.max(0, Math.ceil(ctx.duration - t));
    num.textContent = n > 0 ? String(n) : _label;
  },
});
```

Writing a web page is what coding agents are best at, so an agent can author a new overlay for your edit.
The authoring contract ships inside the app as an agent skill; you don't paste any documentation.

## Export

![Export settings: resolution and frame rate following the timeline, H.264, variable bitrate at medium quality](docs/assets/export.jpg)

H.264, HEVC and AV1 through hardware or software encoders, with resolution, frame rate, bitrate and
keyframe controls, export ranges and reusable presets. Agents export through the same pipeline.

## Get started

1. **Download** `LMCut-mac-arm64.dmg` from the [latest release](https://github.com/mr-akkerman/lmcut/releases/latest).
   It is signed and notarized by Apple, so it opens like any other Mac app. LMCut needs macOS 13 or later
   on Apple Silicon. From then on LMCut keeps itself current: new versions download in the background and
   install when you quit, or right away with **Update and restart**.
2. **Create a project.** A project is a folder; LMCut keeps everything in it.
3. **Connect your agent** (below), write your first brief and press play.

Windows and Linux installers come from the same build pipeline and will be published in an upcoming release.

### Learn as you go

![The first-run tour over the start screen: "You direct. The agent cuts."](docs/assets/tour.jpg)

On first launch a six-card tour explains the idea: you direct, the agent cuts; a project is a folder; the
two modes; briefs and review; connecting an agent; where help lives. Skip it or replay it any time from
**Help → Show the Tour**, or from the Guide.

![The Guide: the main scenarios on the left, short steps for working with an agent on the right](docs/assets/guide.jpg)

The **Guide** (`F1`, **Help → Guide**, or *Guide* on the start screen) walks through the main tasks in a
few plain steps each: starting a project, cutting by hand, working with an agent, directing with briefs,
reviewing the agent's work, captions, filters, Motifs, export and search. Shortcuts in it follow your own
key bindings.

### Connect your agent

![Settings in their own window, on the Agent page: MCP status, connected clients, the work session and setup](docs/assets/settings-window.jpg)

Open **Settings → Agent** (or click the agent pill in the header). Settings open in their own window, so
the film stays in view while you change them. The app generates a ready-to-paste config
for your client: Claude Code, Codex, Cursor, or the plain connection facts for anything else that speaks
MCP. Each comes with a one-line `mcp add` command where the client has one, and with a prompt that lets the
agent set itself up.

The connection runs through a small stdio bridge that keeps working when the app restarts on a new port, and
lets the agent start LMCut itself when it isn't running. A direct HTTP endpoint with a bearer token is under
*HTTP direct (advanced)*. The server listens on localhost only.

On connect, the agent receives short session rules, and the full LMCut skill (how to read the project, work
a brief and write Motifs) is one read away. See [MCP server and agent UX](docs/mcp.md) for the whole
surface.

## Build from source

Prerequisites: **Node 24+**, **Rust** (the version pinned in `rust-toolchain.toml`, installed with
`rustup`), and your platform's C/C++ build tools and libclang. Per-OS commands are in
[docs/setup.md](docs/setup.md).

```sh
npm install        # JavaScript dependencies
npm run bootstrap  # one time: fetch ffmpeg and build the Rust addons
npm run dev        # start the editor
```

Also useful: `npm run check` (lint, types, unit and Rust tests), `npm run e2e` (the Playwright end-to-end
suite), `npm run package` (installers for the current OS).

## Under the hood

| Layer | Stack |
|---|---|
| **Shell** | Electron · TypeScript · electron-vite · Node 24 |
| **UI** | React 19 · Zustand · Immer · Tailwind CSS v4 · Base UI · i18next (English, Russian) |
| **Preview** | PixiJS v8 · WebGPU / WebGL · WebCodecs decoder pool · own YUV→RGB shaders · Web Audio clock |
| **Export** | Worker + `OffscreenCanvas` · GPU YUV pack · native ffmpeg sink · stream-copy mux |
| **Native core** | Rust · napi-rs · Tokio · serde · blake3 |
| **Native decode** | ffmpeg-next with software and GPU lanes |
| **Shared math** | `lmcut-eval` crate, native and wasm32: snapping, keyframe evaluation, envelopes |
| **Agent surface** | MCP over streamable HTTP on localhost · stdio bridge · bearer token · TypeScript + Rust tool catalog |
| **Motifs** | Offscreen windows driven over the Chrome DevTools Protocol · `motif:` scheme · strict CSP |
| **Speech and vision** | Cloud providers · whisper.cpp · FunASR · on-demand model download |
| **Tests** | Vitest · cargo test · Playwright · GitHub Actions on Windows, macOS and Linux |

Design decisions are recorded as [ADRs](docs/adr/).

## Documentation

Start with the **[architecture](docs/architecture.md)** for the system map, or **[MCP server and agent
UX](docs/mcp.md)** for the tool surface, resources and multi-agent behaviour. **[Motifs](docs/motifs.md)**
and **[Motif authoring](docs/motif-authoring.md)** cover the graphics engine and its contract.

<details>
<summary>Everything else</summary>

- **[Data model](docs/data-model.md)**: project state, history, persistence, validation.
- **[Render](docs/render.md)** and **[Preview](docs/preview.md)**: the renderer and the interactive preview.
- **[Export](docs/export.md)**: pipeline, settings, ranges, audio, jobs and presets.
- **[Filter authoring](docs/filter-authoring.md)**: the WGSL contract, limits and recipes for
  agent-written filters.
- **[Captions](docs/captions.md)** and **[Audio](docs/audio.md)**: caption ingestion and the audio engine.
- **[Conformance](docs/conformance.md)**: end-to-end gates that export real media and check frame
  alignment, audio sync and colour.
- **[Features](docs/features.md)**: how each editor capability behaves.
- **[UI tokens](docs/ui-tokens.md)**: dark palette, typography, radii, layout themes and icon rules.
- **[Setup](docs/setup.md)**: per-OS toolchain and first run.
- **[Releases](docs/releases.md)**: versioning, signing and updates.
- **[Licensing](docs/licensing.md)**: the MIT app and the two FFmpeg lanes.

</details>

## Contributing

Bug reports and feature requests are welcome in [GitHub Issues](https://github.com/mr-akkerman/lmcut/issues).
Before opening a pull request, read the [contributing guide](CONTRIBUTING.md); security issues go through
[SECURITY.md](SECURITY.md).

## License

LMCut is released under the [MIT License](LICENSE). Installers bundle FFmpeg under its own licenses (LGPL
shared libraries for in-process decoding, GPL command-line tools run as a separate process); see
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) and [docs/licensing.md](docs/licensing.md).

## Acknowledgements

LMCut is based on WeftCut. Thank you to its author for a solid foundation to build on.
