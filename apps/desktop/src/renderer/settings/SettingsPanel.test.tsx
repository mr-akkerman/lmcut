// @vitest-environment jsdom
//
// Covers SettingsPanel on shared components (ADR 0170):
// - Three sidebar groups built with `SidebarRow` (`role="tab"`), conditional
//   Project group when a workspace is open, and localization in en-US / ru-RU.
// - Keyboard navigation across groups (ArrowDown / ArrowUp / Home / End).
// - Preserved cross-page search (`settingsSearch.ts`): match counters on
//   SidebarRows, dimmed unmatched rows, auto-jump to the first hit page,
//   hiding non-matching CardGroup sections, empty state, and Escape clearing
//   the query before closing the dialog.
// - CardGroup sections and SegmentedControl single-selects on General,
//   Performance and Video understanding.
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { APP_SETTINGS_DEFAULTS, type AppSettings, type AppSettingsPatch } from "../../shared/app-settings";
import { MODEL_DEFINITIONS, type ModelsView } from "../../shared/inference-models";
import { patchResourcePolicy, readResourcePolicy, resolveResourcePolicy } from "../../shared/resource-policy";

const mocks = vi.hoisted(() => ({
  appSettingsSet: vi.fn(),
  recentsGetReopenOnLaunch: vi.fn(),
  recentsSetReopenOnLaunch: vi.fn(),
  dataRootCurrent: vi.fn(),
  dataRootPendingCleanup: vi.fn(),
  getMcpInfo: vi.fn(),
  modelsList: vi.fn(),
  settingsGetVlmBackends: vi.fn(),
  settingsSetVlmDescribe: vi.fn(),
  invoke: vi.fn(),
  perfInfo: vi.fn(),
  resourcesStatus: vi.fn(),
}));

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return {
    ...actual,
    appSettingsSet: mocks.appSettingsSet,
    recentsGetReopenOnLaunch: mocks.recentsGetReopenOnLaunch,
    recentsSetReopenOnLaunch: mocks.recentsSetReopenOnLaunch,
    dataRootCurrent: mocks.dataRootCurrent,
    dataRootPendingCleanup: mocks.dataRootPendingCleanup,
    getMcpInfo: mocks.getMcpInfo,
    modelsList: mocks.modelsList,
    settingsGetVlmBackends: mocks.settingsGetVlmBackends,
    settingsSetVlmDescribe: mocks.settingsSetVlmDescribe,
  };
});

vi.mock("@/bridge/events", () => ({
  listen: vi.fn(async () => () => {}),
  emit: vi.fn(),
}));

vi.mock("@/bridge/ipc", () => ({
  invoke: mocks.invoke,
}));

vi.mock("@/bridge/shell", () => ({
  reveal: vi.fn(async () => {}),
}));

vi.mock("../components/fontFamilies", () => ({
  getSystemFontFamilies: vi.fn(async () => ["Inter", "Roboto"]),
}));

vi.mock("../search/searchIndexStore", () => ({
  onDescribeViewChanged: vi.fn(),
}));

import i18n from "../i18n";
import { useAppSettingsStore } from "./appSettingsStore";
import { SettingsPanel, type CompositionState } from "./SettingsPanel";

// jsdom has no PointerEvent constructor; MouseEvent carries the client coords
// Base UI's radio click handler reads.
(window as unknown as { PointerEvent: unknown }).PointerEvent = window.MouseEvent;

const COMP: CompositionState = {
  id: "comp-root",
  durationUs: 5_000_000,
  durationPinned: false,
  layersMaxEndUs: 5_000_000,
  fpsNum: 30,
  fpsDen: 1,
  width: 1920,
  height: 1080,
  fpsLocked: false,
};

function makeModelsView(): ModelsView {
  return {
    active: { speech: null, vlm: null },
    operations: [],
    models: MODEL_DEFINITIONS.map((m) => ({
      ...m,
      active: false,
      installed: false,
      supported: true,
      missingBytes: 0,
      hasKey: false,
      customized: false,
    })),
  };
}

let liveSettings: AppSettings;

beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage("en-US");
  liveSettings = { ...APP_SETTINGS_DEFAULTS };
  useAppSettingsStore.getState().hydrate(liveSettings);

  mocks.appSettingsSet.mockImplementation(async (patch: AppSettingsPatch) => {
    const nextResourcePolicy =
      patch.resource_policy !== undefined
        ? patchResourcePolicy(readResourcePolicy(liveSettings.resource_policy), patch.resource_policy)
        : readResourcePolicy(liveSettings.resource_policy);
    liveSettings = {
      ...liveSettings,
      ...(patch.timeline_wheel_axis !== undefined
        ? { timeline_wheel_axis: patch.timeline_wheel_axis }
        : {}),
      ...(patch.decode_engine !== undefined ? { decode_engine: patch.decode_engine } : {}),
      ...(patch.playback_resolution !== undefined
        ? { playback_resolution: patch.playback_resolution }
        : {}),
      resource_policy: nextResourcePolicy,
      resource_allocation: resolveResourcePolicy(nextResourcePolicy, 16384, 8),
    };
    return liveSettings;
  });
  mocks.recentsGetReopenOnLaunch.mockResolvedValue(false);
  mocks.recentsSetReopenOnLaunch.mockResolvedValue(undefined);
  mocks.dataRootCurrent.mockResolvedValue({ path: "/home/u/.config/LMCut/data", isFallback: false });
  mocks.dataRootPendingCleanup.mockResolvedValue(null);
  mocks.getMcpInfo.mockResolvedValue({
    url: "http://127.0.0.1:4711/mcp",
    bearer_token: "test-token",
    exe_path: "/home/u/LMCut",
    appimage: null,
    user_data: "/home/u/.config/lmcut",
    shim_path: "/home/u/.config/lmcut/cli/lmcut-mcp.cjs",
    skills: { state: "current", dir: "/home/u/.config/lmcut/skills" },
  });
  mocks.modelsList.mockResolvedValue(makeModelsView());
  mocks.settingsGetVlmBackends.mockResolvedValue({ describe_fps: 1, describe_focus: "general" });
  mocks.settingsSetVlmDescribe.mockResolvedValue(undefined);
  mocks.invoke.mockResolvedValue({ available: true, url: "http://127.0.0.1:4711/mcp", connections: [] });
  mocks.perfInfo.mockResolvedValue({
    total_memory_mib: 16384,
    gpu_buffers: { used_bytes: 0, limit_bytes: 256 * 1024 * 1024, preview_bytes: 0, motif_bytes: 0 },
  });
  mocks.resourcesStatus.mockResolvedValue({
    pressure: "normal",
    memory_mib: 512,
    memory_scope: "process-tree",
    reserved_mib: 0,
    waiting: 0,
  });

  Object.defineProperty(window, "api", {
    configurable: true,
    value: {
      performanceResources: { info: mocks.perfInfo },
      resources: { status: mocks.resourcesStatus },
    },
  });
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function renderPanel(props: Partial<ComponentProps<typeof SettingsPanel>> = {}) {
  return render(
    <SettingsPanel
      onClose={vi.fn()}
      keybindings={{}}
      onKeybindingsChanged={vi.fn()}
      composition={COMP}
      onCompositionChanged={vi.fn()}
      {...props}
    />,
  );
}

describe("SettingsPanel sidebar groups and navigation", () => {
  it("renders pages in three groups using SidebarRow tabs in en-US and ru-RU", async () => {
    renderPanel();

    const sidebar = document.querySelector<HTMLElement>(".settings-sidebar")!;
    const groupIds = (group: string) =>
      [...sidebar.querySelectorAll<HTMLElement>(`[data-settings-group="${group}"] [role="tab"]`)].map(
        (el) => el.id,
      );

    expect(groupIds("app")).toEqual([
      "settings-tab-general",
      "settings-tab-keyboard",
      "settings-tab-performance",
    ]);
    expect(groupIds("project")).toEqual(["settings-tab-project"]);
    expect(groupIds("capabilities")).toEqual([
      "settings-tab-agent",
      "settings-tab-speech",
      "settings-tab-vlm",
    ]);

    expect(within(sidebar).getByText("Project")).toBeTruthy();
    expect(within(sidebar).getByText("What LMCut can do")).toBeTruthy();
    expect(within(sidebar).getByRole("tab", { name: "Canvas & duration" })).toBeTruthy();
    expect(within(sidebar).getByRole("tab", { name: "Performance" })).toBeTruthy();

    // Every tab rides the shared SidebarRow primitive.
    for (const tab of within(sidebar).getAllByRole("tab")) {
      expect(tab.className).toContain("app-sidebar-row");
    }

    await act(async () => {
      await i18n.changeLanguage("ru-RU");
    });
    expect(within(sidebar).getByText("Проект")).toBeTruthy();
    expect(within(sidebar).getByText("Что умеет LMCut")).toBeTruthy();
    expect(within(sidebar).getByRole("tab", { name: "Холст и длительность" })).toBeTruthy();
    expect(within(sidebar).getByRole("tab", { name: "Агент" })).toBeTruthy();
  });

  it("omits the Project group when no project is open and falls back from initialCategory=project", () => {
    render(
      <SettingsPanel
        onClose={vi.fn()}
        keybindings={{}}
        onKeybindingsChanged={vi.fn()}
        initialCategory="project"
      />,
    );

    const sidebar = document.querySelector<HTMLElement>(".settings-sidebar")!;
    expect(sidebar.querySelector('[data-settings-group="project"]')).toBeNull();
    expect(within(sidebar).queryByText("Project")).toBeNull();
    expect(
      within(sidebar).getByRole("tab", { name: "General" }).getAttribute("aria-selected"),
    ).toBe("true");
  });

  it("traverses all visible tabs across groups with ArrowDown, ArrowUp, Home and End", async () => {
    const user = userEvent.setup();
    renderPanel();

    // Wait for AppDialog's FloatingFocusManager initial focus to settle so it
    // does not reclaim focus after we focus the General tab.
    await waitFor(() => {
      expect(
        document.querySelector(".settings-panel")?.contains(document.activeElement),
      ).toBe(true);
    });

    const general = screen.getByRole("tab", { name: "General" });
    await user.click(general);
    expect(document.activeElement).toBe(general);

    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("tab", { name: "Keyboard" }).getAttribute("aria-selected")).toBe("true");

    await user.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "Video understanding" }).getAttribute("aria-selected")).toBe("true");

    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("tab", { name: "Transcription" }).getAttribute("aria-selected")).toBe("true");

    await user.keyboard("{Home}");
    expect(general.getAttribute("aria-selected")).toBe("true");
  });
});

describe("SettingsPanel search preservation", () => {
  it("shows match counts on SidebarRows, dims unmatched rows, auto-switches page, and clears on Escape before closing", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderPanel({ onClose });

    const search = screen.getByRole("searchbox", { name: "Search settings" });
    await user.click(search);
    await user.paste("Memory target");

    // Performance matches; General has zero matches so search switches to Performance.
    const perfTab = screen.getByRole("tab", { name: "Performance" });
    const generalTab = screen.getByRole("tab", { name: "General" });
    expect(perfTab.getAttribute("aria-selected")).toBe("true");
    expect(perfTab.querySelector(".settings-nav-count")?.textContent).toBe("1");
    expect(perfTab.getAttribute("aria-describedby")).toBeNull();
    expect(generalTab.className).toContain("is-dim");

    // Non-matching CardGroup sections on Performance are hidden via data-search-miss.
    const perfPane = document.querySelector<HTMLElement>("#settings-panel-performance")!;
    expect(perfPane.querySelector('[data-testid="hardware-section"]')?.hasAttribute("data-search-miss")).toBe(true);

    // Escape clears search without closing the dialog.
    search.focus();
    await user.keyboard("{Escape}");
    expect((search as HTMLInputElement).value).toBe("");
    expect(onClose).not.toHaveBeenCalled();
    expect(perfTab.querySelector(".settings-nav-count")).toBeNull();
    expect(perfTab.getAttribute("aria-describedby")).toBe("settings-performance-beta");
    expect(perfPane.querySelector('[data-testid="hardware-section"]')?.hasAttribute("data-search-miss")).toBe(false);

    // Empty-result query shows the empty status state.
    await user.click(search);
    await user.paste("xyznonexistent");
    const empty = document.querySelector<HTMLElement>(".settings-search-empty");
    expect(empty?.getAttribute("role")).toBe("status");
    expect(empty?.textContent).toContain("xyznonexistent");
  });

  it("matches the Project page when searching for 'project'", async () => {
    const user = userEvent.setup();
    renderPanel();

    const search = screen.getByRole("searchbox", { name: "Search settings" });
    await user.click(search);
    await user.paste("project");

    const projectTab = screen.getByRole("tab", { name: "Canvas & duration" });
    expect(Number(projectTab.querySelector(".settings-nav-count")?.textContent)).toBeGreaterThan(0);
  });
});

describe("SettingsPanel CardGroup sections and SegmentedControl single-selects", () => {
  it("renders General sections on CardGroup and commits Timeline wheel axis via SegmentedControl", async () => {
    const user = userEvent.setup();
    renderPanel();

    const pane = document.querySelector<HTMLElement>("#settings-panel-general")!;
    expect(pane.querySelectorAll(".app-card-group").length).toBeGreaterThanOrEqual(4);

    const wheelGroup = within(pane).getByRole("radiogroup", { name: "Mouse wheel scrolls" });
    const timeRadio = within(wheelGroup).getByRole("radio", { name: "Time" });
    const tracksRadio = within(wheelGroup).getByRole("radio", { name: "Tracks" });
    expect(timeRadio.getAttribute("aria-checked")).toBe("true");

    await user.click(tracksRadio);
    await waitFor(() =>
      expect(mocks.appSettingsSet).toHaveBeenCalledWith({ timeline_wheel_axis: "vertical" }),
    );
  });

  it("commits Video understanding Focus via SegmentedControl", async () => {
    const user = userEvent.setup();
    renderPanel({ initialCategory: "vlm" });

    const pane = document.querySelector<HTMLElement>("#settings-panel-vlm")!;
    const focusGroup = await within(pane).findByRole("radiogroup", { name: "Focus" });
    const shotRadio = within(focusGroup).getByRole("radio", { name: "Shot type and camera" });

    await user.click(shotRadio);
    await waitFor(() =>
      expect(mocks.settingsSetVlmDescribe).toHaveBeenCalledWith({ focus: "shot-type" }),
    );
  });

  it("commits Performance effort via SegmentedControl and background processing via AppSwitch", async () => {
    const user = userEvent.setup();
    renderPanel({ initialCategory: "performance" });

    const pane = document.querySelector<HTMLElement>("#settings-panel-performance")!;
    const effortGroup = within(pane).getByRole("radiogroup", { name: "Processing effort" });
    await user.click(within(effortGroup).getByRole("radio", { name: "Low resource use" }));
    await waitFor(() =>
      expect(mocks.appSettingsSet).toHaveBeenCalledWith({
        resource_policy: { processing: "low" },
      }),
    );

    const bgSwitch = within(pane).getByRole("switch", {
      name: "Continue background processing during playback",
    });
    await user.click(bgSwitch);
    await waitFor(() =>
      expect(mocks.appSettingsSet).toHaveBeenCalledWith({
        resource_policy: { background_playback: true },
      }),
    );
  });
});
