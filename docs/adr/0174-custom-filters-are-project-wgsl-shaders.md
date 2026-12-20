---
status: accepted
---

# Custom filters are WGSL shaders stored in the project

Date: 2026-12-19

## Context

Effects are Pixi filter chains (ADR 0027): seven visual kinds, their param
specs shared in `shared/effects/params.ts` and their filters in the renderer's
registry, plus offline `audio.*` kinds. A director asks their agent for a look
the catalog does not have ("make it VHS", "match this frame"), and the agent,
which can read frames (`render_frames`), should be able to write the filter,
check it on a frame and apply it. Preview prefers WebGPU while the native
export forces WebGL2 (`render.md` § Encode exits), so a filter must run on
both. Pixi builds uniform setters with `new Function` from uniform names, and
the packaged renderer grants `'unsafe-eval'` for it (`security.md`).

## Decision

**Definition.** A custom filter lives in the project, so it travels with it:
`project.filters[<filter_id>] = { name, category, source_wgsl, params, meta,
revision }`. `params[<key>] = { kind: "number" | "color3" | "toggle", default,
range, step? }`; keys match `^[a-z][a-z0-9_]{0,31}$`. A layer uses a filter as
an ordinary effect of kind `custom.<filter_id>`. Stored effect params stay
scalar `Animated<number>`: a `color3` key `tint` is stored as `tint_r`,
`tint_g`, `tint_b` (grouped in the inspector like the chroma key's colour) and
reaches the shader as one `vec3f`; a `toggle` is 0 or 1. Keyframes address
the stored scalar key, `effects[<effect_id>].params[<stored_key>]` (`tint_r`).
A definition whose expanded keys collide (`tint` as `color3` beside a
`tint_r`) is refused. `meta` (ADR 0177) says where and when
the filter fits; its `summary` is the description the UI shows.

This widens ADR 0027's boundary: the command layer now resolves
`custom.<filter_id>` against `project.filters` (unknown filter refused over
MCP, param defaults for reads and keyframes), and `delete_filter` refuses
while a layer or look uses the filter unless `force`, which removes those
effects from layers and those templates from looks (the looks stay). An unknown kind written by a newer build is still stored and skipped.

**Language and contract.** One source, WGSL. The author writes
`fn shade(color: vec4f, uv: vec2f) -> vec4f` (`filter` is a reserved WGSL word) and may call `src(uv)`,
`p.<key>`, `ctx.time_s`, `ctx.frame`, `ctx.resolution`, `ctx.seed`, `hash()`
and `noise()`:
- `uv` is `[0, 1]²` over the effect's frame; the wrapper maps it to the
  filter texture and clamps `src(uv)` inside Pixi's input clamp, so a read
  never reaches another pooled texture.
- Colour is straight (not premultiplied) alpha in and out; the wrapper
  unpremultiplies and premultiplies around `shade`.
- `ctx.seed` is derived from the effect instance id, so noise is the same in
  preview and export and differs between two instances.

**Compiling.** The Rust crate `naga`, in the native module, parses the
author's function inside the app's own wrapper module, then inspects the IR
before anything runs: only `shade` and helper functions may be declared (no
bindings, entry points, overrides or storage), arrays and loop nesting are
bounded, and a parse runs with a size, depth and time budget under
`catch_unwind`, off the main event loop, so a pathological source cannot hang
or crash main. Errors return with line and column.

Nothing the author typed reaches Pixi as text. For WebGPU the app gives Pixi
WGSL re-emitted from the checked IR (`naga`'s WGSL back end), so comments or
text that `naga` ignores cannot steer Pixi's own source parsing. For WebGL2
`naga` translates only the author's functions; the app's own GLSL ES 3.00
shell around them supplies what Pixi's WebGL2 filter path binds by name:
Pixi's default filter vertex stage (`aPosition`, `vTextureCoord`), Pixi's
global filter uniforms as loose uniforms, `uTexture`, `precision highp
float`, and the params block under the name Pixi looks up. Translations are
derived, keyed by the source's hash, never stored. Proving this shell against
Pixi's WebGL2 `FilterSystem` is the first step of the compiler task.

**Uniform safety.** Project text never names a Pixi uniform or resource. Every
custom filter's params travel in fixed slots (`array<vec4f, 24>`, packed in
declaration order, the same layout under std140 and WGSL), and the wrapper
reads `p.<key>` from them. The slots are a buffer the app fills and uploads
itself, not a `UniformGroup` array, so neither Pixi's generated setters nor
its array sync touch them; Pixi's `new Function` code sees only the app's
fixed names.

**Sandbox.** The shader sees the input frame, its params and the context:
no other textures, files, network or script. Limits: 64 KB of source, 24
params, one pass. Beyond the IR checks it runs in Chromium's GPU process under
its own validation (Tint, ANGLE), so a project's shader runs when the project
opens, without a prompt. A GPU device lost while drawing is a lost context,
not a failed filter: preview disables every custom filter that frame drew,
reports them and rebuilds its renderer; an export fails with that error rather
than drawing frames without them. The audit names a filter that does not
compile (`filter-invalid`).

**Determinism.** Time and frame come from the composition clock and noise from
`hash(frame, seed)`, so preview and export draw the same frames and an export
repeats.

**One schema bump for the filters work**: `SCHEMA_VERSION` 5 → 6 adds
`project.filters`, `project.looks` (ADR 0177), the `Lut` media kind and
`effect.asset` (ADR 0175), `effect.mask` and the `Adjustment` layer kind (ADR
0176). The migration adds empty fields; an older build refuses the project
instead of half-reading it.

**MCP:** `preview_filter` (frames with a draft, no project change),
`create_filter`, `update_filter` (a new revision; `meta` too),
`delete_filter`; `effects://catalog` lists project filters beside the built-in
kinds.

## Consequences

- The native module gains `naga` and a guarded compile path.
- A received project can carry a shader, bounded by the IR checks and the GPU
  process's validation; it never reaches script.
- Built-in stylised filters (VHS, film, CRT…) are written in the same contract
  and serve as the agent's examples.

## Rejected

- **GLSL, or both languages from the author**: two sources drift; GLSL → WGSL
  translation is less mature than WGSL → GLSL.
- **WebGPU only**: the native export runs on WebGL2.
- **Named uniforms per param**: a project-supplied name would reach Pixi's
  generated code.
- **Multi-pass custom filters** for now: one pass covers colour and most
  stylisation; built-in multi-pass kinds (glow, blur) stay in the catalog.
