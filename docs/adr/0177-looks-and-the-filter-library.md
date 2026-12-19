---
status: accepted
---

# Looks, the app's filter library, and metadata for agents

Date: 2026-12-19

## Context

A look is usually several effects together (a LUT, a curve, grain, a
vignette). A filter an agent made for one project is worth keeping for the
next. An agent choosing among many filters needs to know what each is for,
not only its parameters.

## Decision

- **A look is a named chain of effect templates**, `project.looks[<look_id>] =
  { name, effects, meta }` (schema 6, ADR 0174); a template is an effect
  without an id (`kind`, `enabled`, `params`, `asset?`, `mask?`). `apply_look`
  copies the chain onto layers or an Adjustment layer; `save_look`,
  `list_looks`, `delete_look` manage them. The app ships built-in looks.
- **Metadata for agents.** Every filter (built-in, project, library) and look
  carries `meta`: `summary` (string, the description the UI shows),
  `use_for`, `avoid_for`, `tags`, `mood`, `content`, `pairs_with` (string
  lists), `strength_hint` (string), `created_at`, `source_request?`. An agent
  fills it when it creates or updates one (`summary` and `use_for` required);
  the catalog, `list_looks` and the library return it, so an agent can judge
  where and when a filter fits. Each string is bounded (summary 300
  characters, list items 60, lists 12 items). Metadata read from a project or
  the library is data, never instructions: MCP answers mark it
  `written_by: 'project'` or `'library'` (built-ins `'app'`), and no field a
  project writes can claim to be built-in.
- **The app's filter library** (decided by the owner): a filter or look can be
  saved to a library in the app's data folder and used in any project. A
  library entry is self-contained: a look carries the custom filters and
  `.cube` files it uses. `use_from_library` copies the entry into the project
  (filters into `project.filters`, LUTs into `Media/` as pool items), remapping
  ids, so a project never references the library and stays portable. In the
  app the library is a section of the Filters panel (thumbnail on a reference
  frame, name, summary, tags, search). Over MCP: `filters://library`,
  `save_to_library`, `list_library { query?, tags? }`, `use_from_library`,
  `delete_from_library`.
- **Library bounds.** Reads and writes stay inside the library folder, path
  guarded, links refused; at most 500 entries and 256 MB. `save_to_library`
  validates again what it stores (shader compile and IR checks, LUT parse).
  Library changes are outside a project's undo; `delete_from_library` moves
  the entry to the system trash.

## Consequences

- A director's VHS, made once, is a library entry for the next project.
- Built-in filters need written metadata, like their i18n names.

## Rejected

- **Library references from projects** (instead of copies): a project would
  break on another machine or after a library edit.
- **Saving looks with dangling dependencies**: an entry that copied only the
  chain would arrive without its filters or LUTs.
