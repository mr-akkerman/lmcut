---
status: proposed
---

# A first-run tour and a guide

Date: 2026-12-20

## Context

LMCut differs from other editors: an agent edits the project that is open,
and the user directs and reviews. A new user who opens the app sees a
startup screen and then an editor, and nothing tells them the idea or where
to begin. Help offered updates, issue reports and About, but no help.

## Decision

- **A tour on first run.** A short tour explains the idea in six steps:
  1. you direct, the agent cuts;
  2. a project is a folder;
  3. two modes, Directing and Editing;
  4. briefs and review;
  5. connecting an agent;
  6. where help lives.

  Each step is one card: a title, two or three sentences, and where it helps
  one action (the Agent section of Settings). Back, Next and Skip are always
  there; Esc skips.
- **When it shows by itself.** Once, after the splash and after the previous
  session's crash report (if any) is closed, and only over the startup
  screen. A launch that reopens a project straight into the editor belongs to
  someone who already uses the app: the tour is recorded as seen without
  being shown.
- **Seen once, shown again on demand.** Finishing or skipping writes
  `onboarding_version` (the tour's number) to the app settings. A later tour
  with a higher number shows once more. Help → Show the Tour and the guide
  open it again, over whatever the window shows, the editor's two modes
  included.
- **A guide.** A dialog over the app. On the left it lists the main
  scenarios; on the right it explains the chosen one in a few short steps,
  with no background or history. The scenarios are:
  - start a project;
  - cut by hand;
  - work with an agent;
  - direct with briefs;
  - review the agent's work;
  - captions and speech;
  - filters, looks and masks;
  - Motifs;
  - export;
  - find anything.
- **Ways in.** Help → Guide, and the `openGuide` action (`F1` by default, and
  rebindable).
  - On macOS a bare function key gets no native menu accelerator (ADR 0170),
    so `F1` works through the app's shortcuts. A Mac keyboard may need `Fn`.
  - The startup screen has no Help menu, so a Guide row sits at the foot of
    its sidebar, beside Report an Issue and Settings.
  - The editor's sidebar footer stays empty when idle (ADR 0170). There the
    guide is reached through Help → Guide (the native menu on macOS, the
    sidebar menu elsewhere) and `F1`.
- **Shortcuts are never written into the text.** A step that has a shortcut
  names its action id. The guide shows that action's current binding as the
  platform spells it, so a rebinding or another platform is shown right, and
  a removed action is a type error. Gestures that are not catalogued actions
  (Alt-click, drag) are described in words.
- **Text lives with the other strings.** The tour and the guide are i18n
  strings in English and Russian, translated and checked like the rest of
  the UI.

## Consequences

- A new user meets the idea before the first project.
- One app-settings field (`onboarding_version`), absent in older files:
  absent means never seen. Nothing in the project or the MCP contract
  changes.
- When a command changes, the guide's text changes with it; a shortcut
  follows by itself.
