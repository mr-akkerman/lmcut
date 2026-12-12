// @vitest-environment jsdom
// Settings opened in Screening (ADR 0169 § Keyboard): the root's canvas and
// duration are the project, and nothing there is undoable, so the Project
// page shows them read-only with a pointer to Editing. In Editing the same
// controls are live.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const ipc = vi.hoisted(() => ({
  setCompositionOf: vi.fn(() => Promise.resolve()),
  fitCompositionToLayersOf: vi.fn(() => Promise.resolve()),
}));

vi.mock("@/bridge/ipc", () => ({ invoke: vi.fn(() => new Promise(() => {})) }));
vi.mock("@/bridge/events", () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn() }));
vi.mock("../ipc/compositionScoped", async (importActual) => ({
  ...(await importActual<typeof import("../ipc/compositionScoped")>()),
  ...ipc,
}));
vi.mock("./KeybindingPanel", () => ({ KeybindingPanel: () => null }));
vi.mock("./LanguageControl", () => ({ LanguageControl: () => null }));
vi.mock("./LayoutThemeControl", () => ({ LayoutThemeControl: () => null }));
vi.mock("./AgentSection", () => ({ AgentSection: () => null }));
vi.mock("./PreviewSection", () => ({ PreviewSection: () => null }));
vi.mock("./PerformanceSection", () => ({ PerformanceSection: () => null }));
vi.mock("./ModelSection", () => ({ ModelSection: () => null }));
vi.mock("./VlmSection", () => ({ VlmSection: () => null }));

import i18n from "../i18n";
import { resetShellForTests, useShell } from "../shell/shellStore";
import type { ShellMode } from "../../shared/shell";
import { SettingsPanel, type CompositionState } from "./SettingsPanel";

const COMP: CompositionState = {
  id: "comp-1",
  durationUs: 4_000_000,
  durationPinned: true,
  layersMaxEndUs: 2_000_000,
  fpsNum: 30,
  fpsDen: 1,
  width: 1920,
  height: 1080,
  fpsLocked: false,
};

// Set the mode in the store only: `setShellMode` would persist through IPC.
function showMode(mode: ShellMode): void {
  useShell.setState((s) => ({ doc: { ...s.doc, mode }, loaded: true }));
}

function renderProjectPage(): void {
  render(
    <SettingsPanel
      onClose={() => {}}
      initialCategory="project"
      keybindings={{}}
      onKeybindingsChanged={() => {}}
      composition={COMP}
      onCompositionChanged={() => {}}
    />,
  );
}

function isDisabled(el: Element): boolean {
  // The timecode field is a group of segment inputs.
  if (el.getAttribute("role") === "group") {
    const inputs = [...el.querySelectorAll("input")];
    return inputs.length > 0 && inputs.every((i) => i.disabled);
  }
  return (
    el.hasAttribute("disabled") ||
    el.getAttribute("aria-disabled") === "true" ||
    el.hasAttribute("data-disabled")
  );
}

function controls(): Element[] {
  return [
    screen.getByRole("switch", { name: /Lock canvas settings/ }),
    screen.getByRole("combobox", { name: "Resolution" }),
    screen.getByRole("combobox", { name: "Frame rate" }),
    screen.getByRole("switch", { name: /Extend duration/ }),
    screen.getByRole("group", { name: "Duration" }),
  ];
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  ipc.setCompositionOf.mockClear();
  ipc.fitCompositionToLayersOf.mockClear();
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  resetShellForTests();
});

describe("Settings ▸ Project in Screening", () => {
  it("shows canvas and duration read-only, says where they change, and sends no patch", () => {
    showMode("screening");
    renderProjectPage();
    expect(screen.getByTestId("composition-read-only-hint").textContent).toBe(
      i18n.t("settings.composition_read_only_in_screening"),
    );
    // The values stay on show.
    expect(screen.getByRole("combobox", { name: "Resolution" }).textContent).toContain("1920 × 1080");
    for (const el of controls()) expect(isDisabled(el), el.outerHTML.slice(0, 80)).toBe(true);

    fireEvent.click(screen.getByRole("switch", { name: /Lock canvas settings/ }));
    fireEvent.click(screen.getByRole("switch", { name: /Extend duration/ }));
    expect(ipc.setCompositionOf).not.toHaveBeenCalled();
    expect(ipc.fitCompositionToLayersOf).not.toHaveBeenCalled();
  });

  it("keeps them live in Editing", () => {
    showMode("editing");
    renderProjectPage();
    expect(screen.queryByTestId("composition-read-only-hint")).toBeNull();
    expect(isDisabled(screen.getByRole("switch", { name: /Lock canvas settings/ }))).toBe(false);
    expect(isDisabled(screen.getByRole("switch", { name: /Extend duration/ }))).toBe(false);
    expect(isDisabled(screen.getByRole("group", { name: "Duration" }))).toBe(false);
  });

  it("has the hint in Russian too", () => {
    expect(i18n.getFixedT("ru-RU")("settings.composition_read_only_in_screening")).toMatch(/Монтаж/);
  });
});
