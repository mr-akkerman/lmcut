// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/platform", () => ({ isMac: true }));
vi.mock("../ipc", () => ({ logEmit: vi.fn(() => Promise.resolve()) }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en-US" } }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));

import type { MenuProjection, ProjectedMenuEntry } from "../../shared/menu";
import { registerCommandProvider, type CommandDef } from "../commands/registry";
import type { HandlerMap, OverrideMap } from "../shortcuts/useShortcuts";
import { useRangeStore } from "../state/rangeStore";
import { useSelectionStore } from "../state/selectionStore";
import { useToolStore } from "../state/toolStore";
import { subscribeEditorMenuStores } from "./editorNativeMenu";
import {
  useNativeMenu,
  type NativeCommandMenusOptions,
  type ViewMenuLiveState,
} from "./nativeMenu";

const sync = vi.fn(() => Promise.resolve());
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

function baseViewState(): ViewMenuLiveState {
  return {
    abRoll: true,
    allTracks: false,
    followPlayhead: true,
    markersVisible: true,
    safeAreaGuides: false,
    reviewOverlay: true,
    sidebarCollapsed: false,
  };
}

function Harness({
  handlers,
  overrides = {},
  commandMenus,
}: {
  handlers: HandlerMap;
  overrides?: OverrideMap;
  commandMenus: NativeCommandMenusOptions;
}) {
  useNativeMenu({ handlers, overrides, commandMenus });
  return null;
}

beforeEach(() => {
  sync.mockClear();
  vi.stubGlobal("window", {
    ...globalThis.window,
    api: {
      menu: { sync },
      on: () => () => {},
    },
  });
});

afterEach(() => {
  cleanup();
  for (const un of unregisters.splice(0)) un();
  useSelectionStore.setState({ selection: { kind: "none" } });
  useRangeStore.setState({ inUs: null, outUs: null });
  useToolStore.setState({ tool: "select" });
  vi.unstubAllGlobals();
});

describe("nativeMenu review regressions", () => {
  it("never attaches toggleDisplayMode's rebound chord as a live accelerator on showAbRollTracks", () => {
    provide(() => [
      { id: "showAbRollTracks", labelKey: "actions.show_ab_roll_tracks", run: vi.fn() },
      { id: "showAllTracks", labelKey: "actions.show_all_tracks", run: vi.fn() },
      {
        id: "previewZoomFit",
        actionId: "previewZoomFit",
        labelKey: "actions.preview_zoom_fit",
        run: vi.fn(),
      },
    ]);

    render(
      <Harness
        handlers={{ save: vi.fn() }}
        overrides={{
          toggleDisplayMode: ["Alt+T"],
          previewZoomFit: ["Alt+0"],
        }}
        commandMenus={{ readViewState: baseViewState }}
      />,
    );

    const viewItems = commandRows(lastProjection().menus?.view?.entries);
    // `showAbRollTracks` is a one-way radio command with no own `actionId`;
    // attaching `toggleDisplayMode`'s chord would bind a toggle key to it.
    expect(viewItems.find((i) => i.id === "showAbRollTracks")?.keys).toEqual([]);
    // A View command with its own `actionId` still receives its safe rebound chord.
    expect(viewItems.find((i) => i.id === "previewZoomFit")?.keys).toEqual(["Alt+0"]);
  });

  it("builds the initial projection once on mount and coalesces bursts of command-registry updates", async () => {
    const readViewState = vi.fn(baseViewState);
    provide(() => [
      { id: "resetLayout", labelKey: "actions.reset_layout", run: vi.fn() },
    ]);

    const { unmount } = render(
      <Harness
        handlers={{ save: vi.fn() }}
        commandMenus={{ readViewState }}
      />,
    );

    expect(readViewState).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledTimes(1);

    // Multiple providers mounting in the same turn coalesce into one projection rebuild.
    provide(() => [
      { id: "addColorLayer", labelKey: "actions.add_color_layer", run: vi.fn() },
    ]);
    provide(() => [
      { id: "addTextLayer", labelKey: "actions.add_text_layer", run: vi.fn() },
    ]);
    provide(() => [
      { id: "openAbout", labelKey: "help.about", run: vi.fn() },
    ]);

    expect(readViewState).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(readViewState).toHaveBeenCalledTimes(2);
    expect(sync).toHaveBeenCalledTimes(2);
    expect(
      commandRows(lastProjection().menus?.insert?.entries).map((i) => i.id),
    ).toEqual(["addColorLayer", "addTextLayer"]);

    // A pending microtask queued right before unmount is discarded cleanly.
    provide(() => [
      { id: "openMotifPicker", labelKey: "actions.motifs", run: vi.fn() },
    ]);
    unmount();
    await Promise.resolve();
    expect(readViewState).toHaveBeenCalledTimes(2);
    expect(sync).toHaveBeenCalledTimes(2);
  });

  it("coalesces synchronous multi-store editor updates to one callback per frame and cancels on cleanup", () => {
    const rafCallbacks = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    const raf = vi.fn((cb: FrameRequestCallback) => {
      const id = nextId++;
      rafCallbacks.set(id, cb);
      return id;
    });
    const caf = vi.fn((id: number) => {
      rafCallbacks.delete(id);
    });
    vi.stubGlobal("requestAnimationFrame", raf);
    vi.stubGlobal("cancelAnimationFrame", caf);

    const onChange = vi.fn();
    const unsub = subscribeEditorMenuStores(onChange);

    // Burst across multiple stores in one turn schedules a single frame.
    useSelectionStore.setState({
      selection: { kind: "layers", primary: "layer-1", ids: new Set(["layer-1"]) },
    });
    useRangeStore.setState({ inUs: 0, outUs: 1_000_000 });
    useToolStore.setState({ tool: "hand" });

    expect(onChange).not.toHaveBeenCalled();
    expect(raf).toHaveBeenCalledTimes(1);

    for (const [id, cb] of [...rafCallbacks]) {
      rafCallbacks.delete(id);
      cb(16);
    }
    expect(onChange).toHaveBeenCalledTimes(1);

    // A second mutation cancelled before its frame never fires `onChange`.
    useToolStore.setState({ tool: "blade" });
    expect(raf).toHaveBeenCalledTimes(2);
    unsub();
    expect(caf).toHaveBeenCalledTimes(1);
    for (const [id, cb] of [...rafCallbacks]) {
      rafCallbacks.delete(id);
      cb(32);
    }
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
