import { afterEach, describe, expect, it, vi } from "vitest";

// Running a setter commits through IPC, which a node-env test has no bridge
// for; only the setter is replaced, so the check predicates read the real store.
vi.mock("../settings/appSettingsStore", async (importActual) => ({
  ...(await importActual<typeof import("../settings/appSettingsStore")>()),
  setDisplayMode: vi.fn(() => Promise.resolve({} as never)),
}));

import { buildAppCommands } from "./appCommands";
import { setDisplayMode, useAppSettingsStore } from "../settings/appSettingsStore";
import type { DisplayMode } from "../ipc";
import en from "../i18n/locales/en-US";

const noop = () => {};
const menu = {
  addColorLayer: noop, addTextLayer: noop, addAdjustmentLayer: noop, openMotifPicker: noop,
  openAgentPanel: noop, createCheckpoint: noop,
  moveToNewTrack: noop, toggleMarkersVisible: noop,
  applyDefaultTransition: noop, openVoiceoverDialog: noop,
};
const flags = { busy: false, canUndo: false, canRedo: false, exportLocked: false };

function showMode(mode: DisplayMode): void {
  useAppSettingsStore.setState((s) => ({ settings: { ...s.settings, display_mode: mode } }));
}

afterEach(() => {
  showMode("AbRoll");
  vi.mocked(setDisplayMode).mockClear();
});

// The palette shows a toggle's state by a checkmark, and "Toggle A/B Roll /
// All Tracks" cannot carry one that says which mode is on. The absolute pair
// can: exactly one of them is checked, read live, whichever mode is showing.
describe("track display setters", () => {
  const pair = () => {
    const defs = buildAppCommands({}, menu, flags);
    return {
      ab: defs.find((d) => d.id === "showAbRollTracks")!,
      all: defs.find((d) => d.id === "showAllTracks")!,
    };
  };

  it("checks exactly the mode on screen, read after the commands were built", () => {
    const { ab, all } = pair();
    showMode("AbRoll");
    expect([ab.checked!(), all.checked!()]).toEqual([true, false]);
    showMode("AllTracks");
    expect([ab.checked!(), all.checked!()]).toEqual([false, true]);
  });

  it("is never disabled: the mode on screen stays selectable", () => {
    const { ab, all } = pair();
    expect(ab.enabled).toBeUndefined();
    expect(all.enabled).toBeUndefined();
  });

  it("lands on the mode each one names, whatever is showing", () => {
    const { ab, all } = pair();
    for (const from of ["AbRoll", "AllTracks"] as const) {
      showMode(from);
      void all.run();
      void ab.run();
    }
    expect(vi.mocked(setDisplayMode).mock.calls).toEqual([
      ["AllTracks"], ["AbRoll"], ["AllTracks"], ["AbRoll"],
    ]);
  });

  it("has an English label for each", () => {
    const { ab, all } = pair();
    for (const def of [ab, all]) {
      const label = def.labelKey.split(".").reduce<any>((acc, k) => acc?.[k], en);
      expect(typeof label).toBe("string");
    }
  });
});
