// @vitest-environment jsdom
// Collapsing the floating sidebar into an icon rail (ADR 0170): topbar toggle
// button, free shortcut (`Mod+Shift+B`), persistence in `shell.json`, reset on
// `Reset layout`, propagation to ModeSwitch and DrawerRail, View menu entry,
// and en-US / ru-RU localization.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { isMac } from "@/platform";
import {
  normalizeShellDocument,
  shellDocumentDefaults,
  type ShellDocument,
} from "../../shared/shell";
import { ViewMenu } from "../app/ViewMenu";
import { buildAppCommands } from "../commands/appCommands";
import { registerCommandProvider } from "../commands/registry";
import i18n from "../i18n";
import { ShortcutBindingsProvider } from "../shortcuts/bindings-context";
import { ACTION_DEFS, liveInScreening } from "../shortcuts/defs";
import { ariaKeyShortcut, parseBinding, resolveAccelerator } from "../shortcuts/match";
import { useShortcuts, type HandlerMap, type OverrideMap } from "../shortcuts/useShortcuts";
import { DRAWER_ZONE } from "./drawerModel";
import { DrawerRail } from "./EditingDrawer";
import { ModeSwitch } from "./ModeSwitch";
import { SHELL_SIDEBAR_ID, ShellFrame } from "./ShellFrame";
import { SidebarCollapseButton } from "./SidebarCollapseButton";
import {
  loadShell,
  resetShellForTests,
  resetShellLayout,
  setDrawer,
  setShellMode,
  setShellZone,
  setSidebarCollapsed,
  SIDEBAR_ZONE,
  sidebarCollapsedOf,
  toggleSidebarCollapsed,
  useShellMode,
  useSidebarCollapsed,
  useShell,
} from "./shellStore";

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

const here = dirname(fileURLToPath(import.meta.url));
const unregisters: Array<() => void> = [];

function dispatchBinding(
  target: Element,
  binding: string,
  extra?: KeyboardEventInit,
): KeyboardEvent {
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
    ...extra,
  });
  target.dispatchEvent(ev);
  return ev;
}

function SidebarHarness({ overrides = {} }: { overrides?: OverrideMap }) {
  const mode = useShellMode();
  const collapsed = useSidebarCollapsed();
  const handlers: HandlerMap = { toggleSidebar: toggleSidebarCollapsed };
  useShortcuts({ handlers, overrides, screening: mode === "screening" });

  return (
    <ShortcutBindingsProvider overrides={overrides}>
      <ShellFrame
        sidebarLabel="Sidebar"
        sidebarCollapsed={collapsed}
        sidebarTopBar={<SidebarCollapseButton />}
        sidebarBody={
          <>
            <ModeSwitch collapsed={collapsed} />
            <DrawerRail collapsed={collapsed} />
          </>
        }
      >
        <div data-testid="stage">Stage</div>
      </ShellFrame>
    </ShortcutBindingsProvider>
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  resetShellForTests();
  mocks.shellGet.mockReset().mockResolvedValue(shellDocumentDefaults());
  mocks.shellSet.mockReset().mockImplementation(async (d) => d);
  mocks.logEmit.mockClear();
});

afterEach(() => {
  cleanup();
  for (const un of unregisters.splice(0)) un();
  resetShellForTests();
});

describe("sidebar collapse persistence (shell.json)", () => {
  it("defaults to expanded, persists under zones['shell.sidebar'], and skips redundant writes", () => {
    const defaults = shellDocumentDefaults();
    expect(sidebarCollapsedOf(defaults)).toBe(false);

    // Already expanded: no-op, no IPC write.
    setSidebarCollapsed(false);
    expect(mocks.shellSet).not.toHaveBeenCalled();

    // Preserves mode, drawer tab, and sibling zone geometry when collapsing.
    setShellZone(DRAWER_ZONE, { size: 320 });
    setDrawer({ tab: "history" });
    mocks.shellSet.mockClear();

    setSidebarCollapsed(true);
    expect(sidebarCollapsedOf(useShell.getState().doc)).toBe(true);
    expect(mocks.shellSet).toHaveBeenCalledTimes(1);
    const written = mocks.shellSet.mock.calls[0]![0];
    expect(written.zones[SIDEBAR_ZONE]).toEqual({ collapsed: true });
    expect(written.zones[DRAWER_ZONE]).toEqual({ size: 320 });
    expect(written.drawer_tab).toBe("history");

    // Repeating the same state writes nothing.
    setSidebarCollapsed(true);
    expect(mocks.shellSet).toHaveBeenCalledTimes(1);

    // Round-trips cleanly through normalizeShellDocument.
    const reloaded = normalizeShellDocument(JSON.parse(JSON.stringify(written)));
    expect(sidebarCollapsedOf(reloaded)).toBe(true);
    expect(reloaded.zones[DRAWER_ZONE]).toEqual({ size: 320 });

    // Expanding persists collapsed: false.
    toggleSidebarCollapsed();
    expect(sidebarCollapsedOf(useShell.getState().doc)).toBe(false);
    expect(mocks.shellSet).toHaveBeenCalledTimes(2);
    expect(mocks.shellSet.mock.calls[1]![0].zones[SIDEBAR_ZONE]).toEqual({ collapsed: false });
  });

  it("restores collapsed state on loadShell and repairs malformed values to expanded", async () => {
    mocks.shellGet.mockResolvedValue({
      ...shellDocumentDefaults(),
      mode: "screening",
      zones: { [SIDEBAR_ZONE]: { collapsed: true } },
    });
    await loadShell();
    expect(sidebarCollapsedOf(useShell.getState().doc)).toBe(true);
    expect(useShell.getState().doc.mode).toBe("screening");

    // Malformed zone value in shell.json degrades to expanded.
    const repaired = normalizeShellDocument({
      version: 1,
      mode: "editing",
      zones: { [SIDEBAR_ZONE]: { collapsed: "yes" } },
      drawer_tab: null,
    });
    expect(sidebarCollapsedOf(repaired)).toBe(false);
  });

  it("expands the sidebar back to default on resetShellLayout while keeping the mode", () => {
    setShellMode("screening");
    setSidebarCollapsed(true);
    mocks.shellSet.mockClear();

    resetShellLayout();
    const doc = useShell.getState().doc;
    expect(sidebarCollapsedOf(doc)).toBe(false);
    expect(doc.zones).toEqual({});
    expect(doc.mode).toBe("screening");
    expect(mocks.shellSet).toHaveBeenCalledTimes(1);
  });
});

describe("SidebarCollapseButton and ShellFrame integration", () => {
  it("toggles between labeled sidebar and collapsed icon rail via the topbar button", () => {
    render(<SidebarHarness />);

    const sidebar = screen.getByTestId("shell-sidebar");
    const topbar = screen.getByTestId("shell-sidebar-topbar");
    const toggle = screen.getByTestId("shell-sidebar-toggle");
    const defaultKey = resolveAccelerator("Mod+Shift+B");

    expect(sidebar.id).toBe(SHELL_SIDEBAR_ID);
    expect(topbar.hasAttribute("data-drag-region")).toBe(true);
    expect(topbar.contains(toggle)).toBe(true);
    expect(toggle.getAttribute("aria-controls")).toBe(SHELL_SIDEBAR_ID);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.getAttribute("aria-label")).toBe("Collapse sidebar");
    expect(toggle.getAttribute("title")).toBe(`Collapse sidebar (${defaultKey})`);
    expect(toggle.getAttribute("aria-keyshortcuts")).toBe(
      isMac ? "Shift+Meta+B" : "Control+Shift+B",
    );
    expect(sidebar.hasAttribute("data-collapsed")).toBe(false);

    // Click collapses the frame, mode rows, and Library rows into the icon rail.
    fireEvent.click(toggle);
    expect(sidebar.hasAttribute("data-collapsed")).toBe(true);
    expect(sidebar.classList.contains("shell-sidebar--collapsed")).toBe(true);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-label")).toBe("Expand sidebar");
    expect(toggle.getAttribute("title")).toBe(`Expand sidebar (${defaultKey})`);
    expect(screen.getByTestId("shell-mode-editing").hasAttribute("data-collapsed")).toBe(true);
    expect(
      screen.getByTestId("shell-sidebar-library").classList.contains("shell-sidebar-library--collapsed"),
    ).toBe(true);
    expect(screen.queryByRole("button", { name: "Collapse the panels" })).toBeNull();

    // Clicking again restores the expanded sidebar.
    fireEvent.click(toggle);
    expect(sidebar.hasAttribute("data-collapsed")).toBe(false);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.getAttribute("aria-label")).toBe("Collapse sidebar");
    expect(screen.getByTestId("shell-mode-editing").hasAttribute("data-collapsed")).toBe(false);
  });

  it("releases focus on pointer click and preserves focus on keyboard activation", () => {
    render(<SidebarHarness />);
    const toggle = screen.getByTestId("shell-sidebar-toggle");

    // Keyboard activation (detail === 0) keeps focus on the toggle.
    toggle.focus();
    fireEvent.click(toggle, { detail: 0 });
    expect(document.activeElement).toBe(toggle);
    expect(sidebarCollapsedOf(useShell.getState().doc)).toBe(true);

    // Mouse click (detail === 1) releases focus so no ring lingers.
    toggle.focus();
    fireEvent.click(toggle, { detail: 1 });
    expect(document.activeElement).not.toBe(toggle);
    expect(sidebarCollapsedOf(useShell.getState().doc)).toBe(false);
  });

  it("follows keybinding overrides and omits shortcut hints when unbound or taken", () => {
    const { rerender } = render(<SidebarHarness overrides={{ toggleSidebar: ["Mod+Shift+L"] }} />);
    const toggle = screen.getByTestId("shell-sidebar-toggle");
    const rebound = resolveAccelerator("Mod+Shift+L");
    expect(toggle.getAttribute("title")).toBe(`Collapse sidebar (${rebound})`);
    expect(toggle.getAttribute("aria-keyshortcuts")).toBe(
      ariaKeyShortcut("Mod+Shift+L"),
    );

    rerender(<SidebarHarness overrides={{ toggleSidebar: [] }} />);
    expect(toggle.getAttribute("title")).toBe("Collapse sidebar");
    expect(toggle.hasAttribute("aria-keyshortcuts")).toBe(false);

    // Another action overriding Mod+Shift+B takes the default away cleanly.
    rerender(<SidebarHarness overrides={{ toggleLog: ["Mod+Shift+B"] }} />);
    expect(toggle.getAttribute("title")).toBe("Collapse sidebar");
    expect(toggle.hasAttribute("aria-keyshortcuts")).toBe(false);
  });

  it("localizes toggle labels and tooltips in Russian", async () => {
    await i18n.changeLanguage("ru-RU");
    render(<SidebarHarness />);

    const toggle = screen.getByTestId("shell-sidebar-toggle");
    const key = resolveAccelerator("Mod+Shift+B");
    expect(toggle.getAttribute("aria-label")).toBe("Свернуть боковую панель");
    expect(toggle.getAttribute("title")).toBe(`Свернуть боковую панель (${key})`);

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-label")).toBe("Развернуть боковую панель");
    expect(toggle.getAttribute("title")).toBe(`Развернуть боковую панель (${key})`);
  });
});

describe("toggleSidebar shortcut, command catalog, and View menu", () => {
  it("binds Mod+Shift+B (keeping Mod+B on splitAtPlayhead) and fires in both modes", () => {
    expect(ACTION_DEFS.toggleSidebar.defaultKeys).toEqual(["Mod+Shift+B"]);
    expect(ACTION_DEFS.splitAtPlayhead.defaultKeys).toEqual(["Mod+B"]);
    expect(liveInScreening("toggleSidebar")).toBe(true);

    render(<SidebarHarness />);

    // Fires in Editing (real browsers emit uppercase "B" when Shift is held).
    const ev1 = dispatchBinding(document.body, "Mod+Shift+B", { key: "B" });
    expect(ev1.defaultPrevented).toBe(true);
    expect(sidebarCollapsedOf(useShell.getState().doc)).toBe(true);

    // Auto-repeat is consumed without double-toggling.
    const repeat = dispatchBinding(document.body, "Mod+Shift+B", { key: "B", repeat: true });
    expect(repeat.defaultPrevented).toBe(true);
    expect(sidebarCollapsedOf(useShell.getState().doc)).toBe(true);

    // Fires in Directing (Screening) too.
    act(() => setShellMode("screening"));
    const ev2 = dispatchBinding(document.body, "Mod+Shift+B", { key: "B" });
    expect(ev2.defaultPrevented).toBe(true);
    expect(sidebarCollapsedOf(useShell.getState().doc)).toBe(false);

    // ariaKeyShortcut formats chords cleanly and rejects unparseable specs.
    expect(ariaKeyShortcut("Space")).toBe("Space");
    expect(ariaKeyShortcut("")).toBeUndefined();
  });

  it("stands down inside open dialogs and menus", () => {
    render(<SidebarHarness />);

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const inside = document.createElement("button");
    dialog.appendChild(inside);
    document.body.appendChild(dialog);
    try {
      const ev = dispatchBinding(inside, "Mod+Shift+B");
      expect(ev.defaultPrevented).toBe(false);
      expect(sidebarCollapsedOf(useShell.getState().doc)).toBe(false);
    } finally {
      dialog.remove();
    }
  });

  it("registers toggleSidebar in buildAppCommands and toggles via ViewMenu", async () => {
    const noop = () => {};
    const defs = buildAppCommands(
      { toggleSidebar: toggleSidebarCollapsed },
      {
        addColorLayer: noop,
        addTextLayer: noop, addAdjustmentLayer: noop,
        openMotifPicker: noop,
        openAgentPanel: noop,
        createCheckpoint: noop,
        moveToNewTrack: noop,
        toggleMarkersVisible: noop,
        applyDefaultTransition: noop,
        openVoiceoverDialog: noop,
      },
      { busy: false, canUndo: false, canRedo: false, exportLocked: false },
    );
    const cmd = defs.find((d) => d.id === "toggleSidebar");
    expect(cmd).toBeDefined();
    expect(cmd?.actionId).toBe("toggleSidebar");
    expect(cmd?.labelKey).toBe("actions.toggle_sidebar");

    unregisters.push(registerCommandProvider(() => defs));
    render(
      <ShortcutBindingsProvider overrides={{}}>
        <ViewMenu />
      </ShortcutBindingsProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "View" }));
    const collapseItem = await screen.findByText("Collapse sidebar");
    expect(
      collapseItem
        .closest('[role="menuitem"]')
        ?.querySelector(".app-menu-item-accelerator")?.textContent,
    ).toBe(resolveAccelerator("Mod+Shift+B"));

    fireEvent.click(collapseItem);
    expect(sidebarCollapsedOf(useShell.getState().doc)).toBe(true);

    // Re-opening View reflects the collapsed state with "Expand sidebar".
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    const expandItem = await screen.findByText("Expand sidebar");
    fireEvent.click(expandItem);
    expect(sidebarCollapsedOf(useShell.getState().doc)).toBe(false);
  });

  it("keeps topbar right-alignment and button token styling in shell.css", () => {
    const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");
    const topbarRule = shellCss.match(/\.shell-sidebar-topbar\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(topbarRule).toContain("justify-content: flex-end;");

    const btnRule = shellCss.match(/\.shell-sidebar-topbar-button\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(btnRule).toContain("var(--ui-px)");
    expect(btnRule).toContain("border-radius: var(--radius-control);");
  });
});
