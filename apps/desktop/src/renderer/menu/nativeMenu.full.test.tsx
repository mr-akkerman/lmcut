// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/platform", () => ({ isMac: true }));
vi.mock("../ipc", () => ({ logEmit: vi.fn(() => Promise.resolve()) }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en-US" } }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));

import type { MenuProjection, ProjectedMenuEntry } from "../../shared/menu";
import { usePickSessionStore } from "../colorpick/pickColor";
import { registerCommandProvider, type CommandDef } from "../commands/registry";
import { logEmit } from "../ipc";
import type { HandlerMap, OverrideMap } from "../shortcuts/useShortcuts";
import {
  DEV_MOTIF_COLD_START_ID,
  DEV_PERFORMANCE_MONITOR_ID,
  eligibleNativeKeys,
  useNativeMenu,
  type NativeCommandMenusOptions,
  type ViewMenuLiveState,
} from "./nativeMenu";

const sync = vi.fn(() => Promise.resolve());
let listeners: ((payload: unknown) => void)[] = [];
const unregisters: Array<() => void> = [];

function provide(defs: () => CommandDef[]): void {
  unregisters.push(registerCommandProvider(defs));
}

function lastProjection(): MenuProjection {
  const call = sync.mock.calls.at(-1) as unknown as [MenuProjection] | undefined;
  if (!call) throw new Error("no projection was synced");
  return call[0];
}

function commandRows(entries: readonly ProjectedMenuEntry[] | undefined) {
  return (entries ?? []).filter(
    (e): e is Extract<ProjectedMenuEntry, { kind: "command" }> => e.kind === "command",
  );
}

async function deliver(payload: { actionId?: string; commandId?: string }): Promise<void> {
  await Promise.resolve();
  for (const l of listeners) l(payload);
}

beforeEach(() => {
  sync.mockClear();
  vi.mocked(logEmit).mockClear();
  listeners = [];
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
});

afterEach(() => {
  cleanup();
  for (const un of unregisters.splice(0)) un();
  usePickSessionStore.setState({ session: null });
  vi.unstubAllGlobals();
});

function Harness({
  handlers,
  overrides = {},
  screening = false,
  commandMenus,
}: {
  handlers: HandlerMap;
  overrides?: OverrideMap;
  screening?: boolean;
  commandMenus: NativeCommandMenusOptions;
}) {
  useNativeMenu({ handlers, overrides, screening, commandMenus });
  return null;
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

describe("eligibleNativeKeys (ADR 0170)", () => {
  it("allows globally safe modifier chords and excludes bare, Shift-only, scoped, editing-yielding and Edit-role chords", () => {
    expect(eligibleNativeKeys("save", ["Mod+S"])).toEqual(["Mod+S"]);
    expect(eligibleNativeKeys("clearRange", ["Alt+X"])).toEqual(["Alt+X"]);
    expect(eligibleNativeKeys("openSettings", ["Mod+Comma"])).toEqual(["Mod+Comma"]);

    // fireWhenEditing: false
    expect(eligibleNativeKeys("undo", ["Mod+Z"])).toEqual([]);
    expect(eligibleNativeKeys("redo", ["Mod+Shift+Z"])).toEqual([]);
    expect(eligibleNativeKeys("splitAtPlayhead", ["Mod+B"])).toEqual([]);
    // suppressInTransientWidget: true
    expect(eligibleNativeKeys("goToScreening", ["Mod+1"])).toEqual([]);
    expect(eligibleNativeKeys("toggleSidebar", ["Mod+Shift+B"])).toEqual([]);
    // ActionDef.scope set
    expect(eligibleNativeKeys("groupSelected", ["Mod+G"])).toEqual([]);
    expect(eligibleNativeKeys("toggleLinkSelected", ["Mod+L"])).toEqual([]);
    expect(eligibleNativeKeys("toggleLinkOverride", ["Alt+Shift+G"])).toEqual([]);
    // Bare and Shift-only keys
    expect(eligibleNativeKeys("markIn", ["I"])).toEqual([]);
    expect(eligibleNativeKeys("previewZoomFit", ["Z"])).toEqual([]);
    expect(eligibleNativeKeys("toggleFollowPlayhead", ["Shift+F"])).toEqual([]);
    // Rebinding a globally safe action to a native Edit role chord drops the native accelerator
    expect(eligibleNativeKeys("save", ["Mod+C"])).toEqual([]);
    expect(eligibleNativeKeys("export", ["Mod+Z"])).toEqual([]);
    expect(eligibleNativeKeys("save", ["S"])).toEqual([]);
  });
});

describe("useNativeMenu full command-registry projection", () => {
  it("projects Edit, View, Insert, Help and Dev menus from the command registry and updates live on store notifications", async () => {
    let canUndo = false;
    let handActive = false;
    let viewState = baseViewState();
    const storeListeners = new Set<() => void>();
    const notifyStores = () => {
      for (const l of storeListeners) l();
    };

    const splitRun = vi.fn();
    const aboutRun = vi.fn();
    const perfRun = vi.fn();
    const coldStartRun = vi.fn();
    const saveRun = vi.fn();

    provide(() => [
      { id: "importMedia", actionId: "importMedia", labelKey: "actions.import_media", run: vi.fn() },
      { id: "save", actionId: "save", labelKey: "actions.save", run: saveRun },
      { id: "undo", actionId: "undo", labelKey: "actions.undo", enabled: () => canUndo, run: vi.fn() },
      { id: "splitAtPlayhead", actionId: "splitAtPlayhead", labelKey: "actions.split_at_playhead", run: splitRun },
      { id: "clearRange", actionId: "clearRange", labelKey: "actions.clear_range", run: vi.fn() },
      { id: "selectHandTool", actionId: "selectHandTool", labelKey: "actions.select_hand_tool", checked: () => handActive, run: vi.fn() },
      { id: "toggleSidebar", actionId: "toggleSidebar", labelKey: "actions.toggle_sidebar", run: vi.fn() },
      { id: "resetLayout", labelKey: "actions.reset_layout", run: vi.fn() },
      { id: "addColorLayer", labelKey: "actions.add_color_layer", screening: false, run: vi.fn() },
      { id: "openAbout", labelKey: "help.about", run: aboutRun },
    ]);

    const commandMenus: NativeCommandMenusOptions = {
      readViewState: () => viewState,
      subscribe: (onChange) => {
        storeListeners.add(onChange);
        return () => storeListeners.delete(onChange);
      },
      devHandlers: {
        openPerformanceMonitor: perfRun,
        motifColdStart: coldStartRun,
      },
    };

    render(
      <Harness
        handlers={{ save: saveRun, importMedia: vi.fn(), openSettings: vi.fn() }}
        commandMenus={commandMenus}
      />,
    );

    const first = lastProjection();
    expect(first.menus?.edit?.label).toBe("menu.edit");
    expect(first.menus?.view?.label).toBe("menu.view");
    expect(first.menus?.insert?.label).toBe("menu.insert");
    expect(first.menus?.help?.label).toBe("menu.help");
    expect(first.menus?.dev?.label).toBe("dev.menu");
    expect(first.menus?.undoTypingLabel).toBe("menu.undo_typing");
    expect(first.menus?.redoTypingLabel).toBe("menu.redo_typing");

    const editItems = commandRows(first.menus?.edit?.entries);
    expect(editItems.find((i) => i.id === "undo")).toMatchObject({ enabled: false, keys: [] });
    expect(editItems.find((i) => i.id === "splitAtPlayhead")).toMatchObject({ enabled: true, keys: [] });
    expect(editItems.find((i) => i.id === "clearRange")).toMatchObject({ enabled: true, keys: ["Alt+X"] });

    const viewItems = commandRows(first.menus?.view?.entries);
    expect(viewItems.find((i) => i.id === "selectHandTool")).toMatchObject({ checked: false, keys: [] });
    expect(viewItems.find((i) => i.id === "toggleSidebar")).toMatchObject({
      label: "shell.sidebar.collapse",
      keys: [],
      enabled: true,
    });

    // Live store notifications sync without re-rendering Harness.
    const callsBefore = sync.mock.calls.length;
    act(() => {
      canUndo = true;
      handActive = true;
      viewState = baseViewState({ sidebarCollapsed: true, abRoll: false, allTracks: true });
      notifyStores();
    });
    expect(sync.mock.calls.length).toBe(callsBefore + 1);
    const updated = lastProjection();
    expect(commandRows(updated.menus?.edit?.entries).find((i) => i.id === "undo")?.enabled).toBe(true);
    expect(commandRows(updated.menus?.view?.entries).find((i) => i.id === "selectHandTool")?.checked).toBe(true);
    expect(commandRows(updated.menus?.view?.entries).find((i) => i.id === "toggleSidebar")?.label).toBe("shell.sidebar.expand");
    expect(commandRows(updated.menus?.view?.entries).find((i) => i.id === "showAllTracks")?.checked).toBe(true);

    // No-op store notification does not trigger redundant IPC.
    act(() => {
      notifyStores();
    });
    expect(sync.mock.calls.length).toBe(callsBefore + 1);

    // Clicking projected command items runs through the command registry (one Shortcut log each).
    await deliver({ commandId: "splitAtPlayhead" });
    await deliver({ commandId: "openAbout" });
    await deliver({ commandId: DEV_PERFORMANCE_MONITOR_ID });
    await deliver({ commandId: DEV_MOTIF_COLD_START_ID });
    expect(splitRun).toHaveBeenCalledTimes(1);
    expect(aboutRun).toHaveBeenCalledTimes(1);
    expect(perfRun).toHaveBeenCalledTimes(1);
    expect(coldStartRun).toHaveBeenCalledTimes(1);
    expect(logEmit).toHaveBeenCalledTimes(2);
  });

  it("greys editing commands in Screening and refuses raced clicks, while keeping Undo, View shell and Help live", async () => {
    const importRun = vi.fn();
    const splitRun = vi.fn();
    const addColorRun = vi.fn();
    const undoRun = vi.fn();
    const aboutRun = vi.fn();

    provide(() => [
      { id: "importMedia", actionId: "importMedia", labelKey: "actions.import_media", run: importRun },
      { id: "undo", actionId: "undo", labelKey: "actions.undo", run: undoRun },
      { id: "splitAtPlayhead", actionId: "splitAtPlayhead", labelKey: "actions.split_at_playhead", run: splitRun },
      { id: "addColorLayer", labelKey: "actions.add_color_layer", screening: false, run: addColorRun },
      { id: "showAbRollTracks", labelKey: "actions.show_ab_roll_tracks", screening: false, run: vi.fn() },
      { id: "resetLayout", labelKey: "actions.reset_layout", run: vi.fn() },
      { id: "openAbout", labelKey: "help.about", run: aboutRun },
    ]);

    render(
      <Harness
        handlers={{ importMedia: importRun, save: vi.fn(), openSettings: vi.fn() }}
        screening={true}
        commandMenus={{ readViewState: () => baseViewState() }}
      />,
    );

    const proj = lastProjection();
    expect(proj.actions.importMedia?.enabled).toBe(false);
    expect(proj.actions.save?.enabled).toBeUndefined();
    expect(commandRows(proj.menus?.edit?.entries).find((i) => i.id === "splitAtPlayhead")?.enabled).toBe(false);
    expect(commandRows(proj.menus?.edit?.entries).find((i) => i.id === "undo")?.enabled).toBe(true);
    expect(commandRows(proj.menus?.insert?.entries).find((i) => i.id === "addColorLayer")?.enabled).toBe(false);
    expect(commandRows(proj.menus?.view?.entries).find((i) => i.id === "showAbRollTracks")?.enabled).toBe(false);
    expect(commandRows(proj.menus?.view?.entries).find((i) => i.id === "resetLayout")?.enabled).toBe(true);
    expect(commandRows(proj.menus?.help?.entries).find((i) => i.id === "openAbout")?.enabled).toBe(true);

    // Raced clicks against editing actions are refused; global commands still run.
    await deliver({ actionId: "importMedia" });
    await deliver({ commandId: "splitAtPlayhead" });
    await deliver({ commandId: "addColorLayer" });
    await deliver({ commandId: "undo" });
    await deliver({ commandId: "openAbout" });
    expect(importRun).not.toHaveBeenCalled();
    expect(splitRun).not.toHaveBeenCalled();
    expect(addColorRun).not.toHaveBeenCalled();
    expect(undoRun).toHaveBeenCalledTimes(1);
    expect(aboutRun).toHaveBeenCalledTimes(1);
  });

  it("blocks projected command clicks while app actions are suspended", async () => {
    const aboutRun = vi.fn();
    provide(() => [{ id: "openAbout", labelKey: "help.about", run: aboutRun }]);

    render(
      <Harness
        handlers={{ save: vi.fn() }}
        commandMenus={{ readViewState: () => baseViewState() }}
      />,
    );

    usePickSessionStore.setState({
      session: { settle: vi.fn() } as unknown as ReturnType<
        typeof usePickSessionStore.getState
      >["session"],
    });
    await deliver({ commandId: "openAbout" });
    expect(aboutRun).not.toHaveBeenCalled();
  });
});
