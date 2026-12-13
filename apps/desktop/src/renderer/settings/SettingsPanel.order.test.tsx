// @vitest-environment jsdom
// The Settings sidebar groups pages into App, Project (when a project is open)
// and Capabilities, with Agent leading Capabilities.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/bridge/ipc", () => ({ invoke: vi.fn(() => new Promise(() => {})) }));
vi.mock("@/bridge/events", () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn() }));
vi.mock("./KeybindingPanel", () => ({ KeybindingPanel: () => null }));
vi.mock("./LanguageControl", () => ({ LanguageControl: () => null }));
vi.mock("./LayoutThemeControl", () => ({ LayoutThemeControl: () => null }));
vi.mock("./AgentSection", () => ({ AgentSection: () => <div data-testid="agent-section" /> }));
vi.mock("./PreviewSection", () => ({ PreviewSection: () => null }));
vi.mock("./PerformanceSection", () => ({ PerformanceSection: () => null }));
vi.mock("./ModelSection", () => ({ ModelSection: () => null }));
vi.mock("./VlmSection", () => ({ VlmSection: () => null }));

import i18n from "../i18n";
import { SettingsPanel } from "./SettingsPanel";

function renderPanel(project: boolean) {
  render(
    <SettingsPanel
      onClose={() => {}}
      keybindings={{}}
      onKeybindingsChanged={() => {}}
      {...(project ? { composition: null, onCompositionChanged: () => {} } : {})}
    />,
  );
  return screen.getAllByRole("tab").map((tab) => tab.id);
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
});
afterEach(() => cleanup());

describe("Settings sidebar", () => {
  it("lists pages in group order with Agent first in Capabilities, with or without a project open", () => {
    expect(renderPanel(false)).toEqual([
      "settings-tab-general",
      "settings-tab-keyboard",
      "settings-tab-performance",
      "settings-tab-agent",
      "settings-tab-speech",
      "settings-tab-vlm",
    ]);
    cleanup();
    expect(renderPanel(true)).toEqual([
      "settings-tab-general",
      "settings-tab-keyboard",
      "settings-tab-performance",
      "settings-tab-project",
      "settings-tab-agent",
      "settings-tab-speech",
      "settings-tab-vlm",
    ]);
  });

  it("walks across groups with ArrowDown from General to Agent and shows its pane", () => {
    renderPanel(false);
    const general = screen.getByRole("tab", { name: "General" });
    fireEvent.keyDown(general, { key: "ArrowDown" });
    const keyboard = screen.getByRole("tab", { name: "Keyboard" });
    expect(keyboard.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(keyboard);

    fireEvent.keyDown(keyboard, { key: "ArrowDown" });
    const performance = screen.getByRole("tab", { name: "Performance" });
    expect(performance.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(performance);

    fireEvent.keyDown(performance, { key: "ArrowDown" });
    const agent = screen.getByRole("tab", { name: "Agent" });
    expect(agent.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(agent);
    expect(screen.getByTestId("agent-section").closest("[role=tabpanel]")?.hasAttribute("hidden")).toBe(false);
  });
});
