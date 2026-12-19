---
status: proposed
---

# Fonts are a shipped library, and a project's own fonts are pool items

Date: 2026-12-19

## Context

Text and captions could use two bundled faces (Liberation Sans, Noto Sans SC)
or any font installed on the machine. An installed font is not portable: the
project opened elsewhere silently falls back, and an export made there looks
different (ADR 0049 made the core faces the cross-machine guarantee). Captions
for social video want a wide choice of faces, with Cyrillic, and an agent
wants to set a face it has, or one it made.

## Decision

- **A font library ships with the app**: open-licensed (SIL OFL 1.1) families
  with Latin and Cyrillic, upright faces only, variable where available, listed
  with a category and weight range in `shared/fontLibrary.ts`. Their license
  texts ship beside them. A library face is loaded only when a layer names its
  family, so the library costs disk, not memory or startup.
- **A layer still names its font by family** in `font.family`; nothing about a
  Text layer's shape changes. The renderer resolves a family core first, then
  the project's own fonts, then the library, then installed: a project font
  shadows a library or installed font of its name, because importing it was
  the project's choice.
- **A project's own font is a media pool item of kind `Font`** (`.ttf` / `.otf`),
  imported like any file: copied into `Media/`, deduplicated, relinked. Its
  family, weight range and italic bit are read from the file's own tables
  (bounds-checked) into `metadata.font`, an optional field (no schema bump);
  a file over 32 MB or naming no usable family is refused. The renderer reads
  it by media id, never by a path it supplies. A Font item is never placed on
  the timeline, and the audit names a family no source can draw. The renderer
  registers it from the pooled file in preview and export, so the project
  carries its font to another machine; a layer naming one whose file is
  missing fails the export rather than drawing another face. Agents import one with `import_media` and see every available
  family through `list_fonts`.

## Consequences

- The app grows by the library's size (about 11 MB of TTF).
- Text laid out before a late face landed is laid out again: layout keys on a
  font generation that every landing bumps.
- An older build has no `Font` kind: it opens such a project and keeps the
  item, but that item's resource and derivative jobs fail there. Restoring a
  pre-upgrade backup is the only clean downgrade, as for any format addition.

## Rejected

- **Downloading fonts on demand** (a web font service): a network dependency
  for rendering, and exports that differ offline.
- **WOFF / WOFF2 and `.ttc` project fonts**: WOFF2 needs a brotli decoder to
  read the family name, and `FontFace` cannot pick a face out of a collection.
