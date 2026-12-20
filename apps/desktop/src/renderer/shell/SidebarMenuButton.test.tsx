// @vitest-environment jsdom
// Windows and Linux sidebar application menu (`≡`) and top-right window
// controls (ADR 0031, ADR 0170): platform gating, canonical submenu order,
// command-registry parity and Screening no-edit gating, live View/Help/Dev
// submenus, collapsed icon-rail access, and flush top-right caption buttons.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

const platformState = vi.hoisted(() => ({ isMac: false }));
vi.mock("@/platform", async (importActual) => ({
  ...(await importActual<typeof import("@/platform")>()),
  get isMac() {
    return platformState.isMac;
  },
}));

const winControls = vi.hoisted(() => {
  let onMax: ((maximized: boolean) => void) | null = null;
  return {
    minimize: vi.fn(() => Promise.resolve()),
    toggleMaximize: vi.fn(() => Promise.resolve()),
    close: vi.fn(() => Promise.resolve()),
    isMaximized: vi.fn(() => Promise.resolve(false)),
    onMaximizeChange: vi.fn((cb: (maximized: boolean) => void) => {
      onMax = cb;
      return Promise.resolve(() => {
        if (onMax === cb) onMax = null;
      });
    }),
    emitMaximized(value: boolean) {
      onMax?.(value);
    },
    reset() {
      onMax = null;
      this.minimize.mockReset().mockResolvedValue(undefined);
      this.toggleMaximize.mockReset().mockResolvedValue(undefined);
      this.close.mockReset().mockResolvedValue(undefined);
      this.isMaximized.mockReset().mockResolvedValue(false);
      this.onMaximizeChange.mockClear();
    },
  };
});
vi.mock("@/bridge/window", () => ({
  getCurrentWindow: () => winControls,
}));

vi.mock("../agent/presence", async (importActual) => ({
  ...(await importActual<typeof import("../agent/presence")>()),
  useAgentPresence: () => null,
}));
vi.mock("../state/briefsStore", async (importActual) => ({
  ...(await importActual<typeof import("../state/briefsStore")>()),
  useBriefsConsumer: () => {},
}));

const ipcMocks = vi.hoisted(() => ({
  logEmit: vi.fn(() => Promise.resolve()),
  shellSet: vi.fn(async (d: unknown) => d),
}));
vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  logEmit: ipcMocks.logEmit,
  shellSet: ipcMocks.shellSet,
}));

import { AppMenuBar } from "../app/AppMenuBar";
import { registerCommandProvider, type CommandDef } from "../commands/registry";
import i18n from "../i18n";
import { ShortcutBindingsProvider } from "../shortcuts/bindings-context";
import { resolveAccelerator } from "../shortcuts/match";
import { ShellFrame } from "./ShellFrame";
import { SidebarCollapseButton } from "./SidebarCollapseButton";
import { SidebarMenuButton } from "./SidebarMenuButton";
import {
  resetShellForTests,
  setShellMode,
  sidebarCollapsedOf,
  toggleSidebarCollapsed,
  useShell,
} from "./shellStore";

const here = dirname(fileURLToPath(import.meta.url));
const unregisters: Array<() => void> = [];

function provide(defs: CommandDef[]): void {
  unregisters.push(registerCommandProvider(() => defs));
}

function readRendererCss(relativePath: string): string {
  return readFileSync(resolve(here, relativePath), "utf8");
}

function renderEditorChrome({
  sidebarCollapsed = false,
  devEnabled = false,
  onOpenPerformanceMonitor,
  onMotifColdStart,
}: {
  sidebarCollapsed?: boolean;
  devEnabled?: boolean;
  onOpenPerformanceMonitor?: () => void;
  onMotifColdStart?: () => void;
} = {}) {
  return render(
    <ShortcutBindingsProvider overrides={{}}>
      <ShellFrame
        className="app"
        sidebarLabel={i18n.t("shell.sidebar.label")}
        sidebarCollapsed={sidebarCollapsed}
        sidebarTopBar={
          <>
            <SidebarMenuButton
              devEnabled={devEnabled}
              onOpenPerformanceMonitor={onOpenPerformanceMonitor}
              onMotifColdStart={onMotifColdStart}
            />
            <SidebarCollapseButton />
          </>
        }
        header={
          <div className="app-top-chrome">
            <AppMenuBar pong="ok" projectName="Demo" />
          </div>
        }
      >
        <main>Stage</main>
      </ShellFrame>
    </ShortcutBindingsProvider>,
  );
}

async function openRootMenu(): Promise<HTMLElement> {
  fireEvent.click(screen.getByTestId("shell-sidebar-menu"));
  return screen.findByTestId("shell-sidebar-menu-popup");
}

async function openSubmenu(label: string): Promise<HTMLElement> {
  const rootPopup = await openRootMenu();
  const trigger = within(rootPopup).getByRole("menuitem", { name: label });
  fireEvent.click(trigger);
  let submenu: HTMLElement | undefined;
  await waitFor(() => {
    const menus = screen.getAllByRole("menu");
    submenu = menus.find((el) => el !== rootPopup);
    expect(submenu).toBeDefined();
  });
  return submenu!;
}

async function waitForMenuClosed(): Promise<void> {
  await waitFor(() => {
    expect(screen.queryByTestId("shell-sidebar-menu-popup")).toBeNull();
  });
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  platformState.isMac = false;
  resetShellForTests();
  winControls.reset();
  ipcMocks.logEmit.mockClear();
  ipcMocks.shellSet.mockClear();
});

afterEach(() => {
  cleanup();
  for (const un of unregisters.splice(0)) un();
  resetShellForTests();
});

describe("SidebarMenuButton platform visibility and placement", () => {
  it("renders nothing on macOS where the OS system menu bar owns all menus", () => {
    platformState.isMac = true;
    renderEditorChrome();

    expect(screen.queryByTestId("shell-sidebar-menu")).toBeNull();
    expect(document.querySelector(".window-controls")).toBeNull();
    expect(document.querySelector(".app-header .menu-bar")).toBeNull();
  });

  it("places the ≡ button first in the draggable sidebar topbar on Windows and Linux", () => {
    renderEditorChrome();

    const topbar = screen.getByTestId("shell-sidebar-topbar");
    const menuBtn = screen.getByTestId("shell-sidebar-menu");
    const collapseBtn = screen.getByTestId("shell-sidebar-toggle");

    expect(topbar.hasAttribute("data-drag-region")).toBe(true);
    expect(topbar.contains(menuBtn)).toBe(true);
    expect(menuBtn.getAttribute("aria-label")).toBe("Application menu");
    expect(menuBtn.getAttribute("title")).toBe("Application menu");
    expect(
      menuBtn.compareDocumentPosition(collapseBtn) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
  });

  it("stays reachable and opens the full menu when the sidebar is collapsed to an icon rail", async () => {
    renderEditorChrome({ sidebarCollapsed: true });

    expect(
      screen.getByTestId("shell-sidebar").classList.contains("shell-sidebar--collapsed"),
    ).toBe(true);
    const rootPopup = await openRootMenu();
    const labels = within(rootPopup)
      .getAllByRole("menuitem")
      .map((el) => el.querySelector(".app-menu-item-label")?.textContent);
    expect(labels).toEqual(["File", "Edit", "View", "Insert", "Help"]);
  });
});

describe("SidebarMenuButton menu composition and command parity", () => {
  it("lists File, Edit, View, Insert, Help in canonical order and localizes in Russian", async () => {
    renderEditorChrome({ devEnabled: false });
    const rootPopup = await openRootMenu();
    const enLabels = within(rootPopup)
      .getAllByRole("menuitem")
      .map((el) => el.querySelector(".app-menu-item-label")?.textContent);
    expect(enLabels).toEqual(["File", "Edit", "View", "Insert", "Help"]);

    cleanup();
    await i18n.changeLanguage("ru-RU");
    renderEditorChrome({ devEnabled: false });
    const menuBtn = screen.getByTestId("shell-sidebar-menu");
    expect(menuBtn.getAttribute("aria-label")).toBe("Меню приложения");
    expect(menuBtn.getAttribute("title")).toBe("Меню приложения");

    const ruPopup = await openRootMenu();
    const ruLabels = within(ruPopup)
      .getAllByRole("menuitem")
      .map((el) => el.querySelector(".app-menu-item-label")?.textContent);
    expect(ruLabels).toEqual(["Файл", "Правка", "Вид", "Вставка", "Справка"]);
  });

  it("dispatches File, Edit and Insert commands through the registry and logs one Shortcut row", async () => {
    const save = vi.fn();
    const addMarker = vi.fn();
    const openMotifs = vi.fn();
    provide([
      { id: "save", actionId: "save", labelKey: "actions.save", run: save },
      {
        id: "addMarkerAtPlayhead",
        actionId: "addMarkerAtPlayhead",
        labelKey: "actions.add_marker_at_playhead",
        run: addMarker,
      },
      {
        id: "openMotifPicker",
        labelKey: "actions.motifs",
        screening: false,
        run: openMotifs,
      },
    ]);

    renderEditorChrome();

    const fileMenu = await openSubmenu("File");
    const saveRow = within(fileMenu).getByRole("menuitem", { name: /Save/ });
    expect(saveRow.textContent).toContain(resolveAccelerator("Mod+S"));
    fireEvent.click(saveRow);
    expect(save).toHaveBeenCalledOnce();
    expect(ipcMocks.logEmit).toHaveBeenCalledWith(
      expect.objectContaining({
        category: { kind: "Shortcut" },
        message: "Shortcut: save",
      }),
    );
    await waitForMenuClosed();

    const editMenu = await openSubmenu("Edit");
    fireEvent.click(
      within(editMenu).getByRole("menuitem", { name: /Add marker at playhead/ }),
    );
    expect(addMarker).toHaveBeenCalledOnce();
    await waitForMenuClosed();

    const insertMenu = await openSubmenu("Insert");
    fireEvent.click(within(insertMenu).getByRole("menuitem", { name: /Motifs/ }));
    expect(openMotifs).toHaveBeenCalledOnce();
  });

  it("enforces Screening mode no-edit gating while keeping global commands live", async () => {
    const save = vi.fn();
    const split = vi.fn();
    const openMotifs = vi.fn();
    provide([
      { id: "save", actionId: "save", labelKey: "actions.save", run: save },
      {
        id: "splitAtPlayhead",
        actionId: "splitAtPlayhead",
        labelKey: "actions.split_at_playhead",
        run: split,
      },
      {
        id: "openMotifPicker",
        labelKey: "actions.motifs",
        screening: false,
        run: openMotifs,
      },
    ]);

    setShellMode("screening");
    renderEditorChrome();

    const editMenu = await openSubmenu("Edit");
    const splitRow = within(editMenu).getByRole("menuitem", {
      name: /Split at playhead/,
    });
    expect(splitRow.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(splitRow);
    expect(split).not.toHaveBeenCalled();

    cleanup();
    renderEditorChrome();
    const insertMenu = await openSubmenu("Insert");
    const motifsRow = within(insertMenu).getByRole("menuitem", {
      name: /Motifs/,
    });
    expect(motifsRow.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(motifsRow);
    expect(openMotifs).not.toHaveBeenCalled();

    cleanup();
    renderEditorChrome();
    const fileMenu = await openSubmenu("File");
    const saveRow = within(fileMenu).getByRole("menuitem", { name: /Save/ });
    expect(saveRow.getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(saveRow);
    expect(save).toHaveBeenCalledOnce();
  });

  it("exposes live View submenu items and updates Collapse/Expand sidebar state", async () => {
    provide([
      {
        id: "toggleSidebar",
        actionId: "toggleSidebar",
        labelKey: "actions.toggle_sidebar",
        run: toggleSidebarCollapsed,
      },
      {
        id: "selectHandTool",
        actionId: "selectHandTool",
        labelKey: "actions.select_hand_tool",
        checked: () => true,
        run: () => {},
      },
    ]);

    renderEditorChrome();

    const viewMenu = await openSubmenu("View");
    const handRow = within(viewMenu).getByRole("menuitem", { name: /Hand tool/ });
    expect(handRow.querySelector(".app-menu-item-check svg")).not.toBeNull();

    const collapseRow = within(viewMenu).getByRole("menuitem", {
      name: /Collapse sidebar/,
    });
    fireEvent.click(collapseRow);
    expect(sidebarCollapsedOf(useShell.getState().doc)).toBe(true);
    await waitForMenuClosed();

    // Reopening View reflects the collapsed sidebar with "Expand sidebar".
    const reopenedView = await openSubmenu("View");
    const expandRow = within(reopenedView).getByRole("menuitem", {
      name: /Expand sidebar/,
    });
    fireEvent.click(expandRow);
    expect(sidebarCollapsedOf(useShell.getState().doc)).toBe(false);
  });

  it("delegates Help submenu items to App commands when registered and opens fallback dialog otherwise", async () => {
    const openAbout = vi.fn();
    provide([
      { id: "checkForUpdates", labelKey: "help.check_updates", run: () => {} },
      { id: "reportIssue", labelKey: "help.report_issue", run: () => {} },
      { id: "openAbout", labelKey: "help.about", run: openAbout },
    ]);

    renderEditorChrome();
    const helpMenu = await openSubmenu("Help");
    const helpLabels = within(helpMenu)
      .getAllByRole("menuitem")
      .map((el) => el.querySelector(".app-menu-item-label")?.textContent);
    expect(helpLabels).toEqual([
      "Guide",
      "Show the Tour",
      "Check for Updates…",
      "Report an Issue…",
      "About LMCut",
    ]);
    fireEvent.click(within(helpMenu).getByRole("menuitem", { name: "About LMCut" }));
    expect(openAbout).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();

    // Without App's Help command provider, standalone fallback dialog opens.
    cleanup();
    for (const un of unregisters.splice(0)) un();
    (window as unknown as { api: unknown }).api = {
      app: {
        versions: vi.fn().mockResolvedValue({
          app: "1.0.0",
          electron: "39.0.0",
          chrome: "142.0.0",
          platform: "win32",
          arch: "x64",
        }),
      },
      shell: { open: vi.fn().mockResolvedValue(undefined) },
    };
    renderEditorChrome();
    const standaloneHelp = await openSubmenu("Help");
    fireEvent.click(
      within(standaloneHelp).getByRole("menuitem", { name: "About LMCut" }),
    );
    expect(await screen.findByText("Version 1.0.0")).toBeTruthy();
  });

  it("shows Dev submenu only when devEnabled and wires its diagnostic actions", async () => {
    const onPerf = vi.fn();
    const onColdStart = vi.fn();
    renderEditorChrome({
      devEnabled: true,
      onOpenPerformanceMonitor: onPerf,
      onMotifColdStart: onColdStart,
    });

    const devMenu = await openSubmenu("Dev");
    fireEvent.click(
      within(devMenu).getByRole("menuitem", { name: "Performance Monitor" }),
    );
    expect(onPerf).toHaveBeenCalledOnce();
    await waitForMenuClosed();

    const devMenu2 = await openSubmenu("Dev");
    fireEvent.click(
      within(devMenu2).getByRole("menuitem", { name: /Motif Cold Start/ }),
    );
    expect(onColdStart).toHaveBeenCalledOnce();

    // Without a cold-start handler, that row is disabled.
    cleanup();
    renderEditorChrome({ devEnabled: true, onOpenPerformanceMonitor: onPerf });
    const devMenuNoCold = await openSubmenu("Dev");
    const coldRow = within(devMenuNoCold).getByRole("menuitem", {
      name: /Motif Cold Start/,
    });
    expect(coldRow.getAttribute("aria-disabled")).toBe("true");
  });
});

describe("Windows and Linux top-right window controls and header chrome", () => {
  it("omits the horizontal header menu bar and pins WindowControls at the top-right of the content header", async () => {
    renderEditorChrome();

    const header = document.querySelector(".app-header")!;
    expect(header.querySelector(".menu-bar")).toBeNull();

    const headerRight = header.querySelector(".header-right")!;
    const controls = headerRight.querySelector(".window-controls")!;
    expect(controls).not.toBeNull();
    // Caption buttons are the trailing group in the top-right of the header.
    expect(headerRight.lastElementChild).toBe(controls);

    const minimize = within(controls as HTMLElement).getByRole("button", {
      name: "Minimize",
    });
    const maximize = within(controls as HTMLElement).getByRole("button", {
      name: "Maximize",
    });
    const close = within(controls as HTMLElement).getByRole("button", {
      name: "Close",
    });

    fireEvent.click(minimize);
    fireEvent.click(maximize);
    fireEvent.click(close);
    expect(winControls.minimize).toHaveBeenCalledOnce();
    expect(winControls.toggleMaximize).toHaveBeenCalledOnce();
    expect(winControls.close).toHaveBeenCalledOnce();

    // Maximize button updates to Restore when the OS maximizes the window.
    act(() => winControls.emitMaximized(true));
    expect(
      within(controls as HTMLElement).getByRole("button", { name: "Restore" }),
    ).toBeTruthy();
  });

  it("keeps sidebar menu trigger alignment and top-right caption-button CSS contracts", () => {
    const shellCss = readRendererCss("../styles/shell.css");
    const startupCss = readRendererCss("../styles/startup.css");
    const miscCss = readRendererCss("../styles/misc.css");

    expect(shellCss).toMatch(
      /\.shell-sidebar-menu-trigger\s*\{[^}]*margin-right:\s*auto;/s,
    );
    expect(shellCss).toMatch(
      /\.shell-sidebar--collapsed\s*>\s*\.shell-sidebar-topbar\s*>\s*\.shell-sidebar-menu-trigger\s*\{[^}]*margin-right:\s*0;/s,
    );
    expect(shellCss).toContain(".shell-sidebar-topbar-button[data-popup-open]");

    // Caption buttons never shrink and stay flush to the top-right window corner.
    expect(startupCss).toMatch(
      /\.window-controls\s*\{[^}]*flex-shrink:\s*0;[^}]*margin:\s*-8px calc\(-1 \* var\(--app-chrome-inset\)\) -8px 4px;/s,
    );
    expect(startupCss).toMatch(
      /\.window-control\s*\{[^}]*flex-shrink:\s*0;/s,
    );
    expect(miscCss).toMatch(/\.header-right\s*\{[^}]*flex-shrink:\s*0;/s);
  });
});
