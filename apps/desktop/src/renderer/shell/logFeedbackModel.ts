// Pure selection rules for non-modal user-facing log feedback notices
// (`shell/LogFeedbackNotice.tsx`, ADR 0170): replaces the retired StatusBar's
// message ticker without re-introducing raw shortcut/import-timing noise.
//
// Surfaces:
//   - project-open warnings and relink reports seeded from `logList()`
//     (missing media, schema upgrade, grid repair, malformed briefs, healed relinks);
//   - live `warn` refusals and warnings (`paste_keyframes_no_target`,
//     `center_layer_unstaged`, `scale_layer_unavailable`, reconcile drops, etc.);
//   - live user-facing `info` command feedback (`paste_keyframes_skipped`,
//     pause/voiceover/shot results, etc.);
//   - live/seeded `error` entries while the sidebar is collapsed to its icon
//     rail (where `SidebarErrorsRow` shows only a dot with no text).
import type { LogEntry } from "../ipc";

export type LogFeedbackLevel = "error" | "warn" | "info";

export interface LogFeedbackSelection {
  entry: LogEntry;
  level: LogFeedbackLevel;
  sticky: boolean;
  extraCount: number;
}

export interface LogFeedbackContext {
  sidebarCollapsed: boolean;
  fromSeed: boolean;
}

const SEVERITY_RANK: Record<LogFeedbackLevel, number> = {
  info: 1,
  warn: 2,
  error: 3,
};

const CHECKPOINT_DETAIL_KINDS = new Set([
  "Checkpoint",
  "CheckpointDeleted",
  "CheckpointRestore",
]);

function detailsRecord(entry: LogEntry): Record<string, unknown> | null {
  if (
    typeof entry.details === "object" &&
    entry.details !== null &&
    !Array.isArray(entry.details)
  ) {
    return entry.details as Record<string, unknown>;
  }
  return null;
}

function isComputeNoticeCovered(
  entry: LogEntry,
  details: Record<string, unknown> | null,
): boolean {
  if (!details || typeof details.job_id !== "string") return false;
  return (
    details.context === "transcribe_clip" ||
    details.context === "describe_clip" ||
    entry.i18n_key === "log.describe_done" ||
    entry.i18n_key === "log.auto_caption_done"
  );
}

/** True when `entry` carries user-facing feedback that has no dedicated
 *  visible text surface in the current sidebar state. */
export function isUserFacingLogFeedback(
  entry: LogEntry,
  ctx: LogFeedbackContext,
): boolean {
  if (entry.level === "trace" || entry.level === "debug") return false;

  const details = detailsRecord(entry);
  if (details?.surfaced === true) return false;
  if (entry.category.kind === "Shortcut") return false;
  if (entry.category.kind === "Export") return false;
  if (entry.category.kind === "System" && typeof details?.notice_code === "string") {
    return false;
  }
  if (
    entry.op_state?.state === "Started" ||
    entry.op_state?.state === "Progress"
  ) {
    return false;
  }
  if (entry.i18n_key === "log.cleared") return false;
  if (typeof details?.kind === "string" && CHECKPOINT_DETAIL_KINDS.has(details.kind)) {
    return false;
  }
  if (isComputeNoticeCovered(entry, details)) return false;
  // Decoder diagnostics (which engine and lane a clip opened on) describe the
  // machine, not a command: a host with no hardware decoder logs one per clip,
  // and a corner card for each would sit over the timeline. They stay in the
  // activity log.
  if (
    entry.category.kind === "Other" &&
    entry.category.name.startsWith("decode-")
  ) {
    return false;
  }

  if (ctx.fromSeed) {
    if (entry.level === "warn") {
      return (
        entry.category.kind === "Project" || entry.category.kind === "Import"
      );
    }
    if (entry.level === "info") {
      return entry.category.kind === "Project" && details?.kind === "Relink";
    }
    // Errors are visible in the expanded sidebar's `SidebarErrorsRow`; only
    // promote them to a corner notice when the collapsed rail hides the text.
    return ctx.sidebarCollapsed;
  }

  if (entry.level === "error") {
    return ctx.sidebarCollapsed;
  }
  if (entry.level === "warn") {
    return true;
  }
  // `info`: user-initiated project command feedback/partial-skip messages and
  // load-time relink summaries; omits background import timing and MCP noise.
  if (entry.category.kind === "Project" && entry.source.kind === "User") {
    return true;
  }
  return (
    entry.category.kind === "Project" &&
    entry.source.kind === "System" &&
    details?.kind === "Relink"
  );
}

/** Pick the single highest-severity newest feedback entry from a batch
 *  (ordered newest-first, matching `useLogStore.entries`), or `null`. */
export function pickLogFeedback(
  entriesNewestFirst: readonly LogEntry[],
  ctx: LogFeedbackContext,
): LogFeedbackSelection | null {
  const matches = entriesNewestFirst.filter((entry) =>
    isUserFacingLogFeedback(entry, ctx),
  );
  if (matches.length === 0) return null;

  let lead = matches[0]!;
  let leadLevel = lead.level as LogFeedbackLevel;
  for (let i = 1; i < matches.length; i += 1) {
    const candidate = matches[i]!;
    const candidateLevel = candidate.level as LogFeedbackLevel;
    if (SEVERITY_RANK[candidateLevel] > SEVERITY_RANK[leadLevel]) {
      lead = candidate;
      leadLevel = candidateLevel;
    }
  }

  return {
    entry: lead,
    level: leadLevel,
    // Project-open warnings/errors stay visible until dismissed or the Activity
    // Log is opened so users do not miss missing-media or migration notices.
    sticky: ctx.fromSeed && leadLevel !== "info",
    extraCount: matches.length - 1,
  };
}
