// Bottom status rows in the editor's floating sidebar (ADR 0170): link
// override indicator, logged errors (opening the Log Console), system
// capability notices (toggling SystemStatusPanel), plus the visually hidden
// error live-region announcer mounted outside the sidebar footer so
// `.shell-sidebar-footer:empty` stays accurate when idle.
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangleIcon,
  InfoIcon,
  OctagonAlertIcon,
  Unlink as UnlinkIcon,
} from "lucide-react";

import { AppIcon } from "@/components/AppIcon";
import { SidebarRow } from "@/components/SidebarRow";
import type { AppNotice } from "../../shared/ipc";
import { getCommand } from "../commands/registry";
import { useReturnFocusOnUnmount } from "../focus/useReturnFocusOnUnmount";
import { renderLogMessage } from "../logs/renderMessage";
import { useLogStore } from "../logs/store";
import { toggleLinkOverride, useLinkOverride } from "../state/linkOverrideStore";
import {
  buildSidebarErrorsView,
  buildSidebarSystemStatusView,
  type SidebarErrorsView,
  type SidebarSystemStatusView,
} from "./sidebarStatusModel";

export interface SidebarLinkOverrideRowProps {
  /** Icon-rail mode: collapses to centered icon with corner status dot and tooltip. */
  collapsed?: boolean | undefined;
}

/** Compact indicator in the sidebar footer while Link override is active
 *  (ADR 0170). Hidden when off so an idle sidebar footer stays empty; clicking
 *  turns link override back off. */
export function SidebarLinkOverrideRow({
  collapsed = false,
}: SidebarLinkOverrideRowProps = {}) {
  const linkOverride = useLinkOverride();
  if (!linkOverride) return null;
  return <SidebarLinkOverrideButton collapsed={collapsed} />;
}

function SidebarLinkOverrideButton({ collapsed }: { collapsed: boolean }) {
  const { t } = useTranslation();
  const ref = useReturnFocusOnUnmount<HTMLButtonElement>();

  return (
    <SidebarRow
      ref={ref}
      as="button"
      className="shell-sidebar-link-override"
      icon={<AppIcon icon={UnlinkIcon} size="heading" aria-hidden />}
      iconTone="warning"
      label={t("status_bar.links_off")}
      dot="warning"
      collapsed={collapsed}
      title={t("status_bar.links_off_hint")}
      data-testid="link-override-chip"
      onClick={toggleLinkOverride}
    />
  );
}

export interface SidebarErrorsRowProps {
  /** Icon-rail mode: collapses to centered icon with corner status dot and tooltip. */
  collapsed?: boolean | undefined;
  /** Opens or toggles the Log Console. Falls back to the `toggleLog` command. */
  onOpenLogs?: (() => void) | undefined;
}

export function SidebarErrorsRow({
  collapsed = false,
  onOpenLogs,
}: SidebarErrorsRowProps = {}) {
  const { t } = useTranslation();
  const errorCount = useLogStore((s) => s.errorCount);
  const latest = useLogStore((s) => s.latest);
  const entries = useLogStore((s) => s.entries);

  const latestError = useMemo(() => {
    if (errorCount <= 0) return null;
    if (latest?.level === "error") return latest;
    return entries.find((entry) => entry.level === "error") ?? null;
  }, [errorCount, latest, entries]);

  const view = useMemo(
    () => buildSidebarErrorsView(t, { errorCount, latestError }),
    [t, errorCount, latestError],
  );

  if (view === null) return null;

  return (
    <SidebarErrorsButton
      view={view}
      collapsed={collapsed}
      onOpenLogs={onOpenLogs}
    />
  );
}

function SidebarErrorsButton({
  view,
  collapsed,
  onOpenLogs,
}: {
  view: SidebarErrorsView;
  collapsed: boolean;
  onOpenLogs?: (() => void) | undefined;
}) {
  const ref = useReturnFocusOnUnmount<HTMLButtonElement>();

  const handleClick = () => {
    if (onOpenLogs) onOpenLogs();
    else if (!useLogStore.getState().consoleOpen) void getCommand("toggleLog")?.run();
    else useLogStore.getState().setConsoleOpen(true);
  };

  return (
    <SidebarRow
      ref={ref}
      as="button"
      className="shell-sidebar-errors"
      icon={<AppIcon icon={OctagonAlertIcon} size="heading" aria-hidden />}
      iconTone="error"
      label={view.label}
      subtitle={view.subtitle}
      dot="error"
      collapsed={collapsed}
      title={view.title}
      data-testid="shell-sidebar-errors"
      dataAttributes={{
        "data-count": String(view.count),
      }}
      onClick={handleClick}
    />
  );
}

export interface SidebarSystemStatusRowProps {
  notices: readonly AppNotice[];
  /** Whether `SystemStatusPanel` is currently open. */
  open?: boolean | undefined;
  /** Icon-rail mode. */
  collapsed?: boolean | undefined;
  /** Toggles `SystemStatusPanel`. */
  onToggle?: (() => void) | undefined;
}

export function SidebarSystemStatusRow({
  notices,
  open = false,
  collapsed = false,
  onToggle,
}: SidebarSystemStatusRowProps) {
  const { t } = useTranslation();

  const view = useMemo(
    () => (onToggle ? buildSidebarSystemStatusView(t, notices) : null),
    [t, notices, onToggle],
  );

  if (view === null || !onToggle) return null;

  return (
    <SidebarSystemStatusButton
      view={view}
      open={open}
      collapsed={collapsed}
      onToggle={onToggle}
    />
  );
}

function SystemRowIcon({ level }: { level: AppNotice["level"] }) {
  if (level === "error") {
    return <AppIcon icon={OctagonAlertIcon} size="heading" aria-hidden />;
  }
  if (level === "warn") {
    return <AppIcon icon={AlertTriangleIcon} size="heading" aria-hidden />;
  }
  return <AppIcon icon={InfoIcon} size="heading" aria-hidden />;
}

function SidebarSystemStatusButton({
  view,
  open,
  collapsed,
  onToggle,
}: {
  view: SidebarSystemStatusView;
  open: boolean;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const ref = useReturnFocusOnUnmount<HTMLButtonElement>();

  return (
    <SidebarRow
      ref={ref}
      as="button"
      className="shell-sidebar-system-status"
      icon={<SystemRowIcon level={view.level} />}
      iconTone={view.iconTone}
      label={view.label}
      subtitle={view.subtitle}
      dot={view.dotTone}
      active={open}
      aria-expanded={open}
      collapsed={collapsed}
      title={view.title}
      data-testid="shell-sidebar-system-status"
      dataAttributes={{
        "data-level": view.level,
        "data-count": String(view.count),
      }}
      onClick={onToggle}
    />
  );
}

/** Visually hidden polite live region announcing newly logged errors for
 *  screen readers (docs/status-log.md). Kept mounted outside the sidebar footer
 *  so it is always present before the first error arrives and never defeats
 *  `.shell-sidebar-footer:empty`. */
export function LogErrorAnnouncer() {
  const { t } = useTranslation();
  const latest = useLogStore((s) => s.latest);
  const [announce, setAnnounce] = useState("");

  useEffect(() => {
    if (latest && latest.level === "error") {
      setAnnounce(
        `${t("status_bar.announce_error_prefix")}: ${renderLogMessage(latest, t)}`,
      );
    }
  }, [latest, t]);

  return (
    <div
      className="sr-only"
      aria-live="polite"
      aria-atomic="true"
      role="status"
      data-testid="log-error-announcer"
    >
      {announce}
    </div>
  );
}
