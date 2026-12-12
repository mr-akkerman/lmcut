// Pure view-models for the floating sidebar footer's status rows (ADR 0170):
// logged errors, system capability notices, and app updates (including macOS
// Squirrel.Mac staged self-updates). Each builder returns `null` when nothing
// needs attention so an idle sidebar footer stays empty.
import type { TFunction } from "i18next";
import type {
  SidebarRowDotTone,
  SidebarRowIconTone,
  SidebarRowSubtitleTone,
} from "@/components/SidebarRow";
import type { AppNotice } from "../../shared/ipc";
import type { UpdateStatus } from "../../shared/updates";
import type { LogEntry } from "../ipc";
import { renderLogMessage } from "../logs/renderMessage";

export interface SidebarErrorsInput {
  errorCount: number;
  latestError: LogEntry | null;
}

export interface SidebarErrorsView {
  count: number;
  label: string;
  subtitle: string | undefined;
  title: string;
}

/** Build the sidebar errors row view, or `null` when no errors are logged. */
export function buildSidebarErrorsView(
  t: TFunction,
  input: SidebarErrorsInput,
): SidebarErrorsView | null {
  const count = Math.max(0, Math.floor(input.errorCount));
  if (count === 0) return null;

  const label = t("shell.sidebar.errors.count", { count });
  const latestMessage = input.latestError
    ? renderLogMessage(input.latestError, t).trim()
    : "";
  const subtitle = latestMessage || undefined;
  const tooltipLines = [label];
  if (latestMessage) tooltipLines.push(latestMessage);
  tooltipLines.push(t("shell.sidebar.errors.hint"));

  return {
    count,
    label,
    subtitle,
    title: tooltipLines.join("\n"),
  };
}

export function highestNoticeLevel(
  notices: readonly AppNotice[],
): AppNotice["level"] {
  if (notices.some((notice) => notice.level === "error")) return "error";
  if (notices.some((notice) => notice.level === "warn")) return "warn";
  return "info";
}

export interface SidebarSystemStatusView {
  count: number;
  level: AppNotice["level"];
  label: string;
  subtitle: string;
  iconTone: SidebarRowIconTone;
  dotTone: SidebarRowDotTone;
  title: string;
}

/** Build the sidebar System capability-notices row view, or `null` when clean. */
export function buildSidebarSystemStatusView(
  t: TFunction,
  notices: readonly AppNotice[],
): SidebarSystemStatusView | null {
  if (notices.length === 0) return null;

  const level = highestNoticeLevel(notices);
  const lead = notices.find((notice) => notice.level === level) ?? notices[0]!;
  const titleOf = (notice: AppNotice) =>
    t(`app_notice.${notice.code}.title`, { defaultValue: notice.code });

  const label = t("system_status.trigger", { count: notices.length });
  const subtitle = titleOf(lead);
  const iconTone: SidebarRowIconTone =
    level === "error" ? "error" : level === "warn" ? "warning" : "default";
  const dotTone: SidebarRowDotTone =
    level === "error" ? "error" : level === "warn" ? "warning" : "accent";
  const tooltipLines = [
    t("system_status.trigger_hint", { count: notices.length }),
    ...notices.map(titleOf),
  ];

  return {
    count: notices.length,
    level,
    label,
    subtitle,
    iconTone,
    dotTone,
    title: tooltipLines.join("\n"),
  };
}

export interface SidebarUpdateView {
  available: boolean;
  phase: UpdateStatus["phase"];
  staged: boolean;
  label: string;
  subtitle: string | undefined;
  title: string;
  iconTone: SidebarRowIconTone;
  subtitleTone: SidebarRowSubtitleTone;
  dotTone: SidebarRowDotTone | undefined;
  dotPulse: boolean;
  dotLabel: string | undefined;
  muted: boolean;
}

function updatePhaseSubtitle(
  update: UpdateStatus,
  t: TFunction,
): string | undefined {
  if (update.phase === "restarting") return t("updates.restarting");
  if (!update.version) return undefined;
  switch (update.phase) {
    case "downloading":
      return t("updates.downloading", {
        version: update.version,
        percent: update.percent ?? 0,
      });
    case "ready":
      return t(
        update.staged ? "updates.indicator_staged" : "updates.indicator_ready",
        { version: update.version },
      );
    case "error":
      return t("updates.indicator_error", { version: update.version });
    default:
      return t("updates.indicator_available", { version: update.version });
  }
}

/** Build the sidebar update row view (Startup and editor), or `null` when hidden. */
export function buildSidebarUpdateView(
  t: TFunction,
  update: UpdateStatus | null,
  showWhenIdle: boolean,
): SidebarUpdateView | null {
  if (!update) {
    if (!showWhenIdle) return null;
    const label = t("help.check_updates");
    return {
      available: false,
      phase: "idle",
      staged: false,
      label,
      subtitle: undefined,
      title: label,
      iconTone: "default",
      subtitleTone: "muted",
      dotTone: undefined,
      dotPulse: false,
      dotLabel: undefined,
      muted: true,
    };
  }

  const staged = Boolean(update.staged);
  const subtitle = updatePhaseSubtitle(update, t);
  const title =
    update.phase === "available"
      ? t("updates.available")
      : (subtitle ?? t("updates.available"));
  const isError = update.phase === "error";

  return {
    available: true,
    phase: update.phase,
    staged,
    label: t("updates.button"),
    subtitle,
    title,
    iconTone: isError ? "error" : "accent",
    subtitleTone: isError ? "error" : "muted",
    dotTone: isError ? "error" : "accent",
    dotPulse: update.phase === "downloading" || update.phase === "restarting",
    // Subtitle is already wired into aria-describedby by SidebarRow; only
    // supply dotLabel when there is no subtitle to avoid duplicate speech.
    dotLabel: subtitle ? undefined : title,
    muted: false,
  };
}
