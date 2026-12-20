// @vitest-environment jsdom
// The Settings window's root (ADR 0178): it asks the editor for its state on
// mount, shows the Project section only while the editor says a project is
// open, moves to a section the editor asks for, announces saved keybindings,
// and closes on Esc unless a dialog inside it is open.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import type { ComponentProps } from "react";

const bus = vi.hoisted(() => ({
  handlers: new Map<string, (e: { payload: unknown }) => void>(),
  emit: vi.fn(async (_event: string, _payload?: unknown) => {}),
}));
vi.mock("../bridge/events", () => ({
  listen: vi.fn(async (event: string, handler: (e: { payload: unknown }) => void) => {
    bus.handlers.set(event, handler);
    return () => bus.handlers.delete(event);
  }),
  emit: bus.emit,
}));
vi.mock("../ipc", () => ({ keybindingsGet: vi.fn(async () => ({ undo: ["Mod+Z"] })) }));
vi.mock("./decodeComponentStore", () => ({ wireDecodeComponent: vi.fn(async () => {}) }));
const panel = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
vi.mock("./SettingsPanel", async (importActual) => ({
  ...(await importActual<typeof import("./SettingsPanel")>()),
  SettingsPanel: (props: Record<string, unknown>) => {
    panel.props = props;
    return <main aria-label="Settings" />;
  },
}));

import { SETTINGS_WINDOW_EVENTS, type SettingsContext } from "../../shared/settingsWindow";
import type { SettingsPanel } from "./SettingsPanel";
import { isCloseWindowChord, SettingsWindow } from "./SettingsWindow";
import { useProxyPrefStore } from "../state/proxyPreferenceStore";

type PanelProps = ComponentProps<typeof SettingsPanel>;
const props = () => panel.props as unknown as PanelProps;
const send = (event: string, payload: unknown) => act(() => { bus.handlers.get(event)?.({ payload }); });
// Lets the mocked subscriptions settle and the context request go out.
const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
const COMP = { id: "c", durationUs: 1, durationPinned: false, layersMaxEndUs: 1, fpsNum: 30, fpsDen: 1, width: 1920, height: 1080, fpsLocked: false };

beforeEach(() => {
  bus.handlers.clear();
  bus.emit.mockClear();
  panel.props = null;
});
afterEach(cleanup);

describe("SettingsWindow", () => {
  it("asks the editor for its state after subscribing, and shows Project only while a project is open", async () => {
    render(<SettingsWindow initialCategory="project" />);
    await flush();
    expect(bus.emit).toHaveBeenCalledWith(SETTINGS_WINDOW_EVENTS.contextRequest, { ready: true });
    // The panel waits for the editor's first word, so a Project section asked
    // for can open.
    expect(panel.props).toBeNull();
    const open: SettingsContext = { projectOpen: true, composition: COMP, screening: true, decodeDevices: [{ kind: "hardware", backend: "vt", device: null }],
      preferProxies: true, cacheUsage: { total: 5, limit: 9 } };
    send(SETTINGS_WINDOW_EVENTS.context, open);
    expect(props().initialCategory).toBe("project");
    expect(props().composition).toEqual(COMP);
    expect(useProxyPrefStore.getState().preferProxies).toBe(true);
    expect(props().readCacheUsage?.()).toEqual({ total: 5, limit: 9 });
    expect(props().onCompositionChanged).toBeTypeOf("function");
    expect(props().screening).toBe(true);
    expect(props().readDecodeDevices?.()).toEqual(open.decodeDevices);
    send(SETTINGS_WINDOW_EVENTS.context, { ...open, projectOpen: false, composition: null });
    expect(props().onCompositionChanged).toBeUndefined();
    // A payload of another shape is not taken.
    send(SETTINGS_WINDOW_EVENTS.context, { projectOpen: "yes" });
    expect(props().onCompositionChanged).toBeUndefined();
  });

  it("opens on its own when the editor does not answer", async () => {
    vi.useFakeTimers();
    try {
      render(<SettingsWindow initialCategory="general" />);
      expect(panel.props).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(props().onCompositionChanged).toBeUndefined();
    } finally { vi.useRealTimers(); }
  });

  it("moves to a section the editor asks for, and ignores an unknown one", async () => {
    render(<SettingsWindow initialCategory="general" />);
    await flush();
    send(SETTINGS_WINDOW_EVENTS.context, { projectOpen: false, composition: null, screening: false, decodeDevices: [] });
    const before = props().categoryRequest;
    send(SETTINGS_WINDOW_EVENTS.show, { category: "agent" });
    expect(props().initialCategory).toBe("agent");
    expect(props().categoryRequest).toBe((before ?? 0) + 1);
    send(SETTINGS_WINDOW_EVENTS.show, { category: "nope" });
    expect(props().initialCategory).toBe("agent");
    expect(props().categoryRequest).toBe((before ?? 0) + 1);
  });

  it("announces the keybindings it saved", async () => {
    render(<SettingsWindow initialCategory="keyboard" />);
    await flush();
    send(SETTINGS_WINDOW_EVENTS.context, { projectOpen: false, composition: null, screening: false, decodeDevices: [] });
    expect(props().keybindings).toEqual({ undo: ["Mod+Z"] });
    act(() => props().onKeybindingsChanged({ undo: ["Mod+U"] }));
    expect(bus.emit).toHaveBeenCalledWith(SETTINGS_WINDOW_EVENTS.keybindingsChanged, { undo: ["Mod+U"] });
    expect(props().keybindings).toEqual({ undo: ["Mod+U"] });
  });

  it("closes on Esc, but not while a dialog inside it is open", async () => {
    const close = vi.spyOn(window, "close").mockImplementation(() => {});
    try {
      render(<SettingsWindow initialCategory="general" />);
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      document.body.appendChild(dialog);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      expect(close).not.toHaveBeenCalled();
      dialog.remove();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      close.mockRestore();
    }
  });

  it("closes on ⌘W even with a dialog open, so the chord never reaches the editor's menu", async () => {
    const close = vi.spyOn(window, "close").mockImplementation(() => {});
    try {
      render(<SettingsWindow initialCategory="general" />);
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      document.body.appendChild(dialog);
      const mac = /Mac/i.test(navigator.platform);
      const chord = new KeyboardEvent("keydown", { key: "w", code: "KeyW", metaKey: mac, ctrlKey: !mac, cancelable: true });
      window.dispatchEvent(chord);
      expect(chord.defaultPrevented).toBe(true);
      expect(close).toHaveBeenCalledTimes(1);
      dialog.remove();
    } finally {
      close.mockRestore();
    }
  });

  it("takes the close chord by the key's place, on the platform's modifier only", () => {
    const base = { code: "KeyW", key: "ц", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
    expect(isCloseWindowChord({ ...base, metaKey: true }, true)).toBe(true);
    expect(isCloseWindowChord({ ...base, ctrlKey: true }, true)).toBe(false);
    expect(isCloseWindowChord({ ...base, ctrlKey: true }, false)).toBe(true);
    expect(isCloseWindowChord({ ...base, metaKey: true, shiftKey: true }, true)).toBe(false);
    expect(isCloseWindowChord({ ...base, code: "KeyQ", key: "q", metaKey: true }, true)).toBe(false);
  });
});
