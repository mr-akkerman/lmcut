// Non-modal corner feedback notice for user-facing log warnings, info command
// refusals, project-open notices (missing media, schema upgrade, grid repair,
// malformed briefs), and command errors while the sidebar is collapsed to its
// icon rail (ADR 0170). Never steals focus and dismisses automatically when the
// Activity Log opens.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CircleAlert, Info, X } from "lucide-react";

import { AppIcon } from "@/components/AppIcon";
import { Button } from "@/components/ui/button";
import type { LogEntry } from "../ipc";
import { renderLogMessage } from "../logs/renderMessage";
import { useLogStore } from "../logs/store";
import {
  pickLogFeedback,
  type LogFeedbackLevel,
  type LogFeedbackSelection,
} from "./logFeedbackModel";

/** Auto-dismiss delay for non-sticky live command feedback notices. */
export const FEEDBACK_NOTICE_MS = 6_000;

export interface LogFeedbackNoticeProps {
  sidebarCollapsed: boolean;
  onOpenLogs: () => void;
}

const TITLE_KEY_BY_LEVEL: Record<LogFeedbackLevel, string> = {
  error: "shell.feedback.title_error",
  warn: "shell.feedback.title_warn",
  info: "shell.feedback.title_info",
};

export function LogFeedbackNotice({
  sidebarCollapsed,
  onOpenLogs,
}: LogFeedbackNoticeProps) {
  const { t } = useTranslation();
  const entries = useLogStore((s) => s.entries);
  const ready = useLogStore((s) => s.ready);
  const consoleOpen = useLogStore((s) => s.consoleOpen);

  const [notice, setNotice] = useState<LogFeedbackSelection | null>(null);
  const prevReadyRef = useRef(false);
  const lastSeenIdRef = useRef<string | null>(null);
  const collapsedRef = useRef(sidebarCollapsed);
  collapsedRef.current = sidebarCollapsed;

  useEffect(() => {
    if (consoleOpen) {
      setNotice(null);
    }
  }, [consoleOpen]);

  useEffect(() => {
    if (!ready && entries.length === 0) {
      prevReadyRef.current = false;
      lastSeenIdRef.current = null;
      setNotice(null);
      return;
    }

    if (entries.length === 0) {
      lastSeenIdRef.current = null;
      return;
    }

    if (ready && !prevReadyRef.current) {
      prevReadyRef.current = true;
      lastSeenIdRef.current = entries[0]?.id ?? null;
      if (consoleOpen) return;
      const seeded = pickLogFeedback(entries, {
        sidebarCollapsed: collapsedRef.current,
        fromSeed: true,
      });
      if (seeded) setNotice(seeded);
      return;
    }

    const prevId = lastSeenIdRef.current;
    const newestId = entries[0]?.id ?? null;
    if (newestId === prevId) return;

    const incoming: LogEntry[] = [];
    for (const entry of entries) {
      if (entry.id === prevId) break;
      incoming.push(entry);
    }
    lastSeenIdRef.current = newestId;

    if (consoleOpen || incoming.length === 0) return;
    const picked = pickLogFeedback(incoming, {
      sidebarCollapsed: collapsedRef.current,
      fromSeed: false,
    });
    if (picked) setNotice(picked);
  }, [entries, ready, consoleOpen]);

  const noticeId = notice?.entry.id ?? null;
  const sticky = notice?.sticky ?? false;

  useEffect(() => {
    if (noticeId === null || sticky) return;
    const timer = setTimeout(() => {
      setNotice((curr) => (curr?.entry.id === noticeId ? null : curr));
    }, FEEDBACK_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [noticeId, sticky]);

  if (notice === null) return null;

  const icon =
    notice.level === "error"
      ? CircleAlert
      : notice.level === "warn"
        ? AlertTriangle
        : Info;
  const message = renderLogMessage(notice.entry, t);

  return (
    <aside
      className={`compute-notice outcome-${notice.level}`}
      data-testid="log-feedback-notice"
      data-level={notice.level}
      key={notice.entry.id}
    >
      <AppIcon
        icon={icon}
        size="body"
        className="compute-notice-icon"
        aria-hidden
      />
      <div
        role={notice.level === "error" ? "alert" : "status"}
        className="compute-notice-copy"
      >
        <strong>{t(TITLE_KEY_BY_LEVEL[notice.level])}</strong>
        <p>{message}</p>
        {notice.extraCount > 0 && (
          <p className="compute-notice-extra">
            {t("shell.feedback.more", { count: notice.extraCount })}
          </p>
        )}
        <Button
          variant="secondary"
          size="sm"
          className="compute-notice-action"
          onClick={() => {
            setNotice(null);
            onOpenLogs();
          }}
        >
          {t("shell.feedback.open_log")}
        </Button>
      </div>
      <button
        type="button"
        className="compute-notice-dismiss"
        aria-label={t("shell.sidebar.notice_dismiss")}
        title={t("shell.sidebar.notice_dismiss")}
        onClick={() => setNotice(null)}
      >
        <AppIcon icon={X} size="label" aria-hidden />
      </button>
    </aside>
  );
}
