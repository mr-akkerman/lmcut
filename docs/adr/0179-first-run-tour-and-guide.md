---
status: accepted
---

# A first-run tour and a guide

Date: 2026-12-20

## Context

LMCut differs from other editors: an agent edits the project that is open,
and the user directs and reviews. A new user who opens the app sees a
startup screen and then an editor, and nothing tells them the idea or where
to begin. Help offered updates, issue reports and About, but no help.

## Decision

- **A tour on first run.** The first time the app starts, a short tour
  explains the idea in six steps:
  1. you direct, the agent cuts;
  2. a project is a folder;
  3. two modes, Directing and Editing;
  4. briefs and review;
  5. connecting an agent;
  6. what else is there and where help lives.

  It opens over the startup screen, before a project is open. Each step is
  one picture-free card with a title, two or three sentences and, where it
  helps, one action (the Agent section of Settings). Back, Next and Skip
  are always there, and Esc skips.
- **Seen once, shown again on demand.** Finishing or skipping writes
  `onboarding_version` (the tour's number) to the app settings. A later tour
  with a higher number shows once more. Help → Show the Tour and the guide
  open it again.
- **A guide.** Help → Guide (`F1`) and a `?` button at the foot of the
  sidebar open a dialog over the app. On the left it lists the main
  scenarios; on the right it explains the chosen one in a few short steps,
  with shortcuts, and no background or history. The scenarios are:
  - start a project;
  - cut by hand;
  - direct with an agent;
  - review the agent's work;
  - captions and speech;
  - filters, looks and masks;
  - Motifs;
  - export;
  - find anything.
- **Text lives with the other strings.** The tour and the guide are i18n
  strings in English and Russian, so they are translated and checked like
  the rest of the UI. They name only commands and shortcuts that exist; a
  test checks every shortcut they quote against the keybindings.

## Consequences

- A new user meets the idea before the first project.
- One app-settings field (`onboarding_version`), absent in older files:
  absent means never seen. Nothing in the project or the MCP contract
  changes.
- When a command or shortcut changes, the guide's text changes with it, and
  the test catches a quoted shortcut that no longer exists.
