---
status: accepted
---

# Custom filters are WGSL shaders stored in the project

Date: 2026-12-19

## Context

Effects are Pixi filter chains whose catalog lives in the renderer (ADR 0027),
seven kinds in all. A director asks their agent for a look the catalog does
not have — "make it VHS", "match this frame" — and the agent, which can read
frames (`render_frames`), should be able to write the filter itself, check it
on a frame and apply it. Preview prefers WebGPU while the native export
forces WebGL2 (`render.md` § Encode exits), so a filter must run on both.

## Decision

- **A custom filter is a definition in the project**, `project.filters[id] =
  { name, source_wgsl, params, meta, revision }`, so it travels with the
  project. A layer uses one as an ordinary effect of kind `custom.<id>`;
  params stay scalar `Animated<number>` (a colour is three, grouped like the
  chroma key's), keyframed as `effects[<id>].params[<key>]`. `meta` describes
  where and when the filter fits (ADR 0177).
- **One source language, WGSL.** The author writes
  `fn filter(color: vec4f, uv: vec2f) -> vec4f` with helpers: `src(uv)` (the
  input frame, neighbours included), `p.<param>`, `ctx.time_s`, `ctx.frame`,
  `ctx.resolution`, `ctx.seed`, `hash()` and `noise()`. The app wraps it into
  a whole shader. The Rust crate `naga`, in the native module, validates it
  and translates it to GLSL ES 3.00 for WebGL; errors return with line and
  column. The translation is derived, keyed by the source's hash, never
  stored.
- **Sandbox.** The shader sees the input frame, its params and the context,
  nothing else: no other textures, files, network or script. Limits: 64 KB of
  source, 24 params, one pass. It runs in Chromium's GPU process under its
  own validation (Tint, ANGLE), as a web page's shader does, so a project's
  shader runs when the project opens, without a prompt. A lost GPU device in
  preview disables the filter and reports it; the export fails with that
  error rather than drawing the frame without it.
- **Deterministic.** Time and frame come from the composition clock, noise
  from `hash(frame, seed)`: preview and export draw the same frames, and an
  export repeats.
- **One schema bump for the filters work**: `SCHEMA_VERSION` 5 → 6 adds
  `project.filters`, `project.looks` (ADR 0177), `effect.asset` (ADR 0175),
  `effect.mask` and the `Adjustment` layer kind (ADR 0176). The migration adds
  empty fields; an older build refuses the project instead of half-reading it.
- Over MCP: `preview_filter` (frames with a draft, no project change),
  `create_filter`, `update_filter`, `delete_filter`; the catalog
  (`effects://catalog`) lists project filters beside the built-in kinds.

## Consequences

- The native module gains `naga`; a shader that compiles is still checked on
  a frame before it is installed.
- A received project can carry a shader; its reach is a web page's.
- Built-in stylised filters (VHS, film, CRT…) are written in the same contract
  and serve as the agent's examples.

## Rejected

- **GLSL, or both languages from the author**: two sources drift; GLSL → WGSL
  translation is less mature than WGSL → GLSL.
- **WebGPU only**: the native export runs on WebGL2.
- **Multi-pass custom filters** for now: one pass covers colour and most
  stylisation; built-in multi-pass kinds (glow, blur) stay in the catalog.
