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

- **A LUT is a media pool item of kind `Lut`** (`.cube`, 1D or 3D, up to 65³,
  file up to 8 MB), imported like a font (ADR 0173): copied into `Media/`,
  deduplicated, relinked, parsed in main with bounds checks. `import_media`
  takes `.cube`; `create_lut { cube_text, name }` writes one from text, so an
  agent with no file system can make one.
- **An effect gains an optional `asset: { media_id } | null`** (schema 6, ADR
  0174). The `lut` kind takes one, with an `intensity` param. The renderer
  reads the LUT by media id, never by a path it supplies, lays it out as a 2D
  strip and interpolates trilinearly in the shader, the same on WebGPU and
  WebGL without 3D textures.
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
- **3D textures**: not portable across the two backends the renderer uses.
