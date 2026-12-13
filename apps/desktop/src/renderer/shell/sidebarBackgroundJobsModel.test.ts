// @vitest-environment jsdom
// Pure view-model for the editor sidebar's bottom background-jobs row
// (ADR 0170): combining derivatives, clip-compute jobs (ADR 0121), and running
// agent activities with job_id deduplication, state classification, priority
// subtitle selection, tooltip breakdown, and en-US / ru-RU localization.
import { beforeEach, describe, expect, it } from "vitest";

import type { AgentActivity } from "../../shared/agent-activity";
import { STALL_AFTER_MS } from "../compute/computeJobView";
import i18n from "../i18n";
import type { ComputeJob, ComputeOrigin, ComputePhase, LayerSummary, LogEntry } from "../ipc";
import { buildSidebarBackgroundJobsView } from "./sidebarBackgroundJobsModel";

const NOW = Date.parse("2026-12-12T12:05:00.000Z");

function makeComputeJob(
  id: string,
  phase: ComputePhase,
  opts: {
    tool?: ComputeJob["tool"];
    origin?: ComputeOrigin;
    startedAt?: string;
    phaseSince?: string;
    layerId?: string;
    callerDisconnected?: boolean;
  } = {},
): ComputeJob {
  return {
    job_id: id,
    tool: opts.tool ?? "transcribe_clip",
    layer_id: opts.layerId ?? `layer-${id}`,
    media_id: "media-1",
    window: { t_start_us: 0, t_end_us: 1_000_000 },
    phase,
    phase_since: opts.phaseSince ?? new Date(NOW - 10_000).toISOString(),
    started_at: opts.startedAt ?? "2026-12-12T12:04:00.000Z",
    origin: opts.origin ?? { kind: "user" },
    callers: 1,
    caller_disconnected: opts.callerDisconnected ?? false,
    request_ids: [],
  };
}

function makeAgentActivity(
  id: string,
  opts: {
    tool?: string;
    state?: AgentActivity["state"];
    client?: string;
    computeJobId?: string;
    callerDisconnected?: boolean;
  } = {},
): AgentActivity {
  const base: AgentActivity = {
    id,
    session_id: "session-1",
    connection_id: "conn-1",
    client: opts.client ?? "Test agent",
    tool: opts.tool ?? "split_layer",
    kind: "operation",
    state: opts.state ?? "running",
    started_at: "2026-12-12T12:04:30.000Z",
    ended_at: opts.state && opts.state !== "running" ? "2026-12-12T12:04:40.000Z" : null,
    duration_ms: opts.state && opts.state !== "running" ? 10_000 : null,
    message: "",
    args: {},
    affected: [],
    entity_labels: [],
    history_ids: [],
    error: null,
    effect: null,
  };
  if (opts.computeJobId) {
    base.compute = {
      job_id: opts.computeJobId,
      phase: { kind: "inferring", done: 50, total: 100 },
      phase_since: new Date(NOW - 5_000).toISOString(),
    };
  }
  if (opts.callerDisconnected) {
    base.caller_disconnected = true;
  }
  return base;
}

function makeLayer(id: string, label: string): LayerSummary {
  return {
    id,
    kind: "Video",
    label,
    t_start_us: 0,
    t_end_us: 5_000_000,
    locked: false,
    visible: true,
    params: { kind: "Color", color: "#000000" },
    anim: {},
  } as unknown as LayerSummary;
}

const EMPTY_LAYERS: ReadonlyMap<string, LayerSummary> = new Map();

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
});

describe("buildSidebarBackgroundJobsView", () => {
  it("returns null when no derivatives, compute jobs, or running agent activities exist", () => {
    const idle = buildSidebarBackgroundJobsView(i18n.t, {
      pendingDerivatives: 0,
      computeJobs: [],
      agentActivities: [
        makeAgentActivity("a1", { state: "done" }),
        makeAgentActivity("a2", { state: "error" }),
        makeAgentActivity("a3", { state: "cancelled" }),
      ],
      layers: EMPTY_LAYERS,
      now: NOW,
    });
    expect(idle).toBeNull();
  });

  it("summarizes derivative jobs alone with accent pulsing dot and log destination", () => {
    const view = buildSidebarBackgroundJobsView(i18n.t, {
      pendingDerivatives: 2,
      computeJobs: [],
      agentActivities: [],
      layers: EMPTY_LAYERS,
      now: NOW,
    });
    expect(view).not.toBeNull();
    expect(view?.totalCount).toBe(2);
    expect(view?.state).toBe("working");
    expect(view?.hasAgentWork).toBe(false);
    expect(view?.destination).toBe("logs");
    expect(view?.label).toBe("2 background tasks");
    expect(view?.subtitle).toBe("Generating 2 derivatives…");
    expect(view?.subtitleTone).toBe("muted");
    expect(view?.iconTone).toBe("default");
    expect(view?.dotTone).toBe("accent");
    expect(view?.dotPulse).toBe(true);
    expect(view?.title).toContain("2 background tasks");
    expect(view?.title).toContain("Generating 2 derivatives…");
    expect(view?.title).toContain("Click to open activity log");
  });

  it("marks queued-only compute jobs as waiting with no pulse (ADR 0121)", () => {
    const layers = new Map<string, LayerSummary>([["layer-a", makeLayer("layer-a", "Interview")]]);
    const view = buildSidebarBackgroundJobsView(i18n.t, {
      pendingDerivatives: 0,
      computeJobs: [
        makeComputeJob("a", { kind: "queued", reason: "budget" }, {
          phaseSince: new Date(NOW - 70_000).toISOString(),
        }),
      ],
      agentActivities: [],
      layers,
      now: NOW,
    });
    expect(view?.state).toBe("waiting");
    expect(view?.dotTone).toBe("warning");
    expect(view?.dotPulse).toBe(false);
    expect(view?.subtitleTone).toBe("warning");
    expect(view?.subtitle).toBe("Waiting for processing capacity");
    expect(view?.title).toContain("Transcribe “Interview”");
    expect(view?.title).toContain("waiting 1m 10s");
  });

  it("surfaces stalled working compute jobs with warning tone and no pulse", () => {
    const view = buildSidebarBackgroundJobsView(i18n.t, {
      pendingDerivatives: 0,
      computeJobs: [
        makeComputeJob("a", { kind: "inferring", done: 10, total: 100 }, {
          phaseSince: new Date(NOW - (STALL_AFTER_MS + 30_000)).toISOString(),
        }),
      ],
      agentActivities: [],
      layers: EMPTY_LAYERS,
      now: NOW,
    });
    expect(view?.state).toBe("stalled");
    expect(view?.dotTone).toBe("warning");
    expect(view?.dotPulse).toBe(false);
    expect(view?.subtitleTone).toBe("warning");
    expect(view?.subtitle).toBe("No progress for 2m 0s");
    expect(view?.title).toContain("No progress for 2m 0s");
  });

  it("deduplicates an agent clip-compute activity sharing job_id while keeping extra agent ops counted", () => {
    const sharedJob = makeComputeJob(
      "job-shared",
      { kind: "inferring", done: 64, total: 100 },
      { origin: { kind: "agent", client: "Test agent" } },
    );

    // Same job mirrored in agent activities must count once, not twice.
    const single = buildSidebarBackgroundJobsView(i18n.t, {
      pendingDerivatives: 0,
      computeJobs: [sharedJob],
      agentActivities: [
        makeAgentActivity("act-compute", {
          tool: "transcribe_clip",
          computeJobId: "job-shared",
        }),
      ],
      layers: EMPTY_LAYERS,
      now: NOW,
    });
    expect(single?.totalCount).toBe(1);
    expect(single?.computeCount).toBe(1);
    expect(single?.agentActivityCount).toBe(0);
    expect(single?.hasAgentWork).toBe(true);
    expect(single?.destination).toBe("agent");
    expect(single?.label).toBe("1 background task");
    expect(single?.subtitle).toBe("Transcribing 64%");
    expect(single?.subtitleTone).toBe("agent");
    expect(single?.iconTone).toBe("agent");
    expect(single?.dotTone).toBe("agent");
    expect(single?.dotPulse).toBe(true);

    // Adding an unrelated running agent op and a derivative yields 3 total tasks.
    const mixed = buildSidebarBackgroundJobsView(i18n.t, {
      pendingDerivatives: 1,
      computeJobs: [sharedJob],
      agentActivities: [
        makeAgentActivity("act-compute", {
          tool: "transcribe_clip",
          computeJobId: "job-shared",
        }),
        makeAgentActivity("act-split", {
          tool: "split_layer",
          callerDisconnected: true,
        }),
      ],
      layers: EMPTY_LAYERS,
      now: NOW,
    });
    expect(mixed?.totalCount).toBe(3);
    expect(mixed?.computeCount).toBe(1);
    expect(mixed?.agentActivityCount).toBe(1);
    expect(mixed?.derivativesCount).toBe(1);
    expect(mixed?.label).toBe("3 background tasks");
    expect(mixed?.subtitle).toBe("Transcribing 64%");
    expect(mixed?.title).toContain("Test agent:");
    expect(mixed?.title).toContain("Caller disconnected — still running");
    expect(mixed?.title).toContain("Generating 1 derivative…");
    expect(mixed?.title).toContain("Click to open agent activity");
  });

  it("links budget-queued compute jobs to running derivatives in the tooltip while keeping state working", () => {
    const view = buildSidebarBackgroundJobsView(i18n.t, {
      pendingDerivatives: 1,
      computeJobs: [makeComputeJob("j1", { kind: "queued", reason: "budget" })],
      agentActivities: [],
      layers: EMPTY_LAYERS,
      now: NOW,
    });
    expect(view?.totalCount).toBe(2);
    expect(view?.state).toBe("working");
    expect(view?.dotPulse).toBe(true);
    expect(view?.subtitle).toBe("Waiting for processing capacity");
    expect(view?.title).toContain(
      "A transcription or description is waiting for these to finish.",
    );
  });

  it("formats standalone agent operations (single step vs multiple) with agent styling", () => {
    const one = buildSidebarBackgroundJobsView(i18n.t, {
      pendingDerivatives: 0,
      computeJobs: [],
      agentActivities: [makeAgentActivity("a1", { tool: "render_frames" })],
      layers: EMPTY_LAYERS,
      now: NOW,
    });
    expect(one?.totalCount).toBe(1);
    expect(one?.destination).toBe("agent");
    expect(one?.subtitle).toMatch(/^Agent · /);
    expect(one?.subtitleTone).toBe("agent");
    expect(one?.dotTone).toBe("agent");

    const two = buildSidebarBackgroundJobsView(i18n.t, {
      pendingDerivatives: 0,
      computeJobs: [],
      agentActivities: [
        makeAgentActivity("a1", { tool: "render_frames" }),
        makeAgentActivity("a2", { tool: "split_layer" }),
      ],
      layers: EMPTY_LAYERS,
      now: NOW,
    });
    expect(two?.totalCount).toBe(2);
    expect(two?.subtitle).toBe("Agent: 2 running");
  });

  it("localizes Russian plurals (1, 2, 5, 21) and subtitles", async () => {
    await i18n.changeLanguage("ru-RU");

    const counts = [1, 2, 5, 21].map((n) =>
      buildSidebarBackgroundJobsView(i18n.t, {
        pendingDerivatives: n,
        computeJobs: [],
        agentActivities: [],
        layers: EMPTY_LAYERS,
        now: NOW,
      })?.label,
    );
    expect(counts).toEqual([
      "1 фоновая задача",
      "2 фоновые задачи",
      "5 фоновых задач",
      "21 фоновая задача",
    ]);

    const mixedRu = buildSidebarBackgroundJobsView(i18n.t, {
      pendingDerivatives: 1,
      computeJobs: [
        makeComputeJob("j1", { kind: "inferring", done: 64, total: 100 }),
      ],
      agentActivities: [],
      layers: EMPTY_LAYERS,
      now: NOW,
    });
    expect(mixedRu?.label).toBe("2 фоновые задачи");
    expect(mixedRu?.subtitle).toBe("Расшифровка 64%");
    expect(mixedRu?.title).toContain("Нажмите, чтобы открыть журнал действий");
  });

  it("includes active runningOps such as model downloads while deduplicating Export, Mcp, and active compute ops", () => {
    const downloadOp: LogEntry = {
      id: "log-dl",
      ts: "2026-12-12T12:04:50.000Z",
      level: "info",
      category: { kind: "Job" },
      source: { kind: "User" },
      message: "Downloading whisper-base 42%",
      op_id: "op-dl",
      op_state: { state: "Progress", progress: 0.42 },
    };
    const exportOp: LogEntry = {
      id: "log-exp",
      ts: "2026-12-12T12:04:51.000Z",
      level: "info",
      category: { kind: "Export" },
      source: { kind: "User" },
      message: "Exporting out.mp4",
      op_id: "op-exp",
      op_state: { state: "Started" },
    };
    const mcpOp: LogEntry = {
      id: "log-mcp",
      ts: "2026-12-12T12:04:52.000Z",
      level: "info",
      category: { kind: "Mcp" },
      source: { kind: "Agent", client: "Test agent" },
      message: "MCP: split_layer",
      op_id: "op-mcp",
      op_state: { state: "Started" },
    };
    const transcribeOp: LogEntry = {
      id: "log-tr",
      ts: "2026-12-12T12:04:53.000Z",
      level: "info",
      category: { kind: "Project" },
      source: { kind: "User" },
      message: "Transcribing clip",
      i18n_key: "log.auto_caption_started",
      i18n_args: { clip: "Interview" },
      op_id: "op-tr",
      op_state: { state: "Started" },
    };

    const dlOnly = buildSidebarBackgroundJobsView(i18n.t, {
      pendingDerivatives: 0,
      computeJobs: [],
      agentActivities: [],
      runningOps: [downloadOp, exportOp, mcpOp],
      layers: EMPTY_LAYERS,
      now: NOW,
    });
    expect(dlOnly?.totalCount).toBe(1);
    expect(dlOnly?.runningOpsCount).toBe(1);
    expect(dlOnly?.destination).toBe("logs");
    expect(dlOnly?.subtitle).toBe("Downloading whisper-base 42%");
    expect(dlOnly?.title).toContain("Downloading whisper-base 42%");
    expect(dlOnly?.title).not.toContain("Exporting out.mp4");

    // When a transcribe compute job is active, the matching Started log op is deduplicated.
    const withCompute = buildSidebarBackgroundJobsView(i18n.t, {
      pendingDerivatives: 0,
      computeJobs: [makeComputeJob("j1", { kind: "inferring", done: 30, total: 100 })],
      agentActivities: [],
      runningOps: [downloadOp, transcribeOp],
      layers: EMPTY_LAYERS,
      now: NOW,
    });
    expect(withCompute?.totalCount).toBe(2);
    expect(withCompute?.computeCount).toBe(1);
    expect(withCompute?.runningOpsCount).toBe(1);
    expect(withCompute?.title).toContain("Downloading whisper-base 42%");
  });
});
