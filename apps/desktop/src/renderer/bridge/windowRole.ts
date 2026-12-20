// Which window this renderer is. The Settings window (ADR 0178) mounts no
// project mirror: its project edits are published to the editor, which owns
// the view, and what it changes the editor must hear about.

import { SETTINGS_WINDOW_QUERY } from "../../shared/settingsWindow";

export function inSettingsWindow(): boolean {
  return typeof location !== "undefined" && new URLSearchParams(location.search).has(SETTINGS_WINDOW_QUERY);
}
