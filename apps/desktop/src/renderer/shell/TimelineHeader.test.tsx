// @vitest-environment jsdom
// Editing timeline header strip (ADR 0053, ADR 0169, ADR 0170):
// composition tabs rendered via shared `PillTabs` on the left (only while a
// Group is open) and `SelectionBar` styled as a segmented strip on the right,
// preserving WAI-ARIA keyboard navigation, context menus, overflow measurement
// across segmented borders/padding, and ADR 0041 focus handoffs.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Group, Scissors, Timer } from "lucide-react";

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return {
    ...actual,
    shellGet: vi.fn().mockResolvedValue({ mode: "editing", zones: {}, drawer_tab: null }),
    shellSet: vi.fn().mockResolvedValue(undefined),
    logEmit: vi.fn().mockResolvedValue(undefined),
    viewStateGet: vi.fn().mockResolvedValue({
      version: 1,
      composition_tabs: [],
      active_composition_id: null,
      preview_render_target_id: null,
      track_heights: {},
      expanded_tracks: [],
    }),
    viewStateSet: vi.fn().mockResolvedValue(undefined),
  };
});
vi.mock("@/bridge/events", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));
vi.mock("../app/PreviewSection", () => ({
  PreviewSection: () => <div data-testid="preview-stub" />,
}));
vi.mock("../timeline/Timeline", () => ({
  Timeline: ({ compositionId }: { compositionId: string | null }) => (
    <div data-testid="timeline-stub" data-composition={compositionId ?? "root"} />
  ),
}));
vi.mock("./EditingDrawer", () => ({
  DrawerPanel: () => <div data-testid="drawer-stub" />,
}));

import i18n from "../i18n";
import { registerCommandProvider, type CommandDef } from "../commands/registry";
import { useFocusRegions } from "../focus/useFocusRegions";
import type { ProjectSummary, TrackSummary } from "../ipc";
import type { PanelContracts } from "../panels/PanelBodies";
import {
  openComposition,
  useCompositionAnchorStore,
} from "../state/compositionAnchorStore";
import { useProjectStore } from "../state/projectStore";
import { clearLayerSelection, setLayerSelection } from "../state/selectionStore";
import {
  compositionFixture,
  groupLayerFixture,
  ROOT_ID,
  summaryFixture,
} from "../testing/summaryFixture";
import { EditingMode } from "./EditingMode";
import { SelectionBar } from "./SelectionBar";
import { resetShellForTests, setShellMode } from "./shellStore";

const here = dirname(fileURLToPath(import.meta.url));
const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");

const GROUP_1 = "comp-group-1";
const GROUP_2 = "comp-group-2";

function clickWithDetail(el: Element, detail: number): void {
  fireEvent(
    el,
    new MouseEvent("click", { detail, bubbles: true, cancelable: true }),
  );
}

function makeTwoGroupProject({ placedTwice = false } = {}): ProjectSummary {
  const g1PlacementA = groupLayerFixture({
    id: "ref-g1-a",
    compositionId: GROUP_1,
    compositionLabel: "Intro",
    tStartUs: 0,
    tEndUs: 2_000_000,
  });
  const g1PlacementB = groupLayerFixture({
    id: "ref-g1-b",
    compositionId: GROUP_1,
    compositionLabel: "Intro",
    tStartUs: 4_000_000,
    tEndUs: 6_000_000,
  });
  const g2Placement = groupLayerFixture({
    id: "ref-g2",
    compositionId: GROUP_2,
    compositionLabel: null,
    tStartUs: 2_000_000,
    tEndUs: 4_000_000,
  });

  const rootTrack: TrackSummary = {
    id: "track-a-roll",
    kind: "Video",
    label: "A roll",
    enabled: true,
    locked: false,
    muted: false,
    solo: false,
    role: "a-roll",
    transient: false,
    layers: placedTwice
      ? [g1PlacementA, g2Placement, g1PlacementB]
      : [g1PlacementA, g2Placement],
  };

  const summary = summaryFixture({
    project_id: "proj-tabs",
    name: "Demo film",
    root: {
      id: ROOT_ID,
      duration_us: 6_000_000,
      tracks: [rootTrack],
    },
    groups: [
      compositionFixture({ id: GROUP_1, label: "Intro", duration_us: 2_000_000 }),
      compositionFixture({ id: GROUP_2, label: null, duration_us: 2_000_000 }),
    ],
  });
  useProjectStore.getState().apply(summary);
  return summary;
}

function makeContracts(summary: ProjectSummary): PanelContracts {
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
    selectedLayerId: null,
    onSelectLayer: vi.fn(),
    onRevealTrack: vi.fn(),
  };
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  resetShellForTests();
  setShellMode("editing");
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  act(() => {
    clearLayerSelection();
    useProjectStore.getState().apply(null);
  });
});

describe("Editing timeline header: composition pill tabs", () => {
  it("stays absent with only the root open and renders PillTabs in both locales once a Group opens", async () => {
    const summary = makeTwoGroupProject();
    render(<EditingMode contracts={makeContracts(summary)} onOpenPalette={vi.fn()} />);

    expect(screen.queryByRole("tablist", { name: "Open compositions" })).toBeNull();

    act(() => {
      openComposition(GROUP_1, "ref-g1-a");
    });

    const tablist = screen.getByRole("tablist", { name: "Open compositions" });
    expect(tablist.className).toContain("app-pill-tabs");
    expect(tablist.className).toContain("editing-composition-tabs");

    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Timeline", "Intro"]);
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("false");
    expect(tabs[0]!.getAttribute("title")).toBe("Demo film");
    expect(tabs[1]!.getAttribute("aria-selected")).toBe("true");
    expect(tabs[1]!.getAttribute("title")).toBe("Demo film › Intro");

    // Root tab has no close button; Group tab has a sibling close button inside one pill capsule.
    expect(within(tablist).queryByRole("button", { name: "Close Timeline" })).toBeNull();
    const closeIntro = within(tablist).getByRole("button", { name: "Close Intro" });
    expect(tabs[1]!.contains(closeIntro)).toBe(false);
    expect(closeIntro.parentElement).toBe(tabs[1]!.parentElement);

    // Every open composition matches `.editing-composition-tab[data-composition-id]` exactly once.
    const compositionIds = [
      ...document.querySelectorAll(".editing-composition-tab[data-composition-id]"),
    ].map((el) => el.getAttribute("data-composition-id"));
    expect(compositionIds).toEqual([ROOT_ID, GROUP_1]);

    await act(async () => {
      await i18n.changeLanguage("ru-RU");
    });
    expect(screen.getByRole("tablist", { name: "Открытые композиции" })).toBe(tablist);
    expect(within(tablist).getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Таймлайн",
      "Intro",
    ]);
    expect(within(tablist).getByRole("button", { name: "Закрыть «Intro»" })).toBe(closeIntro);
  });

  it("navigates composition pills with WAI-ARIA arrow/Home/End keys without leaking to timeline shortcuts", () => {
    const summary = makeTwoGroupProject();
    act(() => {
      openComposition(GROUP_1, "ref-g1-a");
      openComposition(GROUP_2, "ref-g2");
    });

    const leaked = vi.fn();
    window.addEventListener("keydown", leaked);
    try {
      render(<EditingMode contracts={makeContracts(summary)} onOpenPalette={vi.fn()} />);

      const tablist = screen.getByRole("tablist", { name: "Open compositions" });
      const [rootTab, introTab, group2Tab] = within(tablist).getAllByRole("tab");

      // Roving tabindex sits on the active tab (Group 2).
      expect([rootTab!.tabIndex, introTab!.tabIndex, group2Tab!.tabIndex]).toEqual([-1, -1, 0]);

      group2Tab!.focus();
      fireEvent.keyDown(group2Tab!, { key: "ArrowLeft" });
      expect(document.activeElement).toBe(introTab);
      expect(useCompositionAnchorStore.getState().focusedId).toBe(GROUP_1);

      fireEvent.keyDown(introTab!, { key: "Home" });
      expect(document.activeElement).toBe(rootTab);
      expect(useCompositionAnchorStore.getState().focusedId).toBe(ROOT_ID);

      fireEvent.keyDown(rootTab!, { key: "End" });
      expect(document.activeElement).toBe(group2Tab);
      expect(useCompositionAnchorStore.getState().focusedId).toBe(GROUP_2);

      expect(leaked).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", leaked);
    }
  });

  it("releases focus to the timeline zone on mouse tab click and preserves focus on keyboard activation", () => {
    const summary = makeTwoGroupProject();
    act(() => {
      openComposition(GROUP_1, "ref-g1-a");
    });

    render(<EditingMode contracts={makeContracts(summary)} onOpenPalette={vi.fn()} />);
    const zone = document.querySelector<HTMLElement>('[data-focus-region="timeline"]')!;
    const rootTab = screen.getByRole("tab", { name: "Timeline" });
    const introTab = screen.getByRole("tab", { name: "Intro" });

    rootTab.focus();
    clickWithDetail(rootTab, 1);
    expect(useCompositionAnchorStore.getState().focusedId).toBe(ROOT_ID);
    expect(document.activeElement).toBe(zone);

    introTab.focus();
    clickWithDetail(introTab, 0);
    expect(useCompositionAnchorStore.getState().focusedId).toBe(GROUP_1);
    expect(document.activeElement).toBe(introTab);
  });

  it("opens the composition tab context menu on right-click and Shift+F10, offering Switch instance only when placed twice", async () => {
    const summary = makeTwoGroupProject({ placedTwice: true });
    act(() => {
      openComposition(GROUP_1, "ref-g1-a");
    });

    render(<EditingMode contracts={makeContracts(summary)} onOpenPalette={vi.fn()} />);
    const rootTab = screen.getByRole("tab", { name: "Timeline" });
    const introTab = screen.getByRole("tab", { name: "Intro" });

    // Root placed once offers no menu.
    expect(rootTab.hasAttribute("aria-haspopup")).toBe(false);
    fireEvent.contextMenu(rootTab);
    expect(screen.queryByRole("menuitem")).toBeNull();

    // Group placed twice offers both Switch instance and Close.
    expect(introTab.getAttribute("aria-haspopup")).toBe("menu");
    expect(introTab.getAttribute("aria-keyshortcuts")).toBe("Shift+F10");
    introTab.focus();
    fireEvent.keyDown(introTab, { key: "F10", shiftKey: true });

    expect(await screen.findByText("Switch instance")).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Close Intro" })).toBeTruthy();
  });

  it("hands focus to a surviving tab or the timeline zone when closing tabs via keyboard, mouse, or Undo", () => {
    const summary = makeTwoGroupProject();
    act(() => {
      openComposition(GROUP_1, "ref-g1-a");
      openComposition(GROUP_2, "ref-g2");
    });

    render(<EditingMode contracts={makeContracts(summary)} onOpenPalette={vi.fn()} />);
    const zone = document.querySelector<HTMLElement>('[data-focus-region="timeline"]')!;

    // Closing Group 2 via keyboard while 2 tabs remain moves focus to the surviving active tab.
    const closeG2 = screen.getByRole("button", { name: "Close Group 2" });
    closeG2.focus();
    clickWithDetail(closeG2, 0);
    expect(screen.queryByRole("tab", { name: "Group 2" })).toBeNull();
    const survivingActive = screen.getByRole("tab", { name: "Timeline" });
    expect(survivingActive.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(survivingActive);

    // Closing the last Group via keyboard unmounts the strip and hands focus to the timeline zone.
    const closeIntro = screen.getByRole("button", { name: "Close Intro" });
    closeIntro.focus();
    clickWithDetail(closeIntro, 0);
    expect(screen.queryByRole("tablist", { name: "Open compositions" })).toBeNull();
    expect(document.activeElement).toBe(zone);

    // Mouse close also leaves focus on the timeline focus region.
    act(() => {
      openComposition(GROUP_1, "ref-g1-a");
    });
    const closeIntroMouse = screen.getByRole("button", { name: "Close Intro" });
    closeIntroMouse.focus();
    clickWithDetail(closeIntroMouse, 1);
    expect(screen.queryByRole("tablist", { name: "Open compositions" })).toBeNull();
    expect(document.activeElement).toBe(zone);

    // External disappearance of the last Group while its tab holds focus hands focus to the zone.
    act(() => {
      openComposition(GROUP_1, "ref-g1-a");
    });
    const introTab = screen.getByRole("tab", { name: "Intro" });
    introTab.focus();
    expect(document.activeElement).toBe(introTab);
    act(() => {
      // Simulate Undo removing the Group composition from the project summary.
      useProjectStore.getState().apply(
        summaryFixture({
          project_id: "proj-tabs",
          name: "Demo film",
          root: { id: ROOT_ID, duration_us: 6_000_000, tracks: [] },
        }),
      );
    });
    expect(screen.queryByRole("tablist", { name: "Open compositions" })).toBeNull();
    expect(document.activeElement).toBe(zone);
  });

  it("keeps focus in the timeline zone when closing a Group tab from a mouse context menu, and returns focus to the surviving tab for keyboard closes and Delete", async () => {
    const summary = makeTwoGroupProject();
    act(() => {
      openComposition(GROUP_1, "ref-g1-a");
      openComposition(GROUP_2, "ref-g2");
    });

    render(<EditingMode contracts={makeContracts(summary)} onOpenPalette={vi.fn()} />);
    const zone = document.querySelector<HTMLElement>('[data-focus-region="timeline"]')!;
    const group2Tab = screen.getByRole("tab", { name: "Group 2" });

    // Right-clicking Group 2 and clicking "Close Group 2" must hand focus to the
    // timeline zone rather than trapping ArrowLeft/ArrowRight inside the tablist.
    group2Tab.focus();
    fireEvent.contextMenu(group2Tab);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Close Group 2" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole("tab", { name: "Group 2" })).toBeNull();
    expect(document.activeElement).toBe(zone);

    // Reopen Group 2, open its menu via Shift+F10, and close it: keyboard close
    // moves focus to the surviving active tab.
    act(() => {
      openComposition(GROUP_2, "ref-g2");
    });
    const reopenedG2 = screen.getByRole("tab", { name: "Group 2" });
    reopenedG2.focus();
    fireEvent.keyDown(reopenedG2, { key: "F10", shiftKey: true });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Close Group 2" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole("tab", { name: "Group 2" })).toBeNull();
    const survivingActive = screen.getByRole("tab", { name: "Timeline" });
    expect(survivingActive.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(survivingActive);

    // Pressing Delete on a focused Group tab closes it directly and focuses the surviving tab.
    act(() => {
      openComposition(GROUP_2, "ref-g2");
    });
    const deletableG2 = screen.getByRole("tab", { name: "Group 2" });
    deletableG2.focus();
    fireEvent.keyDown(deletableG2, { key: "Delete" });
    expect(screen.queryByRole("tab", { name: "Group 2" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Timeline" }));
  });

  it("wires composition tabs to the timeline section as a WAI-ARIA tabpanel while a Group is open", () => {
    const summary = makeTwoGroupProject();
    act(() => {
      openComposition(GROUP_1, "ref-g1-a");
    });

    render(<EditingMode contracts={makeContracts(summary)} onOpenPalette={vi.fn()} />);
    const rootTab = screen.getByRole("tab", { name: "Timeline" });
    const introTab = screen.getByRole("tab", { name: "Intro" });
    const panel = screen.getByRole("tabpanel");

    expect(panel.classList.contains("timeline")).toBe(true);
    expect(rootTab.getAttribute("aria-controls")).toBe(panel.id);
    expect(introTab.getAttribute("aria-controls")).toBe(panel.id);
    expect(panel.getAttribute("aria-labelledby")).toBe(introTab.id);

    fireEvent.click(rootTab);
    expect(panel.getAttribute("aria-labelledby")).toBe(rootTab.id);
  });

  it("keeps composition switches and closes intact when useFocusRegions listens to focusin", () => {
    function EditingWithFocusRegions({ summary }: { summary: ProjectSummary }) {
      useFocusRegions();
      return <EditingMode contracts={makeContracts(summary)} onOpenPalette={vi.fn()} />;
    }

    const summary = makeTwoGroupProject();
    act(() => {
      openComposition(GROUP_1, "ref-g1-a");
    });

    render(<EditingWithFocusRegions summary={summary} />);
    const zone = document.querySelector<HTMLElement>('[data-focus-region="timeline"]')!;
    expect(useCompositionAnchorStore.getState().focusedId).toBe(GROUP_1);
    expect(zone.getAttribute("data-focus-region-instance")).toBe(GROUP_1);

    // Mouse click on the root tab must switch focus to ROOT_ID and not revert
    // when `blurAfterMouseActivation` focuses the timeline zone.
    const rootTab = screen.getByRole("tab", { name: "Timeline" });
    rootTab.focus();
    clickWithDetail(rootTab, 1);
    expect(useCompositionAnchorStore.getState().focusedId).toBe(ROOT_ID);
    expect(zone.getAttribute("data-focus-region-instance")).toBe(ROOT_ID);
    expect(document.activeElement).toBe(zone);

    // Re-enter Group 1 and close it via mouse click on its close button:
    // the closed Group must not be re-added to anchors by a stale focusin.
    act(() => {
      openComposition(GROUP_1, "ref-g1-a");
    });
    const closeIntroMouse = screen.getByRole("button", { name: "Close Intro" });
    closeIntroMouse.focus();
    clickWithDetail(closeIntroMouse, 1);
    expect(useCompositionAnchorStore.getState().focusedId).toBe(ROOT_ID);
    expect([...useCompositionAnchorStore.getState().anchors.keys()]).toEqual([ROOT_ID]);
    expect(screen.queryByRole("tablist", { name: "Open compositions" })).toBeNull();
    expect(document.activeElement).toBe(zone);

    // Re-enter Group 1 and close the last Group via keyboard Delete:
    // unmounting the tab strip must hand focus to the zone only after
    // `data-focus-region-instance` updates to ROOT_ID.
    act(() => {
      openComposition(GROUP_1, "ref-g1-a");
    });
    const introTab = screen.getByRole("tab", { name: "Intro" });
    introTab.focus();
    fireEvent.keyDown(introTab, { key: "Delete" });
    expect(useCompositionAnchorStore.getState().focusedId).toBe(ROOT_ID);
    expect([...useCompositionAnchorStore.getState().anchors.keys()]).toEqual([ROOT_ID]);
    expect(screen.queryByRole("tablist", { name: "Open compositions" })).toBeNull();
    expect(document.activeElement).toBe(zone);
  });
});

describe("SelectionBar segmented strip behavior", () => {
  const split = vi.fn();
  const group = vi.fn();
  const retime = vi.fn();
  const DEFS: CommandDef[] = [
    {
      id: "splitAtPlayhead",
      actionId: "splitAtPlayhead",
      labelKey: "actions.split_at_playhead",
      selectionBar: { rank: 10, labelKey: "selection_bar.split", icon: () => Scissors },
      run: split,
    },
    {
      id: "groupSelected",
      actionId: "groupSelected",
      labelKey: "actions.group_selected",
      selectionBar: { rank: 40, labelKey: "selection_bar.group", icon: () => Group },
      run: group,
    },
    {
      id: "retimeSelected",
      labelKey: "actions.retime_selected",
      selectionBar: { rank: 60, labelKey: "selection_bar.retime", icon: () => Timer },
      run: retime,
    },
  ];

  let unregister: () => void = () => {};

  beforeEach(() => {
    split.mockClear();
    group.mockClear();
    retime.mockClear();
    unregister = registerCommandProvider(() => DEFS);
  });

  afterEach(() => {
    unregister();
  });

  it("subtracts segmented track border and padding from available room when deciding overflow", () => {
    // Three 28px buttons with 2px gaps need 88px of content room.
    // A 90px header with 2px horizontal track padding (4px) and 1px border (2px)
    // leaves only 84px inside the segmented track, so the third action must move into "…".
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.dataset.testid === "header" ? 90 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("selection-bar-button") ? 28 : 0;
    });
    const realComputedStyle = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
      const style = realComputedStyle(el, pseudo);
      if (el instanceof HTMLElement && el.classList.contains("selection-bar")) {
        const overrides: Record<string, string> = {
          paddingLeft: "2px",
          paddingRight: "2px",
          borderLeftWidth: "1px",
          borderRightWidth: "1px",
          columnGap: "2px",
        };
        return new Proxy(style, {
          get(target, prop) {
            if (typeof prop === "string" && prop in overrides) {
              return overrides[prop];
            }
            const value = Reflect.get(target, prop, target);
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
      }
      return style;
    });

    act(() => setLayerSelection("v1", ["v1"]));
    render(
      <section data-focus-region="timeline" tabIndex={-1}>
        <div data-testid="header">
          <SelectionBar />
        </div>
      </section>,
    );

    const inline = screen.getAllByRole("button").filter((b) => b.dataset.command !== undefined);
    // 84px room holds 1 inline action (28) + gap (2) + "…" button (28) = 58px;
    // 2 inline + "…" would need 88px > 84px.
    expect(inline.map((b) => b.getAttribute("aria-label"))).toEqual(["Split"]);
    expect(screen.getByRole("button", { name: "More selection actions" })).toBeTruthy();
  });

  it("releases focus to the timeline zone on mouse click and keeps focus on keyboard activation", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.dataset.testid === "header" ? 400 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("selection-bar-button") ? 28 : 0;
    });

    act(() => setLayerSelection("v1", ["v1"]));
    render(
      <section data-focus-region="timeline" tabIndex={-1} data-testid="zone">
        <div data-testid="header">
          <SelectionBar />
        </div>
      </section>,
    );

    const zone = screen.getByTestId("zone");
    const splitBtn = screen.getByRole("button", { name: "Split" });

    splitBtn.focus();
    clickWithDetail(splitBtn, 1);
    expect(split).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(zone);

    splitBtn.focus();
    clickWithDetail(splitBtn, 0);
    expect(split).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(splitBtn);
  });

  it("ignores arrow keys bubbling from its open MoreMenu portal", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.dataset.testid === "header" ? 60 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("selection-bar-button") ? 28 : 0;
    });

    act(() => setLayerSelection("v1", ["v1"]));
    render(
      <section data-focus-region="timeline" tabIndex={-1}>
        <div data-testid="header">
          <SelectionBar />
        </div>
      </section>,
    );

    const more = screen.getByRole("button", { name: "More selection actions" });
    fireEvent.click(more);
    const rows = await screen.findAllByRole("menuitem");
    const firstRow = rows[0]!;
    firstRow.focus();
    fireEvent.keyDown(firstRow, { key: "ArrowRight" });
    expect(document.activeElement).toBe(firstRow);
  });
});

describe("Timeline header stylesheet contract", () => {
  it("styles the timeline header on --background with fixed constant height and segmented selection bar", () => {
    const headerRule = shellCss.match(/\.editing-timeline-header\s*\{[^}]*\}/)?.[0] ?? "";
    expect(headerRule).toContain("background: var(--background)");
    expect(headerRule).toContain("min-height: calc(40 * var(--ui-px))");
    expect(headerRule).toContain("align-items: center");
    expect(headerRule).toContain("border-bottom: 1px solid var(--border-soft)");

    const segRule = shellCss.match(/\.selection-bar\s*\{[^}]*\}/)?.[0] ?? "";
    expect(segRule).toContain("background: var(--surface-raised)");
    expect(segRule).toContain("border: 1px solid var(--border-soft)");
    expect(segRule).toContain("border-radius: var(--radius-control)");

    const btnRule = shellCss.match(/\.selection-bar-button\s*\{[^}]*\}/)?.[0] ?? "";
    expect(btnRule).toContain("border-radius: calc(var(--radius-control) - 2px)");

    const tabsRule = shellCss.match(/\.editing-composition-tabs\s*\{[^}]*\}/)?.[0] ?? "";
    expect(tabsRule).toContain("flex: 0 1 auto");

    // Retired pre-pill tab selector must not remain layered in shell.css.
    expect(shellCss).not.toContain(".editing-composition-tab-name");
  });
});
