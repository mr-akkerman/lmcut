// Pure view-model for the editor sidebar's bottom background-jobs row
// (ADR 0170): combines active media derivatives, clip-compute jobs (ADR 0121),
// running agent operations (deduplicating agent activities that mirror an
// active compute job via `compute.job_id`), and active log operations (such as
// background model downloads) into one compact two-line summary.
import type { TFunction } from "i18next";
import type { AgentActivity } from "../../shared/agent-activity";
import type {
  SidebarRowDotTone,
  SidebarRowIconTone,
  SidebarRowSubtitleTone,
} from "@/components/SidebarRow";
import { toolLabel } from "../agent/activityRows";
import {
  computePhaseText,
  formatComputeDuration,
  formatComputeJobLine,
  isWaiting,
  stalledForMs,
} from "../compute/computeJobView";
import type { ComputeJob, LayerSummary, LogEntry } from "../ipc";
import { renderLogMessage } from "../logs/renderMessage";

export type SidebarBackgroundJobsState = "working" | "waiting" | "stalled";
export type SidebarBackgroundJobsDestination = "agent" | "logs";

export interface SidebarBackgroundJobsInput {
  pendingDerivatives: number;
  computeJobs: readonly ComputeJob[];
  agentActivities: readonly AgentActivity[];
  /** Active non-terminal `LogEntry` operations (e.g. model downloads, voiceover,
   *  shots, pauses). Operations owned by `ExportPanel`, `agentActivities`, or
   *  an active `computeJobs` entry are filtered out to prevent double-counting. */
  runningOps?: readonly LogEntry[] | undefined;
  layers: ReadonlyMap<string, LayerSummary>;
  now: number;
}

export interface SidebarBackgroundJobsView {
  totalCount: number;
  derivativesCount: number;
  computeCount: number;
  agentActivityCount: number;
  runningOpsCount: number;
  state: SidebarBackgroundJobsState;
  hasAgentWork: boolean;
  destination: SidebarBackgroundJobsDestination;
  label: string;
  subtitle: string;
  iconTone: SidebarRowIconTone;
  subtitleTone: SidebarRowSubtitleTone;
  dotTone: SidebarRowDotTone;
  dotPulse: boolean;
  title: string;
}

function isRunningOpCoveredElsewhere(
  entry: LogEntry,
  computeJobs: readonly ComputeJob[],
): boolean {
  if (entry.category.kind === "Export") return true;
  if (entry.category.kind === "Mcp") return true;
  if (
    (entry.i18n_key === "log.auto_caption_started" ||
      entry.i18n_key === "log.auto_caption_started_many") &&
    computeJobs.some((job) => job.tool === "transcribe_clip")
  ) {
    return true;
  }
  if (
    entry.i18n_key === "log.describe_started" &&
    computeJobs.some((job) => job.tool === "describe_clip")
  ) {
    return true;
  }
  return false;
}

function formatAgentActivityLine(t: TFunction, activity: AgentActivity): string {
  const client = activity.client || t("agent_pill.unnamed_client");
  const step = toolLabel(t, activity.tool);
  const base = t("shell.sidebar.background_jobs.agent_line", { client, step });
  return activity.caller_disconnected
    ? `${base} · ${t("compute.ui.caller_disconnected")}`
    : base;
}

/** Build the sidebar background-jobs row view, or `null` when nothing is active. */
export function buildSidebarBackgroundJobsView(
  t: TFunction,
  input: SidebarBackgroundJobsInput,
): SidebarBackgroundJobsView | null {
  const derivativesCount = Math.max(0, Math.floor(input.pendingDerivatives));
  const sortedCompute = [...input.computeJobs].sort((a, b) =>
    a.started_at.localeCompare(b.started_at),
  );
  const computeJobIds = new Set(sortedCompute.map((job) => job.job_id));

  // An agent clip-compute call appears in both `computeJobsStore` and
  // `agentActivity` with the same `job_id`; keep the compute job's richer phase
  // details and avoid double-counting it as a second task.
  const extraAgentActivities = input.agentActivities.filter(
    (activity) =>
      activity.state === "running" &&
      !(activity.compute && computeJobIds.has(activity.compute.job_id)),
  );

  const extraRunningOps = [...(input.runningOps ?? [])]
    .filter((entry) => !isRunningOpCoveredElsewhere(entry, sortedCompute))
    .sort((a, b) => a.ts.localeCompare(b.ts));

  const totalCount =
    derivativesCount +
    sortedCompute.length +
    extraAgentActivities.length +
    extraRunningOps.length;
  if (totalCount === 0) return null;

  const hasAgentWork =
    extraAgentActivities.length > 0 ||
    sortedCompute.some((job) => job.origin.kind === "agent");
  const destination: SidebarBackgroundJobsDestination = hasAgentWork
    ? "agent"
    : "logs";

  const allWaiting =
    derivativesCount === 0 &&
    extraAgentActivities.length === 0 &&
    extraRunningOps.length === 0 &&
    sortedCompute.length > 0 &&
    sortedCompute.every((job) => isWaiting(job.phase));

  let stalledJob: ComputeJob | null = null;
  let stalledMs = 0;
  for (const job of sortedCompute) {
    const ms = stalledForMs(job, input.now);
    if (ms !== null) {
      stalledJob = job;
      stalledMs = ms;
      break;
    }
  }

  const state: SidebarBackgroundJobsState = allWaiting
    ? "waiting"
    : stalledJob !== null
      ? "stalled"
      : "working";

  const label = t("shell.sidebar.background_jobs.count", { count: totalCount });

  let subtitle: string;
  let subtitleTone: SidebarRowSubtitleTone;
  if (stalledJob !== null) {
    subtitle = t("compute.ui.stalled", {
      duration: formatComputeDuration(t, stalledMs),
    });
    subtitleTone = "warning";
  } else if (sortedCompute.length > 0) {
    const lead =
      sortedCompute.find((job) => !isWaiting(job.phase)) ?? sortedCompute[0]!;
    subtitle = computePhaseText(t, lead.tool, lead.phase);
    subtitleTone = isWaiting(lead.phase)
      ? "warning"
      : lead.origin.kind === "agent"
        ? "agent"
        : "muted";
  } else if (extraAgentActivities.length > 0) {
    const newest = extraAgentActivities[extraAgentActivities.length - 1]!;
    subtitle =
      extraAgentActivities.length === 1
        ? t("shell.sidebar.background_jobs.agent_step", {
            step: toolLabel(t, newest.tool),
          })
        : t("status_bar.agent_running", { count: extraAgentActivities.length });
    subtitleTone = "agent";
  } else if (extraRunningOps.length > 0) {
    const newest = extraRunningOps[extraRunningOps.length - 1]!;
    subtitle = renderLogMessage(newest, t);
    subtitleTone = "muted";
  } else {
    subtitle = t("project.derivatives_pending", { count: derivativesCount });
    subtitleTone = "muted";
  }

  // Waiting is not working (ADR 0121): never pulse while every job is queued or
  // when a working compute job has gone stalled.
  const dotTone: SidebarRowDotTone =
    state === "waiting" || state === "stalled"
      ? "warning"
      : hasAgentWork
        ? "agent"
        : "accent";
  const dotPulse = state === "working";
  const iconTone: SidebarRowIconTone =
    state === "working" && hasAgentWork ? "agent" : "default";

  const tooltipLines: string[] = [];
  if (totalCount > 1) tooltipLines.push(label);
  for (const job of sortedCompute) {
    tooltipLines.push(
      formatComputeJobLine(t, job, input.layers.get(job.layer_id), input.now),
    );
  }
  for (const activity of extraAgentActivities) {
    tooltipLines.push(formatAgentActivityLine(t, activity));
  }
  for (const op of extraRunningOps) {
    tooltipLines.push(renderLogMessage(op, t));
  }
  if (derivativesCount > 0) {
    const budgetBlocked = sortedCompute.some(
      (job) => job.phase.kind === "queued" && job.phase.reason === "budget",
    );
    tooltipLines.push(
      t("project.derivatives_pending", { count: derivativesCount }),
    );
    if (budgetBlocked) {
      tooltipLines.push(t("compute.ui.derivatives_blocking"));
    }
  }
  tooltipLines.push(
    t(
      destination === "agent"
        ? "shell.sidebar.background_jobs.hint_agent"
        : "shell.sidebar.background_jobs.hint_logs",
    ),
  );

  return {
    totalCount,
    derivativesCount,
    computeCount: sortedCompute.length,
    agentActivityCount: extraAgentActivities.length,
    runningOpsCount: extraRunningOps.length,
    state,
    hasAgentWork,
    destination,
    label,
    subtitle,
    iconTone,
    subtitleTone,
    dotTone,
    dotPulse,
    title: tooltipLines.join("\n"),
  };
}
