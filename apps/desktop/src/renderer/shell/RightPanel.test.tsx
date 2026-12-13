// @vitest-environment jsdom
// Unified collapsible right panel frame (ADR 0170): header title and action
// icons, WAI-ARIA pill tabs wired to the panel body, optional pinned footer,
// collapsed right rail with focus handoff (ADR 0041), per-mode collapse
// persistence in `shell.json`, reveal-panel expansion, and en-US / ru-RU copy.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FilterIcon, SearchIcon } from "lucide-react";

import { pillTabId, type PillTabItem } from "@/components/PillTabs";
import { FOCUS_REGION_ATTR } from "../focus/focusRegion";
import {
  normalizeShellDocument,
  shellDocumentDefaults,
  type ShellDocument,
} from "../../shared/shell";
import i18n from "../i18n";
import { usePlaybackStore } from "../state/playbackStore";
import { RightPanel, RightPanelIconButton } from "./RightPanel";
import { revealPanel } from "./revealPanel";
import {
  EDITING_RIGHT_PANEL_ZONE,
  loadShell,
  openScreeningPanel,
  resetShellForTests,
  resetShellLayout,
  rightPanelCollapsedOf,
  SCREENING_RIGHT_PANEL_ZONE,
  setRightPanelCollapsed,
  setShellMode,
  setShellZone,
  toggleRightPanelCollapsed,
  useRightPanelCollapsed,
  useShell,
} from "./shellStore";

const mocks = vi.hoisted(() => ({
  shellGet: vi.fn<() => Promise<ShellDocument>>(),
  shellSet: vi.fn<(doc: ShellDocument) => Promise<ShellDocument>>(async (d) => d),
}));

vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  shellGet: mocks.shellGet,
  shellSet: mocks.shellSet,
}));

const here = dirname(fileURLToPath(import.meta.url));

type DemoTab = "briefs" | "versions" | "activity";

const DEMO_TABS: readonly PillTabItem<DemoTab>[] = [
  { value: "briefs", label: "Briefs" },
  { value: "versions", label: "Versions" },
  { value: "activity", label: "Activity" },
];

function ControlledRightPanel({
  initialCollapsed = false,
  initialTab = "briefs",
  withFocusRegion = false,
  withActions = true,
  withFooter = true,
  onSearch,
}: {
  initialCollapsed?: boolean;
  initialTab?: DemoTab;
  withFocusRegion?: boolean;
  withActions?: boolean;
  withFooter?: boolean;
  onSearch?: () => void;
}) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [tab, setTab] = useState<DemoTab>(initialTab);
  return (
    <RightPanel
      id="demo-right-panel"
      data-testid="demo-right-panel"
      title="Briefs"
      actions={
        withActions ? (
          <RightPanelIconButton
            icon={SearchIcon}
            label="Filter briefs"
            keyShortcuts="Meta+F"
            data-testid="panel-search"
            onClick={onSearch}
          />
        ) : undefined
      }
      tabs={DEMO_TABS}
      activeTab={tab}
      onTabChange={setTab}
      tabsIdPrefix="screening"
      tabPanelId="screening-tabpanel"
      bodyTestId="demo-body"
      collapsed={collapsed}
      onCollapsedChange={setCollapsed}
      focusRegion={withFocusRegion ? "attribute" : undefined}
      footer={
        withFooter ? (
          <div data-testid="demo-footer-actions">
            <button type="button">Approve all</button>
          </div>
        ) : undefined
      }
    >
      <div data-testid={`tab-content-${tab}`}>
        <button type="button" data-testid="body-action">
          Body action ({tab})
        </button>
      </div>
    </RightPanel>
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  resetShellForTests();
  mocks.shellGet.mockReset().mockResolvedValue(shellDocumentDefaults());
  mocks.shellSet.mockReset().mockImplementation(async (d) => d);
});

afterEach(() => {
  cleanup();
  resetShellForTests();
  usePlaybackStore.setState({ transport: null } as never);
});

describe("RightPanel structure, header, tabs, body and footer", () => {
  it("renders title, header action icons, WAI-ARIA pill tabs, body and pinned footer", () => {
    render(<ControlledRightPanel />);

    const panel = screen.getByRole("complementary", { name: "Briefs" });
    expect(panel.id).toBe("demo-right-panel");
    expect(panel.classList.contains("right-panel")).toBe(true);
    expect(panel.hasAttribute("data-collapsed")).toBe(false);

    // Heading defaults to h2 and carries string tooltip for truncated titles.
    const heading = screen.getByRole("heading", { level: 2, name: "Briefs" });
    expect(heading.getAttribute("title")).toBe("Briefs");

    // Header actions sit before the collapse toggle in DOM order.
    const searchBtn = screen.getByTestId("panel-search");
    const toggleBtn = screen.getByTestId("right-panel-toggle");
    expect(
      searchBtn.compareDocumentPosition(toggleBtn) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(searchBtn.getAttribute("aria-label")).toBe("Filter briefs");
    expect(searchBtn.getAttribute("aria-keyshortcuts")).toBe("Meta+F");

    // Pill tabs use PillTabs with deterministic ids wired to the body tabpanel.
    const tablist = screen.getByRole("tablist", { name: "Briefs" });
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Briefs", "Versions", "Activity"]);
    expect(tabs[0]!.id).toBe(pillTabId("screening", "briefs"));
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
    expect(tabs[0]!.getAttribute("aria-controls")).toBe("screening-tabpanel");

    const tabpanel = screen.getByRole("tabpanel");
    expect(tabpanel.id).toBe("screening-tabpanel");
    expect(tabpanel.getAttribute("aria-labelledby")).toBe("screening-tab-briefs");
    expect(tabpanel.tabIndex).toBe(0);
    expect(tabpanel.classList.contains("right-panel-body--scroll")).toBe(true);
    expect(screen.getByTestId("tab-content-briefs")).toBeTruthy();

    // Keyboard arrow navigation walks pill tabs and updates tabpanel aria-labelledby.
    tabs[0]!.focus();
    fireEvent.keyDown(tablist, { key: "ArrowRight" });
    expect(tabs[1]!.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs[1]);
    expect(tabpanel.getAttribute("aria-labelledby")).toBe("screening-tab-versions");
    expect(screen.getByTestId("tab-content-versions")).toBeTruthy();

    // Pinned footer sits below the body inside the panel.
    const footer = screen.getByTestId("right-panel-footer");
    expect(panel.contains(footer)).toBe(true);
    expect(
      tabpanel.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(footer.contains(screen.getByRole("button", { name: "Approve all" }))).toBe(true);
  });

  it("supports titleAs, titleTooltip suppression, non-string titles, and empty actions/footer omission", () => {
    const { rerender } = render(
      <RightPanel
        title={<span>Custom title</span>}
        titleAs="h3"
        titleTooltip=""
        actions={[false, null, "   "]}
        footer={[false, null, "   "]}
        bodyScrolls={false}
        bodyTestId="plain-body"
      >
        <div>Body only</div>
      </RightPanel>,
    );

    const heading = screen.getByRole("heading", { level: 3, name: "Custom title" });
    expect(heading.hasAttribute("title")).toBe(false);
    // Landmark labelled via aria-labelledby when title is a ReactNode and ariaLabel is absent.
    const aside = screen.getByRole("complementary", { name: "Custom title" });
    expect(aside.getAttribute("aria-labelledby")).toBe(heading.id);
    // No actions, no collapse handler, no tabs, no footer -> wrappers are omitted.
    expect(document.querySelector(".right-panel-actions")).toBeNull();
    expect(document.querySelector(".right-panel-tabs")).toBeNull();
    expect(document.querySelector(".right-panel-footer")).toBeNull();
    expect(screen.queryByRole("tabpanel")).toBeNull();

    const body = screen.getByTestId("plain-body");
    expect(body.classList.contains("right-panel-body--scroll")).toBe(false);
    expect(body.hasAttribute("tabindex")).toBe(false);

    // When collapsed without ariaLabel and with a ReactNode title, landmark falls back to generic label.
    rerender(
      <RightPanel title={<span>Custom title</span>} collapsed onCollapsedChange={() => {}}>
        <div>Body only</div>
      </RightPanel>,
    );
    expect(screen.getByRole("complementary", { name: "Side panel" })).toBeTruthy();
  });

  it("wires custom tab ids, omits aria-labelledby when activeTab is unmatched, and supports bodyRole='none'", () => {
    const customTabs: readonly PillTabItem<"a" | "b">[] = [
      { value: "a", label: "Frame", id: "custom-frame-tab" },
      { value: "b", label: "Effects" },
    ];
    const { rerender } = render(
      <RightPanel
        title="Clip.mp4"
        tabs={customTabs}
        activeTab="a"
        onTabChange={() => {}}
        tabsTrailing={<span data-testid="tabs-extra">2</span>}
      >
        <div>Frame controls</div>
      </RightPanel>,
    );

    expect(screen.getByTestId("tabs-extra").textContent).toBe("2");
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe("custom-frame-tab");

    rerender(
      <RightPanel title="Clip.mp4" tabs={customTabs} activeTab={null} onTabChange={() => {}}>
        <div>None selected</div>
      </RightPanel>,
    );
    expect(screen.getByRole("tabpanel").hasAttribute("aria-labelledby")).toBe(false);

    rerender(
      <RightPanel
        title="Clip.mp4"
        tabs={customTabs}
        activeTab="a"
        onTabChange={() => {}}
        bodyRole="none"
      >
        <div data-testid="custom-panels">Custom panels</div>
      </RightPanel>,
    );
    expect(screen.queryByRole("tabpanel")).toBeNull();
    expect(screen.getByRole("tablist")).toBeTruthy();
  });

  it("RightPanelIconButton handles active/disabled states and mouse focus release cleanly", () => {
    const onClick = vi.fn();
    const focusInput = document.createElement("input");
    document.body.appendChild(focusInput);
    try {
      render(
        <RightPanel
          title="Tasks"
          actions={
            <>
              <RightPanelIconButton
                icon={SearchIcon}
                label="Search"
                data-testid="btn-search"
                onClick={() => focusInput.focus()}
              />
              <RightPanelIconButton
                icon={FilterIcon}
                label="Filter"
                active
                ariaPressed
                data-testid="btn-filter"
                onClick={onClick}
              />
              <RightPanelIconButton
                icon={FilterIcon}
                label="Disabled filter"
                disabled
                data-testid="btn-disabled"
                onClick={onClick}
              />
            </>
          }
        >
          <div>Content</div>
        </RightPanel>,
      );

      // Disabled button does not invoke onClick.
      const disabledBtn = screen.getByTestId("btn-disabled") as HTMLButtonElement;
      expect(disabledBtn.disabled).toBe(true);
      fireEvent.click(disabledBtn);
      expect(onClick).not.toHaveBeenCalled();

      // Active toggle releases focus on mouse click, keeps focus on keyboard activation.
      const filterBtn = screen.getByTestId("btn-filter");
      expect(filterBtn.hasAttribute("data-active")).toBe(true);
      expect(filterBtn.getAttribute("aria-pressed")).toBe("true");
      filterBtn.focus();
      fireEvent.click(filterBtn, { detail: 0 });
      expect(document.activeElement).toBe(filterBtn);
      fireEvent.click(filterBtn, { detail: 1 });
      expect(document.activeElement).not.toBe(filterBtn);
      expect(onClick).toHaveBeenCalledTimes(2);

      // When onClick moves focus to an opened input, mouse focus release does not steal it back.
      const searchBtn = screen.getByTestId("btn-search");
      searchBtn.focus();
      fireEvent.click(searchBtn, { detail: 1 });
      expect(document.activeElement).toBe(focusInput);
    } finally {
      focusInput.remove();
    }
  });
});

describe("RightPanel collapsing, focus handoff and focus regions", () => {
  it("collapses to a rail and expands while keeping the toggle DOM element and keyboard focus", () => {
    render(<ControlledRightPanel />);

    const panel = screen.getByTestId("demo-right-panel");
    const toggle = screen.getByTestId("right-panel-toggle");

    expect(toggle.getAttribute("aria-controls")).toBe("demo-right-panel");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.getAttribute("aria-label")).toBe("Collapse panel");

    // Keyboard activation keeps focus on the same button node across collapse & expand.
    toggle.focus();
    fireEvent.click(toggle, { detail: 0 });
    expect(panel.classList.contains("right-panel--collapsed")).toBe(true);
    expect(panel.hasAttribute("data-collapsed")).toBe(true);
    expect(screen.getByTestId("right-panel-toggle")).toBe(toggle);
    expect(document.activeElement).toBe(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-label")).toBe("Expand panel");
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.queryByTestId("panel-search")).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByTestId("demo-body")).toBeNull();
    expect(screen.queryByTestId("right-panel-footer")).toBeNull();

    // Expanding restores title, actions, tabs, body and footer on the same toggle button.
    fireEvent.click(toggle, { detail: 0 });
    expect(panel.hasAttribute("data-collapsed")).toBe(false);
    expect(screen.getByTestId("right-panel-toggle")).toBe(toggle);
    expect(document.activeElement).toBe(toggle);
    expect(screen.getByRole("heading", { name: "Briefs" })).toBeTruthy();
    expect(screen.getByTestId("panel-search")).toBeTruthy();
    expect(screen.getByRole("tablist")).toBeTruthy();
    expect(screen.getByTestId("right-panel-footer")).toBeTruthy();

    // Pointer click releases focus so no ring lingers.
    toggle.focus();
    fireEvent.click(toggle, { detail: 1 });
    expect(panel.hasAttribute("data-collapsed")).toBe(true);
    expect(document.activeElement).not.toBe(toggle);
  });

  it("hands focus to the expand toggle when collapsed externally while an inner control is focused", () => {
    function ExternalCollapseHarness() {
      const [collapsed, setCollapsed] = useState(false);
      return (
        <>
          <button type="button" data-testid="external-collapse" onClick={() => setCollapsed(true)}>
            Collapse externally
          </button>
          <button type="button" data-testid="external-expand" onClick={() => setCollapsed(false)}>
            Expand externally
          </button>
          <RightPanel
            title="Inspector"
            actions={<RightPanelIconButton icon={SearchIcon} label="Find" data-testid="hdr-find" />}
            tabs={DEMO_TABS}
            activeTab="briefs"
            onTabChange={() => {}}
            collapsed={collapsed}
            onCollapsedChange={setCollapsed}
          >
            <button type="button" data-testid="inner-control">
              Inner control
            </button>
          </RightPanel>
        </>
      );
    }

    render(<ExternalCollapseHarness />);

    // Case 1: focus inside body -> moves to toggle on collapse.
    screen.getByTestId("inner-control").focus();
    expect(document.activeElement).toBe(screen.getByTestId("inner-control"));
    fireEvent.click(screen.getByTestId("external-collapse"));
    expect(document.activeElement).toBe(screen.getByTestId("right-panel-toggle"));

    // Case 2: focus inside header action button -> moves to toggle on collapse.
    fireEvent.click(screen.getByTestId("external-expand"));
    screen.getByTestId("hdr-find").focus();
    expect(document.activeElement).toBe(screen.getByTestId("hdr-find"));
    fireEvent.click(screen.getByTestId("external-collapse"));
    expect(document.activeElement).toBe(screen.getByTestId("right-panel-toggle"));
  });

  it("does not steal focus when the panel unmounts completely while expanded", () => {
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    try {
      const { unmount } = render(
        <RightPanel title="Inspector" collapsed={false} onCollapsedChange={() => {}}>
          <button type="button" data-testid="inner-btn">
            Edit
          </button>
        </RightPanel>,
      );
      outside.focus();
      unmount();
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });

  it("applies focusRegion only while expanded and blurs cleanly on mouse collapse", () => {
    render(<ControlledRightPanel withFocusRegion />);
    const panel = screen.getByTestId("demo-right-panel");
    const toggle = screen.getByTestId("right-panel-toggle");

    expect(panel.getAttribute(FOCUS_REGION_ATTR)).toBe("attribute");
    expect(panel.tabIndex).toBe(-1);

    // Mouse collapse must blur cleanly and NOT re-focus the panel or toggle.
    toggle.focus();
    fireEvent.click(toggle, { detail: 1 });
    expect(panel.hasAttribute(FOCUS_REGION_ATTR)).toBe(false);
    expect(panel.hasAttribute("tabindex")).toBe(false);
    expect(document.activeElement).not.toBe(toggle);
    expect(document.activeElement).not.toBe(panel);

    // Expanding restores the focus region.
    fireEvent.click(toggle, { detail: 1 });
    expect(panel.getAttribute(FOCUS_REGION_ATTR)).toBe("attribute");
    expect(panel.tabIndex).toBe(-1);
  });
});

describe("right panel collapse persistence (shell.json) and revealPanel", () => {
  it("persists collapsed state per mode, preserves inspector width, and skips redundant writes", () => {
    const defaults = shellDocumentDefaults();
    expect(rightPanelCollapsedOf(defaults, SCREENING_RIGHT_PANEL_ZONE)).toBe(false);
    expect(rightPanelCollapsedOf(defaults, EDITING_RIGHT_PANEL_ZONE)).toBe(false);

    // Already expanded -> no-op, no IPC write.
    setRightPanelCollapsed(SCREENING_RIGHT_PANEL_ZONE, false);
    setRightPanelCollapsed(EDITING_RIGHT_PANEL_ZONE, false);
    expect(mocks.shellSet).not.toHaveBeenCalled();

    // Dragged inspector width survives collapsing and expanding.
    setShellZone(EDITING_RIGHT_PANEL_ZONE, { size: 380 });
    mocks.shellSet.mockClear();

    setRightPanelCollapsed(EDITING_RIGHT_PANEL_ZONE, true);
    expect(rightPanelCollapsedOf(useShell.getState().doc, EDITING_RIGHT_PANEL_ZONE)).toBe(true);
    expect(rightPanelCollapsedOf(useShell.getState().doc, SCREENING_RIGHT_PANEL_ZONE)).toBe(false);
    expect(mocks.shellSet).toHaveBeenCalledTimes(1);
    const written = mocks.shellSet.mock.calls[0]![0];
    expect(written.zones[EDITING_RIGHT_PANEL_ZONE]).toEqual({ size: 380, collapsed: true });

    // Repeating same value writes nothing.
    setRightPanelCollapsed(EDITING_RIGHT_PANEL_ZONE, true);
    expect(mocks.shellSet).toHaveBeenCalledTimes(1);

    // Round-trips cleanly through normalizeShellDocument.
    const reloaded = normalizeShellDocument(JSON.parse(JSON.stringify(written)));
    expect(rightPanelCollapsedOf(reloaded, EDITING_RIGHT_PANEL_ZONE)).toBe(true);
    expect(reloaded.zones[EDITING_RIGHT_PANEL_ZONE]).toEqual({ size: 380, collapsed: true });

    // Toggle expands while keeping size.
    toggleRightPanelCollapsed(EDITING_RIGHT_PANEL_ZONE);
    expect(rightPanelCollapsedOf(useShell.getState().doc, EDITING_RIGHT_PANEL_ZONE)).toBe(false);
    expect(useShell.getState().doc.zones[EDITING_RIGHT_PANEL_ZONE]).toEqual({
      size: 380,
      collapsed: false,
    });
  });

  it("restores collapsed state on loadShell, repairs malformed values, and expands on resetShellLayout", async () => {
    mocks.shellGet.mockResolvedValue({
      ...shellDocumentDefaults(),
      mode: "screening",
      zones: { [SCREENING_RIGHT_PANEL_ZONE]: { collapsed: true } },
    });
    await loadShell();
    expect(rightPanelCollapsedOf(useShell.getState().doc, SCREENING_RIGHT_PANEL_ZONE)).toBe(true);

    // Hook reacts to store updates.
    function Probe() {
      const collapsed = useRightPanelCollapsed(SCREENING_RIGHT_PANEL_ZONE);
      return <span data-testid="probe">{String(collapsed)}</span>;
    }
    render(<Probe />);
    expect(screen.getByTestId("probe").textContent).toBe("true");

    // Reset layout expands collapsed panels while keeping the active mode.
    act(() => resetShellLayout());
    expect(screen.getByTestId("probe").textContent).toBe("false");
    expect(useShell.getState().doc.mode).toBe("screening");
    expect(useShell.getState().doc.zones).toEqual({});

    // Malformed collapsed flag in shell.json degrades to expanded.
    const repaired = normalizeShellDocument({
      version: 1,
      mode: "screening",
      zones: { [SCREENING_RIGHT_PANEL_ZONE]: { collapsed: "nope" } },
      drawer_tab: null,
    });
    expect(rightPanelCollapsedOf(repaired, SCREENING_RIGHT_PANEL_ZONE)).toBe(false);
  });

  it("openScreeningPanel and revealPanel expand a collapsed right panel in a single write", () => {
    const pause = vi.fn();
    usePlaybackStore.setState({ transport: { pause } } as never);

    setRightPanelCollapsed(SCREENING_RIGHT_PANEL_ZONE, true);
    setRightPanelCollapsed(EDITING_RIGHT_PANEL_ZONE, true);
    mocks.shellSet.mockClear();

    // Revealing inspector in Editing expands Editing's right panel.
    revealPanel("attribute");
    expect(rightPanelCollapsedOf(useShell.getState().doc, EDITING_RIGHT_PANEL_ZONE)).toBe(false);
    expect(mocks.shellSet).toHaveBeenCalledTimes(1);

    // Revealing Agent from Editing switches to Screening, opens Activity, pauses playback,
    // and expands Screening's collapsed right panel in one write.
    mocks.shellSet.mockClear();
    revealPanel("agent");
    expect(useShell.getState().doc.mode).toBe("screening");
    expect(useShell.getState().screeningTab).toBe("activity");
    expect(rightPanelCollapsedOf(useShell.getState().doc, SCREENING_RIGHT_PANEL_ZONE)).toBe(false);
    expect(pause).toHaveBeenCalledTimes(1);
    expect(mocks.shellSet).toHaveBeenCalledTimes(1);

    // Collapsing again in Screening and revealing History expands without pausing.
    setRightPanelCollapsed(SCREENING_RIGHT_PANEL_ZONE, true);
    mocks.shellSet.mockClear();
    pause.mockClear();
    revealPanel("history");
    expect(useShell.getState().screeningTab).toBe("versions");
    expect(rightPanelCollapsedOf(useShell.getState().doc, SCREENING_RIGHT_PANEL_ZONE)).toBe(false);
    expect(pause).not.toHaveBeenCalled();
    expect(mocks.shellSet).toHaveBeenCalledTimes(1);

    // Already in Screening and expanded: openScreeningPanel switches tab without writing shell.json.
    mocks.shellSet.mockClear();
    setShellMode("screening");
    openScreeningPanel("briefs");
    expect(useShell.getState().screeningTab).toBe("briefs");
    expect(mocks.shellSet).not.toHaveBeenCalled();
  });
});

describe("RightPanel localization and CSS contracts", () => {
  it("localizes toggle labels and shortcut tooltips in en-US and ru-RU", async () => {
    const { rerender } = render(
      <RightPanel
        title="Briefs"
        collapsed={false}
        onCollapsedChange={() => {}}
        toggleShortcut="⇧⌘I"
        toggleKeyShortcuts="Shift+Meta+I"
      >
        <div>Body</div>
      </RightPanel>,
    );

    let toggle = screen.getByTestId("right-panel-toggle");
    expect(toggle.getAttribute("aria-label")).toBe("Collapse panel");
    expect(toggle.getAttribute("title")).toBe("Collapse panel (⇧⌘I)");
    expect(toggle.getAttribute("aria-keyshortcuts")).toBe("Shift+Meta+I");

    await act(async () => {
      await i18n.changeLanguage("ru-RU");
    });
    rerender(
      <RightPanel
        title="Задачи"
        collapsed={false}
        onCollapsedChange={() => {}}
        toggleShortcut="⇧⌘I"
      >
        <div>Body</div>
      </RightPanel>,
    );
    toggle = screen.getByTestId("right-panel-toggle");
    expect(toggle.getAttribute("aria-label")).toBe("Свернуть панель");
    expect(toggle.getAttribute("title")).toBe("Свернуть панель (⇧⌘I)");

    rerender(
      <RightPanel title={<span>Задачи</span>} collapsed onCollapsedChange={() => {}}>
        <div>Body</div>
      </RightPanel>,
    );
    toggle = screen.getByTestId("right-panel-toggle");
    expect(toggle.getAttribute("aria-label")).toBe("Развернуть панель");
    expect(toggle.getAttribute("title")).toBe("Развернуть панель");
    expect(screen.getByRole("complementary", { name: "Правая панель" })).toBeTruthy();
  });

  it("enforces right-panel token and layout contracts in shell.css", () => {
    const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");

    const panelRule = shellCss.match(/\.right-panel\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(panelRule).toContain("overflow: clip;");
    expect(panelRule).toContain("background: var(--background);");
    expect(panelRule).toContain("border-left: 1px solid var(--border-soft);");

    const collapsedRule = shellCss.match(/\.right-panel--collapsed\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(collapsedRule).toContain("var(--ui-px)");

    const titleRule =
      shellCss.match(/\.right-panel-header\s*>\s*\.right-panel-title\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(titleRule).toContain("font-size: var(--font-size-title);");
    expect(titleRule).toContain("text-overflow: ellipsis;");
    expect(titleRule).not.toContain("--font-display");
    expect(titleRule).not.toContain("uppercase");

    const btnRule =
      shellCss.match(/\.right-panel-actions\s+\.right-panel-icon-button\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(btnRule).toContain("border-radius: var(--radius-control);");
    expect(btnRule).toContain("var(--ui-px)");
  });
});
