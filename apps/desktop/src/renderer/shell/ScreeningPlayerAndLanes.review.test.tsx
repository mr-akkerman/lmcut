// @vitest-environment jsdom
// Review regression suite for Directing's transport and clipped single-card
// lane strip: pixel- and uiScale-aware edge clamping for RangeBar and playhead
// overlays, narrow-strip fallback for RangeBar, point-mark edge flipping at the
// film's boundaries, play-button aria-pressed state, and shell.css contracts.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

import i18n from "../i18n";
import { useAgentActivity } from "../agent/activityStore";
import { useAgentPresenceStore } from "../agent/presence";
import { lastFrameAnchorUs } from "../frames";
import type { MarkerSummary } from "../ipc";
import { applyLayoutTheme } from "../settings/layoutTheme";
import { useBriefs } from "../state/briefsStore";
import {
  registerTransport,
  releaseTransport,
  setTransportSnapshot,
  type TransportHandle,
} from "../state/playbackStore";
import { setPlayheadTimeUs } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { setScreeningRange } from "../state/screeningRangeStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type {
  AgentActivity,
  AgentWorkSession,
  TackView,
} from "../../shared/agent-activity";
import type { BriefView } from "../../shared/brief";
import { shellDocumentDefaults, type ShellDocument } from "../../shared/shell";

vi.mock("../state/briefsStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/briefsStore")>()),
  useBriefsConsumer: () => {},
}));
vi.mock("../agent/reviewStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../agent/reviewStore")>()),
  useReviewConsumer: () => {},
  useCompositionChangeRanges: () => [],
}));
vi.mock("../ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ipc")>()),
  shellGet: vi.fn(async () => shellDocumentDefaults()),
  shellSet: vi.fn<(doc: ShellDocument) => Promise<ShellDocument>>(async (d) => d),
}));

import { ScreeningLanes } from "./ScreeningLanes";
import { ScreeningTransport } from "./ScreeningTransport";
import { resetShellForTests } from "./shellStore";

const here = dirname(fileURLToPath(import.meta.url));
const S = 1_000_000;
const DURATION_US = 10 * S;

function mockStripWidth(width: number): void {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    width,
    height: 200,
    right: width,
    bottom: 200,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
}

function makeMarker(id: string, tUs: number, endUs: number | null = null): MarkerSummary {
  return {
    id,
    t_us: tUs,
    end_t_us: endUs,
    label: `Marker ${id}`,
    note: "",
    color_hint: "#38bdf8",
    anchor_layer: null,
    anchor_src_us: null,
    hibernating: false,
  };
}

function makeBrief(id: string, tUs: number, endUs: number | null = null): BriefView {
  return {
    id,
    text: `Brief ${id}`,
    place:
      endUs === null
        ? { kind: "frame", composition_id: ROOT_ID, t_us: tUs, follow: null }
        : { kind: "range", composition_id: ROOT_ID, t_us: tUs, end_t_us: endUs, follow: null },
    status: "open",
    revision: 1,
    reply: null,
    reply_to: null,
    reverts: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    placed: true,
    composition_id: ROOT_ID,
    t_us: tUs,
    end_t_us: endUs,
  };
}

function makeTack(id: string, tUs: number, endUs: number | null = null): TackView {
  return {
    id,
    session_id: null,
    connection_id: "conn-1",
    client: "DirectorAgent",
    activity_id: "act-1",
    kind: "question",
    label: `Question ${id}`,
    body: "",
    status: "open",
    range: { composition_id: ROOT_ID, t_us: tUs, end_t_us: endUs },
    created_at: "2026-01-01T00:00:00Z",
    composition_id: ROOT_ID,
    t_us: tUs,
    end_t_us: endUs,
    outdated: false,
    follows: null,
  };
}

function loadProject(markers: MarkerSummary[] = []): void {
  useProjectStore.getState().apply(
    summaryFixture({
      root: {
        width: 1920,
        height: 1080,
        fps_num: 30,
        fps_den: 1,
        duration_us: DURATION_US,
        markers,
      },
    }),
  );
}

let transportHandle: TransportHandle | null = null;

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  act(() => {
    applyLayoutTheme("1080p-standard");
    resetShellForTests();
    setPlayheadTimeUs(0);
    setScreeningRange(null);
    useBriefs.setState({ briefs: [], loaded: true });
    useAgentActivity.setState({ snapshot: null, ready: false });
    useAgentPresenceStore.setState({ presence: null });
    loadProject();
    transportHandle = {
      play: vi.fn(),
      pause: vi.fn(),
      seek: vi.fn(),
      isPlaying: () => false,
    };
    registerTransport(transportHandle);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  act(() => {
    if (transportHandle) {
      releaseTransport(transportHandle);
      transportHandle = null;
    }
    applyLayoutTheme("1080p-standard");
    setPlayheadTimeUs(0);
    setScreeningRange(null);
    useBriefs.setState({ briefs: [], loaded: false });
    useAgentActivity.setState({ snapshot: null, ready: false });
    useAgentPresenceStore.setState({ presence: null });
    useProjectStore.getState().apply(null);
    resetShellForTests();
  });
});

describe("ScreeningLanes pixel- and uiScale-aware edge clamping", () => {
  it("aligns RangeBar to the right edge for a short range near 85% on a 730px strip", () => {
    mockStripWidth(730);
    act(() => {
      setScreeningRange({
        composition_id: ROOT_ID,
        t_us: 8_400_000,
        end_t_us: 8_600_000,
      });
    });

    const { container } = render(<ScreeningLanes />);
    const anchor = container.querySelector(".screening-lane-range-bar-anchor") as HTMLElement | null;
    expect(anchor).not.toBeNull();
    // 85% sits inside the old 88% fixed threshold, yet a centred RangeBar would
    // overflow the clipped card at 730px width.
    expect(anchor?.getAttribute("data-edge")).toBe("end");
  });

  it("keeps RangeBar inside a narrow strip when hanging off the range start would overflow right", () => {
    mockStripWidth(300);
    act(() => {
      setScreeningRange({
        composition_id: ROOT_ID,
        t_us: 3_500_000,
        end_t_us: 4_000_000,
      });
    });

    const { container } = render(<ScreeningLanes />);
    const anchor = container.querySelector(".screening-lane-range-bar-anchor") as HTMLElement | null;
    expect(anchor).not.toBeNull();
    expect(anchor?.style.left).toBe("0%");
    expect(anchor?.style.width).toBe("100%");
    expect(anchor?.getAttribute("data-edge")).toBe("end");
  });

  it("expands edge clamping thresholds under a larger layout theme (uiScale)", () => {
    mockStripWidth(730);
    const session: AgentWorkSession = {
      id: "session-1",
      connection_id: "conn-1",
      client: "VeryLongExternalMcpClientNameForTestingClamping",
      reason: "review",
      started_at: "2026-01-01T00:00:00Z",
      ended_at: null,
      end_reason: null,
      checkpoint_id: "cp-1",
    };
    const activity: AgentActivity = {
      id: "act-1",
      session_id: session.id,
      connection_id: session.connection_id,
      client: session.client,
      tool: "render_frames",
      kind: "read",
      started_at: "2026-01-01T00:00:00Z",
      ended_at: null,
      state: "running",
      duration_ms: null,
      message: "",
      affected: [],
      entity_labels: [],
      history_ids: [],
      effect: null,
      args: { t_us: [8_600_000] },
      error: null,
    };
    act(() => {
      setPlayheadTimeUs(9_100_000);
      useAgentActivity.setState({
        snapshot: {
          workspace_id: "ws-1",
          revision: 1,
          session,
          sessions: [session],
          activities: [activity],
          evicted: 0,
          lock_reason: null,
          checkpoints: [],
          tacks: [],
        },
        ready: true,
      });
    });

    render(<ScreeningLanes />);
    const agentTag = () =>
      screen
        .getByTestId("screening-agent-playhead")
        .querySelector(".screening-lane-agent-tag");
    const playheadTc = () =>
      screen
        .getByTestId("screening-playhead")
        .querySelector(".screening-lane-playhead-tc");

    // At 1080p standard (1x), 86% (102px from right) and 91% (66px from right)
    // fit centred inside a 730px strip.
    expect(agentTag()?.getAttribute("data-edge")).toBeNull();
    expect(playheadTc()?.getAttribute("data-edge")).toBeNull();

    // At 4K wide (1.65x), both overlays scale up and must clamp to the end edge.
    act(() => applyLayoutTheme("4k-wide"));
    expect(agentTag()?.getAttribute("data-edge")).toBe("end");
    expect(playheadTc()?.getAttribute("data-edge")).toBe("end");
  });
});

describe("ScreeningLanes point-mark edge alignment", () => {
  it("flips point markers, briefs and tacks inward at the strip's boundaries and leaves spans alone", () => {
    mockStripWidth(730);
    const lastFrame = lastFrameAnchorUs(DURATION_US, 30, 1);

    act(() => {
      loadProject([
        makeMarker("m-start", 0),
        makeMarker("m-mid", 5 * S),
        makeMarker("m-end", lastFrame),
        makeMarker("m-span", 9 * S, DURATION_US),
      ]);
      useBriefs.setState({
        briefs: [
          makeBrief("b-start", 0),
          makeBrief("b-mid", 5 * S),
          makeBrief("b-end", lastFrame),
          makeBrief("b-span", 9 * S, DURATION_US),
        ],
        loaded: true,
      });
      useAgentActivity.setState({
        snapshot: {
          workspace_id: "ws-1",
          revision: 1,
          session: null,
          sessions: [],
          activities: [],
          evicted: 0,
          lock_reason: null,
          checkpoints: [],
          tacks: [
            makeTack("t-start", 0),
            makeTack("t-mid", 5 * S),
            makeTack("t-end", lastFrame),
            makeTack("t-span", 9 * S, DURATION_US),
          ],
        },
        ready: true,
      });
    });

    const { container } = render(<ScreeningLanes />);
    const edgeOf = (selector: string) =>
      container.querySelector(selector)?.getAttribute("data-edge") ?? null;

    // Marker flags hang right of the pole: only the right edge flips.
    expect(edgeOf('[data-marker-id="m-start"]')).toBeNull();
    expect(edgeOf('[data-marker-id="m-mid"]')).toBeNull();
    expect(edgeOf('[data-marker-id="m-end"]')).toBe("end");
    expect(edgeOf('[data-marker-id="m-span"]')).toBeNull();

    // Centred circular brief pins and point tacks flip at both start and end.
    expect(edgeOf('[data-brief-id="b-start"]')).toBe("start");
    expect(edgeOf('[data-brief-id="b-mid"]')).toBeNull();
    expect(edgeOf('[data-brief-id="b-end"]')).toBe("end");
    expect(edgeOf('[data-brief-id="b-span"]')).toBeNull();

    expect(edgeOf('[data-tack-id="t-start"]')).toBe("start");
    expect(edgeOf('[data-tack-id="t-mid"]')).toBeNull();
    expect(edgeOf('[data-tack-id="t-end"]')).toBe("end");
    expect(edgeOf('[data-tack-id="t-span"]')).toBeNull();
  });
});

describe("ScreeningTransport accessibility and shell.css review contracts", () => {
  it("tracks aria-pressed for play/pause and omits it during preparing/error phases", () => {
    render(<ScreeningTransport />);
    const playBtn = screen.getByTestId("screening-transport-play");

    expect(playBtn.classList.contains("screening-transport-play")).toBe(false);
    expect(playBtn.getAttribute("aria-pressed")).toBe("false");

    act(() => setTransportSnapshot({ phase: "playing", requestedPlaying: true, error: null }));
    expect(playBtn.getAttribute("aria-pressed")).toBe("true");

    act(() => setTransportSnapshot({ phase: "preparing", requestedPlaying: true, error: null }));
    expect(playBtn.getAttribute("aria-pressed")).toBeNull();

    act(() => setTransportSnapshot({ phase: "error", requestedPlaying: false, error: "device lost" }));
    expect(playBtn.getAttribute("aria-pressed")).toBeNull();
  });

  it("caps agent tag width, insets right-edge ruler overlays, flips edge point marks, and prioritizes transport alerts", () => {
    const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");

    const agentTagRule = shellCss.match(/\.screening-lane-agent-tag\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(agentTagRule).toContain("max-width: calc(");
    expect(agentTagRule).toContain("overflow: hidden");
    expect(agentTagRule).toContain("text-overflow: ellipsis");

    const playheadEndRule =
      shellCss.match(/\.screening-lane-playhead-tc\[data-edge="end"\]\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(playheadEndRule).toContain("right: calc(");

    const agentEndRule =
      shellCss.match(/\.screening-lane-agent-tag\[data-edge="end"\]\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(agentEndRule).toContain("right: calc(");

    const rangeBarEndRule =
      shellCss.match(/\.screening-lane-range-bar-anchor\[data-edge="end"\]\s*>\s*\.screening-lane-range-bar\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(rangeBarEndRule).toContain("margin-right: calc(");

    expect(shellCss).toContain('.screening-lane-marker.is-mark[data-edge="end"]');
    expect(shellCss).toContain('.screening-lane-brief.is-mark[data-edge="end"]');
    expect(shellCss).toContain('.screening-lane-tack.is-mark[data-edge="end"]');

    const droppedRule =
      shellCss.match(/\.screening-transport-meta-cell\s*>\s*\.dropped-frames-indicator\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(droppedRule).toContain("flex: none");

    const metaPriorityRule =
      shellCss.match(/\.screening-transport-meta-cell\s*:is\(\.audio-playback-status,\s*\.dropped-frames-indicator\)\s*~\s*\.screening-transport-meta\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(metaPriorityRule).toContain("flex: 0 100 auto");
  });
});
