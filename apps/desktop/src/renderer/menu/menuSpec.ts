// The menu bar's structure book: which commands appear in which dropdown, in
// what order, with which separators. Everything else about an item — label,
// handler, enabled/checked state, shortcut hint — is looked up in the command
// registry at render time (`CommandMenu.tsx`), so this file and `ACTION_DEFS`
// cannot drift: adding a menu command means one entry in the registry's
// catalog and one id here.
//
// Structure stays a static tree rather than placement metadata on each
// CommandDef because menu order is an editorial decision, not command state —
// the same judgement `shared/menu.ts` makes when it gives main the native
// menu's structure but not its labels.
//
// Ids are type-locked to the union of catalogued actions and menu-only
// commands; a typo or a removed command fails `tsc`, not the user.

import type { ActionId } from "../shortcuts/defs";
import type { MenuOnlyCommandId } from "../commands/appCommands";

export type MenuCommandId = ActionId | MenuOnlyCommandId;

export type MenuSpecEntry =
  | MenuCommandId
  /// Object form for items carrying a tooltip — a menu-presentation detail,
  /// so it lives here rather than on CommandDef.
  | { id: MenuCommandId; hintKey: string }
  | "---";

export interface MenuSection {
  titleKey: string;
  entries: readonly MenuSpecEntry[];
}

export const FILE_MENU: MenuSection = {
  titleKey: "menu.file",
  entries: [
    "importMedia",
    "---",
    "save",
    "saveAs",
    { id: "closeProject", hintKey: "actions.save_and_close_hint" },
    "---",
    "export",
    "---",
    // Stays here on every platform for cross-platform consistency, even though
    // macOS ALSO projects it into the App menu under Cmd+, — the two dispatch
    // the same action (ADR 0031).
    { id: "openSettings", hintKey: "actions.settings_hint" },
  ],
};

/// Content-header project name dropdown (ADR 0170): Save, Save As, Export and
/// Close project, sharing the same registry commands and gates as `FILE_MENU`.
export const PROJECT_MENU: MenuSection = {
  titleKey: "shell.project_label",
  entries: [
    "save",
    "saveAs",
    "---",
    "export",
    "---",
    { id: "closeProject", hintKey: "actions.save_and_close_hint" },
  ],
};

export const EDIT_MENU: MenuSection = {
  titleKey: "menu.edit",
  entries: [
    "undo",
    "redo",
    // Sits with Undo/Redo because it is the same faculty — a way back — not
    // with the View menu's panel toggles. The hint carries the session-only
    // caveat, since the command can be run without ever opening the History
    // Panel where that copy otherwise lives.
    { id: "createCheckpoint", hintKey: "actions.create_checkpoint_hint" },
    "---",
    // The Blade without the pointer: same cut, resolved from the playhead. The
    // modal tools themselves are not rows here: Selection, Blade and Text live
    // on the transport row and Hand in the View menu, one home each
    // (ADR 0169, `docs/ui-structure.md` §9).
    "splitAtPlayhead",
    "---",
    // The two deletes, as a pair and in Premiere's order: Clear, then Ripple
    // Delete. The menu carried NEITHER before this pair — Delete was a key and a
    // context-menu row and nothing else — and adding the ripple alone would have
    // put the rarer of the two on the discoverable surface while the everyday one
    // stayed hidden. Adjacent because the choice between them is made at the same
    // moment: remove the clip, or remove it and close the gap.
    "deleteSelected",
    "rippleDeleteSelected",
    "---",
    // Z-order rearrangement, and the only route to a new lane that needs no
    // pointer. Its home is Edit rather than a clip-scoped or top-level section:
    // there is no clip menu, and a new section would pull in `AppMenuBar` and
    // the native-menu path for one item.
    "moveToNewTrack",
    "---",
    // Link joins the selected clips so they move as one; Unlink when they
    // already are. Timeline-provided, so the row is absent while no timeline
    // is mounted, by `CommandMenu`'s absent-id rule.
    "toggleLinkSelected",
    "---",
    // The Group section (`docs/features.md#groups`). Its own group of rows
    // rather than beside Split above, because these are structural — they
    // change what the timeline CONTAINS — while Split changes where a clip is
    // cut. Make one, dissolve one, add to one, move out of one: the
    // four edits in that order, then Enter under them as the navigation half.
    // The last three ship unbound, which is exactly why they are here and not
    // only on the clip's context menu — the menu is the discoverable path to a
    // gesture no key reaches.
    //
    // Move to composition follows Add to Group because the two are one act seen
    // from either end — point at the destination, or name it — and the pointed
    // one is what a user finds first. This row carries no destination list, so
    // it means the root: "put these back into the film", greyed once they are
    // (`commands/groupCommands.ts`). The clip menu's submenu has the full list.
    "groupSelected",
    "ungroupSelected",
    "addToGroup",
    "moveToComposition",
    "openGroup",
    "---",
    // The timeline's range and markers, set at the playhead (ADR 0169).
    "markIn",
    "markOut",
    "clearRange",
    "addMarkerAtPlayhead",
    "---",
    // Clip analysis and speech. Last in Edit and in their own group because
    // these are the rows that ask a question ABOUT the material rather than
    // editing it — listen to a clip, measure its pauses, look at its content,
    // speak a script — and none of them belongs beside the structural edits
    // above. The first three are also on the clip's context menu, which is
    // their pointer home; voiceover is only here and in the palette, because it
    // acts on no clip at all. There is no aggregate "AI" menu on purpose: each
    // capability hangs off the object it acts on, and a script has none.
    //
    // Describe sits last of the three that take a clip: it is the one whose
    // answer is prose rather than a timeline edit, and the one that costs ~20 s
    // of local model time.
    "autoCaptionSelected",
    "detectPausesSelected",
    "describeSelected",
    "openVoiceoverDialog",
  ],
};

export const INSERT_MENU: MenuSection = {
  titleKey: "menu.insert",
  entries: [
    "addColorLayer",
    "addTextLayer",
    "addAdjustmentLayer",
    { id: "openMotifPicker", hintKey: "actions.motifs_hint" },
  ],
};

/// Which View-menu store backs a setting-driven checkmark (as opposed to a
/// registry command whose own `checked()` answers it).
export type ViewCheckedSource =
  | "abRoll"
  | "allTracks"
  | "followPlayhead"
  | "markersVisible"
  | "safeAreaGuides"
  | "reviewOverlay"
  | "command";

export type ViewMenuSpecEntry =
  | { kind: "separator" }
  | { kind: "heading"; labelKey: string; defaultLabel?: string }
  | {
      kind: "command";
      id: string;
      labelKey: string;
      /// Alternate label when the sidebar is collapsed (`toggleSidebar`).
      collapsedLabelKey?: string;
      defaultLabel?: string;
      /// Shortcut-catalogue id whose binding is shown as a hint in the in-app
      /// menu (may differ from `id`, e.g. `showAbRollTracks` displays
      /// `toggleDisplayMode`'s key). Native macOS menus attach accelerators
      /// only from the registered command's own `actionId`.
      actionId?: ActionId;
      checkedFrom?: ViewCheckedSource;
      /// Keep the row visible (greyed/no-op when unregistered) rather than
      /// omitting it when no command provider registers `id`.
      keepWhenUnregistered?: boolean;
    };

/// Canonical View menu structure shared by the in-app `ViewMenu` (Windows/Linux)
/// and the macOS native View menu (`nativeMenu.ts`). Panels have no rows here:
/// Editing's layout is fixed, and the sidebar's Library section names every
/// rarer panel (ADR 0169, ADR 0170).
export const VIEW_MENU_ENTRIES: readonly ViewMenuSpecEntry[] = [
  { kind: "heading", labelKey: "view.display_mode_heading", defaultLabel: "Track display" },
  {
    kind: "command",
    id: "showAbRollTracks",
    actionId: "toggleDisplayMode",
    labelKey: "view.display_ab_roll",
    defaultLabel: "A/B Roll",
    checkedFrom: "abRoll",
    keepWhenUnregistered: true,
  },
  {
    kind: "command",
    id: "showAllTracks",
    labelKey: "view.display_all_tracks",
    defaultLabel: "All Tracks",
    checkedFrom: "allTracks",
    keepWhenUnregistered: true,
  },
  { kind: "separator" },
  {
    kind: "command",
    id: "toggleFollowPlayhead",
    actionId: "toggleFollowPlayhead",
    labelKey: "view.follow_playhead",
    defaultLabel: "Timeline auto-scroll",
    checkedFrom: "followPlayhead",
    keepWhenUnregistered: true,
  },
  {
    kind: "command",
    id: "toggleMarkersVisible",
    labelKey: "view.show_markers",
    defaultLabel: "Show markers",
    checkedFrom: "markersVisible",
    keepWhenUnregistered: true,
  },
  {
    kind: "command",
    id: "toggleSafeAreaGuides",
    labelKey: "view.show_safe_areas",
    defaultLabel: "Show safe areas",
    checkedFrom: "safeAreaGuides",
    keepWhenUnregistered: true,
  },
  {
    kind: "command",
    id: "toggleReviewOverlay",
    labelKey: "view.review_overlay",
    checkedFrom: "reviewOverlay",
    keepWhenUnregistered: true,
  },
  {
    kind: "command",
    id: "previewZoomFit",
    actionId: "previewZoomFit",
    labelKey: "actions.preview_zoom_fit",
    keepWhenUnregistered: true,
  },
  {
    kind: "command",
    id: "selectHandTool",
    actionId: "selectHandTool",
    labelKey: "actions.select_hand_tool",
    checkedFrom: "command",
  },
  { kind: "separator" },
  {
    kind: "command",
    id: "toggleTailSnap",
    labelKey: "view.clip_snapping",
    checkedFrom: "command",
  },
  {
    kind: "command",
    id: "toggleLinkOverride",
    actionId: "toggleLinkOverride",
    labelKey: "view.link_override",
    checkedFrom: "command",
  },
  { kind: "separator" },
  {
    kind: "command",
    id: "goToScreening",
    actionId: "goToScreening",
    labelKey: "shell.mode.screening",
    checkedFrom: "command",
  },
  {
    kind: "command",
    id: "goToEditing",
    actionId: "goToEditing",
    labelKey: "shell.mode.editing",
    checkedFrom: "command",
  },
  { kind: "separator" },
  {
    kind: "command",
    id: "toggleSidebar",
    actionId: "toggleSidebar",
    labelKey: "shell.sidebar.collapse",
    collapsedLabelKey: "shell.sidebar.expand",
    keepWhenUnregistered: true,
  },
  {
    kind: "command",
    id: "toggleLog",
    actionId: "toggleLog",
    labelKey: "view.activity_log",
    defaultLabel: "Activity log",
    checkedFrom: "command",
    keepWhenUnregistered: true,
  },
  {
    kind: "command",
    id: "resetLayout",
    labelKey: "actions.reset_layout",
    keepWhenUnregistered: true,
  },
];

export type HelpCommandId = "openGuide" | "showTour" | "checkForUpdates" | "reportIssue" | "openAbout";

export type HelpMenuSpecEntry =
  | { kind: "separator" }
  | { kind: "command"; id: HelpCommandId; labelKey: string };

/// Canonical Help menu structure shared by `HelpMenu` (Windows/Linux) and the
/// macOS native Help menu (`nativeMenu.ts`).
export const HELP_MENU_ENTRIES: readonly HelpMenuSpecEntry[] = [
  { kind: "command", id: "openGuide", labelKey: "guide.open" },
  { kind: "command", id: "showTour", labelKey: "onboarding.show" },
  { kind: "separator" },
  { kind: "command", id: "checkForUpdates", labelKey: "help.check_updates" },
  { kind: "command", id: "reportIssue", labelKey: "help.report_issue" },
  { kind: "separator" },
  { kind: "command", id: "openAbout", labelKey: "help.about" },
];

/// Application-menu spec sections, each owning a disjoint set of commands
/// (ADR 0169, `menuSpec.composition.test.ts`). The sidebar menu
/// (`SidebarMenuButton`) and macOS native menu (`nativeMenu`) consume these
/// sections directly. `PROJECT_MENU` stays outside because it is a header
/// quick-access subset of `FILE_MENU`, not a peer application menu.
export const MENU_SPEC: readonly MenuSection[] = [
  FILE_MENU,
  EDIT_MENU,
  INSERT_MENU,
];
