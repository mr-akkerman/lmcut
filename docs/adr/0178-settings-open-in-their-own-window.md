---
status: accepted
---

# Settings open in their own window

Date: 2026-12-20

## Context

Settings opened as a modal sheet over the editor. While it was up, the
editor could not be seen or used, so a change could not be judged against
the picture (a theme, a preview resolution, a canvas size), and a long
section (models, the agent) held the whole app.

## Decision

- **Settings are a window of their own**, one at a time: the second
  user-facing window after the editor (the Performance Monitor aside). Every
  way in (`⌘,`, the App/File menu, the startup screen, a notice's or a
  panel's “Open settings”) opens it on the asked section, or raises it and
  moves it to that section when it is already open. It is not modal: the
  editor keeps working beside it.
- **It closes with the editor.** It serves the editor's session, so the
  editor closing closes it, and it alone never keeps the app running.
- **One bundle, its own route.** The window loads the renderer with
  `?settings=<section>` and mounts only the settings panel, full-window, with
  the OS frame and title. Esc closes it unless a dialog inside it is open;
  `⌘W` (Ctrl+W off macOS, matched by key position) always does, and never
  reaches the editor's Close Project.
- **What it shows comes from where it lives.**
  - App settings, API keys, models and the data location are main-process
    state: the window reads and writes them through the same IPC. The events
    that describe app state (`app_settings:changed`, `models:changed`,
    `models:activated`, `agent_activity:changed`, `dataRoot:progress`) go to
    every window the user sees (never the hidden Motif, SVG or screen-pick
    windows), so the window follows a change made anywhere, and the editor
    follows the window. Its file pickers open on itself.
  - Reading the resource status does not count the window as a renderer
    sharing the cache budget: it holds no caches. The Performance section
    shows the editor's cache use, from the editor's context.
  - The window lists and previews installed fonts: the two system-font reads
    (`font:listFamilies`, `font:resolve`) answer its main frame as well as the
    editor's. A project's pooled fonts and LUTs stay the editor's
    (`docs/security.md`).
  - It evaluates expressions (the Project section reads the canvas), so it
    loads the eval module before mounting, as the Performance Monitor does.
  - Keybindings are written by the window and announced as
    `keybindings:changed`; the editor takes the map from that event, so its
    shortcuts and menu follow at once.
  - The editor's own state — whether a project is open, the root composition's
    canvas and duration, Screening, the preview's decode devices — the editor
    publishes as `settings:context`, when it changes and whenever the window
    asks (`settings:context-request`, sent on mount with `ready`, when the
    editor also repeats the section last asked for). The panel waits briefly
    for that first context, so a Project section asked for can open. The
    Project section shows only while a project is open; its edits go through
    the project IPC as before. The window mounts no project mirror, so it
    does not wait on the editor's publication barrier: the new composition and
    `prefer_proxies` reach it in the next context. What it changes that the
    editor caches, it announces: `settings:project-settings-changed` (the
    editor re-reads the proxy preference) and `settings:describe-view-changed`
    (language or describe sampling; the editor resyncs descriptions).
- **The menu stays the editor's.** The window never projects a menu. While
  it has focus, a menu command is sent to the editor, except Undo and Redo,
  which act on the window's own text fields, and Close Project, which closes
  the window instead.

## Consequences

- A change is seen in the editor as it is made.
- The editor publishes a little state it used to pass as props; nothing in
  the project or the MCP contract changes.
- Settings can sit beside the editor or on another display.
