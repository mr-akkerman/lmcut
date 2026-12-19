---
status: accepted
---

# Karaoke highlight is a Text style; its words are derived

Date: 2026-12-19

## Context

Captions are Text layers (ADR 0026), and a transcript already records
caption-relative word timing in `lmcut.caption_timing`. Sing-along and
social-video captions light each word as it is spoken. The highlight could be
stored as per-word data on the layer, as keyframes, or as a style the renderer
plays from the text and its timing.

## Decision

`TextParams.karaoke` is `null` or `{ mode: Word | Fill, color }`: a style, like
an outline. The words it lights are derived at projection time: the recorded
word timing while it still matches the layer's text and duration, otherwise a
split of the span by word length (CJK by character). Nothing per word is
stored, so editing the text, changing its length or re-cutting the source clip
falls back to the estimate instead of lighting stale words. (A trim whose
length is later restored still reads the recorded words, shifted.)
The renderer draws the lit span as tagged text over the plain text's own line
breaks, in the shared compositor, so preview and export agree. The field is
additive (absent reads as `null`), without a schema bump, like `graphic_role`
before its migration.

## Consequences

- A transcript-made caption highlights on its spoken words until it is
  edited; after an edit the highlight is an estimate.
- The style travels with the caption tokens (`TASTE.md` `caption.karaoke`),
  `restyle_to_taste`'s `look` group and the caption panel's restyle.
- No per-word colour, scale or bounce: one colour, two modes.
