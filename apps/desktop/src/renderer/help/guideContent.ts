// The guide's scenarios (ADR 0179): each a title and a few steps, in the
// order a new user meets them. A step's text is an i18n key; its shortcut is
// an action id, so the chip shows the user's own binding and a renamed or
// removed action fails the type check rather than the user.

import type { ActionId } from "../shortcuts/defs";

export interface GuideStep {
  /** `guide.<scenario>.<key>` */
  key: string;
  /** Shown as the user's current chord for this action. */
  action?: ActionId;
}

export interface GuideScenario {
  id: string;
  steps: readonly GuideStep[];
}

export const GUIDE_SCENARIOS: readonly GuideScenario[] = [
  { id: "start", steps: [
    { key: "new" }, { key: "import", action: "importMedia" }, { key: "place" }, { key: "save", action: "save" },
  ] },
  { id: "edit", steps: [
    { key: "mode", action: "goToEditing" }, { key: "play", action: "togglePlay" }, { key: "split", action: "splitAtPlayhead" }, { key: "blade", action: "toggleBladeMode" },
    { key: "ripple", action: "rippleDeleteSelected" }, { key: "inspector" }, { key: "undo", action: "undo" },
  ] },
  { id: "agent", steps: [
    { key: "connect" }, { key: "ask" }, { key: "link" }, { key: "lock" },
  ] },
  { id: "direct", steps: [
    { key: "mode", action: "goToScreening" }, { key: "brief", action: "newBrief" }, { key: "write" }, { key: "decide" },
  ] },
  { id: "review", steps: [
    { key: "activity" }, { key: "changes" }, { key: "approve" }, { key: "tacks" },
  ] },
  { id: "captions", steps: [
    { key: "engine" }, { key: "transcribe" }, { key: "pauses" }, { key: "style" },
  ] },
  { id: "filters", steps: [
    { key: "apply" }, { key: "tune" }, { key: "adjustment" }, { key: "agent" }, { key: "save" },
  ] },
  { id: "motifs", steps: [
    { key: "insert" }, { key: "edit" }, { key: "agent" },
  ] },
  { id: "export", steps: [
    { key: "open", action: "export" }, { key: "background" }, { key: "presets" },
  ] },
  { id: "find", steps: [
    { key: "search", action: "openSearchPalette" }, { key: "keys", action: "openSettings" }, { key: "help", action: "openGuide" },
  ] },
];

/** Bumped when the tour says something new enough to show it once more. */
export const ONBOARDING_VERSION = 1;

/** The tour's steps, in order; `onboarding.step_<n>_title` / `_body`. */
export const TOUR_STEPS = 6;
