// @vitest-environment jsdom
// Floating sidebar as an ADR 0041 focus region (ADR 0170): DOM region markup,
// Tab traversal order, pointer-release & blur-commit, unmount focus handoff,
// Ctrl+Shift+. / Ctrl+Shift+, cycling, Editing-only Backquote maximise, and
// strict ActionDef.scope gating.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { AppInput } from "../components/AppInput";
import { FOCUS_REGION_ATTR, SIDEBAR_FOCUS_REGION } from "../focus/focusRegion";
import {
  activeRegion,
  isFocusRegion,
  setActiveRegion,
} from "../focus/focusRegionStore";
import { useFocusRegions } from "../focus/useFocusRegions";
import i18n from "../i18n";
import { ShortcutBindingsProvider } from "../shortcuts/bindings-context";
import { parseBinding } from "../shortcuts/match";
import { useShortcuts, type HandlerMap } from "../shortcuts/useShortcuts";
import { focusedCompositionId } from "../state/compositionAnchorStore";
import { useProjectStore } from "../state/projectStore";
import { compositionFixture, ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import { subSelectionDeleteYields } from "../timeline/subSelectionDelete";
import { DrawerRail } from "./EditingDrawer";
import {
  focusAdjacentZone,
  restoreMaximizedZone,
  toggleMaximizeZone,
  useMaximizedZone,
} from "./editingZones";
import { ModeSwitch } from "./ModeSwitch";
import { PANEL_KINDS } from "./panelKinds";
import { ShellFrame } from "./ShellFrame";
import { SidebarCollapseButton } from "./SidebarCollapseButton";
import {
  resetShellForTests,
  setShellMode,
  setSidebarCollapsed,
  toggleSidebarCollapsed,
  useShellMode,
  useSidebarCollapsed,
} from "./shellStore";
import type { ShellDocument } from "../../shared/shell";

const mocks = vi.hoisted(() => ({
  shellGet: vi.fn<() => Promise<ShellDocument>>(),
  shellSet: vi.fn<(doc: ShellDocument) => Promise<ShellDocument>>(async (d) => d),
  logEmit: vi.fn(() => Promise.resolve()),
}));

vi.mock("../panels/PanelBodies", () => {
  const body = (kind: string) => () => <div data-testid={`body-${kind}`} />;
  return {
    MediaPanelBody: body("media"),
    TransitionsPanelBody: body("transitions"),
    FiltersPanelBody: body("filters"),
    CaptionPanelBody: body("caption"),
    MarkerPanelBody: body("marker"),
    RoleMixerPanelBody: body("role-mixer"),
    ShotsPanelBody: body("shots"),
    PlayheadPanelBody: body("playhead"),
    HistoryPanelBody: body("history"),
  };
});

vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  shellGet: mocks.shellGet,
  shellSet: mocks.shellSet,
  logEmit: mocks.logEmit,
}));

// jsdom does not implement PointerEvent; alias to MouseEvent as in useFocusRegions.test.tsx.
if (typeof window !== "undefined" && !window.PointerEvent) {
  (window as unknown as Record<string, unknown>).PointerEvent = window.MouseEvent;
}

const here = dirname(fileURLToPath(import.meta.url));

function dispatchBinding(target: Element, binding: string): KeyboardEvent {
  const parsed = parseBinding(binding);
  const ev = new KeyboardEvent("keydown", {
    key: parsed.key,
    ...(parsed.code ? { code: parsed.code } : {}),
    ctrlKey: parsed.ctrl,
    metaKey: parsed.meta,
    shiftKey: parsed.shift,
    altKey: parsed.alt,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(ev);
  return ev;
}

const TABBABLE_SELECTOR =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]';

/** Elements participating in sequential Tab traversal (`tabIndex >= 0`) inside
 *  `root` in DOM tree order, excluding hidden subtrees. */
function tabOrderOf(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR)).filter(
    (el) => el.tabIndex >= 0 && el.closest("[hidden], [data-zone-hidden], [inert]") === null,
  );
}

interface EditorHarnessProps {
  showDrawer?: boolean;
  showInspector?: boolean;
  sidebarInput?: boolean;
  onInspectorCommit?: (value: string) => void;
  extraHandlers?: HandlerMap;
}

function EditorHarness({
  showDrawer = true,
  showInspector = true,
  sidebarInput = false,
  onInspectorCommit = () => {},
  extraHandlers = {},
}: EditorHarnessProps) {
  useFocusRegions();
  const mode = useShellMode();
  const collapsed = useSidebarCollapsed();
  const maximized = useMaximizedZone((s) => s.region);
  const [text, setText] = useState("initial");
  const cancelling = useRef(false);

  const handlers: HandlerMap = {
    focusNextPanel: () => focusAdjacentZone(1),
    focusPreviousPanel: () => focusAdjacentZone(-1),
    toggleMaximizePanel: toggleMaximizeZone,
    restoreMaximizedPanel: restoreMaximizedZone,
    toggleSidebar: toggleSidebarCollapsed,
    goToScreening: () => setShellMode("screening"),
    goToEditing: () => setShellMode("editing"),
    ...extraHandlers,
  };
  useShortcuts({ handlers, screening: mode === "screening" });

  const shows = (region: string) => maximized === null || maximized === region;
  const hiddenIf = (hidden: boolean) => (hidden ? { "data-zone-hidden": "" } : {});

  return (
    <ShortcutBindingsProvider overrides={{}}>
      <ShellFrame
        className="app"
        sidebarLabel="Sidebar"
        sidebarCollapsed={collapsed}
        sidebarTopBar={<SidebarCollapseButton />}
        sidebarBody={
          <>
            <ModeSwitch collapsed={collapsed} />
            <DrawerRail collapsed={collapsed} />
            <div data-testid="sidebar-dead-space">
              <div
                data-testid="sidebar-cancelled-press"
                onPointerDown={(e) => e.preventDefault()}
              />
            </div>
            {sidebarInput && (
              <AppInput
                value={text}
                ariaLabel="Sidebar filter"
                onValueChange={setText}
                onCancel={() => setText("initial")}
              />
            )}
          </>
        }
        header={
          <header className="app-header">
            <button type="button" data-testid="header-action">
              Header action
            </button>
          </header>
        }
        footer={
          <footer>
            <button type="button" data-testid="footer-action">
              Footer action
            </button>
          </footer>
        }
      >
        {mode === "editing" ? (
          <div className="editing-shell">
            {showDrawer && shows("media") && (
              <section
                className="editing-zone editing-drawer-panel"
                tabIndex={-1}
                data-testid="zone-media"
                {...{ [FOCUS_REGION_ATTR]: "media" }}
              >
                <button type="button" data-testid="media-action">
                  Media action
                </button>
              </section>
            )}
            <section
              className="editing-zone editing-preview"
              tabIndex={-1}
              data-testid="zone-preview"
              {...{ [FOCUS_REGION_ATTR]: "preview" }}
              {...hiddenIf(!shows("preview"))}
            >
              <button type="button" data-testid="preview-action">
                Preview action
              </button>
            </section>
            {showInspector && shows("attribute") && (
              <aside
                className="editing-zone editing-inspector"
                tabIndex={-1}
                data-testid="zone-attribute"
                {...{ [FOCUS_REGION_ATTR]: "attribute" }}
              >
                <AppInput
                  value={text}
                  ariaLabel="Clip name"
                  onValueChange={setText}
                  onBlur={() => {
                    if (cancelling.current) {
                      cancelling.current = false;
                      return;
                    }
                    onInspectorCommit(text);
                  }}
                  onCancel={() => {
                    cancelling.current = true;
                    setText("initial");
                  }}
                />
              </aside>
            )}
            <section
              className="editing-zone editing-timeline"
              tabIndex={-1}
              data-testid="zone-timeline"
              data-focus-region-instance={ROOT_ID}
              {...{ [FOCUS_REGION_ATTR]: "timeline" }}
              {...hiddenIf(!shows("timeline"))}
            >
              <button type="button" data-testid="timeline-action">
                Timeline action
              </button>
            </section>
          </div>
        ) : (
          <div className="screening-shell">
            <button type="button" data-testid="screening-action">
              Screening action
            </button>
          </div>
        )}
      </ShellFrame>
    </ShortcutBindingsProvider>
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  setActiveRegion(null);
  restoreMaximizedZone();
  resetShellForTests();
  useProjectStore.getState().apply(null);
  mocks.shellSet.mockReset().mockImplementation(async (d) => d);
  mocks.logEmit.mockClear();
});

afterEach(() => {
  cleanup();
  setActiveRegion(null);
  restoreMaximizedZone();
  resetShellForTests();
  useProjectStore.getState().apply(null);
});

describe("Sidebar focus region contract (ADR 0041, ADR 0170)", () => {
  it("marks the floating sidebar as a focus region without adding it to PANEL_KINDS", () => {
    expect(isFocusRegion(SIDEBAR_FOCUS_REGION)).toBe(true);
    expect(isFocusRegion("timeline")).toBe(true);
    expect(isFocusRegion("not-a-region")).toBe(false);
    expect(isFocusRegion(null)).toBe(false);
    expect(PANEL_KINDS).not.toContain(SIDEBAR_FOCUS_REGION);

    render(<EditorHarness />);
    const sidebar = screen.getByTestId("shell-sidebar");
    expect(sidebar.getAttribute(FOCUS_REGION_ATTR)).toBe(SIDEBAR_FOCUS_REGION);
    expect(sidebar.tabIndex).toBe(-1);

    const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");
    expect(shellCss).toMatch(
      /\.shell-sidebar:focus,\s*\.shell-sidebar:focus-visible\s*\{[^}]*outline:\s*none;/s,
    );
  });

  it("places sidebar controls first in Tab order while keeping the region container out of Tab stops", () => {
    const { container } = render(<EditorHarness />);
    const sidebar = screen.getByTestId("shell-sidebar");
    const order = tabOrderOf(container);

    // The region container itself (`tabIndex={-1}`) is never a Tab stop.
    expect(order).not.toContain(sidebar);

    const collapse = screen.getByTestId("shell-sidebar-toggle");
    const directing = screen.getByTestId("shell-mode-screening");
    const editing = screen.getByTestId("shell-mode-editing");
    const drawerToggle = screen.getByRole("button", { name: "Collapse the panels" });
    const mediaTab = screen.getByRole("tab", { name: "Media Pool" });
    const headerAction = screen.getByTestId("header-action");
    const mediaAction = screen.getByTestId("media-action");
    const previewAction = screen.getByTestId("preview-action");
    const clipName = screen.getByLabelText("Clip name");
    const timelineAction = screen.getByTestId("timeline-action");
    const footerAction = screen.getByTestId("footer-action");

    // Exact sequential Tab order across the whole frame: sidebar controls →
    // content header → Editing zones → footer, with Library exposing one Tab stop.
    expect(order).toEqual([
      collapse,
      directing,
      editing,
      drawerToggle,
      mediaTab,
      headerAction,
      mediaAction,
      previewAction,
      clipName,
      timelineAction,
      footerAction,
    ]);

    // When the sidebar region root holds programmatic focus, the very next
    // tabbable descendant in document order is the sidebar's first control.
    const followingSidebar = order.filter(
      (el) => (sidebar.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    );
    expect(followingSidebar[0]).toBe(collapse);

    // Collapsing the sidebar drops the Library-column toggle while keeping
    // sidebar controls first before content header and zones.
    act(() => setSidebarCollapsed(true));
    expect(tabOrderOf(container)).toEqual([
      collapse,
      directing,
      editing,
      mediaTab,
      headerAction,
      mediaAction,
      previewAction,
      clipName,
      timelineAction,
      footerAction,
    ]);
  });

  it("releases a focused field into the sidebar on pointerdown (plain and cancelled) and commits the edit", () => {
    const onCommit = vi.fn();
    render(<EditorHarness onInspectorCommit={onCommit} />);
    const input = screen.getByLabelText("Clip name") as HTMLInputElement;
    const sidebar = screen.getByTestId("shell-sidebar");

    // Plain press on non-focusable sidebar space.
    input.focus();
    expect(activeRegion()).toBe("attribute");
    fireEvent.change(input, { target: { value: "first" } });
    fireEvent.pointerDown(screen.getByTestId("sidebar-dead-space"), { button: 0 });
    expect(document.activeElement).toBe(sidebar);
    expect(activeRegion()).toBe("sidebar");
    expect(onCommit).toHaveBeenCalledWith("first");

    // Press whose target cancels pointerdown (capture listener still releases).
    input.focus();
    fireEvent.change(input, { target: { value: "updated" } });
    fireEvent.pointerDown(screen.getByTestId("sidebar-cancelled-press"), { button: 0 });

    expect(document.activeElement).toBe(sidebar);
    expect(activeRegion()).toBe("sidebar");
    expect(onCommit).toHaveBeenCalledWith("updated");
  });

  it("returns mouse-clicked sidebar controls to the sidebar region and preserves focusedCompositionId", () => {
    const GROUP_ID = "comp-group";
    useProjectStore
      .getState()
      .apply(summaryFixture({ groups: [compositionFixture({ id: GROUP_ID })] }));

    render(<EditorHarness />);
    const sidebar = screen.getByTestId("shell-sidebar");
    const timeline = screen.getByTestId("zone-timeline");
    timeline.focus();
    expect(activeRegion()).toBe("timeline");
    expect(focusedCompositionId()).toBe(ROOT_ID);

    // Mouse click on the topbar collapse button hands focus to the sidebar region, not body.
    const toggle = screen.getByTestId("shell-sidebar-toggle");
    toggle.focus();
    fireEvent.click(toggle, { detail: 1 });
    expect(document.activeElement).toBe(sidebar);
    expect(activeRegion()).toBe("sidebar");
    expect(focusedCompositionId()).toBe(ROOT_ID);

    // Mouse click on a sidebar mode row also keeps focus on the sidebar region.
    const editing = screen.getByTestId("shell-mode-editing");
    editing.focus();
    fireEvent.click(editing, { detail: 1 });
    expect(document.activeElement).toBe(sidebar);
    expect(activeRegion()).toBe("sidebar");
  });

  it("releases an input inside the sidebar back to the sidebar region on Escape", async () => {
    render(<EditorHarness sidebarInput />);
    const filter = screen.getByLabelText("Sidebar filter") as HTMLInputElement;
    const sidebar = screen.getByTestId("shell-sidebar");

    filter.focus();
    expect(activeRegion()).toBe("sidebar");
    fireEvent.change(filter, { target: { value: "query" } });

    await act(async () => {
      fireEvent.keyDown(filter, { key: "Escape" });
    });

    await vi.waitFor(() => expect(document.activeElement).toBe(sidebar));
    expect(filter.value).toBe("initial");
    expect(activeRegion()).toBe("sidebar");
  });

  it("hands focus to the sidebar region when the focused Library toggle unmounts on sidebar collapse or mode switch", () => {
    render(<EditorHarness />);
    const sidebar = screen.getByTestId("shell-sidebar");

    // Collapsing the sidebar via Mod+Shift+B unmounts the Library-column toggle.
    const drawerToggle = screen.getByRole("button", { name: "Collapse the panels" });
    drawerToggle.focus();
    expect(document.activeElement).toBe(drawerToggle);

    act(() => {
      dispatchBinding(drawerToggle, "Mod+Shift+B");
    });
    expect(screen.queryByRole("button", { name: "Collapse the panels" })).toBeNull();
    expect(document.activeElement).toBe(sidebar);
    expect(activeRegion()).toBe("sidebar");

    // Re-expand, focus the toggle again, and switch to Directing via Mod+1.
    act(() => setSidebarCollapsed(false));
    const toggleAgain = screen.getByRole("button", { name: "Collapse the panels" });
    toggleAgain.focus();
    act(() => {
      dispatchBinding(toggleAgain, "Mod+1");
    });
    expect(document.activeElement).toBe(sidebar);
    expect(activeRegion()).toBe("sidebar");
  });
});

describe("Zone cycling (Ctrl+Shift+. / Ctrl+Shift+,) and maximise", () => {
  it("cycles sidebar and Editing zones forward and backward in DOM order", () => {
    render(<EditorHarness />);
    const sidebar = screen.getByTestId("shell-sidebar");
    const media = screen.getByTestId("zone-media");
    const preview = screen.getByTestId("zone-preview");
    const attribute = screen.getByTestId("zone-attribute");
    const timeline = screen.getByTestId("zone-timeline");

    // From outside every region (header), forward lands on sidebar first.
    screen.getByTestId("header-action").focus();
    expect(activeRegion()).toBeNull();

    dispatchBinding(document.activeElement!, "Ctrl+Shift+Period");
    expect(document.activeElement).toBe(sidebar);
    expect(activeRegion()).toBe("sidebar");

    dispatchBinding(document.activeElement!, "Ctrl+Shift+Period");
    expect(document.activeElement).toBe(media);
    expect(activeRegion()).toBe("media");

    dispatchBinding(document.activeElement!, "Ctrl+Shift+Period");
    expect(document.activeElement).toBe(preview);
    expect(activeRegion()).toBe("preview");

    dispatchBinding(document.activeElement!, "Ctrl+Shift+Period");
    expect(document.activeElement).toBe(attribute);
    expect(activeRegion()).toBe("attribute");

    dispatchBinding(document.activeElement!, "Ctrl+Shift+Period");
    expect(document.activeElement).toBe(timeline);
    expect(activeRegion()).toBe("timeline");

    // Wraps cleanly back to sidebar.
    dispatchBinding(document.activeElement!, "Ctrl+Shift+Period");
    expect(document.activeElement).toBe(sidebar);
    expect(activeRegion()).toBe("sidebar");

    // Reverse wraps from sidebar to timeline, then walks back through Editing zones.
    dispatchBinding(document.activeElement!, "Ctrl+Shift+Comma");
    expect(document.activeElement).toBe(timeline);

    dispatchBinding(document.activeElement!, "Ctrl+Shift+Comma");
    expect(document.activeElement).toBe(attribute);

    dispatchBinding(document.activeElement!, "Ctrl+Shift+Comma");
    expect(document.activeElement).toBe(preview);

    dispatchBinding(document.activeElement!, "Ctrl+Shift+Comma");
    expect(document.activeElement).toBe(media);

    dispatchBinding(document.activeElement!, "Ctrl+Shift+Comma");
    expect(document.activeElement).toBe(sidebar);
  });

  it("steps cleanly from a focused descendant control inside the sidebar and wraps from outside backwards", () => {
    render(<EditorHarness showDrawer={false} showInspector={false} />);
    const preview = screen.getByTestId("zone-preview");
    const timeline = screen.getByTestId("zone-timeline");

    // From outside every region, Ctrl+Shift+, enters at the last region (timeline).
    screen.getByTestId("header-action").focus();
    dispatchBinding(document.activeElement!, "Ctrl+Shift+Comma");
    expect(document.activeElement).toBe(timeline);

    // From a button inside the sidebar, forward goes to preview and backward wraps to timeline.
    const modeEditing = screen.getByTestId("shell-mode-editing");
    modeEditing.focus();
    dispatchBinding(modeEditing, "Ctrl+Shift+Period");
    expect(document.activeElement).toBe(preview);

    modeEditing.focus();
    dispatchBinding(modeEditing, "Ctrl+Shift+Comma");
    expect(document.activeElement).toBe(timeline);
  });

  it("cycles only visible regions when a zone is maximised and never maximises the sidebar", () => {
    render(<EditorHarness />);
    const sidebar = screen.getByTestId("shell-sidebar");
    const preview = screen.getByTestId("zone-preview");

    // Pressing Backquote while focused or hovered inside the sidebar does nothing.
    sidebar.focus();
    const hoverSpy = vi
      .spyOn(sidebar, "matches")
      .mockImplementation((selector) => selector === ":hover");
    try {
      dispatchBinding(sidebar, "Backquote");
      expect(useMaximizedZone.getState().region).toBeNull();
    } finally {
      hoverSpy.mockRestore();
    }

    // Pressing Backquote on an Editing zone maximises that zone.
    preview.focus();
    act(() => {
      dispatchBinding(preview, "Backquote");
    });
    expect(useMaximizedZone.getState().region).toBe("preview");

    // Hidden zones are skipped; cycling bounces between sidebar and preview.
    dispatchBinding(preview, "Ctrl+Shift+Period");
    expect(document.activeElement).toBe(sidebar);
    dispatchBinding(sidebar, "Ctrl+Shift+Period");
    expect(document.activeElement).toBe(preview);

    // Pressing Backquote from the sidebar restores an already-maximised Editing zone.
    sidebar.focus();
    act(() => {
      dispatchBinding(sidebar, "Backquote");
    });
    expect(useMaximizedZone.getState().region).toBeNull();
  });
});

describe("Strict shortcut scoping while sidebar holds focus", () => {
  it("yields timeline-scoped shortcuts and sub-selection Delete while keeping global shortcuts live", () => {
    const deleteSelected = vi.fn();
    const rippleDeleteSelected = vi.fn();
    const selectAll = vi.fn();
    const splitAtPlayhead = vi.fn();
    const toggleLinkSelected = vi.fn();
    const groupSelected = vi.fn();
    const nudgeBack = vi.fn();
    const togglePlay = vi.fn();

    render(
      <EditorHarness
        extraHandlers={{
          deleteSelected,
          rippleDeleteSelected,
          selectAll,
          splitAtPlayhead,
          toggleLinkSelected,
          groupSelected,
          nudgeBack,
          togglePlay,
        }}
      />,
    );

    const sidebar = screen.getByTestId("shell-sidebar");
    const timeline = screen.getByTestId("zone-timeline");

    // Establish timeline as the prior region, then move focus into the sidebar.
    timeline.focus();
    expect(activeRegion()).toBe("timeline");
    expect(subSelectionDeleteYields(timeline)).toBe(false);

    sidebar.focus();
    expect(activeRegion()).toBe("sidebar");
    expect(subSelectionDeleteYields(sidebar)).toBe(true);

    // Every timeline-scoped binding yields without preventDefault.
    for (const binding of [
      "Delete",
      "Backspace",
      "Shift+Delete",
      "Mod+A",
      "Mod+B",
      "Mod+L",
      "Mod+G",
      "Alt+ArrowLeft",
    ]) {
      const ev = dispatchBinding(sidebar, binding);
      expect(ev.defaultPrevented, `${binding} must yield in sidebar`).toBe(false);
    }

    expect(deleteSelected).not.toHaveBeenCalled();
    expect(rippleDeleteSelected).not.toHaveBeenCalled();
    expect(selectAll).not.toHaveBeenCalled();
    expect(splitAtPlayhead).not.toHaveBeenCalled();
    expect(toggleLinkSelected).not.toHaveBeenCalled();
    expect(groupSelected).not.toHaveBeenCalled();
    expect(nudgeBack).not.toHaveBeenCalled();

    // Unscoped global shortcuts stay live in the sidebar.
    const playEv = dispatchBinding(sidebar, "Space");
    expect(playEv.defaultPrevented).toBe(true);
    expect(togglePlay).toHaveBeenCalledTimes(1);
  });
});
