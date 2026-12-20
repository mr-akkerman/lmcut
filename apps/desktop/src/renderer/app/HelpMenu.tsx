import { useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import {
  commandAvailable,
  commandRegistryVersion,
  getCommand,
  subscribeCommandRegistry,
} from "../commands/registry";
import { Menu, MenuItem, MenuSeparator } from "../menu/Menu";
import { HELP_MENU_ENTRIES, type HelpCommandId } from "../menu/menuSpec";
import { useShellMode } from "../shell/shellStore";
import { openGuide, openTour } from "../help/helpStore";
import { AboutDialog } from "./AboutDialog";
import { DiagnosticReport } from "./DiagnosticReport";
import { UpdateDialog } from "./UpdateDialog";

/// Local dialog fallback for callers that mount `HelpMenu` or
/// `SidebarMenuButton` outside `App` (which otherwise hosts the dialogs
/// through the command registry).
export function useHelpFallbackDialogs() {
  const [aboutOpen, setAboutOpen] = useState(false);
  const [updatesOpen, setUpdatesOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);

  const openLocal = (id: HelpCommandId) => {
    if (id === "openGuide") openGuide();
    else if (id === "showTour") openTour();
    else if (id === "checkForUpdates") setUpdatesOpen(true);
    else if (id === "reportIssue") setReportOpen(true);
    else setAboutOpen(true);
  };

  const dialogs = (
    <>
      {aboutOpen && <AboutDialog onClose={() => setAboutOpen(false)} />}
      {updatesOpen && <UpdateDialog onClose={() => setUpdatesOpen(false)} />}
      {reportOpen && <DiagnosticReport onClose={() => setReportOpen(false)} />}
    </>
  );

  return { openLocal, dialogs };
}

/// Help menu entries — rendered from `HELP_MENU_ENTRIES` (shared with the
/// macOS native menu in `menu/nativeMenu.ts` and the Windows/Linux sidebar
/// menu in `shell/SidebarMenuButton.tsx`). Dispatches through the command
/// registry when App hosts the dialogs, falling back to `onFallbackOpen` when
/// rendered standalone.
export function HelpMenuItems({
  onFallbackOpen,
}: {
  onFallbackOpen?: ((id: HelpCommandId) => void) | undefined;
}) {
  const { t } = useTranslation();
  useSyncExternalStore(subscribeCommandRegistry, commandRegistryVersion);
  const screening = useShellMode() === "screening";

  return (
    <>
      {HELP_MENU_ENTRIES.map((entry, index) => {
        if (entry.kind === "separator") {
          return <MenuSeparator key={`sep-${index}`} />;
        }
        const cmd = getCommand(entry.id);
        const disabled = cmd !== undefined && !commandAvailable(cmd, screening);
        return (
          <MenuItem
            key={entry.id}
            label={t(entry.labelKey)}
            {...(cmd?.actionId ? { actionId: cmd.actionId } : {})}
            disabled={disabled}
            onSelect={() => {
              const live = getCommand(entry.id);
              if (live) {
                if (commandAvailable(live, screening)) void live.run();
              } else {
                onFallbackOpen?.(entry.id);
              }
            }}
          />
        );
      })}
    </>
  );
}

/// Standalone Help dropdown menu.
export function HelpMenu() {
  const { t } = useTranslation();
  const { openLocal, dialogs } = useHelpFallbackDialogs();

  return (
    <>
      <Menu label={t("menu.help")}>
        <HelpMenuItems onFallbackOpen={openLocal} />
      </Menu>
      {dialogs}
    </>
  );
}
