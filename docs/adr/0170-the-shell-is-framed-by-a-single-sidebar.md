---
status: proposed
---

# The shell is framed by a single floating sidebar

Date: 2026-12-12

## Context

ADR 0169 replaced the dock with two fixed modes — Screening (UI: Directing) and
Editing — in one App frame, but left navigation and chrome split across three
surfaces: a crowded 48 px header (brand, five menus duplicated from macOS's
menu bar, mode switch, project name, search box, agent controls, locale
toggle), Editing's unlabeled icon rail, and a Startup-only Recents screen. A
persistent bottom status bar pins raw log lines on screen, Screening's primary
action (writing a brief) opens a popup, New project opens a modal over an empty
Startup screen, and uppercase condensed display type (`--font-display`) with
tight radii (`4/6/8 px`) keeps the shell from reading as a native desktop app.

The color palette (`docs/ui-tokens.md`, dark-only per ADR 0018) is fixed; only
the frame, navigation, form and typography change.

## Decision

### What stays from ADR 0169

- **Two fixed modes, not a dock.** Screening (Directing) and Editing remain
  code-owned fixed layouts with no draggable tabs, floating groups, workspace
  profiles or Quick Actions.
- **One player surface.** Only the active mode mounts its player or preview,
  preserving one decode session and one shared `playheadStore` (ADR 0053);
  switching modes pauses playback and keeps the playhead.
- **Fixed resizable/collapsible zones and persistence split.** Zones resize
  along splitters and collapse; `View ▸ Reset layout` restores defaults and
  clears any maximised zone without changing the mode. App-wide mode and zone
  geometry (in baseline UI px, with no composition ids) stay in
  `<userData>/shell.json` (`FIRST_OPEN_MODE = 'editing'`; `workspaces.json`
  untouched), while per-project timeline intent stays in `view.json`
  (ADR 0053). Layout themes (`1080p/2K/4K` × `Standard/Relaxed`) keep their six
  persisted ids.
- **Mode rules and agent contracts.** The agent never switches modes. Screening
  always displays the root composition and never edits the project (Undo/Redo
  global; Convert to marker and read-only Project canvas/duration exceptions
  kept). Briefs, per-brief review, derived presence and `lmcut://` pointers
  (ADR 0165–0168) keep their data and MCP contracts unchanged.

### What changes

- **One floating sidebar across Splash, Startup and the editor.** A rounded
  card (`--card` surface) sits left of the content area on every screen, so
  entering a project never restructures the frame.
  - **Window chrome:** on macOS (`titleBarStyle: 'hidden'`,
    `trafficLightPosition`, and `titleBarOverlay: true`), the native traffic
    lights sit inside the sidebar's top bar beside the sidebar-collapse and
    search (`Mod+K`) icons; `titleBarOverlay: true` keeps `env(titlebar-area-*)`
    synchronized with native fullscreen transitions (removing the traffic-light
    inset cleanly in fullscreen and restoring it at the start of
    leave-fullscreen without overlap or dead offset). The sidebar top bar and
    content header carry window drag regions. On Windows and Linux
    (`frame: false`), caption buttons stay top-right of the content header and a
    single `≡` button at the top of the sidebar opens the full command-driven
    menus.
  - **Collapse to rail:** the sidebar collapses to an icon rail via its button
    and a free shortcut (`Mod+B` stays Split at Playhead). Its collapsed flag
    persists in `shell.json` and resets on `Reset layout`. On macOS outside
    native fullscreen, because native traffic lights (~70–78 DIP) never scale
    with layout themes (`docs/ui-tokens.md`), the collapsed rail holds a
    fixed-DIP minimum width wide enough to enclose the traffic-light band
    (never spilling into the content header) and stacks the collapse and search
    icons below `env(titlebar-area-height)`; in native fullscreen
    (`env(titlebar-area-*)` zeroed), the band collapses out and the rail shrinks
    to its compact icon-rail width.
  - **Editor sections:** (1) top mode rows (`Directing` `Mod+1`, `Editing`
    `Mod+2`; `Mod+\` stays); (2) **Library** — Editing's drawer tabs with
    labels, opening a resizable column beside the sidebar (choosing one from
    Screening is user-initiated navigation that switches to Editing on that
    panel); (3) **Projects** — `+` and Recents, with the open project marked
    and active agent state on a second line; (4) bottom — compact
    background-jobs row (derivatives, compute jobs, running agent work) and
    **Settings** (`Mod+,`).
  - **Project switching from the editor *(provisional default, pending
    maintainer confirmation)*:** picking another project in **Projects** uses
    main's atomic `replaceWorkspace` path (shared with MCP and `lmcut://`
    opens), not sequential Close-then-Open: picking the already-open project is
    a no-op (`sameFolder`, preserving undo history, checkpoints, tacks and any
    active agent session); switching is refused while an export job is active
    (`exportJobs.assertWritable()`); autosave flushes before the swap; if
    opening the target fails (missing or corrupt folder), the current project
    stays open and untouched (dead Recents entries are pruned without closing
    the active project); only after main commits the swap does the renderer bump
    `projectEpoch` to **remount the editor**, guaranteeing no renderer store or
    Pixi/decode resource leaks across projects.
  - **Startup and New project:** Startup uses the same sidebar (`New project`,
    `Open project…`, Recents, `Connect agent`, `Settings`) and renders the New
    project form directly inline on screen (canvas aspect and fps as segmented
    controls), removing Startup's modal dialog. From the editor, `+` in
    **Projects** opens that shared form in a modal sheet over the editor
    (disabled while an export is active) so cancelling keeps the open project
    and its session/history intact, while creating swaps atomically via
    `replaceWorkspace` and remounts the editor (`projectEpoch`).
- **Native system menu bar on macOS.**
  > _Reopens ADR 0031 (minimal macOS native menu) — worth reopening because
  > removing the in-app menu bar on macOS leaves the system bar as the sole
  > menu surface, so Edit, View, Insert and Help must live there rather than
  > only File._
  The in-app menu bar is removed on macOS; `main/appMenu.ts` and
  `menu/nativeMenu.ts` project the full File, Edit, View, Insert and Help (plus
  dev-only Dev) menus from the command registry, honoring `commandAvailable`
  and Screening's no-edit rule. Because AppKit catches any chord the renderer
  does not `preventDefault()`, and native roles cannot have accelerators
  stripped (`accelerator: ''` breaks the role; `registerAccelerator: false` is
  ignored on macOS — `docs/notes/electron-chromium-behavior.md`), three rules
  keep typing and scoped shortcuts safe:
  - **Native Edit roles stay intact:** `Edit` keeps the standard native
    text-editing roles (`undo`, `redo`, `cut`, `copy`, `paste`, `selectAll`)
    with their default accelerators so text inputs keep native undo/redo and
    clipboard. Project-level `Undo` / `Redo` items in `Edit` omit native
    Electron accelerators so they never collide with `Cmd+Z` / `Cmd+Shift+Z`
    inside text fields (outside text fields `useShortcuts` owns those chords via
    `preventDefault()`).
  - **Accelerator eligibility for custom items:** a custom native menu item
    attaches an Electron `accelerator` only when its effective binding is a
    modifier chord, the command is globally safe (`fireWhenEditing !== false`,
    `!suppressInTransientWidget`, no `ActionDef.scope`), and the chord does not
    collide with a native Edit role. Bare/Shift-only keys (`I`, `O`, `M`, `Z`,
    `H`, `Delete`, etc.), `fireWhenEditing: false` commands (`Mod+B`, `Mod+Z`,
    `Mod+1`/`Mod+2`/`Mod+\`), transient-widget-suppressed commands, and
    region-scoped commands (`Mod+G`, `Mod+L`, etc.) omit their native
    `accelerator` — they remain mouse-clickable with live enabled/checked state
    while keyboard dispatch stays solely in `useShortcuts`.
  - **Guards and platform policy:** `nativeMenu.ts` keeps its `menu:action`
    guards (`appActionsSuspended()`, Screening no-edit / `commandAvailable`),
    and ADR 0031's forbidden roles (Reload, DevTools), renderer-first chord
    dispatch, and menu-less Windows/Linux policy (served by `≡`) remain intact.
- **Quiet content header.** Carries only the project name dropdown (Save, Save
  As, Export, Close project) on the left (wordmark on Startup), and the agent
  pill, "Copy for the agent" and Export on the right (plus caption buttons on
  Windows/Linux). Search moves to the sidebar icon (`Mod+K`); language
  selection lives only in Settings → General.
- **Unified right panel in both modes.** One collapsible panel frame (header,
  action icons, WAI-ARIA pill tabs, body, optional pinned footer; collapsed
  state persisted in `shell.json`): in Screening, **Tasks** with pills
  `Tasks / Versions / Activity`, inline "Add a new task…" row, and a pinned
  `Approve all` / `Revert all` footer (matching `CONTEXT.md`). That footer
  **replaces** the whole-review buttons in `Activity ▸ Changes` (keeping one
  home per mode per ADR 0169; `ChangesTab` retains only its `Show mine` filter
  and stale badge), appears only while unreviewed changes exist
  (`unreviewed > 0`), and disables `Revert all` while the history lock is held
  (`HistoryLocked`); per-brief `Revert` / `Ask the agent to revert` stays on
  individual brief cards per ADR 0166. In Editing, the right panel hosts the
  clip inspector (still shown only with a selection) with clip name in the
  title, pills `Frame / Time / Audio / Effects` and card-group sections. MCP
  connection status, Unlock undo and End session move out of Screening's column
  into the agent pill and Settings.
- **Inline brief composer in Screening.** A persistent bar under the lane strip
  (place chip for Frame/Point/Range/Clip, text input, `N` hint, send) replaces
  the popup in Screening; `N` focuses it. Editing keeps the `BriefComposer`
  popover (`N` and the selection bar), since it has no lane strip.
- **No persistent bottom status bar.** Removed in both modes so raw log lines
  do not occupy permanent chrome. Background jobs live in the sidebar footer;
  unreviewed changes and agent state in the agent pill; Link override, errors,
  system notices and update state move to compact indicators in the
  sidebar/header; the Log Console stays on `` Mod+` ``, `` Mod+Shift+` `` and
  the View menu.
- **Settings stay a modal sheet over the editor *(provisional default, pending
  maintainer confirmation)*.** Redesigned with search, icon categories in three
  groups (App, Project, Capabilities), card-group rows (label left, control
  right, one-line hints), and Layout Theme as three size cards (`1080p/2K/4K`)
  plus a density segmented control (`Standard/Relaxed`). Export settings and
  secondary dialogs share the same card-group and segmented-control primitives.
- **Focus regions (amends ADR 0041).** The sidebar is a focus region
  (`data-focus-region`) in Tab order and `Ctrl+Shift+.` / `Ctrl+Shift+,` zone
  cycling. `ActionDef.scope` stays strict so timeline shortcuts never fire with
  focus in the sidebar. Maximise (`` ` ``) continues to target Editing's
  workspace zones only.
- **Typography and form.** `--font-display` uppercase condensed grotesque stays
  on the LMCut wordmark only; headings, tabs, menus and buttons use
  `--font-sans` in normal case. Radii step up to `8 / 12 / 14 px`; pill tabs
  and segmented controls replace underlined tabs (including Editing's transport
  tool group, composition tabs and selection bar).

### Where ADR 0169's pieces move

| ADR 0169 | Sidebar shell |
|---|---|
| Header menu bar | macOS system menu bar; `≡` menu button in sidebar on Windows/Linux |
| Header `ModeSwitch` | Top two rows of sidebar (`Directing` / `Editing`) |
| Editing left drawer icon rail | Sidebar **Library** section; open panel is a column beside the sidebar |
| Startup-only Recents | Sidebar **Projects** section (Startup and editor) |
| Header search box / locale button | Sidebar search icon (`Mod+K`) / Settings → General |
| Persistent bottom status bar | Sidebar background-jobs row + agent pill / compact indicators; logs on `` Mod+` `` |
| Screening brief popover | Inline composer bar below Screening's lane strip (popover kept in Editing) |
| New project modal | Inline form on Startup screen (shared form in a sheet from editor's **Projects** `+`) |

## Consequences

- **Horizontal budget at 1440 × 900:** an expanded sidebar (~232 baseline px)
  alongside an open library column and inspector narrows Editing's preview
  (~640 px). Collapsing the sidebar to its icon rail restores the prior width,
  and `editingLayoutModel.ts` floors adjust to fit cleanly.
- **Native menu sync cost on macOS:** projecting full Edit/View/Insert/Help
  state (enabled/checked) crosses IPC on state changes; projection stays diffed
  and structural in main so it remains cheap and defensive
  (`sanitizeMenuProjection`).
- **Clean project switching:** remounting `<App>` on project switch briefly
  re-initializes the renderer view, trading instant swap for guaranteed
  isolation of all renderer stores and Pixi/decode resources.
- **Settings sheet (provisional):** keeping Settings inside the main window
  avoids cross-window synchronization for preferences, keybindings and project
  canvas/duration while detaching Settings into its own window remains an
  additive later change if the maintainer prefers it.

Rejected: resetting renderer stores in place when switching projects (risks
leaking state across projects); keeping an in-app menu bar on macOS (duplicates
system chrome and crowds the header); keeping the bottom log ticker (permanent
noise for a secondary surface); binding sidebar collapse to `Mod+B` (already
Split at Playhead); changing the dark palette (orthogonal to shell structure).
Deferred (pending maintainer confirmation): a separate Settings window (requires
cross-window live state sync).
