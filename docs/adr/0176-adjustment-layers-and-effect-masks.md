---
status: accepted
---

# Adjustment layers, and masks on effects

Date: 2026-12-19

## Context

A look applies to a whole scene, not one clip, and a correction often belongs
to part of the frame (a face, the sky). Effects today act on one layer, over
its whole picture.

## Decision

- **A new layer kind, `Adjustment`** (schema 6, ADR 0174): no content, only
  effects, opacity and a time span. Its chain acts on everything beneath it in
  its composition during its span; opacity mixes the result with the
  untouched picture. The intermediate takes the composite's format: 8-bit on
  each backend in preview, stills and 8-bit export (`bgra8unorm` on WebGPU,
  `rgba8unorm` on WebGL2), `rgba16float` in the 10-bit export's root; inside a
  Group the Group's 8-bit target applies (`render.md` § Compositions).
  `add_layers` takes `adjustment`; it trims and moves like any layer. A
  transition on an Adjustment layer is refused (nothing lies under it in a
  transition's offscreen side); its opacity fades it instead.
  `check_composition` flags an Adjustment layer with no enabled effect.
- **An effect gains an optional `mask`** (schema 6): `{ shape: rect | ellipse,
  x, y, w, h, rotation, feather, invert }`. `x, y, w, h` are normalised to the
  layer's own frame (its content before transform, so the mask follows the
  layer's motion and crop; an Adjustment layer's frame is the composition's),
  `rotation` is degrees, `feather` a fraction of the mask's shorter side, and
  `invert` 0 or 1. Each number is an `Animated<number>`, keyframed as
  `effects[<effect_id>].mask.<field>`. The effect's output is mixed with that
  effect's input by the mask. A mask on an `audio.*` effect is refused.
- Preview shows the mask with handles on the canvas.

## Consequences

- "Make the whole film cinematic" is one Adjustment layer with a look, which
  the director can toggle, trim or fade.
- An Adjustment layer above many layers costs one extra full-frame pass.

## Rejected

- **Tracking masks** (following a face or object): needs a tracker; a later
  step.
- **Freeform paths**: rect and ellipse with feather cover most corrections and
  stay keyframeable as numbers.
