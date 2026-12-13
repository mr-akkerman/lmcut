// @vitest-environment jsdom
// Editing's zone bounds under the sidebar-framed shell (ADR 0169, ADR 0170):
// fixed top-row tracks (splitters and a collapsed inspector rail) come out of
// the room before zones fit, a 1440 × 900 window gives every zone its default
// with a roomy preview, and `EditingMode` wires those exact budgets onto its
// splitters.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { LAYOUT_MINIMUM_WINDOW, LAYOUT_THEMES } from "../../shared/layout-theme";
import i18n from "../i18n";

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return {
    ...actual,
    shellGet: vi.fn().mockResolvedValue({ mode: "editing", zones: {}, drawer_tab: null }),
    shellSet: vi.fn().mockResolvedValue(undefined),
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
vi.mock("../panels/AttributePanel", () => ({
  AttributePanel: () => <div data-testid="attribute-stub" />,
}));

import type { LayerSummary, ProjectSummary, TrackSummary } from "../ipc";
import type { PanelContracts } from "../panels/PanelBodies";
import { useProjectStore } from "../state/projectStore";
import { clearLayerSelection, setLayerSelection } from "../state/selectionStore";
import { summaryFixture } from "../testing/summaryFixture";
import { EditingMode } from "./EditingMode";
import {
  drawerRoomWidth,
  EDITING_ZONE_BOUNDS,
  EDITING_ZONES,
  editingTopFixedWidth,
  fitZoneSize,
  INSPECTOR_COLLAPSED_WIDTH,
  inspectorRoomWidth,
  SPLITTER_KEY_STEP,
  SPLITTER_THICKNESS,
  timelineRoomHeight,
  type InspectorVisibility,
} from "./editingLayoutModel";
import {
  EDITING_RIGHT_PANEL_ZONE,
  resetShellForTests,
  setDrawer,
  setRightPanelCollapsed,
  setShellMode,
  setShellZone,
} from "./shellStore";

// Floating sidebar geometry from `styles/shell.css`: 230 * --ui-px + 2px border
// + 8px left outer gutter; collapsed off-macOS rail is 52 * --ui-px + 8px.
const SIDEBAR_EXPANDED_BASE = 230;
const SIDEBAR_FIXED_PX = 10;
const SIDEBAR_COLLAPSED_BASE = 52;
const SIDEBAR_COLLAPSED_MARGIN = 8;
const APP_HEADER_HEIGHT = 48;
const STATUS_BAR_BASE = 28;

function editingRoomForWindow(
  windowWidth: number,
  windowHeight: number,
  fontScale: number,
  sidebarCollapsed = false,
): { width: number; height: number } {
  const sidebarPx = sidebarCollapsed
    ? SIDEBAR_COLLAPSED_BASE * fontScale + SIDEBAR_COLLAPSED_MARGIN
    : SIDEBAR_EXPANDED_BASE * fontScale + SIDEBAR_FIXED_PX;
  const chromeHeightPx = APP_HEADER_HEIGHT + STATUS_BAR_BASE * fontScale;
  return {
    width: (windowWidth - sidebarPx) / fontScale,
    height: (windowHeight - chromeHeightPx) / fontScale,
  };
}

function fitRow(
  roomWidth: number,
  opts: {
    drawerOpen: boolean;
    inspector: InspectorVisibility;
    storedDrawer?: number | undefined;
    storedInspector?: number | undefined;
  },
) {
  const drawer = opts.drawerOpen
    ? fitZoneSize(
        opts.storedDrawer,
        EDITING_ZONE_BOUNDS.drawer,
        drawerRoomWidth(roomWidth, opts.inspector),
      )
    : 0;
  const inspector =
    opts.inspector === "expanded"
      ? fitZoneSize(
          opts.storedInspector,
          EDITING_ZONE_BOUNDS.inspector,
          inspectorRoomWidth(roomWidth, opts.drawerOpen, drawer),
        )
      : opts.inspector === "collapsed"
        ? INSPECTOR_COLLAPSED_WIDTH
        : 0;
  const splitters =
    (opts.drawerOpen ? SPLITTER_THICKNESS : 0) +
    (opts.inspector === "expanded" ? SPLITTER_THICKNESS : 0);
  const preview = roomWidth - drawer - inspector - splitters;
  return { drawer, preview, inspector, splitters };
}

function sampleLayer(): LayerSummary {
  return {
    id: "layer-1",
    kind: "Color",
    label: "Clip",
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
  } as LayerSummary;
}

function makeProject(layer: LayerSummary): ProjectSummary {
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
      layers: [layer],
    },
  ];
  const summary = summaryFixture({
    project_id: "proj-layout",
    name: "Layout test",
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
      duration_us: 2_000_000,
      tracks,
      markers: [],
      links: [],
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

function mockShellRoom(width: number, height: number): void {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const isShell = this.classList?.contains("editing-shell") ?? false;
    const w = isShell ? width : 0;
    const h = isShell ? height : 0;
    return {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: w,
      bottom: h,
      width: w,
      height: h,
      toJSON: () => ({}),
    } as DOMRect;
  });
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
});

describe("editingLayoutModel room budgets", () => {
  it("reports 0 while unmeasured and clamps tiny measured rooms to at least 1 so zones pin to their floors", () => {
    expect(timelineRoomHeight(0)).toBe(0);
    expect(timelineRoomHeight(-10)).toBe(0);
    expect(drawerRoomWidth(0, "expanded")).toBe(0);
    expect(inspectorRoomWidth(0, true, 240)).toBe(0);

    expect(timelineRoomHeight(4)).toBe(1);
    expect(drawerRoomWidth(100, "expanded")).toBe(1);
    expect(inspectorRoomWidth(100, true, 240)).toBe(1);

    expect(fitZoneSize(undefined, EDITING_ZONE_BOUNDS.timeline, timelineRoomHeight(4))).toBe(
      EDITING_ZONE_BOUNDS.timeline.min,
    );
    expect(
      fitZoneSize(undefined, EDITING_ZONE_BOUNDS.drawer, drawerRoomWidth(100, "expanded")),
    ).toBe(EDITING_ZONE_BOUNDS.drawer.min);
    expect(
      fitZoneSize(undefined, EDITING_ZONE_BOUNDS.inspector, inspectorRoomWidth(100, true, 240)),
    ).toBe(EDITING_ZONE_BOUNDS.inspector.min);
  });

  it("accounts for visible splitters and a collapsed inspector rail in editingTopFixedWidth", () => {
    expect(editingTopFixedWidth(false, "closed")).toBe(0);
    expect(editingTopFixedWidth(true, "closed")).toBe(SPLITTER_THICKNESS);
    expect(editingTopFixedWidth(false, "expanded")).toBe(SPLITTER_THICKNESS);
    expect(editingTopFixedWidth(true, "expanded")).toBe(SPLITTER_THICKNESS * 2);
    expect(editingTopFixedWidth(false, "collapsed")).toBe(INSPECTOR_COLLAPSED_WIDTH);
    expect(editingTopFixedWidth(true, "collapsed")).toBe(
      SPLITTER_THICKNESS + INSPECTOR_COLLAPSED_WIDTH,
    );
  });

  it("fits every zone at its default on a 1440 × 900 window with expanded sidebar and leaves ~640+ px for the preview", () => {
    const win = LAYOUT_THEMES["1080p-standard"].window;
    const room = editingRoomForWindow(win.width, win.height, 1, false);
    const row = fitRow(room.width, { drawerOpen: true, inspector: "expanded" });

    expect(row.drawer).toBe(EDITING_ZONE_BOUNDS.drawer.defaultSize);
    expect(row.inspector).toBe(EDITING_ZONE_BOUNDS.inspector.defaultSize);
    expect(row.preview).toBeGreaterThanOrEqual(640);
    expect(row.preview).toBeGreaterThanOrEqual(EDITING_ZONE_BOUNDS.inspector.otherMin);
    expect(row.drawer + row.preview + row.inspector + row.splitters).toBe(room.width);

    const timeline = fitZoneSize(
      undefined,
      EDITING_ZONE_BOUNDS.timeline,
      timelineRoomHeight(room.height),
    );
    expect(timeline).toBe(EDITING_ZONE_BOUNDS.timeline.defaultSize);
    expect(room.height - SPLITTER_THICKNESS - timeline).toBeGreaterThanOrEqual(
      EDITING_ZONE_BOUNDS.timeline.otherMin,
    );

    // Every layout-theme preset's initial window keeps all defaults and the preview floor.
    for (const recipe of Object.values(LAYOUT_THEMES)) {
      const presetRoom = editingRoomForWindow(
        recipe.window.width,
        recipe.window.height,
        recipe.fontScale,
        false,
      );
      const presetRow = fitRow(presetRoom.width, { drawerOpen: true, inspector: "expanded" });
      expect(presetRow.drawer).toBe(EDITING_ZONE_BOUNDS.drawer.defaultSize);
      expect(presetRow.inspector).toBe(EDITING_ZONE_BOUNDS.inspector.defaultSize);
      expect(presetRow.preview).toBeGreaterThanOrEqual(EDITING_ZONE_BOUNDS.inspector.otherMin);
    }
  });

  it("never lets an extreme drawer, inspector or timeline size violate the other side's floor across splitters", () => {
    const win = LAYOUT_THEMES["1080p-standard"].window;
    const room = editingRoomForWindow(win.width, win.height, 1, false);

    // Oversized drawer yields down to inspector.min + preview floor + both splitters.
    const wideDrawer = fitRow(room.width, {
      drawerOpen: true,
      inspector: "expanded",
      storedDrawer: 5000,
      storedInspector: 500,
    });
    expect(wideDrawer.inspector).toBe(EDITING_ZONE_BOUNDS.inspector.min);
    expect(wideDrawer.preview).toBe(EDITING_ZONE_BOUNDS.drawer.otherMin);
    expect(
      wideDrawer.drawer + wideDrawer.preview + wideDrawer.inspector + wideDrawer.splitters,
    ).toBe(room.width);

    // Oversized inspector leaves preview its floor after the drawer and both splitters.
    const wideInspector = fitRow(room.width, {
      drawerOpen: true,
      inspector: "expanded",
      storedInspector: 5000,
    });
    expect(wideInspector.drawer).toBe(EDITING_ZONE_BOUNDS.drawer.defaultSize);
    expect(wideInspector.preview).toBe(EDITING_ZONE_BOUNDS.inspector.otherMin);

    // Collapsed inspector rail reserves INSPECTOR_COLLAPSED_WIDTH (no inspector splitter).
    const collapsedInspector = fitRow(room.width, {
      drawerOpen: true,
      inspector: "collapsed",
      storedDrawer: 5000,
    });
    expect(collapsedInspector.inspector).toBe(INSPECTOR_COLLAPSED_WIDTH);
    expect(collapsedInspector.preview).toBe(EDITING_ZONE_BOUNDS.drawer.otherMin);

    // Oversized timeline still leaves `.editing-top` its floor after the horizontal splitter.
    const tallTimeline = fitZoneSize(
      5000,
      EDITING_ZONE_BOUNDS.timeline,
      timelineRoomHeight(room.height),
    );
    expect(room.height - SPLITTER_THICKNESS - tallTimeline).toBe(
      EDITING_ZONE_BOUNDS.timeline.otherMin,
    );
  });

  it("keeps drawer and inspector at their floors at minimum window width, and restores all floors when the sidebar collapses", () => {
    const expandedRoom = editingRoomForWindow(
      LAYOUT_MINIMUM_WINDOW.width,
      LAYOUT_MINIMUM_WINDOW.height,
      1,
      false,
    );
    const tight = fitRow(expandedRoom.width, { drawerOpen: true, inspector: "expanded" });
    expect(tight.drawer).toBe(EDITING_ZONE_BOUNDS.drawer.min);
    expect(tight.inspector).toBe(EDITING_ZONE_BOUNDS.inspector.min);
    expect(tight.preview).toBeGreaterThan(0);

    const collapsedRoom = editingRoomForWindow(
      LAYOUT_MINIMUM_WINDOW.width,
      LAYOUT_MINIMUM_WINDOW.height,
      1,
      true,
    );
    const roomy = fitRow(collapsedRoom.width, { drawerOpen: true, inspector: "expanded" });
    expect(roomy.drawer).toBe(EDITING_ZONE_BOUNDS.drawer.defaultSize);
    expect(roomy.inspector).toBe(EDITING_ZONE_BOUNDS.inspector.defaultSize);
    expect(roomy.preview).toBeGreaterThanOrEqual(EDITING_ZONE_BOUNDS.inspector.otherMin);
  });
});

describe("EditingMode splitter budgets", () => {
  it("exposes splitter valuenow/valuemin/valuemax matching the 1440 × 900 room minus splitters", () => {
    const win = LAYOUT_THEMES["1080p-standard"].window;
    const room = editingRoomForWindow(win.width, win.height, 1, false);
    mockShellRoom(room.width, room.height);

    const layer = sampleLayer();
    const summary = makeProject(layer);
    setLayerSelection(layer.id, [layer.id]);

    render(<EditingMode contracts={makeContracts(summary, layer.id)} onOpenPalette={vi.fn()} />);

    const drawerSplitter = screen.getByRole("separator", { name: "Resize the panels" });
    const inspectorSplitter = screen.getByRole("separator", { name: "Resize the inspector" });
    const timelineSplitter = screen.getByRole("separator", { name: "Resize the timeline" });

    expect(drawerSplitter.getAttribute("aria-valuenow")).toBe(
      String(EDITING_ZONE_BOUNDS.drawer.defaultSize),
    );
    expect(drawerSplitter.getAttribute("aria-valuemin")).toBe(
      String(EDITING_ZONE_BOUNDS.drawer.min),
    );
    expect(drawerSplitter.getAttribute("aria-valuemax")).toBe(
      String(
        room.width -
          SPLITTER_THICKNESS * 2 -
          EDITING_ZONE_BOUNDS.inspector.min -
          EDITING_ZONE_BOUNDS.drawer.otherMin,
      ),
    );

    expect(inspectorSplitter.getAttribute("aria-valuenow")).toBe(
      String(EDITING_ZONE_BOUNDS.inspector.defaultSize),
    );
    expect(inspectorSplitter.getAttribute("aria-valuemin")).toBe(
      String(EDITING_ZONE_BOUNDS.inspector.min),
    );
    expect(inspectorSplitter.getAttribute("aria-valuemax")).toBe(
      String(
        room.width -
          SPLITTER_THICKNESS * 2 -
          EDITING_ZONE_BOUNDS.drawer.defaultSize -
          EDITING_ZONE_BOUNDS.inspector.otherMin,
      ),
    );

    expect(timelineSplitter.getAttribute("aria-valuenow")).toBe(
      String(EDITING_ZONE_BOUNDS.timeline.defaultSize),
    );
    expect(timelineSplitter.getAttribute("aria-valuemax")).toBe(
      String(room.height - SPLITTER_THICKNESS - EDITING_ZONE_BOUNDS.timeline.otherMin),
    );

    // Stepping drawer right widens it, then stepping left clamps cleanly at drawer.min.
    fireEvent.keyDown(drawerSplitter, { key: "ArrowRight" });
    const widened = EDITING_ZONE_BOUNDS.drawer.defaultSize + SPLITTER_KEY_STEP;
    expect(drawerSplitter.getAttribute("aria-valuenow")).toBe(String(widened));
    const stepsToFloor =
      Math.ceil((widened - EDITING_ZONE_BOUNDS.drawer.min) / SPLITTER_KEY_STEP) + 1;
    for (let i = 0; i < stepsToFloor; i++) {
      fireEvent.keyDown(drawerSplitter, { key: "ArrowLeft" });
    }
    expect(drawerSplitter.getAttribute("aria-valuenow")).toBe(
      String(EDITING_ZONE_BOUNDS.drawer.min),
    );
  });

  it("reclaims room on the drawer splitter when the inspector collapses or closes", () => {
    const win = LAYOUT_THEMES["1080p-standard"].window;
    const room = editingRoomForWindow(win.width, win.height, 1, false);
    mockShellRoom(room.width, room.height);

    const layer = sampleLayer();
    const summary = makeProject(layer);
    setLayerSelection(layer.id, [layer.id]);
    setRightPanelCollapsed(EDITING_RIGHT_PANEL_ZONE, true);

    const { rerender } = render(
      <EditingMode contracts={makeContracts(summary, layer.id)} onOpenPalette={vi.fn()} />,
    );

    const drawerSplitter = screen.getByRole("separator", { name: "Resize the panels" });
    expect(drawerSplitter.getAttribute("aria-valuemax")).toBe(
      String(
        room.width -
          SPLITTER_THICKNESS -
          INSPECTOR_COLLAPSED_WIDTH -
          EDITING_ZONE_BOUNDS.drawer.otherMin,
      ),
    );

    rerender(<EditingMode contracts={makeContracts(summary, null)} onOpenPalette={vi.fn()} />);
    expect(drawerSplitter.getAttribute("aria-valuemax")).toBe(
      String(room.width - SPLITTER_THICKNESS - EDITING_ZONE_BOUNDS.drawer.otherMin),
    );
  });

  it("clamps zones to their floors on a tiny measured room rather than falling back to defaults", () => {
    mockShellRoom(200, 120);
    const layer = sampleLayer();
    const summary = makeProject(layer);
    setLayerSelection(layer.id, [layer.id]);
    setDrawer({ open: true });
    setShellZone(EDITING_ZONES.drawer, { size: 400 });
    setShellZone(EDITING_ZONES.inspector, { size: 420 });

    render(<EditingMode contracts={makeContracts(summary, layer.id)} onOpenPalette={vi.fn()} />);

    expect(
      screen.getByRole("separator", { name: "Resize the panels" }).getAttribute("aria-valuenow"),
    ).toBe(String(EDITING_ZONE_BOUNDS.drawer.min));
    expect(
      screen.getByRole("separator", { name: "Resize the inspector" }).getAttribute("aria-valuenow"),
    ).toBe(String(EDITING_ZONE_BOUNDS.inspector.min));
    expect(
      screen.getByRole("separator", { name: "Resize the timeline" }).getAttribute("aria-valuenow"),
    ).toBe(String(EDITING_ZONE_BOUNDS.timeline.min));
  });
});
