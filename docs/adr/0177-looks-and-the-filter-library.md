---
status: accepted
---

# Looks, the app's filter library, and metadata for agents

Date: 2026-12-19

## Context

A look is usually several effects together (a LUT, a curve, grain, a
vignette). A filter an agent made for one project is worth keeping for the
next. And an agent choosing among many filters needs to know what each is for,
not only its parameters.

## Decision

- **A look is a named chain of effect templates**, `project.looks[id] =
  { name, effects, meta }` (schema 6, ADR 0174). `apply_look` copies the chain
  onto layers or an Adjustment layer; `save_look`, `list_looks`, `delete_look`
  manage them. The app ships built-in looks.
- **Metadata for agents.** Every filter (built-in, project, library) and look
  carries `meta { summary, use_for, avoid_for, tags, mood, content,
  strength_hint, pairs_with, author, created_at, source_request? }`. An agent
  fills it when it creates one (`summary` and `use_for` required); the
  catalog, `list_looks` and the library return it, so an agent can judge where
  and when a filter fits.
- **The app's filter library** (decided by the owner): a filter or look can be
  saved to a library in the app's data folder and used in any project. Using
  one copies its definition into the project, so a project stays portable.
  In the app it is a section of the Filters panel (thumbnail on a reference
  frame, name, description, tags, search). Over MCP: `filters://library`,
  `save_to_library`, `list_library { query?, tags? }`, `use_from_library`,
  `delete_from_library`. Reads and writes stay inside the library folder,
  path-guarded and bounded in size and count.

## Consequences

- A director's VHS, made once, is a library entry for the next project.
- Built-in filters need written metadata, like their i18n names.

## Rejected

- **Library references from projects** (instead of copies): a project would
  break on another machine or after a library edit.
