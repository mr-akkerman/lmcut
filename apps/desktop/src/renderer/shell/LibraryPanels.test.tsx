// @vitest-environment jsdom
// Library panels in Editing's drawer column (ADR 0170): unified column header,
// filter pills across library surfaces, and card-group/row structures.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  shellGet: vi.fn(),
  shellSet: vi.fn(async (d: unknown) => d),
  getMediaThumbnail: vi.fn().mockRejectedValue("not_ready"),
  addTransition: vi.fn().mockResolvedValue("t-1"),
  logEmit: vi.fn().mockResolvedValue(undefined),
  projectHistoryView: vi.fn(),
  projectJumpTo: vi.fn().mockResolvedValue(undefined),
  shotFloorReportCached: vi.fn<(id: string) => Promise<boolean>>().mockResolvedValue(true),
  reduceShotReport: vi.fn(),
  shotDefaultOpts: vi.fn().mockResolvedValue({ sensitivity: 0.4, min_shot_us: 500_000 }),
  shotFloorSensitivity: vi.fn().mockResolvedValue(0.05),
  getMediaFrame: vi.fn().mockResolvedValue("data:image/jpeg;base64,AA=="),
  getMediaDescription: vi.fn().mockResolvedValue(null),
  getProjectSettings: vi.fn().mockResolvedValue({
    prefer_proxies: false,
    proxy_overrides: {},
    shot_review: null,
  }),
  updateProjectSettings: vi.fn().mockResolvedValue(undefined),
  analyzeShotsFloor: vi.fn(),
  applyShotCuts: vi.fn(),
  attachShotStats: vi.fn().mockResolvedValue([]),
  describeClip: vi.fn(),
  cancelComputeJob: vi.fn().mockResolvedValue(true),
}));

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return {
    ...actual,
    ...mocks,
  };
});

vi.mock("@/bridge/events", () => ({
  listen: vi.fn().mockResolvedValue(() => undefined),
}));

import i18n from "../i18n";
import type {
  HistoryActor,
  HistoryStackEntry,
  HistoryStackView,
  LayerSummary,
  MarkerSummary,
  MediaSummary,
  ShotReport,
  TrackSummary,
} from "../ipc";
import { DrawerPanel } from "./EditingDrawer";
import { resetShellForTests, setDrawer } from "./shellStore";
import type { PanelContracts } from "../panels/PanelBodies";
import { MediaPool } from "../panels/MediaPool";
import { TransitionsPanel } from "../panels/TransitionsPanel";
import { CaptionPanel } from "../panels/CaptionPanel";
import { MarkerPanel } from "../panels/MarkerPanel";
import { ShotsPanel } from "../shots/ShotsPanel";
import { resetShotsStore } from "../shots/shotsStore";
import { HistoryPanel } from "../history/HistoryPanel";
import { useHistoryStore } from "../state/historyStore";
import { useProjectStore } from "../state/projectStore";
import {
  clearLayerSelection,
  setLayerSelection,
} from "../state/selectionStore";
import {
  openComposition,
  useCompositionAnchorStore,
} from "../state/compositionAnchorStore";
import { revealInMediaPool } from "../state/navigation";
import {
  ROOT_ID,
  compositionFixture,
  summaryFixture,
} from "../testing/summaryFixture";

const noopAsync = async () => {};

function mediaItem(id: string, kind: MediaSummary["kind"], label = id): MediaSummary {
  return {
    id,
    label,
    path: `/media/${id}`,
    kind,
    duration_us: 2_000_000,
    width: kind === "Audio" ? null : 1920,
    height: kind === "Audio" ? null : 1080,
    size_bytes: 1024,
    available: true,
    decode_route: { route: "bypass" },
    codec: null,
    pix_fmt: null,
  };
}

function textLayer(id: string, startUs: number, content: string): LayerSummary {
  return {
    id,
    label: null,
    t_start_us: startUs,
    t_end_us: startUs + 1_000_000,
    kind: "Text",
    color_hint: "#ffffff",
    enabled: true,
    locked: false,
    effects: [],
    params: {
      kind: "Text",
      content,
      font_family: "Liberation Sans",
      font_size_px: 54,
      weight: 400,
      italic: false,
      align: "Center",
      anchor_x: { mode: "Static", value: 0.5 },
      anchor_y: { mode: "Static", value: 1 },
      color: { mode: "Static", value: { r: 255, g: 255, b: 255, a: 255 } },
      x: { mode: "Static", value: 960 },
      y: { mode: "Static", value: 990 },
      scale_x: { mode: "Static", value: 1 },
      scale_y: { mode: "Static", value: 1 },
      scale_linked: true,
      rotation_deg: { mode: "Static", value: 0 },
      opacity: { mode: "Static", value: 1 },
      outline: null,
      shadow: null,
      box_w: null,
      box_h: null,
      valign: "Middle",
      line_height: 0,
      letter_spacing: 0,
    },
  };
}

function videoLayer(id: string, mediaId: string): LayerSummary {
  const num = (value: number) => ({ mode: "Static" as const, value });
  return {
    id,
    label: "reel",
    t_start_us: 0,
    t_end_us: 6_000_000,
    kind: "VideoClip",
    color_hint: "#334455",
    enabled: true,
    locked: false,
    effects: [],
    params: {
      kind: "VideoClip",
      media_id: mediaId,
      media_label: "reel.mp4",
      src_in_us: 0,
      src_out_us: 6_000_000,
      x: num(0),
      y: num(0),
      scale_x: num(1),
      scale_y: num(1),
      scale_linked: true,
      rotation_deg: num(0),
      anchor_x: num(0.5),
      anchor_y: num(0.5),
      opacity: num(1),
      speed: 1,
      flip_h: false,
      flip_v: false,
      fade_in_us: 0,
      fade_out_us: 0,
    },
  };
}

function markerFixture(
  over: Partial<MarkerSummary> & { id: string; t_us: number },
): MarkerSummary {
  return {
    end_t_us: null,
    label: "",
    note: "",
    color_hint: "#0080ff",
    anchor_layer: null,
    anchor_src_us: null,
    hibernating: false,
    ...over,
  };
}

function historyEntry(
  opId: string,
  actor: HistoryActor,
  labelKey: string,
): HistoryStackEntry {
  return {
    op_id: opId,
    actor,
    timestamp: "2026-08-11T10:00:00.000Z",
    summary: "",
    label_key: labelKey,
    affected: [],
    entity_labels: [],
  };
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  resetShellForTests();
  useProjectStore.getState().apply(null);
  useCompositionAnchorStore.setState({ anchors: new Map(), focusedId: null });
  useHistoryStore.getState().reset();
  clearLayerSelection();
  resetShotsStore();
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("DrawerPanel header", () => {
  it("renders the unified column header with the active library panel title", async () => {
    const contracts: PanelContracts = {
      summary: null,
      previewRef: { current: null },
      onSeek: () => {},
      onTogglePlay: () => {},
      previewDecodableOf: () => true,
      revealedTrackId: null,
      keybindings: {},
      importsById: new Map(),
      readinessById: new Map(),
      readinessOf: () => ({ ready: true }),
      optimizeById: new Map(),
      onMutated: noopAsync,
      onImportMedia: noopAsync,
      selectedLayerId: null,
      onSelectLayer: () => {},
      onRevealTrack: () => {},
    };

    const { container } = render(<DrawerPanel contracts={contracts} />);
    const header = container.querySelector("header.editing-drawer-header");
    expect(header).not.toBeNull();
    expect(header?.querySelector("h2.editing-drawer-title")?.textContent).toBe("Media Pool");

    act(() => setDrawer({ tab: "transitions" }));
    expect(header?.querySelector("h2.editing-drawer-title")?.textContent).toBe("Transitions");
    expect(screen.getByTestId("editing-drawer-panel").getAttribute("data-focus-region")).toBe("transitions");

    await act(async () => {
      await i18n.changeLanguage("ru-RU");
    });
    expect(header?.querySelector("h2.editing-drawer-title")?.textContent).toBe("Переходы");
  });
});

describe("MediaPool filter pills", () => {
  it("filters by media kind and Groups, and resets the kind filter on reveal", () => {
    const video = mediaItem("m-video", "Video", "scene.mp4");
    const audio = mediaItem("m-audio", "Audio", "music.wav");
    useProjectStore.getState().apply(
      summaryFixture({
        media: [video, audio],
        groups: [compositionFixture({ id: "g-1", label: "Intro", duration_us: 2_000_000 })],
      }),
    );

    const { container } = render(
      <MediaPool
        media={[video, audio]}
        importsById={new Map()}
        readinessById={
          new Map([
            [video.id, { ready: true }],
            [audio.id, { ready: true }],
          ])
        }
        fpsNum={30}
        fpsDen={1}
        onCancelImport={noopAsync}
        onMutated={noopAsync}
        onImportMedia={noopAsync}
      />,
    );

    const filterList = screen.getByRole("tablist", { name: "Filter media by kind" });
    expect(
      within(filterList)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["All", "Video", "Audio", "Images", "Groups"]);

    fireEvent.click(within(filterList).getByRole("tab", { name: "Audio" }));
    expect(container.querySelector('[data-media-id="m-audio"]')).not.toBeNull();
    expect(container.querySelector('[data-media-id="m-video"]')).toBeNull();

    fireEvent.click(within(filterList).getByRole("tab", { name: "Images" }));
    expect(screen.getByText("No items of this kind in the pool.")).toBeTruthy();

    fireEvent.click(within(filterList).getByRole("tab", { name: "Groups" }));
    expect(container.querySelector('[data-composition-id="g-1"]')).not.toBeNull();
    expect(container.querySelector('[data-media-id="m-video"]')).toBeNull();

    // Revealing a media item clears the active kind filter so the item is visible.
    act(() => {
      revealInMediaPool("m-video");
    });
    expect(container.querySelector('[data-media-id="m-video"]')).not.toBeNull();
    expect(
      within(filterList)
        .getByRole("tab", { name: "All" })
        .getAttribute("aria-selected"),
    ).toBe("true");
  });
});

describe("TransitionsPanel filter pills", () => {
  it("filters transition groups while keeping pills enabled without a valid cut", () => {
    render(<TransitionsPanel onMutated={noopAsync} />);
    const filterList = screen.getByRole("tablist", {
      name: "Filter transitions by kind",
    });

    expect(screen.getByTestId("transition-card-crossfade")).toBeTruthy();
    expect(screen.getByTestId("transition-card-wipe-left")).toBeTruthy();
    expect(screen.getByTestId("transition-card-slide-right")).toBeTruthy();

    const wipeTab = within(filterList).getByRole("tab", { name: "Wipe" }) as HTMLButtonElement;
    expect(wipeTab.disabled).toBe(false);
    fireEvent.click(wipeTab);

    expect(screen.queryByTestId("transition-card-crossfade")).toBeNull();
    expect(screen.getByTestId("transition-card-wipe-left")).toBeTruthy();
    expect(screen.queryByTestId("transition-card-slide-right")).toBeNull();

    fireEvent.click(within(filterList).getByRole("tab", { name: "Crossfade" }));
    expect(screen.getByTestId("transition-card-crossfade")).toBeTruthy();
    expect(screen.queryByTestId("transition-card-wipe-left")).toBeNull();
  });
});

describe("CaptionsPanel card group and cue filters", () => {
  it("wraps style controls in CardGroup and filters cues by track pills and search", () => {
    const tracks: TrackSummary[] = [
      {
        id: "cap-1",
        kind: "Text",
        label: "English",
        enabled: true,
        locked: false,
        muted: false,
        solo: false,
        role: "caption",
        transient: false,
        layers: [textLayer("c1", 0, "Opening line")],
      },
      {
        id: "cap-2",
        kind: "Text",
        label: "Notes",
        enabled: true,
        locked: false,
        muted: false,
        solo: false,
        role: "caption",
        transient: false,
        layers: [textLayer("c2", 1_000_000, "Second line")],
      },
    ];
    useProjectStore.getState().apply(summaryFixture({ root: { tracks } }));

    const { container } = render(
      <CaptionPanel onMutated={noopAsync} onActivateCue={() => {}} />,
    );

    expect(container.querySelector(".captions-style-card.app-card-group--compact")).not.toBeNull();

    const trackFilter = screen.getByRole("tablist", { name: "Filter captions by track" });
    fireEvent.click(within(trackFilter).getByRole("tab", { name: "Notes" }));
    expect(screen.queryByDisplayValue("Opening line")).toBeNull();
    expect(screen.getByDisplayValue("Second line")).toBeTruthy();

    fireEvent.click(within(trackFilter).getByRole("tab", { name: "All tracks" }));
    const search = screen.getByRole("searchbox", { name: "Filter captions…" });
    fireEvent.change(search, { target: { value: "opening" } });
    expect(screen.getByDisplayValue("Opening line")).toBeTruthy();
    expect(screen.queryByDisplayValue("Second line")).toBeNull();

    fireEvent.change(search, { target: { value: "absent" } });
    expect(screen.getByText("No captions match “absent”.")).toBeTruthy();
  });
});

describe("MarkerPanel filter pills", () => {
  it("filters markers across Anchored, Free and Hibernating pills", () => {
    useProjectStore.getState().apply(
      summaryFixture({
        root: {
          tracks: [
            {
              id: "t1",
              kind: "Video",
              label: "A-Roll",
              enabled: true,
              locked: false,
              muted: false,
              solo: false,
              role: "a-roll",
              transient: false,
              layers: [videoLayer("l1", "m1")],
            },
          ],
          markers: [
            markerFixture({ id: "m-free", t_us: 1_000_000, label: "Free mark" }),
            markerFixture({
              id: "m-anchored",
              t_us: 2_000_000,
              label: "Anchored mark",
              anchor_layer: "l1",
              anchor_src_us: 2_000_000,
            }),
            markerFixture({
              id: "m-asleep",
              t_us: 3_000_000,
              label: "Sleeping mark",
              anchor_layer: "l1",
              anchor_src_us: 5_000_000,
              hibernating: true,
            }),
          ],
        },
      }),
    );

    render(<MarkerPanel />);
    const filterList = screen.getByRole("tablist", { name: "Filter markers" });

    fireEvent.click(within(filterList).getByRole("tab", { name: "Anchored" }));
    expect(screen.getByDisplayValue("Anchored mark")).toBeTruthy();
    expect(screen.queryByDisplayValue("Free mark")).toBeNull();
    expect(screen.queryByDisplayValue("Sleeping mark")).toBeNull();

    fireEvent.click(within(filterList).getByRole("tab", { name: "Free" }));
    expect(screen.getByDisplayValue("Free mark")).toBeTruthy();
    expect(screen.queryByDisplayValue("Anchored mark")).toBeNull();

    fireEvent.click(within(filterList).getByRole("tab", { name: "Hibernating" }));
    expect(screen.getByDisplayValue("Sleeping mark")).toBeTruthy();
    expect(screen.queryByDisplayValue("Free mark")).toBeNull();
  });
});

describe("ShotsPanel filter pills", () => {
  it("filters shot cards by Flagged and Kept while preserving the full shot list for actions", async () => {
    const report: ShotReport = {
      shots: [
        {
          index: 0,
          t_start_us: 0,
          t_end_us: 2_000_000,
          keyframe_t_us: 1_000_000,
          flags: [],
        },
        {
          index: 1,
          t_start_us: 2_000_000,
          t_end_us: 6_000_000,
          keyframe_t_us: 4_000_000,
          flags: ["freeze"],
        },
      ],
      cut_scores: [{ t_us: 2_000_000, score: 0.85 }],
    };
    mocks.reduceShotReport.mockResolvedValue(report);
    mocks.analyzeShotsFloor.mockResolvedValue(report);

    useProjectStore.getState().apply(
      summaryFixture({
        root: {
          tracks: [
            {
              id: "t1",
              kind: "Video",
              label: "A-Roll",
              enabled: true,
              locked: false,
              muted: false,
              solo: false,
              role: "a-roll",
              transient: false,
              layers: [videoLayer("v1", "m1")],
            },
          ],
        },
      }),
    );
    openComposition(ROOT_ID, null);
    setLayerSelection("v1", ["v1"]);

    render(<ShotsPanel />);
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));

    const filterList = screen.getByRole("tablist", { name: "Filter shots" });
    fireEvent.click(within(filterList).getByRole("tab", { name: "Flagged" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText("freeze")).toBeTruthy();

    fireEvent.click(within(filterList).getByRole("tab", { name: "All" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });
});

describe("HistoryPanel actor filter pills", () => {
  it("filters history rows by You and Agent", async () => {
    const view: HistoryStackView = {
      ops: [
        historyEntry("op-1", { kind: "User" }, "history.initial"),
        historyEntry("op-2", { kind: "Agent", client: "editor-agent" }, "history.layer.split"),
        historyEntry("op-3", { kind: "Agent", client: "editor-agent" }, "history.marker.add"),
        historyEntry("op-4", { kind: "User" }, "history.layer.trim"),
      ],
      cursor: 3,
      len: 4,
      window_start: 0,
      checkpoints: [],
      evicted: 0,
    };
    mocks.projectHistoryView.mockResolvedValue(view);

    render(<HistoryPanel />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const filterList = screen.getByRole("tablist", { name: "Filter history by actor" });
    expect(screen.getByText("Initial")).toBeTruthy();
    expect(screen.getByText("editor-agent")).toBeTruthy();

    fireEvent.click(within(filterList).getByRole("tab", { name: "You" }));
    expect(screen.getByText("Initial")).toBeTruthy();
    expect(screen.getByText("Trimmed clip")).toBeTruthy();
    expect(screen.queryByText("editor-agent")).toBeNull();

    fireEvent.click(within(filterList).getByRole("tab", { name: "Agent" }));
    expect(screen.getByText("editor-agent")).toBeTruthy();
    expect(screen.queryByText("Initial")).toBeNull();
  });
});
