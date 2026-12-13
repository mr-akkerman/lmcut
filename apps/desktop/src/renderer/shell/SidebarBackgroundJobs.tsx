// Bottom background-jobs row in the editor's floating sidebar (ADR 0170):
// summarizes active media derivatives, clip-compute jobs (ADR 0121), and
// running agent operations, hides itself completely when idle, and opens
// Directing's Activity tab (when agent work is among them) or the Log Console.
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { AudioLinesIcon, HourglassIcon } from "lucide-react";

import { AppIcon } from "@/components/AppIcon";
import { SidebarRow } from "@/components/SidebarRow";
import type { AgentActivity } from "../../shared/agent-activity";
import { useAgentActivity } from "../agent/activityStore";
import { getCommand } from "../commands/registry";
import { useComputeJobsStore } from "../compute/computeJobsStore";
import { useReturnFocusOnUnmount } from "../focus/useReturnFocusOnUnmount";
import { useNowWhen } from "../hooks/useNow";
import { useLogStore } from "../logs/store";
import {
  useDerivativeJobsConsumer,
  usePendingDerivativesCount,
} from "../state/derivativeJobsStore";
import { useProjectStore } from "../state/projectStore";
import {
  buildSidebarBackgroundJobsView,
  type SidebarBackgroundJobsView,
} from "./sidebarBackgroundJobsModel";

const EMPTY_ACTIVITIES: readonly AgentActivity[] = [];

export interface SidebarBackgroundJobsProps {
  /** Icon-rail mode: collapses to centered icon with corner status dot and full
   *  breakdown tooltip. */
  collapsed?: boolean | undefined;
  /** Opens or toggles the Log Console when clicking human/derivative work. */
  onOpenLogs?: (() => void) | undefined;
  /** Opens Directing's Activity tab when clicking work that includes an agent. */
  onOpenAgentActivity?: (() => void) | undefined;
}

export function SidebarBackgroundJobs({
  collapsed = false,
  onOpenLogs,
  onOpenAgentActivity,
}: SidebarBackgroundJobsProps = {}) {
  const { t } = useTranslation();

  useDerivativeJobsConsumer();
  const pendingDerivatives = usePendingDerivativesCount();
  const computeJobsById = useComputeJobsStore((s) => s.jobs);
  const activities = useAgentActivity((s) => s.snapshot?.activities);
  const runningOpEntries = useLogStore((s) => s.runningOpEntries);
  const layers = useProjectStore((s) => s.layerById);

  const computeJobs = useMemo(
    () => Object.values(computeJobsById),
    [computeJobsById],
  );
  const runningAgentActivities = useMemo(
    () => (activities ?? EMPTY_ACTIVITIES).filter((a) => a.state === "running"),
    [activities],
  );
  const runningOps = useMemo(
    () => Object.values(runningOpEntries),
    [runningOpEntries],
  );

  // Only tick the shared 1 s clock while at least one compute job is running
  // (for wait duration and stall detection).
  const now = useNowWhen(computeJobs.length > 0);

  const view = useMemo(
    () =>
      buildSidebarBackgroundJobsView(t, {
        pendingDerivatives,
        computeJobs,
        agentActivities: runningAgentActivities,
        runningOps,
        layers,
        now,
      }),
    [t, pendingDerivatives, computeJobs, runningAgentActivities, runningOps, layers, now],
  );

  if (view === null) return null;

  return (
    <SidebarBackgroundJobsRow
      view={view}
      collapsed={collapsed}
      onOpenLogs={onOpenLogs}
      onOpenAgentActivity={onOpenAgentActivity}
    />
  );
}

function SidebarBackgroundJobsRow({
  view,
  collapsed,
  onOpenLogs,
  onOpenAgentActivity,
}: {
  view: SidebarBackgroundJobsView;
  collapsed: boolean;
  onOpenLogs?: (() => void) | undefined;
  onOpenAgentActivity?: (() => void) | undefined;
}) {
  const ref = useReturnFocusOnUnmount<HTMLButtonElement>();

  const handleClick = () => {
    if (view.destination === "agent") {
      useAgentActivity.setState({ tab: "activity" });
      if (onOpenAgentActivity) onOpenAgentActivity();
      else void getCommand("openAgentPanel")?.run();
      return;
    }
    if (onOpenLogs) onOpenLogs();
    else if (!useLogStore.getState().consoleOpen) void getCommand("toggleLog")?.run();
    else useLogStore.getState().setConsoleOpen(true);
  };

  return (
    <SidebarRow
      ref={ref}
      as="button"
      icon={
        <AppIcon
          icon={view.state === "waiting" ? HourglassIcon : AudioLinesIcon}
          size="heading"
          aria-hidden
        />
      }
      iconTone={view.iconTone}
      label={view.label}
      subtitle={view.subtitle}
      subtitleTone={view.subtitleTone}
      dot={view.dotTone}
      dotPulse={view.dotPulse}
      collapsed={collapsed}
      title={view.title}
      data-testid="shell-sidebar-background-jobs"
      dataAttributes={{
        "data-state": view.state,
        "data-count": String(view.totalCount),
        "data-destination": view.destination,
      }}
      onClick={handleClick}
    />
  );
}
