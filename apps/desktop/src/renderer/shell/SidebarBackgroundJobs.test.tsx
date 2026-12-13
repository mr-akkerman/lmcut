// @vitest-environment jsdom
// Editor floating-sidebar background-jobs row (`shell/SidebarBackgroundJobs.tsx`,
// ADR 0170): hidden when idle, combines derivatives, clip-compute jobs, and
// running agent operations in the sidebar footer, routes clicks to Logs or
// Directing's Activity tab, handles waiting/working icons and collapsed rail
// mode, localizes in en-US/ru-RU, and returns focus to `.shell-sidebar` on
// unmount (ADR 0041).
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import type {
  AgentActivity,
  AgentActivitySnapshot,
} from "../../shared/agent-activity";
import { useAgentActivity } from "../agent/activityStore";
import { registerCommandProvider } from "../commands/registry";
import { receiveComputeJobs } from "../compute/computeJobsStore";
import i18n from "../i18n";
import {
  MEDIA_JOB_EVENTS,
  type ComputeJob,
  type ComputeOrigin,
  type ComputePhase,
  type MediaJobEvent,
} from "../ipc";
import { useLogStore } from "../logs/store";
import { resetDerivativeJobs } from "../state/derivativeJobsStore";
import { useProjectStore } from "../state/projectStore";
import { ShellFrame } from "./ShellFrame";
import {
  SidebarBackgroundJobs,
  type SidebarBackgroundJobsProps,
} from "./SidebarBackgroundJobs";

type EventHandler = (event: { payload: MediaJobEvent }) => void;

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, Set<EventHandler>>(),
}));

vi.mock("@/bridge/events", () => ({
  listen: vi.fn(async (name: string, handler: EventHandler) => {
    let set = mocks.handlers.get(name);
    if (!set) {
      set = new Set();
      mocks.handlers.set(name, set);
    }
    set.add(handler);
    return () => {
      mocks.handlers.get(name)?.delete(handler);
    };
  }),
}));

vi.mock("@/bridge/ipc", () => ({
  invoke: vi.fn().mockResolvedValue(undefined),
}));

const here = dirname(fileURLToPath(import.meta.url));
let computeRevision = 3_000_000;
let activityRevision = 1;
const cleanups: Array<() => void> = [];

function emitMediaJob(name: string, payload: MediaJobEvent): void {
  const set = mocks.handlers.get(name);
  if (!set) return;
  act(() => {
    for (const handler of [...set]) handler({ payload });
  });
}

function publishCompute(jobs: ComputeJob[]): void {
  act(() => {
    receiveComputeJobs({ revision: ++computeRevision, jobs });
  });
}

function makeComputeJob(
  id: string,
  phase: ComputePhase,
  origin: ComputeOrigin = { kind: "user" },
): ComputeJob {
  return {
    job_id: id,
    tool: "transcribe_clip",
    layer_id: `layer-${id}`,
    media_id: "media-1",
    window: { t_start_us: 0, t_end_us: 1_000_000 },
    phase,
    phase_since: new Date(Date.now() - 5_000).toISOString(),
    started_at: `2026-12-12T12:00:0${id.length}Z`,
    origin,
    callers: 1,
    caller_disconnected: false,
    request_ids: [],
  };
}

function publishAgentActivities(activities: AgentActivity[]): void {
  const snapshot: AgentActivitySnapshot = {
    workspace_id: "proj-test",
    revision: ++activityRevision,
    session: null,
    sessions: [],
    activities,
    evicted: 0,
    lock_reason: null,
    checkpoints: [],
    tacks: [],
  };
  act(() => {
    useAgentActivity.setState({ snapshot, ready: true });
  });
}

function makeRunningAgentActivity(
  id: string,
  tool: string,
  computeJobId?: string,
): AgentActivity {
  const activity: AgentActivity = {
    id,
    session_id: null,
    connection_id: "conn-1",
    client: "Test agent",
    tool,
    kind: "operation",
    state: "running",
    started_at: "2026-12-12T12:00:00.000Z",
    ended_at: null,
    duration_ms: null,
    message: "",
    args: {},
    affected: [],
    entity_labels: [],
    history_ids: [],
    error: null,
    effect: null,
  };
  if (computeJobId) {
    activity.compute = {
      job_id: computeJobId,
      phase: { kind: "inferring", done: 50, total: 100 },
      phase_since: new Date(Date.now() - 5_000).toISOString(),
    };
  }
  return activity;
}

function renderInShell(props: SidebarBackgroundJobsProps = {}) {
  return render(
    <ShellFrame
      sidebarLabel="Sidebar"
      sidebarCollapsed={props.collapsed}
      sidebarBody={<div data-testid="sidebar-body-stub" />}
      sidebarFooter={<SidebarBackgroundJobs {...props} />}
    >
      <div data-testid="stage">Stage</div>
    </ShellFrame>,
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  mocks.handlers.clear();
  resetDerivativeJobs();
  publishCompute([]);
  useLogStore.getState().reset();
  useAgentActivity.setState({ snapshot: null, ready: false, tab: "activity" });
  useProjectStore.getState().apply(null);
});

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  cleanup();
  resetDerivativeJobs();
  publishCompute([]);
  useLogStore.getState().reset();
  useAgentActivity.setState({ snapshot: null, ready: false, tab: "activity" });
  useProjectStore.getState().apply(null);
  mocks.handlers.clear();
});

describe("SidebarBackgroundJobs", () => {
  it("renders nothing while idle and shows combined derivatives, compute, and agent tasks in the sidebar footer", async () => {
    const onOpenLogs = vi.fn();
    renderInShell({ onOpenLogs });
    await act(async () => {});

    // Idle: no background-jobs row in the sidebar footer.
    const footer = document.querySelector(".shell-sidebar-footer");
    expect(footer?.children.length ?? 0).toBe(0);
    expect(screen.queryByTestId("shell-sidebar-background-jobs")).toBeNull();

    // 1 derivative starts.
    emitMediaJob(MEDIA_JOB_EVENTS.started, { media_id: "m1", kind: "proxy" });
    const row = screen.getByTestId("shell-sidebar-background-jobs");
    expect(footer?.contains(row)).toBe(true);
    expect(row.getAttribute("data-state")).toBe("working");
    expect(row.getAttribute("data-count")).toBe("1");
    expect(row.getAttribute("data-destination")).toBe("logs");
    expect(row.querySelector(".app-sidebar-row-label")?.textContent).toBe(
      "1 background task",
    );
    expect(row.querySelector(".app-sidebar-row-subtitle")?.textContent).toBe(
      "Generating 1 derivative…",
    );
    expect(row.querySelector(".app-sidebar-row-dot--pulse")).not.toBeNull();

    // Clicking derivative-only work opens the log console.
    fireEvent.click(row);
    expect(onOpenLogs).toHaveBeenCalledTimes(1);

    // Human compute job joins -> 2 tasks, subtitle switches to compute progress.
    publishCompute([
      makeComputeJob("j1", { kind: "inferring", done: 64, total: 100 }),
    ]);
    expect(row.getAttribute("data-count")).toBe("2");
    expect(row.querySelector(".app-sidebar-row-label")?.textContent).toBe(
      "2 background tasks",
    );
    expect(row.querySelector(".app-sidebar-row-subtitle")?.textContent).toBe(
      "Transcribing 64%",
    );

    // Everything finishes -> row disappears cleanly.
    emitMediaJob(MEDIA_JOB_EVENTS.complete, { media_id: "m1", kind: "proxy" });
    publishCompute([]);
    expect(screen.queryByTestId("shell-sidebar-background-jobs")).toBeNull();
  });

  it("shows hourglass without pulse while every job waits, then restores wave icon when working", async () => {
    renderInShell();
    await act(async () => {});

    publishCompute([
      makeComputeJob("j1", { kind: "queued", reason: "memory" }),
    ]);
    const row = screen.getByTestId("shell-sidebar-background-jobs");
    expect(row.getAttribute("data-state")).toBe("waiting");
    expect(row.querySelector(".lucide-hourglass")).not.toBeNull();
    expect(row.querySelector(".app-sidebar-row-dot--pulse")).toBeNull();
    expect(
      row.querySelector(".app-sidebar-row-dot")?.getAttribute("data-dot-tone"),
    ).toBe("warning");

    // Transitions to working without unmounting the button.
    publishCompute([
      makeComputeJob("j1", { kind: "inferring", done: 20, total: 100 }),
    ]);
    expect(row.getAttribute("data-state")).toBe("working");
    expect(row.querySelector(".lucide-hourglass")).toBeNull();
    expect(row.querySelector(".app-sidebar-row-dot--pulse")).not.toBeNull();
  });

  it("routes clicks to agent Activity when agent work is running and deduplicates agent compute calls", async () => {
    const onOpenLogs = vi.fn();
    const onOpenAgentActivity = vi.fn();
    useAgentActivity.setState({ tab: "changes" });

    renderInShell({ onOpenLogs, onOpenAgentActivity });
    await act(async () => {});

    publishCompute([
      makeComputeJob(
        "job-agent",
        { kind: "inferring", done: 40, total: 100 },
        { kind: "agent", client: "Test agent" },
      ),
    ]);
    publishAgentActivities([
      makeRunningAgentActivity("act-1", "transcribe_clip", "job-agent"),
    ]);

    const row = screen.getByTestId("shell-sidebar-background-jobs");
    expect(row.getAttribute("data-count")).toBe("1");
    expect(row.getAttribute("data-destination")).toBe("agent");
    expect(
      row.querySelector(".app-sidebar-row-dot")?.getAttribute("data-dot-tone"),
    ).toBe("agent");

    fireEvent.click(row);
    expect(useAgentActivity.getState().tab).toBe("activity");
    expect(onOpenAgentActivity).toHaveBeenCalledTimes(1);
    expect(onOpenLogs).not.toHaveBeenCalled();
  });

  it("falls back to command registry (`openAgentPanel` / `toggleLog`) when callback props are omitted", async () => {
    const openAgentPanel = vi.fn();
    const toggleLog = vi.fn();
    cleanups.push(
      registerCommandProvider(() => [
        { id: "openAgentPanel", run: openAgentPanel } as never,
        { id: "toggleLog", run: toggleLog } as never,
      ]),
    );

    renderInShell();
    await act(async () => {});

    // Derivative work falls back to `toggleLog`.
    emitMediaJob(MEDIA_JOB_EVENTS.started, { media_id: "m1", kind: "waveform" });
    fireEvent.click(screen.getByTestId("shell-sidebar-background-jobs"));
    expect(toggleLog).toHaveBeenCalledTimes(1);

    // Running agent operation falls back to `openAgentPanel`.
    publishAgentActivities([makeRunningAgentActivity("act-2", "split_layer")]);
    fireEvent.click(screen.getByTestId("shell-sidebar-background-jobs"));
    expect(openAgentPanel).toHaveBeenCalledTimes(1);
  });

  it("adapts to collapsed icon-rail mode and localizes copy in Russian", async () => {
    await i18n.changeLanguage("ru-RU");
    renderInShell({ collapsed: true });
    await act(async () => {});

    emitMediaJob(MEDIA_JOB_EVENTS.started, { media_id: "m1", kind: "proxy" });
    publishCompute([
      makeComputeJob("j1", { kind: "inferring", done: 64, total: 100 }),
    ]);

    const row = screen.getByTestId("shell-sidebar-background-jobs");
    expect(row.hasAttribute("data-collapsed")).toBe(true);
    expect(row.querySelector(".app-sidebar-row-label")?.textContent).toBe(
      "2 фоновые задачи",
    );
    expect(row.querySelector(".app-sidebar-row-subtitle")?.textContent).toBe(
      "Расшифровка 64%",
    );
    expect(row.querySelector(".app-sidebar-row-dot")).not.toBeNull();
    expect(row.getAttribute("title")).toContain("2 фоновые задачи");
    expect(row.getAttribute("title")).toContain("Расшифровка 64%");
  });

  it("returns keyboard focus to the sidebar focus region when the last task finishes while focused (ADR 0041)", async () => {
    renderInShell();
    await act(async () => {});

    emitMediaJob(MEDIA_JOB_EVENTS.started, { media_id: "m1", kind: "proxy" });
    const sidebar = screen.getByTestId("shell-sidebar");
    const row = screen.getByTestId("shell-sidebar-background-jobs") as HTMLButtonElement;
    row.focus();
    expect(document.activeElement).toBe(row);

    emitMediaJob(MEDIA_JOB_EVENTS.complete, { media_id: "m1", kind: "proxy" });
    expect(screen.queryByTestId("shell-sidebar-background-jobs")).toBeNull();
    expect(document.activeElement).toBe(sidebar);
  });

  it("is wired into App.tsx sidebarFooter and hides empty sidebar footers via CSS", () => {
    const appTsx = readFileSync(resolve(here, "../App.tsx"), "utf8");
    const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");

    expect(appTsx).toContain("<SidebarBackgroundJobs");
    expect(appTsx).toContain("sidebarFooter={");
    expect(shellCss).toContain(".shell-sidebar-footer:empty");
  });

  it("surfaces active log runningOps (model downloads) and never closes an already-open log console on click", async () => {
    const toggleLog = vi.fn();
    cleanups.push(
      registerCommandProvider(() => [{ id: "toggleLog", run: toggleLog } as never]),
    );

    renderInShell();
    await act(async () => {});

    act(() => {
      useLogStore.getState().append({
        id: "dl-1",
        ts: "2026-12-13T12:00:00.000Z",
        level: "info",
        category: { kind: "Job" },
        source: { kind: "User" },
        message: "Downloading whisper-base 55%",
        op_id: "op-dl-1",
        op_state: { state: "Progress", progress: 0.55 },
      });
    });

    const row = screen.getByTestId("shell-sidebar-background-jobs");
    expect(row.getAttribute("data-count")).toBe("1");
    expect(row.querySelector(".app-sidebar-row-subtitle")?.textContent).toBe(
      "Downloading whisper-base 55%",
    );

    // When the console is already open, clicking the fallback path keeps it open.
    act(() => {
      useLogStore.getState().setConsoleOpen(true);
    });
    fireEvent.click(row);
    expect(toggleLog).not.toHaveBeenCalled();
    expect(useLogStore.getState().consoleOpen).toBe(true);
  });
});
