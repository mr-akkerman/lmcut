// @vitest-environment jsdom
// Opening the Settings window (ADR 0178): a new one on the asked section, an
// open one raised and told the section; and the keybindings it announces are
// taken only in their own shape.
import { afterEach, describe, expect, it, vi } from "vitest";

const bus = vi.hoisted(() => ({ emit: vi.fn(async (_event: string, _payload?: unknown) => {}) }));
vi.mock("../bridge/events", () => ({ listen: vi.fn(async () => () => {}), emit: bus.emit }));

import { SETTINGS_WINDOW_EVENTS, SETTINGS_WINDOW_LABEL } from "../../shared/settingsWindow";
import { isKeybindingsMap, openSettingsWindow } from "./settingsWindowHost";

function stubWin(exists: boolean) {
  const win = { exists: vi.fn(async () => exists), create: vi.fn(async () => {}), act: vi.fn(async () => {}) };
  (window as unknown as { api: unknown }).api = { win };
  return win;
}
afterEach(() => { bus.emit.mockClear(); });

describe("openSettingsWindow", () => {
  it("creates the window on the section, then shows and focuses it", async () => {
    const win = stubWin(false);
    await openSettingsWindow("speech");
    expect(win.create).toHaveBeenCalledWith(SETTINGS_WINDOW_LABEL, expect.objectContaining({ url: "/?settings=speech" }));
    expect(bus.emit).not.toHaveBeenCalled();
    expect(win.act.mock.calls).toEqual([[SETTINGS_WINDOW_LABEL, "show"], [SETTINGS_WINDOW_LABEL, "focus"]]);
  });

  it("tells an open window the section instead of making another", async () => {
    const win = stubWin(true);
    await openSettingsWindow("agent");
    expect(win.create).not.toHaveBeenCalled();
    expect(bus.emit).toHaveBeenCalledWith(SETTINGS_WINDOW_EVENTS.show, { category: "agent" });
    expect(win.act.mock.calls).toEqual([[SETTINGS_WINDOW_LABEL, "show"], [SETTINGS_WINDOW_LABEL, "focus"]]);
  });
});

describe("isKeybindingsMap", () => {
  it("takes a map of string lists and nothing else", () => {
    expect(isKeybindingsMap({ undo: ["Mod+Z"], redo: [] })).toBe(true);
    expect(isKeybindingsMap({})).toBe(true);
    for (const bad of [null, [], "x", { undo: "Mod+Z" }, { undo: [1] }]) expect(isKeybindingsMap(bad), JSON.stringify(bad)).toBe(false);
  });
});
