// @vitest-environment jsdom
// Activity log access, status-bar removal, and compact sidebar Link override
// indicator (ADR 0170):
//   - StatusBar is removed from App.tsx and dead status-bar CSS is cleaned up.
//   - LogConsole anchors to bottom: 0 inside .shell-content and its open state
//     lives in useLogStore (reset on workspace switch, preserved on log clear).
//   - View menu (both in-app and macOS native projection) exposes Activity log
//     with live checked state and Mod+` accelerator across Editing and Directing.
//   - SidebarLinkOverrideRow surfaces "Links off" in the sidebar footer while
//     link override is active, hides cleanly when off, and returns focus on unmount.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const platformState = vi.hoisted(() => ({ isMac: true }));
vi.mock("@/platform", async (importActual) => ({
  ...(await importActual<typeof import("@/platform")>()),
  get isMac() {
    return platformState.isMac;
  },
}));

const ipcMocks = vi.hoisted(() => ({
  logEmit: vi.fn(() => Promise.resolve()),
}));
vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  logEmit: ipcMocks.logEmit,
}));

import type { MenuProjection, ProjectedMenuEntry } from "../../shared/menu";
import { ViewMenu } from "../app/ViewMenu";
import { buildAppCommands } from "../commands/appCommands";
import { registerCommandProvider, type CommandDef } from "../commands/registry";
import i18n from "../i18n";
import type { LogEntry } from "../ipc";
import { subscribeEditorMenuStores } from "../menu/editorNativeMenu";
import {
  eligibleNativeKeys,
  useNativeMenu,
  type NativeCommandMenusOptions,
  type ViewMenuLiveState,
} from "../menu/nativeMenu";
import { ShellFrame } from "../shell/ShellFrame";
import { resetShellForTests, setShellMode } from "../shell/shellStore";
import { SidebarLinkOverrideRow } from "../shell/SidebarStatusRows";
import { ShortcutBindingsProvider } from "../shortcuts/bindings-context";
import { resolveAccelerator } from "../shortcuts/match";
import type { HandlerMap } from "../shortcuts/useShortcuts";
import { resetEditorSession } from "../state/editorSessionReset";
import { setLinkOverride, useLinkOverrideStore } from "../state/linkOverrideStore";
import { useLogStore } from "./store";

const here = dirname(fileURLToPath(import.meta.url));
const unregisters: Array<() => void> = [];

function provide(defs: () => CommandDef[]): void {
  unregisters.push(registerCommandProvider(defs));
}

function makeLogEntry(patch: Partial<LogEntry> = {}): LogEntry {
  return {
    id: `log-${Math.random().toString(36).slice(2)}`,
    ts: "2026-12-12T12:00:00.000Z",
    level: "info",
    category: { kind: "Project" },
    source: { kind: "System" },
    message: "Saved project",
    ...patch,
  };
}

function baseViewState(overrides: Partial<ViewMenuLiveState> = {}): ViewMenuLiveState {
  return {
    abRoll: true,
    allTracks: false,
    followPlayhead: true,
    markersVisible: true,
    safeAreaGuides: false,
    reviewOverlay: true,
    sidebarCollapsed: false,
    ...overrides,
  };
}

function commandRows(entries: readonly ProjectedMenuEntry[] | undefined) {
  return (entries ?? []).filter(
    (entry): entry is Extract<ProjectedMenuEntry, { kind: "command" }> =>
      entry.kind === "command",
  );
}

const noop = () => {};

function buildLogCommand(onToggle: () => void): CommandDef {
  const defs = buildAppCommands(
    { toggleLog: onToggle } as HandlerMap,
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
  const cmd = defs.find((def) => def.id === "toggleLog");
  if (!cmd) throw new Error("toggleLog command missing from buildAppCommands");
  return cmd;
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  platformState.isMac = true;
  ipcMocks.logEmit.mockClear();
  resetShellForTests();
  useLogStore.getState().clear();
  useLogStore.getState().setConsoleOpen(false);
  setLinkOverride(false);
});

afterEach(() => {
  cleanup();
  for (const un of unregisters.splice(0)) un();
  resetShellForTests();
  useLogStore.getState().clear();
  useLogStore.getState().setConsoleOpen(false);
  setLinkOverride(false);
  vi.unstubAllGlobals();
});

describe("Log console state in useLogStore", () => {
  it("tracks consoleOpen, acknowledges sticky errors on open, preserves consoleOpen on clear, and resets on session switch", () => {
    expect(useLogStore.getState().consoleOpen).toBe(false);

    useLogStore.getState().append(makeLogEntry({ level: "error", message: "Boom" }));
    expect(useLogStore.getState().latestStickyUntil).toBeGreaterThan(0);

    useLogStore.getState().toggleConsole();
    expect(useLogStore.getState().consoleOpen).toBe(true);
    expect(useLogStore.getState().latestStickyUntil).toBe(0);

    // Clearing log entries leaves the open console on screen.
    useLogStore.getState().clear();
    expect(useLogStore.getState().entries).toHaveLength(0);
    expect(useLogStore.getState().errorCount).toBe(0);
    expect(useLogStore.getState().consoleOpen).toBe(true);

    // Switching projects closes the console.
    resetEditorSession();
    expect(useLogStore.getState().consoleOpen).toBe(false);
  });

  it("notifies editor menu subscriptions only when consoleOpen flips, never on log appends", async () => {
    const onChange = vi.fn();
    const unsub = subscribeEditorMenuStores(onChange);
    const nextFrame = () =>
      new Promise<void>((resolveTick) => {
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => resolveTick());
        } else {
          queueMicrotask(resolveTick);
        }
      });
    try {
      useLogStore.getState().append(makeLogEntry({ message: "Frequent log row" }));
      await nextFrame();
      await nextFrame();
      expect(onChange).not.toHaveBeenCalled();

      useLogStore.getState().setConsoleOpen(true);
      await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    } finally {
      unsub();
    }
  });
});

describe("View menu Activity log entry", () => {
  it("lists Activity log between Collapse sidebar and Reset layout with live checkmark, accelerator and Russian localization", async () => {
    platformState.isMac = false;
    const toggleLogCmd = buildLogCommand(() => useLogStore.getState().toggleConsole());
    provide(() => [
      { id: "toggleSidebar", actionId: "toggleSidebar", labelKey: "actions.toggle_sidebar", run: noop },
      toggleLogCmd,
      { id: "resetLayout", labelKey: "actions.reset_layout", run: noop },
    ]);

    render(
      <ShortcutBindingsProvider overrides={{}}>
        <ViewMenu />
      </ShortcutBindingsProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "View" }));
    const row = (await screen.findByText("Activity log")).closest('[role="menuitem"]')!;
    const labels = screen
      .getAllByRole("menuitem")
      .map((el) => el.querySelector(".app-menu-item-label")?.textContent ?? "");
    expect(labels.indexOf("Activity log")).toBe(labels.indexOf("Collapse sidebar") + 1);
    expect(labels.indexOf("Reset layout")).toBe(labels.indexOf("Activity log") + 1);
    expect(row.textContent).toContain(resolveAccelerator("Mod+`", false));
    expect(row.querySelector(".app-menu-item-check svg")).toBeNull();

    fireEvent.click(row);
    expect(useLogStore.getState().consoleOpen).toBe(true);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // Reopening View shows the live checkmark and stays enabled in Directing mode.
    act(() => setShellMode("screening"));
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    const openRow = (await screen.findByText("Activity log")).closest('[role="menuitem"]')!;
    expect(openRow.getAttribute("aria-disabled")).not.toBe("true");
    expect(openRow.querySelector(".app-menu-item-check svg")).not.toBeNull();

    // Clicking again closes the console.
    fireEvent.click(openRow);
    expect(useLogStore.getState().consoleOpen).toBe(false);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // Russian localization.
    cleanup();
    await i18n.changeLanguage("ru-RU");
    render(
      <ShortcutBindingsProvider overrides={{}}>
        <ViewMenu />
      </ShortcutBindingsProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Вид" }));
    expect(await screen.findByText("Журнал действий")).toBeTruthy();
  });

  it("projects Activity log into the macOS native View menu with Mod+` accelerator, live checked state, and dispatch", async () => {
    const sync = vi.fn(() => Promise.resolve());
    let listeners: Array<(payload: unknown) => void> = [];
    vi.stubGlobal("window", {
      ...globalThis.window,
      api: {
        menu: { sync },
        on: (event: string, cb: (payload: unknown) => void) => {
          if (event === "menu:action") listeners.push(cb);
          return () => {
            listeners = listeners.filter((l) => l !== cb);
          };
        },
      },
    });

    expect(eligibleNativeKeys("toggleLog", ["Mod+`"])).toEqual(["Mod+`"]);

    const toggleLogCmd = buildLogCommand(() => useLogStore.getState().toggleConsole());
    provide(() => [toggleLogCmd]);

    const storeListeners = new Set<() => void>();
    const notify = () => {
      for (const listener of storeListeners) listener();
    };
    const commandMenus: NativeCommandMenusOptions = {
      readViewState: () => baseViewState(),
      subscribe: (onChange) => {
        storeListeners.add(onChange);
        return () => storeListeners.delete(onChange);
      },
    };

    function NativeHarness({ screening = false }: { screening?: boolean }) {
      useNativeMenu({
        handlers: { toggleLog: () => useLogStore.getState().toggleConsole() },
        overrides: {},
        screening,
        commandMenus,
      });
      return null;
    }

    const { rerender } = render(<NativeHarness screening={false} />);

    const readActivityRow = () => {
      const projection = (sync.mock.calls.at(-1) as unknown as [MenuProjection])[0];
      return commandRows(projection.menus?.view?.entries).find((item) => item.id === "toggleLog");
    };

    expect(readActivityRow()).toEqual({
      kind: "command",
      id: "toggleLog",
      label: "Activity log",
      keys: ["Mod+`"],
      enabled: true,
      checked: false,
    });

    // Clicking the native menu item opens the log console and syncs checked: true.
    await Promise.resolve();
    act(() => {
      for (const listener of listeners) listener({ commandId: "toggleLog" });
    });
    expect(useLogStore.getState().consoleOpen).toBe(true);
    act(() => notify());
    expect(readActivityRow()?.checked).toBe(true);

    // Remains enabled in Directing (Screening) mode.
    rerender(<NativeHarness screening={true} />);
    expect(readActivityRow()).toMatchObject({ enabled: true, checked: true });
  });
});

describe("SidebarLinkOverrideRow compact indicator", () => {
  it("stays hidden when off, renders 'Links off' with link-override-chip testid when on, toggles off on click, and returns focus", async () => {
    const { rerender } = render(
      <ShellFrame
        sidebarLabel="Sidebar"
        sidebarCollapsed={false}
        sidebarBody={<div />}
        sidebarFooter={<SidebarLinkOverrideRow collapsed={false} />}
      >
        <div>Stage</div>
      </ShellFrame>,
    );

    const footer = document.querySelector(".shell-sidebar-footer");
    expect(footer?.children.length ?? 0).toBe(0);
    expect(screen.queryByTestId("link-override-chip")).toBeNull();

    act(() => setLinkOverride(true));
    const chip = screen.getByTestId("link-override-chip") as HTMLButtonElement;
    expect(chip.textContent).toBe("Links off");
    expect(chip.getAttribute("title")).toContain("Alt+Shift+G");
    expect(chip.querySelector(".app-sidebar-row-icon--warning")).not.toBeNull();
    expect(chip.querySelector(".app-sidebar-row-dot")?.getAttribute("data-dot-tone")).toBe("warning");

    // Collapsed icon-rail mode preserves testid and sets data-collapsed.
    rerender(
      <ShellFrame
        sidebarLabel="Sidebar"
        sidebarCollapsed={true}
        sidebarBody={<div />}
        sidebarFooter={<SidebarLinkOverrideRow collapsed={true} />}
      >
        <div>Stage</div>
      </ShellFrame>,
    );
    expect(screen.getByTestId("link-override-chip").hasAttribute("data-collapsed")).toBe(true);

    // Russian locale uses translated label.
    await act(async () => {
      await i18n.changeLanguage("ru-RU");
    });
    expect(screen.getByTestId("link-override-chip").textContent).toBe("Связи выкл.");

    // Clicking while focused turns link override off and returns focus to sidebar (ADR 0041).
    const sidebar = screen.getByTestId("shell-sidebar");
    const activeChip = screen.getByTestId("link-override-chip") as HTMLButtonElement;
    activeChip.focus();
    expect(document.activeElement).toBe(activeChip);
    fireEvent.click(activeChip);
    expect(useLinkOverrideStore.getState().on).toBe(false);
    expect(screen.queryByTestId("link-override-chip")).toBeNull();
    expect(document.activeElement).toBe(sidebar);
  });
});

describe("StatusBar removal and layout CSS contracts", () => {
  it("removes StatusBar from App.tsx and removes superseded status-bar CSS rules", () => {
    const appTsx = readFileSync(resolve(here, "../App.tsx"), "utf8");
    const logCss = readFileSync(resolve(here, "../styles/log.css"), "utf8");
    const statusCss = readFileSync(resolve(here, "../styles/status.css"), "utf8");
    const mediaCss = readFileSync(resolve(here, "../styles/media.css"), "utf8");
    const agentCss = readFileSync(resolve(here, "../styles/agent.css"), "utf8");

    expect(appTsx).not.toContain("StatusBar");
    expect(appTsx).toContain("<SidebarLinkOverrideRow");
    expect(appTsx).toContain("<LogConsole");

    expect(logCss).toMatch(/\.log-console\s*\{[^}]*bottom:\s*0;/s);
    expect(statusCss).toMatch(/\.system-status-panel\s*\{[^}]*bottom:\s*calc\(12 \* var\(--ui-px\)\);/s);
    expect(statusCss).not.toContain(".status-bar");
    expect(statusCss).not.toContain(".compute-jobs-pill");
    expect(statusCss).not.toContain(".system-status-trigger");
    expect(mediaCss).not.toContain(".derivatives-pill");
    expect(agentCss).not.toContain(".agent-running-pill");
  });
});
