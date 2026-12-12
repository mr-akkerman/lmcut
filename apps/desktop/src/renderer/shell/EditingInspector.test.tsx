// @vitest-environment jsdom
// Editing's clip inspector on the unified `RightPanel` frame (ADR 0170):
// clip name in the header, pill tabs Frame / Time / Audio / Effects,
// card-group sections, collapse persistence and command-driven tab switching.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import i18n from "../i18n";

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return {
    ...actual,
    shellGet: vi.fn().mockResolvedValue({ mode: "editing", zones: {}, drawer_tab: null }),
    shellSet: vi.fn().mockResolvedValue(undefined),
    updateLayer: vi.fn().mockResolvedValue(undefined),
    updateLayerParams: vi.fn().mockResolvedValue(undefined),
    moveLayer: vi.fn().mockResolvedValue(undefined),
    trimLayer: vi.fn().mockResolvedValue(undefined),
    retimeLayers: vi.fn().mockResolvedValue({ layers: [] }),
    detectPauses: vi.fn().mockResolvedValue({ regions: [], noise_floor_db: -48 }),
    getProjectSettings: vi.fn().mockResolvedValue({ pause_review: null }),
  };
});
vi.mock("@/bridge/events", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

// Stub surrounding Editing zones so tests exercise EditingMode's inspector
// wiring with real RightPanel, PillTabs, AttributePanel and CardGroup.
vi.mock("../app/PreviewSection", () => ({
  PreviewSection: () => <div data-testid="preview-stub" />,
}));
vi.mock("../timeline/Timeline", () => ({
  Timeline: () => <div data-testid="timeline-stub" />,
}));
vi.mock("./EditingDrawer", () => ({
  DrawerPanel: () => <div data-testid="drawer-stub" />,
}));
vi.mock("./SelectionBar", () => ({
  SelectionBar: () => <div data-testid="selection-bar-stub" />,
}));

// Plain button switch so jsdom never hits Base UI's missing PointerEvent.
vi.mock("../components/AppSwitch", () => ({
  AppSwitch: ({
    checked,
    onCheckedChange,
    ariaLabel,
    disabled,
    "data-testid": testId,
  }: {
    checked: boolean;
    onCheckedChange: (v: boolean) => void;
    ariaLabel?: string;
    disabled?: boolean;
    "data-testid"?: string;
  }) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      data-testid={testId}
      onClick={() => onCheckedChange(!checked)}
    />
  ),
}));

import {
  shellSet,
  updateLayer,
  type CompositionSummary,
  type LayerSummary,
  type MediaSummary,
  type ProjectSummary,
  type TrackSummary,
  type TransitionSummary,
} from "../ipc";
import type { PanelContracts } from "../panels/PanelBodies";
import { clearPropSectionMemory, requestPropSectionExpand } from "../properties/PropSection";
import { openRetimeForSelection, consumeRateEditRequest } from "../commands/retimeCommands";
import { useProjectStore } from "../state/projectStore";
import {
  clearLayerSelection,
  setCompositionSelection,
  setLayerSelection,
  setMediaSelection,
  setTransitionSelection,
} from "../state/selectionStore";
import { EditingMode } from "./EditingMode";
import { revealPanel } from "./revealPanel";
import {
  EDITING_RIGHT_PANEL_ZONE,
  resetShellForTests,
  setShellMode,
  setShellZone,
  useShell,
} from "./shellStore";
import { compositionFixture, summaryFixture } from "../testing/summaryFixture";

const here = dirname(fileURLToPath(import.meta.url));
const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");

function staticVal(value: number) {
  return { mode: "Static" as const, value };
}

function videoLayer(overrides: Partial<LayerSummary> = {}): LayerSummary {
  return {
    id: "layer-video",
    kind: "VideoClip",
    label: null,
    t_start_us: 0,
    t_end_us: 4_000_000,
    enabled: true,
    locked: false,
    color_hint: "#3b82f6",
    effects: [],
    params: {
      kind: "VideoClip",
      media_id: "media-1",
      media_label: "interview.mp4",
      src_in_us: 0,
      src_out_us: 4_000_000,
      x: staticVal(0),
      y: staticVal(0),
      scale_x: staticVal(1),
      scale_y: staticVal(1),
      scale_linked: true,
      rotation_deg: staticVal(0),
      anchor_x: staticVal(0.5),
      anchor_y: staticVal(0.5),
      opacity: staticVal(1),
      flip_h: false,
      flip_v: false,
      crop: null,
      fade_in_us: 0,
      fade_out_us: 0,
    },
    ...overrides,
  } as LayerSummary;
}

function audioLayer(overrides: Partial<LayerSummary> = {}): LayerSummary {
  return {
    id: "layer-audio",
    kind: "Audio",
    label: "Narration",
    t_start_us: 0,
    t_end_us: 4_000_000,
    enabled: true,
    locked: false,
    color_hint: "#14b8a6",
    effects: [],
    params: {
      kind: "Audio",
      media_id: "media-a1",
      media_label: "voice.wav",
      src_in_us: 0,
      src_out_us: 4_000_000,
      gain_db: staticVal(0),
      pan: staticVal(0),
      role: "dialogue",
      fade_in_us: 0,
      fade_out_us: 0,
      preserve_pitch: true,
    },
    ...overrides,
  } as LayerSummary;
}

function colorLayer(overrides: Partial<LayerSummary> = {}): LayerSummary {
  return {
    id: "layer-color",
    kind: "Color",
    label: null,
    t_start_us: 0,
    t_end_us: 2_000_000,
    enabled: true,
    locked: false,
    color_hint: "#cc2222",
    effects: [],
    params: {
      kind: "Color",
      color: { mode: "Static", value: { r: 200, g: 40, b: 40, a: 255 } },
      width: 1920,
      height: 1080,
    },
    ...overrides,
  } as LayerSummary;
}

function applyProject(
  tracks: TrackSummary[],
  links: CompositionSummary["links"] = [],
): ProjectSummary {
  const summary = summaryFixture({
    project_id: "proj-1",
    name: "Demo film",
    media: [],
    history: { cursor: 0, len: 1, can_undo: false, can_redo: false },
    audio_roles: [],
    root: {
      width: 1920,
      height: 1080,
      fps_num: 30,
      fps_den: 1,
      duration_pinned: false,
      fps_locked: false,
      duration_us: 4_000_000,
      tracks,
      markers: [],
      links,
    },
  }) as ProjectSummary;
  useProjectStore.getState().apply(summary);
  return summary;
}

function makeContracts(
  summary: ProjectSummary,
  selectedLayerId: string | null,
): PanelContracts {
  return {
    summary,
    previewRef: { current: null },
    onSeek: vi.fn(),
    onTogglePlay: vi.fn(),
    previewDecodableOf: () => true,
    revealedTrackId: null,
    keybindings: {},
    importsById: new Map(),
    readinessById: new Map(),
    readinessOf: () => ({ ready: true }),
    optimizeById: new Map(),
    onMutated: vi.fn().mockResolvedValue(undefined),
    onImportMedia: vi.fn().mockResolvedValue(undefined),
    selectedLayerId,
    onSelectLayer: vi.fn(),
    onRevealTrack: vi.fn(),
  };
}

function makeTracks(video: LayerSummary, audio?: LayerSummary): TrackSummary[] {
  const tracks: TrackSummary[] = [
    {
      id: "track-v1",
      kind: "Video",
      label: "A roll",
      enabled: true,
      locked: false,
      muted: false,
      solo: false,
      role: "a-roll",
      transient: false,
      layers: [video],
    },
  ];
  if (audio) {
    tracks.push({
      id: "track-a1",
      kind: "Audio",
      label: "A roll audio",
      enabled: true,
      locked: false,
      muted: false,
      solo: false,
      role: "audio-a",
      transient: false,
      layers: [audio],
    });
  }
  return tracks;
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  resetShellForTests();
  setShellMode("editing");
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  useProjectStore.getState().apply(null);
  clearLayerSelection();
  clearPropSectionMemory();
  consumeRateEditRequest();
});

describe("Editing clip inspector on RightPanel", () => {
  it("shows the clip name in the header and four pill tabs in both locales", async () => {
    const summary = applyProject(makeTracks(videoLayer()));
    setLayerSelection("layer-video", ["layer-video"]);

    render(<EditingMode contracts={makeContracts(summary, "layer-video")} onOpenPalette={vi.fn()} />);

    const inspector = screen.getByTestId("editing-inspector");
    const heading = within(inspector).getByRole("heading", { name: "interview.mp4" });
    expect(heading.getAttribute("title")).toBe("interview.mp4");

    const tablist = within(inspector).getByRole("tablist", { name: "Clip inspector sections" });
    expect(within(tablist).getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Frame",
      "Time",
      "Audio",
      "Effects",
    ]);

    await act(async () => {
      await i18n.changeLanguage("ru-RU");
    });
    expect(within(tablist).getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Кадр",
      "Время",
      "Звук",
      "Эффекты",
    ]);
  });

  it("renders card groups per tab and updates clip flags via switches while keeping Locked unlockable", async () => {
    const lockedVideo = videoLayer({ locked: true, enabled: true });
    const summary = applyProject(makeTracks(lockedVideo));
    setLayerSelection(lockedVideo.id, [lockedVideo.id]);

    render(<EditingMode contracts={makeContracts(summary, lockedVideo.id)} onOpenPalette={vi.fn()} />);

    const inspector = screen.getByTestId("editing-inspector");
    expect(within(inspector).getByTestId("inspector-card-transform").className).toContain("app-card-group");
    expect(within(inspector).getByTestId("inspector-card-video-frame").className).toContain("app-card-group");
    const clipCard = within(inspector).getByTestId("inspector-card-clip");
    expect(clipCard.className).toContain("app-card-group");

    // Locked clip disables Enabled switch but leaves Locked switch interactive so the clip can be unlocked.
    const enabledSwitch = within(clipCard).getByRole("switch", { name: "Enabled" }) as HTMLButtonElement;
    const lockedSwitch = within(clipCard).getByRole("switch", { name: "Locked" }) as HTMLButtonElement;
    expect(enabledSwitch.disabled).toBe(true);
    expect(lockedSwitch.disabled).toBe(false);
    expect(lockedSwitch.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(lockedSwitch);
    await vi.waitFor(() =>
      expect(updateLayer).toHaveBeenCalledWith(lockedVideo.id, { locked: false }),
    );
  });

  it("disables inapplicable tabs, skips them in keyboard navigation, and falls back when switching clip kinds", () => {
    const video = videoLayer();
    const audio = audioLayer();
    const summary = applyProject(makeTracks(video, audio));
    setLayerSelection(video.id, [video.id]);

    const { rerender } = render(
      <EditingMode contracts={makeContracts(summary, video.id)} onOpenPalette={vi.fn()} />,
    );

    const inspector = screen.getByTestId("editing-inspector");
    const frameTab = within(inspector).getByRole("tab", { name: "Frame" }) as HTMLButtonElement;
    const timeTab = within(inspector).getByRole("tab", { name: "Time" }) as HTMLButtonElement;
    const audioTab = within(inspector).getByRole("tab", { name: "Audio" }) as HTMLButtonElement;
    const effectsTab = within(inspector).getByRole("tab", { name: "Effects" }) as HTMLButtonElement;

    // Unlinked video clip disables Audio; ArrowRight from Time skips Audio to Effects.
    expect(frameTab.getAttribute("aria-selected")).toBe("true");
    expect(audioTab.disabled).toBe(true);

    fireEvent.keyDown(frameTab, { key: "ArrowRight" });
    expect(timeTab.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(timeTab, { key: "ArrowRight" });
    expect(effectsTab.getAttribute("aria-selected")).toBe("true");

    // Switching back to Frame then selecting an Audio clip falls back to Audio (its primary tab).
    fireEvent.click(frameTab);
    expect(frameTab.getAttribute("aria-selected")).toBe("true");

    setLayerSelection(audio.id, [audio.id]);
    rerender(<EditingMode contracts={makeContracts(summary, audio.id)} onOpenPalette={vi.fn()} />);

    expect(within(inspector).getByRole("heading", { name: "Narration" })).toBeTruthy();
    expect((within(inspector).getByRole("tab", { name: "Frame" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(inspector).getByRole("tab", { name: "Audio" }).getAttribute("aria-selected")).toBe("true");
    expect(within(inspector).getByTestId("inspector-card-audio")).toBeTruthy();
    expect(within(inspector).getByTestId("inspector-card-clip")).toBeTruthy();
  });

  it("collapses into the narrow rail preserving splitter width, drops focus region, and expands on revealPanel", () => {
    const summary = applyProject(makeTracks(videoLayer()));
    setLayerSelection("layer-video", ["layer-video"]);
    setShellZone(EDITING_RIGHT_PANEL_ZONE, { size: 360 });
    vi.clearAllMocks();

    render(<EditingMode contracts={makeContracts(summary, "layer-video")} onOpenPalette={vi.fn()} />);

    const inspector = screen.getByTestId("editing-inspector");
    expect(inspector.getAttribute("data-focus-region")).toBe("attribute");
    expect(screen.getByRole("separator", { name: "Resize the inspector" })).toBeTruthy();

    fireEvent.click(within(inspector).getByTestId("right-panel-toggle"));

    expect(inspector.hasAttribute("data-collapsed")).toBe(true);
    expect(inspector.hasAttribute("data-focus-region")).toBe(false);
    expect(screen.queryByRole("separator", { name: "Resize the inspector" })).toBeNull();
    expect(useShell.getState().doc.zones[EDITING_RIGHT_PANEL_ZONE]).toEqual({
      size: 360,
      collapsed: true,
    });
    expect(shellSet).toHaveBeenCalled();

    act(() => {
      revealPanel("attribute");
    });

    expect(inspector.hasAttribute("data-collapsed")).toBe(false);
    expect(inspector.getAttribute("data-focus-region")).toBe("attribute");
    expect(screen.getByRole("separator", { name: "Resize the inspector" })).toBeTruthy();
  });

  it("switches to the hosting tab on external Retime and Pauses section requests", () => {
    const video = videoLayer();
    const audio = audioLayer();
    const summary = applyProject(
      makeTracks(video, audio),
      [{ id: "link-1", layer_ids: [video.id, audio.id] }],
    );
    setLayerSelection(video.id, [video.id]);

    render(<EditingMode contracts={makeContracts(summary, video.id)} onOpenPalette={vi.fn()} />);
    const inspector = screen.getByTestId("editing-inspector");

    // Linked video enables Audio tab for Pauses; requestPropSectionExpand switches directly to Audio and opens Pauses.
    expect((within(inspector).getByRole("tab", { name: "Audio" }) as HTMLButtonElement).disabled).toBe(false);
    act(() => {
      requestPropSectionExpand(video.kind, "pauses");
    });
    expect(within(inspector).getByRole("tab", { name: "Audio" }).getAttribute("aria-selected")).toBe("true");
    expect(within(inspector).getByRole("region", { name: "Pauses" })).toBeTruthy();

    // openRetimeForSelection switches directly to Time and shows the Retime card.
    act(() => {
      openRetimeForSelection();
    });
    expect(within(inspector).getByRole("tab", { name: "Time" }).getAttribute("aria-selected")).toBe("true");
    expect(within(inspector).getByTestId("inspector-card-retime")).toBeTruthy();
  });

  it("places a text-editable field before the native color input on a Color clip", () => {
    const color = colorLayer();
    const summary = applyProject(makeTracks(color));
    setLayerSelection(color.id, [color.id]);

    render(<EditingMode contracts={makeContracts(summary, color.id)} onOpenPalette={vi.fn()} />);

    const inspector = screen.getByTestId("editing-inspector");
    const firstInput = inspector.querySelector("input");
    expect(firstInput).not.toBeNull();
    expect(firstInput?.type).not.toBe("color");
  });

  it("keeps --background surface on the framed inspector so nested --card groups stay distinct", () => {
    expect(shellCss).toMatch(/\.editing-inspector\.right-panel\s*\{[^}]*background:\s*var\(--background\)/);
  });

  it("opens the framed inspector without nested landmarks for transitions, media items, and Media Pool groups", async () => {
    const mediaItem: MediaSummary = {
      id: "media-1",
      label: "clip.mp4",
      path: "/media/clip.mp4",
      kind: "Video",
      duration_us: 4_000_000,
      width: 1920,
      height: 1080,
      size_bytes: 2048,
      available: true,
      decode_route: { route: "bypass" },
      codec: "h264",
      pix_fmt: "yuv420p",
    };
    const transition: TransitionSummary = {
      id: "tr-1",
      from_layer: "layer-video",
      to_layer: "layer-video-2",
      duration_us: 500_000,
      kind: { kind: "Wipe", direction: "left" },
      extended_us: 0,
    };
    const orphanGroup = compositionFixture({
      id: "comp-group",
      label: "Intro",
      duration_us: 2_000_000,
    });
    const summary = summaryFixture({
      project_id: "proj-1",
      name: "Demo film",
      media: [mediaItem],
      groups: [orphanGroup],
      history: { cursor: 0, len: 1, can_undo: false, can_redo: false },
      audio_roles: [],
      root: {
        width: 1920,
        height: 1080,
        fps_num: 30,
        fps_den: 1,
        duration_pinned: false,
        fps_locked: false,
        duration_us: 4_000_000,
        tracks: makeTracks(videoLayer()),
        markers: [],
        transitions: [transition],
        links: [],
      },
    }) as ProjectSummary;
    useProjectStore.getState().apply(summary);

    setTransitionSelection("tr-1");
    render(<EditingMode contracts={makeContracts(summary, null)} onOpenPalette={vi.fn()} />);

    const inspector = screen.getByTestId("editing-inspector");
    expect(within(inspector).getByRole("heading", { name: "Wipe · Left" })).toBeTruthy();
    expect(within(inspector).queryByRole("tablist")).toBeNull();
    expect(inspector.querySelector(".property-panel--framed")).not.toBeNull();
    expect(inspector.querySelector("aside")).toBeNull();
    expect((within(inspector).getByRole("textbox") as HTMLInputElement).value).toBe("00:00:00:15");

    act(() => {
      setMediaSelection("media-1");
    });
    expect(within(inspector).getByRole("heading", { name: "clip.mp4" })).toBeTruthy();
    expect(within(inspector).queryByRole("tablist")).toBeNull();
    expect(inspector.querySelector(".property-panel--framed")).not.toBeNull();
    expect(inspector.querySelector("aside")).toBeNull();
    expect(inspector.querySelector(".prop-identity")).toBeNull();
    expect(within(inspector).getByText("1920×1080")).toBeTruthy();

    act(() => {
      setCompositionSelection("comp-group");
    });
    expect(within(inspector).getByRole("heading", { name: "Intro" })).toBeTruthy();
    expect(within(inspector).queryByRole("tablist")).toBeNull();
    expect(inspector.querySelector(".property-panel--framed")).not.toBeNull();
    expect(inspector.querySelector("aside")).toBeNull();
    expect(inspector.querySelector(".prop-identity")).toBeNull();
    expect((within(inspector).getByLabelText("Name") as HTMLInputElement).value).toBe("Intro");

    act(() => {
      clearLayerSelection();
    });
    expect(screen.queryByTestId("editing-inspector")).toBeNull();
  });
});
