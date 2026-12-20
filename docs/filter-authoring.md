# Filter authoring

How to write a project's own visual filter: a WGSL function LMCut compiles and
draws on every layer that uses it, the same in preview and export (ADR 0174).
This file ships with the agent skill, beside its `SKILL.md`, and is read over
MCP as skill://lmcut/filter-authoring.md;
`effects://catalog` carries the same contract in short (`custom_filter`), and
its built-in shader kinds (`vhs`, `film_8mm`, `crt`, `glitch`, …) are fuller
examples written to it.

Every example below compiles: `main/filters/filterAuthoring.test.ts` runs each
` ```wgsl ` block with the ` ```json ` params block after it through the
filter compiler.

## The contract

A filter is one function:

```text
fn shade(color: vec4f, uv: vec2f) -> vec4f
```

- `color` is this pixel, **straight** (not premultiplied) RGBA in 0..1.
- `uv` is 0..1 over the effect's frame, `(0, 0)` at the top left.
- Return straight RGBA. The result is clamped to 0..1.

What the function can read besides its arguments:

| Name | What it is |
|---|---|
| `src(uv)` | the frame at any `uv`, straight RGBA, clamped to its edge |
| `p.<key>` | a declared param: `number` and `toggle` are `f32`, `color3` is `vec3f` |
| `ctx.time_s` | composition time in seconds |
| `ctx.frame` | frame index |
| `ctx.resolution` | `vec2f`, the effect frame's size in pixels |
| `ctx.seed` | per effect instance, the same in preview and export |
| `hash(v: vec3f)` | a number in 0..1 for the whole-number cell `floor(v)`, mixed with `ctx.seed` |
| `noise(v: vec3f)` | value noise in 0..1, smooth between whole-number cells, mixed with `ctx.seed` |

Anything random comes from `hash` and `noise` with the frame or the time in
`v`: a filter has no other source of randomness, so a frame always draws the
same, and export matches what the user saw. Both work on whole-number cells,
so scale what you pass to the size you mean: `hash(vec3f(uv, ctx.time_s))` is
one value for the whole frame, changing once a second, while
`hash(vec3f(floor(uv * ctx.resolution), f32(ctx.frame)))` is new for every
pixel on every frame.

## Params

Params are declared beside the source (`params` on `create_filter`), at most
24:

```json
{
  "amount": { "kind": "number", "default": 50, "range": [0, 100], "step": 1 },
  "tint": { "kind": "color3", "default": [1, 0.9, 0.7] },
  "invert": { "kind": "toggle", "default": 0 }
}
```

- `number`: `default`, `range`, optional `step`. Keyframed like any effect
  param, as `effects[<effect_id>].params[<key>]`.
- `color3`: stored as three numbers `<key>_r`, `<key>_g`, `<key>_b` in 0..1;
  the inspector picks them as one colour. In the shader, `p.<key>` is the
  `vec3f`.
- `toggle`: 0 or 1, an `f32` in the shader.

Give a filter an `amount` that mixes with the clean frame, 0 passing it
through, like every built-in. It is what the user reaches for first, and it
makes a filter safe to keyframe in and out.

## Limits

One pass. At most 64 KB of source and 24 params. Only functions, structs and
constants: no bindings, entry points, module `var` or `override`. Arrays hold
at most 1024 elements and 16 KB, loops nest at most 4 deep, statements at most
32. Names starting `_`, `lm_`, `Lm` or `gl_` are reserved, as are the builtins
the wrapper itself uses (`textureSampleLevel`, `clamp`, …); `filter` is a
reserved WGSL word. A filter that breaks a limit does not compile, and the
refusal names the line and column.

Cost is per pixel: every `src()` is a texture read. A loop of 8 reads is fine;
a loop of 200 makes playback stutter on a laptop.

Cost also adds up along a layer's chain. A layer holds at most 8 heavy
built-ins (blur, lens_blur, tilt_shift, glow, halation); nothing else is
capped, since what plays smoothly depends on the user's GPU. Keep a chain as
short as the look allows, and prefer one filter that does three things to
three filters stacked: a long chain of costly effects (keying, watercolor,
custom filters with many reads, masked effects) may play fine on a desktop GPU
and stutter on a laptop.

## Workflow

1. Read `effects://catalog` for the contract and the built-in shader sources.
2. `preview_filter { source_wgsl, params, layer_id, t_us, compare: true }`
   draws the draft on the layer without writing anything; `compare` pairs each
   frame with and without it. Fix and repeat until it looks right.
3. `create_filter { name, category, source_wgsl, params, meta }` stores it.
   `meta.summary` says what it does, `meta.use_for` where it fits; they are
   what the user reads in the Filters panel and what a later agent searches.
4. `add_effect { layer_id, kind: "custom.<filter_id>" }` applies it. Its
   optional `params` are values, not the declaration: plain numbers under the
   stored keys (`tint_r`, `tint_g`, `tint_b` for a `color3`), as
   `preview_filter` takes them in `values`.
5. `update_filter` replaces the source or params as a new revision; every
   layer using it redraws. `save_to_library` keeps it for other projects.

## Recipes

### Film grain

Grain per pixel that changes every frame, stronger in the mid-tones, where
film shows it most.

```wgsl
fn shade(color: vec4f, uv: vec2f) -> vec4f {
  let px = floor(uv * ctx.resolution / max(p.size, 1.0));
  let n = hash(vec3f(px, f32(ctx.frame))) - 0.5;
  let luma = dot(color.rgb, vec3f(0.299, 0.587, 0.114));
  let midtones = 1.0 - abs(luma - 0.5) * 2.0;
  let k = p.amount / 100.0;
  return vec4f(color.rgb + vec3f(n * 0.25 * k * (0.4 + 0.6 * midtones)), color.a);
}
```

```json
{
  "amount": { "kind": "number", "default": 40, "range": [0, 100], "step": 1 },
  "size": { "kind": "number", "default": 1.5, "range": [1, 6], "step": 0.5 }
}
```

### Row shift

Bands of rows pushed sideways, as a damaged signal does. The bands wander
with the time; `src()` reads the shifted spot, so the picture tears, not just
its colour.

```wgsl
fn shade(color: vec4f, uv: vec2f) -> vec4f {
  let rows = max(p.bands, 1.0);
  let band = floor(uv.y * rows);
  let wobble = noise(vec3f(band, ctx.time_s * p.speed, 1.0)) - 0.5;
  let pick = step(1.0 - p.amount / 100.0, hash(vec3f(band, floor(ctx.time_s * p.speed), 2.0)));
  let shifted = src(vec2f(uv.x + wobble * 0.08 * pick, uv.y));
  return shifted;
}
```

```json
{
  "amount": { "kind": "number", "default": 30, "range": [0, 100], "step": 1 },
  "bands": { "kind": "number", "default": 24, "range": [2, 120], "step": 1 },
  "speed": { "kind": "number", "default": 4, "range": [0, 20], "step": 0.5 }
}
```

### Chromatic aberration

Red and blue sampled a little apart, outward from the centre, as a cheap lens
splits them at the edges.

```wgsl
fn shade(color: vec4f, uv: vec2f) -> vec4f {
  let from_centre = uv - vec2f(0.5);
  let offset = from_centre * (p.amount / 100.0) * 0.02 * length(from_centre) * 2.0;
  let r = src(uv + offset).r;
  let b = src(uv - offset).b;
  return vec4f(r, color.g, b, color.a);
}
```

```json
{
  "amount": { "kind": "number", "default": 35, "range": [0, 100], "step": 1 }
}
```

### Curves in the shader

An S-curve for contrast, a lift for the blacks and a colour for the
highlights, in one pass. Smoothstep-like curves keep 0 and 1 where they are,
so nothing clips.

```wgsl
fn s_curve(x: f32, k: f32) -> f32 {
  let s = x * x * (3.0 - 2.0 * x);
  return mix(x, s, k);
}

fn shade(color: vec4f, uv: vec2f) -> vec4f {
  let k = p.contrast / 100.0;
  var rgb = vec3f(s_curve(color.r, k), s_curve(color.g, k), s_curve(color.b, k));
  rgb = mix(vec3f(p.lift), vec3f(1.0), rgb);
  let luma = dot(rgb, vec3f(0.299, 0.587, 0.114));
  rgb = mix(rgb, rgb * p.highlights, smoothstep(0.5, 1.0, luma));
  return vec4f(rgb, color.a);
}
```

```json
{
  "contrast": { "kind": "number", "default": 60, "range": [0, 100], "step": 1 },
  "lift": { "kind": "number", "default": 0.03, "range": [0, 0.2], "step": 0.01 },
  "highlights": { "kind": "color3", "default": [1, 0.96, 0.88] }
}
```

### A toggle

`invert` switches the filter's direction. A toggle is a number, so `mix` with
it picks between two results without a branch.

```wgsl
fn shade(color: vec4f, uv: vec2f) -> vec4f {
  let warm = color.rgb * vec3f(1.08, 1.0, 0.9);
  let cold = color.rgb * vec3f(0.9, 1.0, 1.1);
  let graded = mix(warm, cold, p.invert);
  return vec4f(mix(color.rgb, graded, p.amount / 100.0), color.a);
}
```

```json
{
  "amount": { "kind": "number", "default": 100, "range": [0, 100], "step": 1 },
  "invert": { "kind": "toggle", "default": 0 }
}
```

## Pitfalls

- **Premultiplied thinking.** `color` is straight: do not divide by alpha, and
  return the alpha you mean (usually `color.a`, or `src(...).a` when the
  picture moves).
- **Pixel sizes.** `uv` is a fraction of the frame. Something a fixed number
  of pixels wide is `n / ctx.resolution`, so it looks the same in a 720p
  preview and a 4K export.
- **Edges.** `src()` clamps at the frame edge; a large shift smears the edge
  row rather than wrapping.
- **Division.** Guard a param that can be 0 (`max(p.size, 1.0)`): a NaN draws
  black in one renderer and garbage in another.
- **Names.** A helper's name must not start with `_`, `lm_`, `Lm` or `gl_`;
  prefix your own (`grain_luma`) to stay clear of the wrapper's.
