---
status: accepted
---

# LUTs are pool items, and an effect can reference an asset

Date: 2026-12-19

## Context

A colour look is most often a LUT: a graded reference, a camera conversion, or
a colour transfer an agent computes to match a reference frame. Effect params
are numbers only (ADR 0027), so nothing on an effect can name a file.

## Decision

- **A LUT is a media pool item of kind `Lut`** (schema 6, ADR 0174): a `.cube`
  file, 3D up to 65³ or 1D up to 4096 points, file up to 8 MB. Like a font
  (ADR 0173) it is recognised by extension (no probe, no derivatives), copied
  into `Media/`, deduplicated and relinked, parsed in main with bounds checks
  (size before reading, `DOMAIN_MIN`/`DOMAIN_MAX` honoured), and never placed
  on the timeline. `import_media` takes `.cube`; `create_lut { cube_text,
  name }` writes one from text, size checked before writing and `name`
  sanitised like any imported label, so an agent with no file system can make
  one.
- **An effect gains an optional `asset: { media_id } | null`** (schema 6). The
  `lut` kind requires one and has an `intensity` param. Validation treats it as
  a media reference (`MissingMedia` when it names no item). `delete_media` of a
  LUT in use refuses with `MediaInUse`, listing the layers whose effects and
  the looks whose templates use it; `force` removes those effects (never their
  layers) and those templates (the looks stay), as `delete_filter` does.
- **Drawing.** The renderer reads the LUT by media id, never by a path it
  supplies. A 3D LUT is laid out as a grid of tiles (65³ is 9 × 8 tiles of
  65², 585 × 520), within every backend's texture limit; a 1D LUT is one row,
  interpolated linearly per channel; a 3D one trilinearly in the shader. The
  texture is float (`rgba16float`), so the 10-bit export keeps its precision
  and the `.cube` domain is applied before lookup. The same code runs on
  WebGPU and WebGL, without 3D textures.
- A layer whose LUT file is missing fails the export rather than drawing
  without it; the audit names it (`lut-unavailable`).
- `match_look` bakes a colour transfer from a reference into a new 33³ LUT and
  adds it as a `lut` effect.

## Consequences

- A LUT travels with the project; a `.cube` from any grading tool works.
- `asset` is generic: a later kind that needs a file uses it too.

## Rejected

- **Encoding the media id in the kind** (`lut:<id>`): a kind names a filter,
  and a relink or a copy would rewrite it.
- **3D textures, or one long strip**: not portable across the two backends; a
  65-wide strip of 65² tiles exceeds some WebGL2 texture limits.
