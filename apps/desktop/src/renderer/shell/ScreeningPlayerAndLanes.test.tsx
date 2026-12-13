// @vitest-environment jsdom
// Directing's rounded player, transport row and single-card lane strip
// (ADR 0169, ADR 0170): playback transport actions and phase states, root
// canvas readout, focus release (ADR 0041), zero-render playhead updates,
// ScreeningMode layout order and preview layout epoch invalidation, agent tag
// edge clamping inside the clipped lane card, and shell.css surface contracts.
import { Profiler, type ReactNode } from "react";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import i18n from "../i18n";
import { useAgentPresenceStore, type AgentPresence } from "../agent/presence";
import { formatTimecode, lastFrameAnchorUs } from "../frames";
import { onPreviewLayoutEpoch } from "../preview/layoutRectCache";
import { ShortcutBindingsProvider } from "../shortcuts/bindings-context";
import {
  registerTransport,
  releaseTransport,
  setTransportSnapshot,
  type TransportHandle,
} from "../state/playbackStore";
import { playheadTimeUs, setPlayheadTimeUs } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { resetUnderrunState, setUnderrunState } from "../state/underrunStore";
import { compositionFixture, ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import { shellDocumentDefaults, type ShellDocument } from "../../shared/shell";

vi.mock("../state/briefsStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/briefsStore")>()),
  useBriefsConsumer: () => {},
}));
vi.mock("../agent/reviewStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../agent/reviewStore")>()),
  useReviewConsumer: () => {},
  useCompositionChangeRanges: () => [],
  useUnreviewedCount: () => 0,
}));
vi.mock("../preview/PreviewSurface", async () => {
  const { forwardRef } = await import("react");
  return {
    PreviewSurface: forwardRef(function Stub(props: {
      hasContent?: boolean;
      empty?: ReactNode;
    }) {
      return props.hasContent ? <canvas data-testid="player" /> : <>{props.empty}</>;
    }),
  };
});
vi.mock("../agent/AgentPanel", () => ({ AgentPanel: () => <div data-testid="agent-panel" /> }));
vi.mock("../agent/AgentConnectHint", () => ({ AgentConnectBanner: () => null }));
vi.mock("../ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ipc")>()),
  logEmit: vi.fn(() => Promise.resolve()),
  shellGet: vi.fn(async () => shellDocumentDefaults()),
  shellSet: vi.fn<(doc: ShellDocument) => Promise<ShellDocument>>(async (d) => d),
}));

import { ScreeningLanes } from "./ScreeningLanes";
import { ScreeningMode } from "./ScreeningMode";
import { ScreeningTransport } from "./ScreeningTransport";
import { resetShellForTests } from "./shellStore";

const here = dirname(fileURLToPath(import.meta.url));
const S = 1_000_000;

interface MockTransport {
  handle: TransportHandle;
  play: ReturnType<typeof vi.fn<() => void>>;
  pause: ReturnType<typeof vi.fn<() => void>>;
  seek: ReturnType<typeof vi.fn<(tUs: number, mode?: "playhead" | "preview") => void>>;
}

function makeTransport(): MockTransport {
  const play = vi.fn<() => void>();
  const pause = vi.fn<() => void>();
  const seek = vi.fn<(tUs: number, mode?: "playhead" | "preview") => void>();
  const handle: TransportHandle = {
    play,
    pause,
    seek,
    isPlaying: () => false,
  };
  return { handle, play, pause, seek };
}

function loadProject(root: {
  width?: number;
  height?: number;
  fps_num?: number;
  fps_den?: number;
  duration_us?: number;
} = {}): void {
  useProjectStore.getState().apply(
    summaryFixture({
      root: {
        width: 1920,
        height: 1080,
        fps_num: 30,
        fps_den: 1,
        duration_us: 10 * S,
        ...root,
      },
      // A Group with a different grid and dimensions; Directing's transport
      // always reports the root film's canvas and duration.
      groups: [
        compositionFixture({
          id: "comp-group",
          width: 1080,
          height: 1920,
          fps_num: 60,
          fps_den: 1,
          duration_us: 3 * S,
        }),
      ],
    }),
  );
}

let activeTransport: MockTransport | null = null;

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  act(() => {
    resetShellForTests();
    resetUnderrunState();
    setPlayheadTimeUs(0);
    useAgentPresenceStore.setState({ presence: null });
    loadProject();
    activeTransport = makeTransport();
    registerTransport(activeTransport.handle);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  act(() => {
    if (activeTransport) {
      releaseTransport(activeTransport.handle);
      activeTransport = null;
    }
    resetUnderrunState();
    setPlayheadTimeUs(0);
    useAgentPresenceStore.setState({ presence: null });
    useProjectStore.getState().apply(null);
    resetShellForTests();
  });
});

describe("ScreeningTransport", () => {
  it("renders the film timecode, playback buttons, and root canvas metadata", () => {
    setPlayheadTimeUs(2 * S);
    render(<ScreeningTransport />);

    const toolbar = screen.getByRole("toolbar", { name: "Player transport" });
    expect(toolbar).toBeTruthy();
    expect(screen.getByRole("timer", { name: "Film timecode" })).toBeTruthy();
    expect(screen.getByTestId("screening-timecode-current").textContent).toBe("00:00:02:00");
    expect(screen.getByTestId("screening-timecode-duration").textContent).toBe("00:00:10:00");
    expect(screen.getByRole("button", { name: "Jump to start" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Play / pause" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Jump to end" })).toBeTruthy();
    expect(screen.getByTestId("screening-transport-meta").textContent).toBe("1920×1080 · 30fps");
  });

  it("formats rational frame rates and localizes in ru-RU", async () => {
    act(() => loadProject({ width: 3840, height: 2160, fps_num: 30000, fps_den: 1001 }));
    const { rerender } = render(<ScreeningTransport />);
    expect(screen.getByTestId("screening-transport-meta").textContent).toBe("3840×2160 · 29.97fps");

    await act(async () => {
      await i18n.changeLanguage("ru-RU");
      loadProject({ width: 1920, height: 1080, fps_num: 25, fps_den: 1 });
    });
    rerender(<ScreeningTransport />);
    expect(screen.getByRole("toolbar", { name: "Управление плеером" })).toBeTruthy();
    expect(screen.getByTestId("screening-transport-meta").textContent).toBe("1920×1080 · 25 кадр/с");
  });

  it("renders nothing when no project is loaded", () => {
    act(() => useProjectStore.getState().apply(null));
    render(<ScreeningTransport />);
    expect(screen.queryByTestId("screening-transport")).toBeNull();
  });

  it("toggles play/pause, cancels preparation, retries errors, and surfaces playback indicators", () => {
    render(<ScreeningTransport />);
    const playBtn = screen.getByTestId("screening-transport-play");

    // Paused -> Play.
    expect(playBtn.getAttribute("data-phase")).toBe("paused");
    expect(playBtn.getAttribute("aria-busy")).toBe("false");
    fireEvent.click(playBtn);
    expect(activeTransport!.play).toHaveBeenCalledTimes(1);

    // Playing -> Pause.
    act(() => setTransportSnapshot({ phase: "playing", requestedPlaying: true, error: null }));
    expect(playBtn.getAttribute("data-phase")).toBe("playing");
    fireEvent.click(playBtn);
    expect(activeTransport!.pause).toHaveBeenCalledTimes(1);

    // Preparing -> Cancel playback with status indicator.
    act(() => setTransportSnapshot({ phase: "preparing", requestedPlaying: true, error: null }));
    expect(playBtn.getAttribute("data-phase")).toBe("preparing");
    expect(playBtn.getAttribute("aria-busy")).toBe("true");
    expect(playBtn.getAttribute("aria-label")).toBe("Cancel playback");
    expect(screen.getByRole("status").textContent).toBe("Preparing audio…");
    fireEvent.click(playBtn);
    expect(activeTransport!.pause).toHaveBeenCalledTimes(2);

    // Error -> Retry playback with alert indicator.
    act(() => setTransportSnapshot({ phase: "error", requestedPlaying: false, error: "device lost" }));
    expect(playBtn.getAttribute("data-phase")).toBe("error");
    expect(playBtn.getAttribute("aria-label")).toBe("Retry playback");
    expect(screen.getByRole("alert").textContent).toContain("Audio playback failed");
    fireEvent.click(playBtn);
    expect(activeTransport!.play).toHaveBeenCalledTimes(2);

    // Dropped frames indicator surfaces in the right cell.
    act(() => {
      setTransportSnapshot({ phase: "playing", requestedPlaying: true, error: null });
      setUnderrunState({ active: true, droppedFrames: 3, lateFrames: 0 });
    });
    expect(screen.getByRole("status").textContent).toBe("3");
  });

  it("seeks to start and clamped last frame, and disables actions when empty or zero-length", () => {
    setPlayheadTimeUs(4 * S);
    const { rerender } = render(<ScreeningTransport hasContent />);
    const startBtn = screen.getByTestId("screening-transport-start") as HTMLButtonElement;
    const playBtn = screen.getByTestId("screening-transport-play") as HTMLButtonElement;
    const endBtn = screen.getByTestId("screening-transport-end") as HTMLButtonElement;

    fireEvent.click(startBtn);
    expect(playheadTimeUs()).toBe(0);
    expect(activeTransport!.seek).toHaveBeenLastCalledWith(0);

    fireEvent.click(endBtn);
    const lastFrame = lastFrameAnchorUs(10 * S, 30, 1);
    expect(playheadTimeUs()).toBe(lastFrame);
    expect(activeTransport!.seek).toHaveBeenLastCalledWith(lastFrame);

    // Zero-length film disables Jump to end while keeping Jump to start / Play enabled.
    act(() => loadProject({ duration_us: 0 }));
    expect(endBtn.disabled).toBe(true);
    expect(startBtn.disabled).toBe(false);
    expect(playBtn.disabled).toBe(false);

    // No clips disables every transport button.
    rerender(<ScreeningTransport hasContent={false} />);
    expect(startBtn.disabled).toBe(true);
    expect(playBtn.disabled).toBe(true);
    expect(endBtn.disabled).toBe(true);
  });

  it("releases focus on mouse clicks and preserves focus on keyboard activations", () => {
    render(<ScreeningTransport />);
    const playBtn = screen.getByTestId("screening-transport-play");

    // Keyboard activation reports detail === 0 and keeps focus on the button.
    playBtn.focus();
    fireEvent.click(playBtn, { detail: 0 });
    expect(document.activeElement).toBe(playBtn);

    // Pointer activation reports detail >= 1 and drops lingering button focus.
    playBtn.focus();
    fireEvent.click(playBtn, { detail: 1 });
    expect(document.activeElement).not.toBe(playBtn);
  });

  it("does not re-render when the playhead advances during playback", () => {
    let renders = 0;
    render(
      <Profiler
        id="screening-transport"
        onRender={() => {
          renders += 1;
        }}
      >
        <ScreeningTransport />
      </Profiler>,
    );
    const settled = renders;
    for (const us of [100_000, 500_000, 3 * S]) {
      act(() => setPlayheadTimeUs(us));
      expect(screen.getByTestId("screening-timecode-current").textContent).toBe(
        formatTimecode(us, 30, 1),
      );
    }
    expect(renders).toBe(settled);
  });
});

describe("ScreeningMode player and transport integration", () => {
  it("mounts transport inside the player region in DOM order when clips exist and omits it when empty", () => {
    let epochs = 0;
    const stop = onPreviewLayoutEpoch(() => {
      epochs += 1;
    });
    try {
      const { rerender } = render(
        <ShortcutBindingsProvider overrides={{}}>
          <ScreeningMode hasContent />
        </ShortcutBindingsProvider>,
      );

      const player = screen.getByRole("region", { name: "Player" });
      const transport = screen.getByTestId("screening-transport");
      const lanes = screen.getByRole("region", { name: "Lanes" });
      const briefBar = screen.getByTestId("screening-brief-bar");
      const column = screen.getByTestId("screening-column");

      expect(player.contains(screen.getByTestId("player"))).toBe(true);
      expect(player.contains(transport)).toBe(true);
      expect(transport.compareDocumentPosition(lanes) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
      expect(lanes.compareDocumentPosition(briefBar) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
      expect(briefBar.compareDocumentPosition(column) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);

      const beforeEmpty = epochs;
      rerender(
        <ShortcutBindingsProvider overrides={{}}>
          <ScreeningMode hasContent={false} />
        </ShortcutBindingsProvider>,
      );

      expect(screen.queryByTestId("screening-transport")).toBeNull();
      expect(player.contains(screen.getByTestId("screening-empty"))).toBe(true);
      expect(epochs).toBeGreaterThan(beforeEmpty);
    } finally {
      stop();
    }
  });
});

describe("ScreeningLanes single-card edge clamping", () => {
  it("clamps the agent playhead tag at the strip's start and end edges", () => {
    render(<ScreeningLanes />);

    const presenceAt = (tUs: number): AgentPresence => ({
      state: "working",
      session_id: "session-1",
      client: "DirectorAgent",
      connection_id: "conn-1",
      place: { composition_id: ROOT_ID, t_us: tUs },
    });

    act(() => useAgentPresenceStore.setState({ presence: presenceAt(200_000) }));
    const tag = () =>
      screen
        .getByTestId("screening-agent-playhead")
        .querySelector(".screening-lane-agent-tag");
    expect(tag()?.getAttribute("data-edge")).toBe("start");

    act(() => useAgentPresenceStore.setState({ presence: presenceAt(5 * S) }));
    expect(tag()?.getAttribute("data-edge")).toBeNull();

    act(() => useAgentPresenceStore.setState({ presence: presenceAt(9_500_000) }));
    expect(tag()?.getAttribute("data-edge")).toBe("end");
  });
});

describe("Directing player and lane-card CSS contracts", () => {
  it("frames the rounded player, transport row, and single-card lane strip on --background", () => {
    const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");

    const shellRule = shellCss.match(/\.screening-shell\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(shellRule).toContain("background: var(--background)");

    const videoRule = shellCss.match(/\.screening-player\s+\.video-surface\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(videoRule).toContain("background: #000");
    expect(videoRule).toContain("border: 1px solid var(--border-soft)");
    expect(videoRule).toContain("border-radius: var(--radius-card)");
    expect(videoRule).toContain("overflow: hidden");

    const emptyVideoRule =
      shellCss.match(/\.screening-player\s+\.video-surface:not\(:has\(\.preview-video\)\)\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(emptyVideoRule).toContain("background: var(--card)");
    expect(emptyVideoRule).toContain("outline: none");

    const transportRule = shellCss.match(/\.screening-transport\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(transportRule).toContain("grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr)");

    const splitterRule =
      shellCss.match(/\.screening-lanes-splitter\s*>\s*\.editing-splitter\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(splitterRule).toContain("background: transparent");

    const stripRule = shellCss.match(/\.screening-lane-strip\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(stripRule).toContain("background: var(--card)");
    expect(stripRule).toContain("border: 1px solid var(--border-soft)");
    expect(stripRule).toContain("border-radius: var(--radius-card)");
    expect(stripRule).toContain("overflow: clip");

    const rowRule = shellCss.match(/\.screening-lane-row\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(rowRule).toContain("border-bottom: 1px solid var(--border-soft)");
    const changesRule = shellCss.match(/\.screening-lane-changes\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(changesRule).toContain("border-bottom: 0");
    expect(shellCss).not.toMatch(/\.screening-lane-markers\s*\{[^}]*border-radius/s);

    const playheadRule = shellCss.match(/\.screening-lane-playhead\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(playheadRule).toContain("background: var(--ring)");
    expect(shellCss).toContain('.screening-lane-agent-tag[data-edge="start"]');
    expect(shellCss).toContain('.screening-lane-agent-tag[data-edge="end"]');

    const composerSlotRule = shellCss.match(/\.screening-composer-slot\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(composerSlotRule).toContain("background: transparent");
  });
});
