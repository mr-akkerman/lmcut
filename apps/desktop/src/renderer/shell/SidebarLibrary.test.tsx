// @vitest-environment jsdom
// Sidebar Library section (ADR 0170): labeled drawer rows inside ShellFrame's
// floating sidebar, open panel column beside it, Directing → Editing navigation
// on item click, maximized-zone restore, collapsed icon-rail mode, and removal
// of the legacy Editing icon rail.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { ShellDocument } from "../../shared/shell";
import i18n from "../i18n";
import type { PanelContracts } from "../panels/PanelBodies";
import { ShortcutBindingsProvider } from "../shortcuts/bindings-context";
import { usePlaybackStore } from "../state/playbackStore";
import { DRAWER_TABS, DRAWER_ZONE, drawerOpenOf, drawerTabOf } from "./drawerModel";
import { DrawerPanel, DrawerRail } from "./EditingDrawer";
import { restoreMaximizedZone, useMaximizedZone } from "./editingZones";
import { ModeSwitch } from "./ModeSwitch";
import { ShellFrame } from "./ShellFrame";
import {
  resetShellForTests,
  setDrawer,
  setShellMode,
  setShellZone,
  useDrawer,
  useShell,
  useShellMode,
} from "./shellStore";

const mocks = vi.hoisted(() => ({
  shellSet: vi.fn<(doc: ShellDocument) => Promise<ShellDocument>>(async (d) => d),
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
  shellGet: vi.fn(),
  shellSet: mocks.shellSet,
}));

const contracts = {} as PanelContracts;
const here = dirname(fileURLToPath(import.meta.url));

function ShellHarness({ collapsed = false }: { collapsed?: boolean }) {
  const mode = useShellMode();
  const { open } = useDrawer();
  return (
    <ShortcutBindingsProvider overrides={{}}>
      <ShellFrame
        sidebarLabel="Sidebar"
        sidebarCollapsed={collapsed}
        sidebarBody={
          <>
            <ModeSwitch collapsed={collapsed} />
            <DrawerRail collapsed={collapsed} />
          </>
        }
      >
        {mode === "editing" && open && <DrawerPanel contracts={contracts} />}
      </ShellFrame>
    </ShortcutBindingsProvider>
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  restoreMaximizedZone();
  resetShellForTests();
  mocks.shellSet.mockClear();
  usePlaybackStore.setState({ transport: null } as never);
});

afterEach(() => {
  cleanup();
  restoreMaximizedZone();
  resetShellForTests();
  usePlaybackStore.setState({ transport: null } as never);
});

describe("Sidebar Library section", () => {
  it("renders labeled SidebarRow items under the Library heading inside ShellFrame beside the open panel column", () => {
    render(<ShellHarness />);

    const sidebar = screen.getByTestId("shell-sidebar");
    const content = screen.getByTestId("shell-content");
    const library = screen.getByTestId("shell-sidebar-library");
    const panel = screen.getByTestId("editing-drawer-panel");

    expect(sidebar.contains(library)).toBe(true);
    expect(content.contains(library)).toBe(false);
    expect(content.contains(panel)).toBe(true);

    // Library sits directly after the mode rows inside .shell-sidebar-body.
    const body = sidebar.querySelector(".shell-sidebar-body");
    expect(body?.children[0]).toBe(screen.getByTestId("shell-mode-switch"));
    expect(body?.children[1]).toBe(library);

    // Keeps the E2E `.editing-drawer-rail [data-drawer-tab=...]` hook intact.
    expect(library.classList.contains("editing-drawer-rail")).toBe(true);
    expect(library.querySelector(".shell-sidebar-section-title")?.textContent).toBe("Library");

    const tablist = screen.getByRole("tablist", { name: "Library" });
    const tabs = Array.from(tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs).toHaveLength(DRAWER_TABS.length);
    expect(tabs.map((el) => el.getAttribute("data-drawer-tab"))).toEqual([...DRAWER_TABS]);
    expect(tabs.every((el) => el.classList.contains("app-sidebar-row"))).toBe(true);
    expect(
      tabs.map((el) => el.querySelector(".app-sidebar-row-label")?.textContent),
    ).toEqual([
      "Media Pool",
      "Transitions",
      "Filters",
      "Caption",
      "Markers",
      "Role Mixer",
      "Shots",
      "Playhead",
      "History",
    ]);

    // Active highlight tracks only the currently open panel.
    const mediaTab = screen.getByRole("tab", { name: "Media Pool" });
    expect(mediaTab.hasAttribute("data-active")).toBe(true);
    expect(mediaTab.getAttribute("aria-controls")).toBe("editing-drawer-panel");
    expect(
      tabs.filter((el) => el.hasAttribute("data-active")).map((el) => el.getAttribute("aria-label")),
    ).toEqual(["Media Pool"]);

    // Collapsing clears visual active highlight while keeping aria-selected on the remembered tab.
    fireEvent.click(mediaTab);
    expect(screen.queryByTestId("editing-drawer-panel")).toBeNull();
    expect(mediaTab.hasAttribute("data-active")).toBe(false);
    expect(mediaTab.getAttribute("aria-selected")).toBe("true");
  });

  it("localizes the Library heading and all row labels in Russian", async () => {
    await i18n.changeLanguage("ru-RU");
    render(<ShellHarness />);

    const library = screen.getByTestId("shell-sidebar-library");
    expect(library.querySelector(".shell-sidebar-section-title")?.textContent).toBe("Библиотека");
    const tablist = screen.getByRole("tablist", { name: "Библиотека" });
    const labels = Array.from(tablist.querySelectorAll(".app-sidebar-row-label")).map(
      (el) => el.textContent,
    );
    expect(labels).toEqual([
      "Медиатека",
      "Переходы",
      "Фильтры",
      "Субтитры",
      "Маркеры",
      "Микшер ролей",
      "Планы",
      "Указатель воспроизведения",
      "История",
    ]);
  });

  it("in Directing, renders non-active navigation buttons and switches to Editing on the chosen panel in one write", () => {
    const pause = vi.fn();
    usePlaybackStore.setState({ transport: { pause } } as never);
    setShellZone(DRAWER_ZONE, { size: 340 });
    setDrawer({ tab: "media", open: false });
    setShellMode("screening");
    mocks.shellSet.mockClear();
    pause.mockClear();

    render(<ShellHarness />);

    // No tablist or panel toggle while in Directing.
    expect(screen.queryByRole("tablist", { name: "Library" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Collapse|Expand/ })).toBeNull();
    expect(screen.queryByTestId("editing-drawer-panel")).toBeNull();

    const group = screen.getByRole("group", { name: "Library" });
    const rows = Array.from(group.querySelectorAll<HTMLButtonElement>("button"));
    expect(rows).toHaveLength(DRAWER_TABS.length);
    expect(rows.every((el) => !el.hasAttribute("data-active"))).toBe(true);

    // Arrow keys in Directing do not switch modes.
    const markers = screen.getByRole("button", { name: "Markers" });
    fireEvent.keyDown(markers, { key: "ArrowDown" });
    expect(useShell.getState().doc.mode).toBe("screening");
    expect(mocks.shellSet).not.toHaveBeenCalled();

    // Clicking Markers switches to Editing, opens the previously collapsed drawer
    // on Markers, keeps its persisted width, pauses playback, and writes once.
    fireEvent.click(markers);
    const doc = useShell.getState().doc;
    expect(doc.mode).toBe("editing");
    expect(drawerTabOf(doc)).toBe("marker");
    expect(drawerOpenOf(doc)).toBe(true);
    expect(doc.zones[DRAWER_ZONE]?.size).toBe(340);
    expect(pause).toHaveBeenCalledTimes(1);
    expect(mocks.shellSet).toHaveBeenCalledTimes(1);

    const panel = screen.getByTestId("editing-drawer-panel");
    expect(panel.getAttribute("data-focus-region")).toBe("marker");
    expect(screen.getByTestId("body-marker")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Markers" }).hasAttribute("data-active")).toBe(true);
  });

  it("from Directing, clicking History also opens Editing on the History panel", () => {
    setShellMode("screening");
    mocks.shellSet.mockClear();

    render(<ShellHarness />);
    fireEvent.click(screen.getByRole("button", { name: "History" }));

    expect(useShell.getState().doc.mode).toBe("editing");
    expect(drawerTabOf(useShell.getState().doc)).toBe("history");
    expect(drawerOpenOf(useShell.getState().doc)).toBe(true);
    expect(screen.getByTestId("editing-drawer-panel").getAttribute("data-focus-region")).toBe("history");
  });

  it("restores a maximized non-drawer zone when a Library item or the expand toggle is clicked", () => {
    useMaximizedZone.setState({ region: "preview" });
    render(<ShellHarness />);

    // While preview is maximized, the drawer panel is hidden so Media Pool is
    // not shown as active and the toggle offers to expand it back into view.
    const mediaTab = screen.getByRole("tab", { name: "Media Pool" });
    expect(mediaTab.hasAttribute("data-active")).toBe(false);
    const expandToggle = screen.getByRole("button", { name: "Expand the panels" });
    expect(expandToggle.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(mediaTab);
    expect(useMaximizedZone.getState().region).toBeNull();
    expect(drawerOpenOf(useShell.getState().doc)).toBe(true);
    expect(drawerTabOf(useShell.getState().doc)).toBe("media");

    // Re-maximize preview and verify the header toggle also restores it.
    act(() => {
      useMaximizedZone.setState({ region: "preview" });
    });
    fireEvent.click(screen.getByRole("button", { name: "Expand the panels" }));
    expect(useMaximizedZone.getState().region).toBeNull();
    expect(drawerOpenOf(useShell.getState().doc)).toBe(true);
  });

  it("supports collapsed icon-rail mode with tooltips, intact names, and no duplicate collapse icon", () => {
    render(<ShellHarness collapsed />);

    const library = screen.getByTestId("shell-sidebar-library");
    expect(library.classList.contains("shell-sidebar-library--collapsed")).toBe(true);
    expect(screen.queryByRole("button", { name: /Collapse|Expand/ })).toBeNull();

    const tabs = screen.getByRole("tablist", { name: "Library" }).querySelectorAll("button");
    expect(tabs).toHaveLength(DRAWER_TABS.length);
    for (const tab of tabs) {
      expect(tab.hasAttribute("data-collapsed")).toBe(true);
      expect(tab.getAttribute("title")).toBe(tab.getAttribute("aria-label"));
    }
  });

  it("removes the legacy Editing icon rail, DRAWER_RAIL_WIDTH, and old rail CSS rules", () => {
    const editingMode = readFileSync(resolve(here, "EditingMode.tsx"), "utf8");
    const layoutModel = readFileSync(resolve(here, "editingLayoutModel.ts"), "utf8");
    const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");

    expect(editingMode).not.toContain("DrawerRail");
    expect(editingMode).not.toContain("DRAWER_RAIL_WIDTH");
    expect(layoutModel).not.toContain("DRAWER_RAIL_WIDTH");

    expect(shellCss).toContain(".shell-sidebar-library");
    expect(shellCss).toContain(".shell-sidebar-section-header");
    expect(shellCss).toContain(".shell-sidebar-library--collapsed");
    expect(shellCss).not.toContain(".editing-drawer-tabs");
    expect(shellCss).not.toContain(".editing-drawer-tab");
    expect(shellCss).not.toContain(".editing-drawer-toggle");
  });
});
