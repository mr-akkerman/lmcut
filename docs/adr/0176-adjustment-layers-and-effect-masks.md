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
  untouched picture. In export the intermediate is `rgba16float`, so the
  10-bit lane is kept. `add_layers` takes `adjustment`; it trims and moves
  like any layer.
- **An effect gains an optional `mask`**: `{ shape: rect | ellipse, x, y, w,
  h, rotation, feather, invert }`, each number an `Animated<number>`, keyframed
  as `effects[<id>].mask.<field>`. The effect's output is mixed with its input
  by the mask. Masks work on Adjustment layers as on any other.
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
