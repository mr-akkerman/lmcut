// @vitest-environment jsdom
//
// Covers the redesigned ExportSettingsDialog on the shared Settings template
// (ADR 0170):
// - Floating `.settings-sidebar` with `SidebarRow` tabs + icons, keyboard
//   navigation (ArrowDown / ArrowUp / Home / End), dimmed excluded stream tabs,
//   and en-US / ru-RU localization.
// - PageHeader + CardGroup / CardGroupRow structure across all four tabs.
// - SegmentedControl single-selects (Container, Range, Codec, ProRes/DNxHR
//   profiles, Bit depth, Rate control, Quality, Encoder engine, Decode engine,
//   Video encoder, Encoder preset, Keyframe interval, Audio codec, Channels,
//   Sample rate) and AppSwitch stream toggles.
// - Experimental 10-bit confirmation dialog and preset NameDialog on CardGroup
//   + pinned `.export-footer`.
// - Removal of superseded legacy CSS selectors (`.settings-nav-item`,
//   `.settings-pane-title`, `.export-row`, `.export-content-checks`).
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const ipc = vi.hoisted(() => ({
  exportSettingsGet: vi.fn(),
  exportSettingsSet: vi.fn(),
  workspaceDir: vi.fn(),
  appSettingsSet: vi.fn(),
}));

const decodeStore = vi.hoisted(() => ({
  available: true,
  reason: null as string | null,
}));

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return { ...actual, ...ipc };
});
vi.mock("@/bridge/ipc", () => ({ invoke: vi.fn(async () => false) }));
vi.mock("@/bridge/dialog", () => ({ open: vi.fn() }));
vi.mock("@/bridge/path", () => ({
  documentDir: vi.fn().mockResolvedValue("/home/u/docs"),
  join: vi.fn((...parts: string[]) => Promise.resolve(parts.join("/"))),
}));
vi.mock("../render/exportCodecProbe", () => ({
  smokeEncode: vi.fn().mockResolvedValue(true),
}));
vi.mock("../state/projectStore", () => ({
  useProjectStore: (select: (s: unknown) => unknown) =>
    select({ summary: null, mediaById: new Map() }),
}));
vi.mock("../settings/decodeComponentStore", () => ({
  useDecodeComponentAvailable: () => decodeStore.available,
  useDecodeComponentReason: () => decodeStore.reason,
}));

import i18n from "../i18n";
import { APP_SETTINGS_DEFAULTS } from "../../shared/app-settings";
import { useAppSettingsStore } from "../settings/appSettingsStore";
import { ExportSettingsDialog } from "./ExportSettingsDialog";

// jsdom has no PointerEvent constructor; MouseEvent carries the client coords
// Base UI's radio click handler reads.
(window as unknown as { PointerEvent: unknown }).PointerEvent = window.MouseEvent;

const COMP = { width: 1920, height: 1080, fps_num: 30, fps_den: 1 };
const DURATION_US = 10_000_000;

const onConfirm = vi.fn();
const onCancel = vi.fn();

async function renderDialog(hasTenBitSource = false) {
  render(
    <ExportSettingsDialog
      comp={COMP}
      durationUs={DURATION_US}
      hasTenBitSource={hasTenBitSource}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />,
  );
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Export" }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
}

beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage("en-US");
  decodeStore.available = true;
  decodeStore.reason = null;
  useAppSettingsStore.setState({ settings: { ...APP_SETTINGS_DEFAULTS }, loaded: true });
  ipc.appSettingsSet.mockImplementation(async (patch) => ({
    ...useAppSettingsStore.getState().settings,
    ...patch,
  }));
  ipc.exportSettingsGet.mockResolvedValue(null);
  ipc.exportSettingsSet.mockResolvedValue(undefined);
  ipc.workspaceDir.mockResolvedValue("/home/u/ws");
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("ExportSettingsDialog shared Settings template", () => {
  it("renders floating sidebar with SidebarRow tabs, icons, keyboard nav, and ru-RU labels", async () => {
    const user = userEvent.setup();
    await renderDialog();

    const dialog = document.querySelector<HTMLElement>(".export-settings-panel")!;
    expect(dialog.className).toContain("settings-panel--nav");
    expect(dialog.className).toContain("settings-panel--prefs");

    const sidebar = dialog.querySelector<HTMLElement>(".settings-sidebar")!;
    const tabs = within(sidebar).getAllByRole("tab");
    expect(tabs.map((el) => el.id)).toEqual([
      "export-tab-general",
      "export-tab-video",
      "export-tab-audio",
      "export-tab-subtitle",
    ]);
    for (const tab of tabs) {
      expect(tab.className).toContain("app-sidebar-row");
      expect(tab.querySelector(".app-sidebar-row-icon svg")).toBeTruthy();
    }

    // Wait for AppDialog's FloatingFocusManager initial focus to settle so it
    // does not reclaim focus after we click the General tab.
    await waitFor(() => {
      expect(dialog.contains(document.activeElement)).toBe(true);
    });

    // Keyboard traversal matches WAI-ARIA vertical tablist.
    const general = screen.getByRole("tab", { name: "General" });
    await user.click(general);
    expect(document.activeElement).toBe(general);

    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("tab", { name: "Video" }).getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "Subtitle" }).getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("tab", { name: "Audio" }).getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{Home}");
    expect(general.getAttribute("aria-selected")).toBe("true");

    await act(async () => {
      await i18n.changeLanguage("ru-RU");
    });
    expect(within(sidebar).getByRole("tab", { name: "Общие" })).toBeTruthy();
    expect(within(sidebar).getByRole("tab", { name: "Видео" })).toBeTruthy();
    expect(within(sidebar).getByRole("tab", { name: "Звук" })).toBeTruthy();
    expect(within(sidebar).getByRole("tab", { name: "Субтитры" })).toBeTruthy();
  });

  it("renders PageHeader and CardGroup sections across tabs and dims excluded stream tabs", async () => {
    const user = userEvent.setup();
    await renderDialog();

    const generalPane = document.querySelector<HTMLElement>("#export-panel-general")!;
    expect(generalPane.querySelector(".settings-page-title")?.textContent).toBe("General");
    expect(generalPane.querySelector(".settings-page-desc")?.textContent?.trim()).not.toBe("");
    expect(generalPane.querySelectorAll(".app-card-group").length).toBe(3);

    // Turning off Include video dims the Video tab and shows the excluded card note.
    const videoSwitch = screen.getByRole("switch", { name: "Include video" });
    expect(videoSwitch.getAttribute("aria-checked")).toBe("true");
    await user.click(videoSwitch);
    expect(videoSwitch.getAttribute("aria-checked")).toBe("false");

    const videoTab = screen.getByRole("tab", { name: "Video" });
    expect(videoTab.className).toContain("is-dim");
    await user.click(videoTab);
    const videoPane = document.querySelector<HTMLElement>("#export-panel-video")!;
    expect(within(videoPane).getByText(/Video isn't included in this export/)).toBeTruthy();
    expect(videoPane.querySelector(".app-card-group")).toBeTruthy();

    // Turning off Include audio too shows the "select at least one" note and disables Export.
    await user.click(screen.getByRole("tab", { name: "General" }));
    const audioSwitch = screen.getByRole("switch", { name: "Include audio" });
    await user.click(audioSwitch);
    expect(screen.getByText("Select at least video or audio to export.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Export" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("drives Container, Range, Codec, ProRes/DNxHR, Bit depth, Encoder, Decode and Audio options via SegmentedControl", async () => {
    const user = userEvent.setup();
    decodeStore.available = false;
    decodeStore.reason = "native component missing";
    await renderDialog(true);

    // General: Container switches to MKV (unlocking OPUS on Audio) and Range switches to Custom.
    const containerGroup = screen.getByRole("radiogroup", { name: "Container / Muxer" });
    await user.click(within(containerGroup).getByRole("radio", { name: "MKV" }));

    const rangeGroup = screen.getByRole("radiogroup", { name: "Range" });
    expect(within(rangeGroup).getByRole("radio", { name: "In/out range" }).getAttribute("aria-disabled")).toBe("true");
    await user.click(within(rangeGroup).getByRole("radio", { name: "Custom" }));
    expect(screen.getByRole("group", { name: "In" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Out" })).toBeTruthy();

    // Audio: OPUS is available under MKV, Channels and Sample rate are SegmentedControls.
    await user.click(screen.getByRole("tab", { name: "Audio" }));
    const audioCodec = screen.getByRole("radiogroup", { name: "Audio codec" });
    await user.click(within(audioCodec).getByRole("radio", { name: "OPUS" }));
    const channels = screen.getByRole("radiogroup", { name: "Channels" });
    await user.click(within(channels).getByRole("radio", { name: "Mono" }));
    const sampleRate = screen.getByRole("radiogroup", { name: "Sample rate" });
    await user.click(within(sampleRate).getByRole("radio", { name: "44.1 kHz" }));

    // Video: Decode engine disables Standard with the reason; Codec switches to ProRes/DNxHR/HEVC 10-bit.
    await user.click(screen.getByRole("tab", { name: "Video" }));
    const decodeGroup = screen.getByRole("radiogroup", { name: "Decode engine" });
    expect(within(decodeGroup).getByRole("radio", { name: "Standard" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText(/native component missing/)).toBeTruthy();

    const codecGroup = screen.getByRole("radiogroup", { name: "Codec" });
    await user.click(within(codecGroup).getByRole("radio", { name: "ProRes 422" }));
    const proresGroup = screen.getByRole("radiogroup", { name: "ProRes profile" });
    await user.click(within(proresGroup).getByRole("radio", { name: "422 HQ" }));

    await user.click(within(codecGroup).getByRole("radio", { name: "DNxHR" }));
    const dnxhrGroup = screen.getByRole("radiogroup", { name: "DNxHR profile" });
    await user.click(within(dnxhrGroup).getByRole("radio", { name: "HQ" }));

    await user.click(within(codecGroup).getByRole("radio", { name: "HEVC" }));
    // Smart-default promotes HEVC to 10-bit when `hasTenBitSource` is true.
    const bitDepthGroup = screen.getByRole("radiogroup", { name: "Bit depth" });
    expect(
      within(bitDepthGroup).getByRole("radio", { name: "10-bit (experimental)" }).getAttribute("aria-checked"),
    ).toBe("true");

    // Clicking Export at 10-bit opens the experimental confirmation dialog on CardGroup + export-footer,
    // nested inside the outer AppDialog so its backdrop stacks above the parent popup.
    await user.click(screen.getByRole("button", { name: "Export" }));
    const confirmDialog = await screen.findByRole("dialog", { name: "10-bit export is experimental" });
    expect(confirmDialog.style.zIndex).toBe("calc(var(--layer-dialog) + 3)");
    const overlays = [...document.querySelectorAll<HTMLElement>('[data-slot="dialog-overlay"]')];
    expect(overlays.map((el) => el.style.zIndex)).toEqual([
      "calc(var(--layer-dialog) + 0)",
      "calc(var(--layer-dialog) + 2)",
    ]);
    expect(confirmDialog.querySelector(".app-card-group")).toBeTruthy();
    expect(confirmDialog.querySelector(".export-footer")).toBeTruthy();
    await user.click(within(confirmDialog).getByRole("button", { name: "Export anyway" }));

    await waitFor(() => expect(onConfirm).toHaveBeenCalledOnce());
    const confirmed = onConfirm.mock.calls[0]![0];
    expect(confirmed.codec).toBe("hevc");
    expect(confirmed.bitDepth).toBe(10);
    expect(confirmed.audio.channels).toBe(1);
    expect(confirmed.audio.sampleRate).toBe(44_100);
  });

  it("renders the preset NameDialog on CardGroup with a pinned footer", async () => {
    const user = userEvent.setup();
    await renderDialog();

    const trigger = screen.getByRole("button", { name: "Preset" });
    trigger.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));
    await user.click(screen.getByRole("menuitem", { name: "Save as preset…" }));

    const nameDialog = await screen.findByRole("dialog", { name: "Preset name" });
    expect(nameDialog.querySelector(".app-card-group")).toBeTruthy();
    expect(nameDialog.querySelector(".export-footer")).toBeTruthy();
    expect(within(nameDialog).getByRole("textbox", { name: "Preset name" })).toBeTruthy();
    await user.click(within(nameDialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Preset name" })).toBeNull());
  });

  it("removes superseded legacy export and nav-item CSS selectors", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const exportCss = readFileSync(resolve(here, "../styles/export.css"), "utf8");
    const settingsCss = readFileSync(resolve(here, "../styles/settings.css"), "utf8");

    expect(exportCss).not.toContain(".export-row");
    expect(exportCss).not.toContain(".export-content-checks");
    expect(exportCss).not.toContain(".export-check");
    expect(settingsCss).not.toContain(".settings-nav-item");
    expect(settingsCss).not.toContain(".settings-pane-title");
  });
});
