// @vitest-environment jsdom
// The first-run tour and the guide (ADR 0179): the tour opens once, over the
// startup screen, after the previous session's report; a launch straight into
// the editor records it as seen; finishing or skipping records it; the guide
// moves between scenarios and shows a step's shortcut as the binding.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const settings = vi.hoisted(() => ({ set: vi.fn(async (_patch: unknown) => ({})) }));
vi.mock("../settings/appSettingsStore", async (importActual) => ({
  ...(await importActual<typeof import("../settings/appSettingsStore")>()),
  setAppSettings: settings.set,
}));
vi.mock("../settings/settingsWindowHost", () => ({ openSettingsWindow: vi.fn(async () => {}), useKeybindingsFromSettingsWindow: vi.fn() }));
const keys = vi.hoisted(() => ({ map: {} as Record<string, string[]> }));
vi.mock("../ipc", () => ({ keybindingsGet: vi.fn(async () => keys.map) }));

import { usePreviousSessionReportState } from "../app/DiagnosticReport";
import i18n from "../i18n";
import { useAppSettingsStore } from "../settings/appSettingsStore";
import { GUIDE_SCENARIOS, ONBOARDING_VERSION, TOUR_STEPS } from "./guideContent";
import { HelpOverlays } from "./HelpOverlays";
import { openGuide, openTour, useHelpStore } from "./helpStore";

const seenAs = (v: number | undefined) => act(() => {
  useAppSettingsStore.setState((s) => {
    const { onboarding_version: _, ...rest } = s.settings;
    return { loaded: true, settings: v === undefined ? rest : { ...rest, onboarding_version: v } };
  });
});

beforeEach(() => {
  useHelpStore.setState({ tourOpen: false, guide: null });
  settings.set.mockClear();
  keys.map = {};
  usePreviousSessionReportState.setState({ state: "done" });
});
afterEach(cleanup);

describe("first-run tour", () => {
  it("opens once over the startup screen when unseen, and Skip records it", () => {
    seenAs(undefined);
    render(<HelpOverlays ready stage="startup" />);
    expect(screen.getByTestId("onboarding-tour").dataset.step).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: i18n.t("onboarding.skip") }));
    expect(settings.set).toHaveBeenCalledWith({ onboarding_version: ONBOARDING_VERSION });
    expect(screen.queryByTestId("onboarding-tour")).toBeNull();
  });

  it("walks every step forward and back, and Start on the last records it", () => {
    seenAs(undefined);
    render(<HelpOverlays ready stage="startup" />);
    const tour = () => screen.getByTestId("onboarding-tour");
    for (let n = 1; n < TOUR_STEPS; n++) fireEvent.click(screen.getByRole("button", { name: i18n.t("onboarding.next") }));
    expect(tour().dataset.step).toBe(String(TOUR_STEPS));
    fireEvent.click(screen.getByRole("button", { name: i18n.t("onboarding.back") }));
    expect(tour().dataset.step).toBe(String(TOUR_STEPS - 1));
    fireEvent.click(screen.getByRole("button", { name: i18n.t("onboarding.next") }));
    expect(settings.set).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: i18n.t("onboarding.done") }));
    expect(settings.set).toHaveBeenCalledWith({ onboarding_version: ONBOARDING_VERSION });
  });

  it("stays closed once seen", () => {
    seenAs(ONBOARDING_VERSION);
    render(<HelpOverlays ready stage="startup" />);
    expect(useHelpStore.getState().tourOpen).toBe(false);
  });

  it("waits for the splash and for the previous session's report", () => {
    seenAs(undefined);
    usePreviousSessionReportState.setState({ state: "open" });
    const { rerender } = render(<HelpOverlays ready={false} stage="startup" />);
    expect(useHelpStore.getState().tourOpen).toBe(false);
    rerender(<HelpOverlays ready stage="startup" />);
    expect(useHelpStore.getState().tourOpen).toBe(false);
    act(() => usePreviousSessionReportState.setState({ state: "done" }));
    expect(useHelpStore.getState().tourOpen).toBe(true);
  });

  it("leaving the tour for the guide records it, and a newer recorded tour is never lowered", () => {
    seenAs(undefined);
    render(<HelpOverlays ready stage="startup" />);
    expect(useHelpStore.getState().tourOpen).toBe(true);
    act(() => openGuide());
    expect(settings.set).toHaveBeenCalledWith({ onboarding_version: ONBOARDING_VERSION });
    expect(useHelpStore.getState().guide).toBe("start");
    settings.set.mockClear();
    seenAs(ONBOARDING_VERSION + 5);
    act(() => openTour());
    fireEvent.click(screen.getByRole("button", { name: i18n.t("onboarding.skip") }));
    expect(settings.set).not.toHaveBeenCalled();
  });

  it("a launch straight into the editor records the tour without showing it", () => {
    seenAs(undefined);
    render(<HelpOverlays ready stage="editor" />);
    expect(useHelpStore.getState().tourOpen).toBe(false);
    expect(settings.set).toHaveBeenCalledWith({ onboarding_version: ONBOARDING_VERSION });
  });
});

describe("guide", () => {
  it("lists every scenario, switches between them, and shows a step's binding", () => {
    seenAs(ONBOARDING_VERSION);
    render(<HelpOverlays ready stage="editor" />);
    act(() => openGuide());
    for (const s of GUIDE_SCENARIOS) expect(screen.getByTestId(`guide-tab-${s.id}`)).toBeTruthy();
    fireEvent.click(screen.getByTestId("guide-tab-export"));
    expect(screen.getByTestId("guide-tab-export").getAttribute("aria-selected")).toBe("true");
    const panel = screen.getByRole("tabpanel");
    expect(panel.textContent).toContain(i18n.t("guide.export.open"));
    // The export action's default chord, spelled for this platform.
    expect(panel.querySelector("kbd")?.textContent).toMatch(/E$/);
  });

  it("shows the user's own binding, and no chip for an unbound action", async () => {
    keys.map = { export: ["Mod+Shift+X"], togglePlay: [] };
    seenAs(ONBOARDING_VERSION);
    render(<HelpOverlays ready stage="editor" />);
    act(() => openGuide("export"));
    await act(async () => { await Promise.resolve(); });
    const kbd = () => screen.getByRole("tabpanel").querySelector("kbd")?.textContent ?? "";
    expect(kbd()).toMatch(/X$/);
    fireEvent.click(screen.getByTestId("guide-tab-edit"));
    const play = [...screen.getByRole("tabpanel").querySelectorAll("li")].find((li) => li.textContent?.startsWith(i18n.t("guide.edit.play")));
    expect(play?.querySelector("kbd")).toBeNull();
  });

  it("moves between scenarios with the arrow keys, Home and End", () => {
    seenAs(ONBOARDING_VERSION);
    render(<HelpOverlays ready stage="editor" />);
    act(() => openGuide());
    const list = screen.getByRole("tablist");
    fireEvent.keyDown(list, { key: "ArrowDown" });
    expect(useHelpStore.getState().guide).toBe(GUIDE_SCENARIOS[1]!.id);
    expect(document.activeElement?.getAttribute("data-testid")).toBe(`guide-tab-${GUIDE_SCENARIOS[1]!.id}`);
    fireEvent.keyDown(list, { key: "End" });
    expect(useHelpStore.getState().guide).toBe(GUIDE_SCENARIOS.at(-1)!.id);
    fireEvent.keyDown(list, { key: "ArrowDown" });
    expect(useHelpStore.getState().guide).toBe(GUIDE_SCENARIOS.at(-1)!.id);
    fireEvent.keyDown(list, { key: "Home" });
    expect(useHelpStore.getState().guide).toBe(GUIDE_SCENARIOS[0]!.id);
  });

  it("reads whole when a quoted action is unbound", async () => {
    keys.map = { goToScreening: [] };
    seenAs(ONBOARDING_VERSION);
    render(<HelpOverlays ready stage="startup" />);
    act(() => openTour());
    await act(async () => { await Promise.resolve(); });
    for (let n = 1; n < 3; n++) fireEvent.click(screen.getByRole("button", { name: i18n.t("onboarding.next") }));
    const body = screen.getByTestId("onboarding-tour").textContent ?? "";
    expect(body).not.toMatch(/\(\s*\)/);
    expect(body).toMatch(/Editing \(/);
  });

  it("has a string for every scenario's title and step in both languages", async () => {
    for (const lng of ["en-US", "ru-RU"]) {
      await i18n.changeLanguage(lng);
      for (const s of GUIDE_SCENARIOS) {
        expect(i18n.exists(`guide.${s.id}.title`)).toBe(true);
        for (const step of s.steps) expect(i18n.exists(`guide.${s.id}.${step.key}`), `${lng} guide.${s.id}.${step.key}`).toBe(true);
      }
      for (let n = 1; n <= TOUR_STEPS; n++) expect(i18n.exists(`onboarding.step_${n}_body`)).toBe(true);
      // Shortcuts come from the bindings, never from the text.
      const texts = [
        ...GUIDE_SCENARIOS.flatMap((s) => s.steps.map((step) => i18n.t(`guide.${s.id}.${step.key}`))),
        ...Array.from({ length: TOUR_STEPS }, (_, i) => i18n.t(`onboarding.step_${i + 1}_body`, { directing: "", editing: "", brief: "", search: "", guide: "" })),
      ];
      for (const text of texts) expect(text, text).not.toMatch(/⌘|⌥|⇧|\b(Ctrl|Cmd|Alt|Shift|Mod)\+|\bF\d{1,2}\b/);
    }
    await i18n.changeLanguage("en-US");
  });
});
