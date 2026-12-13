import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import {
  commandAvailable,
  commandRegistryVersion,
  getCommand,
  subscribeCommandRegistry,
} from "../commands/registry";
import { useAgentActivity } from "../agent/activityStore";
import { useLogStore } from "../logs/store";
import { useShellMode, useSidebarCollapsed } from "../shell/shellStore";
import { Menu, MenuHeading, MenuItem, MenuSeparator } from "../menu/Menu";
import {
  VIEW_MENU_ENTRIES,
  type ViewCheckedSource,
  type ViewMenuSpecEntry,
} from "../menu/menuSpec";
import {
  useDisplayMode,
  useFollowPlayheadEnabled,
  useMarkersVisible,
  useSafeAreaGuidesVisible,
} from "../settings/appSettingsStore";

/// View menu entries — rendered from `VIEW_MENU_ENTRIES` (shared with the
/// macOS native menu in `menu/nativeMenu.ts` and the Windows/Linux sidebar
/// menu in `shell/SidebarMenuButton.tsx`). Every checkmark reads the store
/// behind the value, so it stays in sync however the value changed. Panels
/// have no rows here: Editing's layout is fixed, and the sidebar's Library
/// section names every rarer panel (ADR 0169, ADR 0170).
///
/// Items with a command form dispatch through `getCommand(...).run()`: the
/// registry funnel logs one `Shortcut` row per dispatch, same as the chord
/// (commands/registry.ts).
export function ViewMenuItems({
  entries = VIEW_MENU_ENTRIES,
}: {
  entries?: readonly ViewMenuSpecEntry[] | undefined;
} = {}) {
  const { t } = useTranslation();
  const mode = useDisplayMode();
  const followPlayhead = useFollowPlayheadEnabled();
  const markersVisible = useMarkersVisible();
  const safeAreaGuides = useSafeAreaGuidesVisible();
  const reviewOverlay = useAgentActivity((s) => s.reviewOverlay);
  const sidebarCollapsed = useSidebarCollapsed();
  // Subscribe to the console toggle so open View menus refresh their checkmark
  // without reacting to high-frequency log entries.
  useLogStore((s) => s.consoleOpen);

  const settingChecked: Record<Exclude<ViewCheckedSource, "command">, boolean> = {
    abRoll: mode === "AbRoll",
    allTracks: mode === "AllTracks",
    followPlayhead,
    markersVisible,
    safeAreaGuides,
    reviewOverlay,
  };

  return (
    <>
      {entries.map((entry, index) => {
        if (entry.kind === "separator") {
          return <MenuSeparator key={`sep-${index}`} />;
        }
        if (entry.kind === "heading") {
          return (
            <MenuHeading
              key={entry.labelKey}
              label={
                entry.defaultLabel
                  ? t(entry.labelKey, { defaultValue: entry.defaultLabel })
                  : t(entry.labelKey)
              }
            />
          );
        }
        return (
          <ViewSpecItem
            key={entry.id}
            entry={entry}
            sidebarCollapsed={sidebarCollapsed}
            settingChecked={settingChecked}
          />
        );
      })}
    </>
  );
}

export function ViewMenu() {
  const { t } = useTranslation();
  return (
    <Menu label={t("menu.view", { defaultValue: "View" })}>
      <ViewMenuItems />
    </Menu>
  );
}

/// Renders a single `VIEW_MENU_ENTRIES` command row, honouring
/// `entry.keepWhenUnregistered` identically to `nativeMenu.ts`: omitted while
/// unregistered unless `keepWhenUnregistered` is set (kept greyed/disabled as
/// a no-op), and reading `checked` from either the command or the backing
/// setting store.
function ViewSpecItem({
  entry,
  sidebarCollapsed,
  settingChecked,
}: {
  entry: Extract<ViewMenuSpecEntry, { kind: "command" }>;
  sidebarCollapsed: boolean;
  settingChecked: Record<Exclude<ViewCheckedSource, "command">, boolean>;
}) {
  const { t } = useTranslation();
  useSyncExternalStore(subscribeCommandRegistry, commandRegistryVersion);
  const screening = useShellMode() === "screening";
  const command = getCommand(entry.id);
  if (!command && !entry.keepWhenUnregistered) return null;

  const labelKey =
    sidebarCollapsed && entry.collapsedLabelKey
      ? entry.collapsedLabelKey
      : entry.labelKey;
  const label = entry.defaultLabel
    ? t(labelKey, { defaultValue: entry.defaultLabel })
    : t(labelKey);

  const checked =
    entry.checkedFrom === "command"
      ? (command?.checked?.() ?? false)
      : entry.checkedFrom !== undefined
        ? settingChecked[entry.checkedFrom]
        : undefined;
  const available =
    command !== undefined && commandAvailable(command, screening);

  return (
    <MenuItem
      label={label}
      {...(checked !== undefined ? { checked } : {})}
      disabled={!available}
      {...(entry.actionId ? { actionId: entry.actionId } : {})}
      onSelect={() => {
        if (available) void command.run();
      }}
    />
  );
}
