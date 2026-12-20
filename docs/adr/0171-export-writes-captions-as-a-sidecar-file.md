---
status: accepted
---

# Export writes captions as a sidecar file

Date: 2026-12-19

## Context

ADR 0026 made captions Text layers and left video export burn-in only; an
agent could read an SRT/VTT body through `export_captions`, but a person
exporting from the dialog had no subtitle file to upload alongside the video,
and no way to export a clean picture for a platform that shows its own
subtitles.

## Decision

An export may also write the captions that play in it as an SRT or WebVTT
file beside the published video, named after it, and may leave captions out
of the picture. Both are per-export output choices (`captionsFile`,
`burnCaptions`), not part of an export preset. The file is derived from the
same Text layers the render draws, so ADR 0026's single source holds: there
is no second caption model. A subtitle failure never fails the export. No
soft-subtitle stream is muxed into the video. Details: export.md § Captions.

## Consequences

- Amends ADR 0026's "video export is burn-in only".
- `render_frames` always draws captions, whatever a job's burn-in choice.
- The sidecar follows the video's overwrite consent: never replaced without it.
