// @vitest-environment jsdom
// Review hardening for Editing's clip inspector on `RightPanel` (ADR 0170):
// uncollapsing on external Retime / Pauses requests, compact pill tabs at the
// 240 px floor, framed input/select surface contrast inside cards and wells,
// and pausing the playhead subscription while collapsed.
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

import type { CompositionSummary, LayerSummary, ProjectSummary, TrackSummary } from "../ipc";
import type { PanelContracts } from "../panels/PanelBodies";
import { clearPropSectionMemory, requestPropSectionExpand } from "../properties/PropSection";
import { consumeRateEditRequest, openRetimeForSelection } from "../commands/retimeCommands";
import { usePlayheadStore } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { clearLayerSelection, setLayerSelection } from "../state/selectionStore";
import { EditingMode } from "./EditingMode";
import {
  EDITING_RIGHT_PANEL_ZONE,
  resetShellForTests,
  setRightPanelCollapsed,
  setShellMode,
  useShell,
} from "./shellStore";
import { summaryFixture } from "../testing/summaryFixture";

const here = dirname(fileURLToPath(import.meta.url));
const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");
const editorCss = readFileSync(resolve(here, "../styles/editor.css"), "utf8");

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
      media_label: "clip.mp4",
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
    label: "Dialogue",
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

function applyProject(
  tracks: TrackSummary[],
  links: CompositionSummary["links"] = [],
): ProjectSummary {
  const summary = summaryFixture({
    project_id: "proj-1",
    name: "Sample project",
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
  vi.restoreAllMocks();
  useProjectStore.getState().apply(null);
  clearLayerSelection();
  clearPropSectionMemory();
  consumeRateEditRequest();
});

describe("Editing clip inspector review hardening", () => {
  it("expands a collapsed inspector, switches to Time, and opens the Speed input on Retime", () => {
    const video = videoLayer();
    const summary = applyProject(makeTracks(video));
    setLayerSelection(video.id, [video.id]);

    render(<EditingMode contracts={makeContracts(summary, video.id)} onOpenPalette={vi.fn()} />);

    const inspector = screen.getByTestId("editing-inspector");
    fireEvent.click(within(inspector).getByTestId("right-panel-toggle"));
    expect(inspector.hasAttribute("data-collapsed")).toBe(true);
    expect(useShell.getState().doc.zones[EDITING_RIGHT_PANEL_ZONE]?.collapsed).toBe(true);

    act(() => {
      openRetimeForSelection();
    });

    expect(inspector.hasAttribute("data-collapsed")).toBe(false);
    expect(useShell.getState().doc.zones[EDITING_RIGHT_PANEL_ZONE]?.collapsed).toBe(false);
    expect(within(inspector).getByRole("tab", { name: "Time" }).getAttribute("aria-selected")).toBe("true");
    expect(within(inspector).getByTestId("inspector-card-retime")).toBeTruthy();
    expect(within(inspector).getByRole("textbox", { name: "Speed" })).toBeTruthy();
  });

  it("expands a collapsed inspector and switches to Audio on a Pauses section request", () => {
    const video = videoLayer();
    const audio = audioLayer();
    const summary = applyProject(
      makeTracks(video, audio),
      [{ id: "link-1", layer_ids: [video.id, audio.id] }],
    );
    setLayerSelection(video.id, [video.id]);

    render(<EditingMode contracts={makeContracts(summary, video.id)} onOpenPalette={vi.fn()} />);

    const inspector = screen.getByTestId("editing-inspector");
    fireEvent.click(within(inspector).getByTestId("right-panel-toggle"));
    expect(inspector.hasAttribute("data-collapsed")).toBe(true);

    act(() => {
      requestPropSectionExpand(video.kind, "pauses");
    });

    expect(inspector.hasAttribute("data-collapsed")).toBe(false);
    expect(within(inspector).getByRole("tab", { name: "Audio" }).getAttribute("aria-selected")).toBe("true");
    expect(within(inspector).getByRole("region", { name: "Pauses" })).toBeTruthy();
  });

  it("uses compact pill tabs and tightened horizontal padding so all four pills fit at the inspector floor", () => {
    const video = videoLayer();
    const summary = applyProject(makeTracks(video));
    setLayerSelection(video.id, [video.id]);

    render(<EditingMode contracts={makeContracts(summary, video.id)} onOpenPalette={vi.fn()} />);

    const inspector = screen.getByTestId("editing-inspector");
    const tablist = within(inspector).getByRole("tablist", { name: "Clip inspector sections" });
    expect(tablist.getAttribute("data-size")).toBe("compact");
    expect(tablist.className).toContain("app-pill-tabs--compact");
    expect(shellCss).toMatch(/\.editing-inspector\s+\.right-panel-tabs\s*\{[^}]*padding-inline:/);
    expect(shellCss).toMatch(
      /\.editing-inspector\s+\.right-panel-tabs\s+\.app-pill-tabs--compact\s*>\s*\.app-pill-tab\s*\{[^}]*padding-inline:/,
    );
  });

  it("keeps contrast on framed selects over cards and restores card contrast inside nested background wells", () => {
    expect(editorCss).toMatch(
      /\.property-panel--framed\s+\.prop-field-control\s+\.app-select[\s\S]*?\{[^}]*background:\s*var\(--background\)/,
    );
    expect(editorCss).toMatch(
      /\.property-panel--framed\s+\.prop-effect-body\s+\.prop-field-control\s+\.app-select[\s\S]*?\{[^}]*background:\s*var\(--card\)/,
    );
    expect(editorCss).toMatch(
      /\.property-panel--framed\s+\.prop-well\s+\.prop-field-control\s+\.app-select[\s\S]*?\{[^}]*background:\s*var\(--card\)/,
    );
  });

  it("pauses throttled playhead subscription while collapsed and subscribes on expand", () => {
    const video = videoLayer();
    const summary = applyProject(makeTracks(video));
    setLayerSelection(video.id, [video.id]);
    setRightPanelCollapsed(EDITING_RIGHT_PANEL_ZONE, true);

    const subscribeSpy = vi.spyOn(usePlayheadStore, "subscribe");
    render(<EditingMode contracts={makeContracts(summary, video.id)} onOpenPalette={vi.fn()} />);

    expect(subscribeSpy).not.toHaveBeenCalled();

    const inspector = screen.getByTestId("editing-inspector");
    fireEvent.click(within(inspector).getByTestId("right-panel-toggle"));

    expect(subscribeSpy).toHaveBeenCalledTimes(1);
  });
});
