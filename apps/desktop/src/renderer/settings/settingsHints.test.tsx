// @vitest-environment jsdom
//
// Guards the one-line copy contract for Settings hints and descriptions in
// both shipped locales (en-US and ru-RU):
// - Every rendered row hint, keybinding hint, page description, card note,
//   and blurb across all Settings pages is single-line, resolved, and fits
//   the row/card single-line budget at `--dialog-width-preferences` (820px)
//   and `--font-size-body` (12px).
// - Conditional and disclosure hints (decode engines, screening read-only
//   notice, data-location fallback, Agent HTTP/generic hints, model editor
//   hints) obey the same single-line contract.
// - `settings.pin_composition_duration_hint` preserves its `{{floor}}`
//   placeholder and avoids stale directional copy.
// - Cross-page Settings search still discovers controls through the
//   shortened hints in both locales.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { APP_SETTINGS_DEFAULTS, type AppSettings } from "../../shared/app-settings";
import { MODEL_DEFINITIONS, type ModelsView } from "../../shared/inference-models";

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

// Product one-line copy budgets for the 512px inner Settings card width at
// 12px body text: row/keybinding hints sit beside controls, while full-width
// page descriptions, card notes, and blurbs span the entire card.
const MAX_ROW_HINT_CHARS = 70;
const MAX_FULL_WIDTH_HINT_CHARS = 80;
const UNRESOLVED_KEY_PREFIX = /^(settings|resources|performance|models|connect|hints|hardware)\./;

const LOCALES = ["en-US", "ru-RU"] as const;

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

/// Extract the prose hint from a `CardGroupRow` hint node, excluding the
/// filesystem path badge rendered inside the Data location row.
function readRowHintText(el: HTMLElement): string {
  const dataHint = el.querySelector<HTMLElement>(".settings-data-location-hint");
  if (dataHint) {
    const prose = dataHint.querySelector<HTMLElement>("span:not(.settings-data-path-inline)");
    return (prose?.textContent ?? "").trim();
  }
  return (el.textContent ?? "").trim();
}

function assertOneLineHint(text: string, maxChars: number, context: string) {
  expect(text.length, `${context} should be non-empty`).toBeGreaterThan(0);
  expect(text, `${context} should not contain line breaks`).not.toContain("\n");
  expect(text, `${context} should resolve its i18n key`).not.toMatch(UNRESOLVED_KEY_PREFIX);
  expect(
    text.length,
    `${context} exceeds ${maxChars}-char one-line budget (${text.length}): "${text}"`,
  ).toBeLessThanOrEqual(maxChars);
}

beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage("en-US");
  const settings: AppSettings = { ...APP_SETTINGS_DEFAULTS };
  useAppSettingsStore.getState().hydrate(settings);

  mocks.appSettingsSet.mockResolvedValue(settings);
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

async function renderLoadedSettings(locale: (typeof LOCALES)[number]) {
  await act(async () => {
    await i18n.changeLanguage(locale);
  });
  render(
    <SettingsPanel
      onClose={vi.fn()}
      keybindings={{}}
      onKeybindingsChanged={vi.fn()}
      composition={COMP}
      onCompositionChanged={vi.fn()}
    />,
  );
  await screen.findByText("/home/u/.config/LMCut/data");
  await screen.findByTestId("agent-status-section");
  await waitFor(() => {
    expect(screen.getAllByTestId("current-model-summary").length).toBe(2);
  });
}

describe("Settings one-line hints", () => {
  for (const locale of LOCALES) {
    it(`keeps every rendered Settings hint and description within the one-line budget (${locale})`, async () => {
      await renderLoadedSettings(locale);

      const panel = document.querySelector<HTMLElement>(".settings-panel");
      expect(panel).toBeTruthy();

      const rowHints = [...panel!.querySelectorAll<HTMLElement>(".app-card-row-hint")];
      expect(rowHints.length).toBeGreaterThan(15);
      for (const el of rowHints) {
        assertOneLineHint(readRowHintText(el), MAX_ROW_HINT_CHARS, `${locale} .app-card-row-hint`);
      }

      const keybindingHints = [...panel!.querySelectorAll<HTMLElement>(".keybindings-hint")];
      expect(keybindingHints.length).toBeGreaterThan(5);
      for (const el of keybindingHints) {
        assertOneLineHint((el.textContent ?? "").trim(), MAX_ROW_HINT_CHARS, `${locale} .keybindings-hint`);
      }

      const fullWidthHints = [
        ...panel!.querySelectorAll<HTMLElement>(
          [
            ".settings-page-desc",
            '.settings-card-note:not([role="status"])',
            ".settings-blurb",
            ".connect-token-note p",
            '.settings-toggle-hint:not([role="status"]):not([data-testid])',
          ].join(", "),
        ),
      ];
      expect(fullWidthHints.length).toBeGreaterThan(15);
      for (const el of fullWidthHints) {
        assertOneLineHint(
          (el.textContent ?? "").trim(),
          MAX_FULL_WIDTH_HINT_CHARS,
          `${locale} ${el.className || el.tagName}`,
        );
      }
    });
  }

  it("keeps conditional and disclosure Settings hints single-line in en-US and ru-RU", async () => {
    const rowHintKeys = [
      "settings.decode_engine_auto_desc",
      "settings.decode_engine_ffmpeg_desc",
      "settings.decode_engine_webcodecs_desc",
      "performance.buffer_frames_hint",
      "performance.decoder_limit_hint",
      "performance.budget_cache_mib_hint",
      "performance.budget_gpu_buffer_mib_hint",
    ] as const;

    const fullWidthKeys = [
      "settings.composition_read_only_in_screening",
      "settings.data_location_fallback",
      "performance.budget_legacy",
      "hardware.decode_session_scope",
      "connect.http_note",
      "connect.skill_path_unavailable",
      "connect.hint.generic",
      "connect.hint_stdio.generic",
      "models.whisper_hint",
      "models.funasr_hint",
      "models.vision_local_hint",
      "models.openai_speech_hint",
      "models.speech_endpoint_hint",
      "models.endpoint_timeout_hint",
      "models.endpoint_batching_hint",
      "models.online_notice",
      "models.custom_identity",
      "models.editor_hint",
      "models.unsupported",
      "models.clear_hint",
      "models.remove_hint",
    ] as const;

    for (const locale of LOCALES) {
      await act(async () => {
        await i18n.changeLanguage(locale);
      });
      for (const key of rowHintKeys) {
        assertOneLineHint(i18n.t(key), MAX_ROW_HINT_CHARS, `${locale} ${key}`);
      }
      for (const key of fullWidthKeys) {
        assertOneLineHint(i18n.t(key), MAX_FULL_WIDTH_HINT_CHARS, `${locale} ${key}`);
      }

      const durationHint = i18n.t("settings.pin_composition_duration_hint", {
        floor: "00:00:05:00",
      });
      assertOneLineHint(durationHint, MAX_ROW_HINT_CHARS, `${locale} pin_composition_duration_hint`);
      expect(durationHint).toContain("00:00:05:00");
      expect(durationHint.toLowerCase()).not.toContain("below");
      expect(durationHint.toLowerCase()).not.toContain("ниже");
    }
  });

  // One case per test: each renders the whole Settings panel, and four of
  // them in a single test outran the default budget on a loaded CI runner.
  it.each([
    ["en-US", "720p", "settings-tab-project"],
    ["en-US", "mcp_auth.json", "settings-tab-agent"],
    ["ru-RU", "720p", "settings-tab-project"],
    ["ru-RU", "mcp_auth.json", "settings-tab-agent"],
  ] as const)(
    "keeps Settings cross-page search working through shortened hints (%s, %s)",
    async (locale, query, expectedTabId) => {
      const user = userEvent.setup();
      await renderLoadedSettings(locale);
      const search = screen.getByRole("searchbox");
      await user.click(search);
      await user.paste(query);

      await waitFor(() => {
        const tab = document.getElementById(expectedTabId);
        expect(tab?.getAttribute("aria-selected")).toBe("true");
      });
    },
  );
});
