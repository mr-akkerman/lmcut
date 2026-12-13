// @vitest-environment jsdom
//
// Covers LayoutThemeControl (ADR 0170):
// - Three size cards (`1080p` / `2K` / `4K`) + density SegmentedControl
//   (`Standard` / `Relaxed`) replacing the six-item combobox.
// - Bidirectional mapping to the six persisted `layout_theme` ids, preserving
//   the other axis across switches and rapid overlapping clicks.
// - Wrapping arrow-key navigation with roving tabIndex on the size cards.
// - Display-based advisory "Recommended" badge and tooltip.
// - Error clearing and reporting, localization in en-US and ru-RU, Settings
//   cross-page search discovery, and CSS layout/typography contract.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { APP_SETTINGS_DEFAULTS, type AppSettings, type AppSettingsPatch } from "../../shared/app-settings";
import { LAYOUT_THEME_IDS, type LayoutTheme } from "../../shared/layout-theme";
import type { DisplayMetrics } from "./layoutTheme";

const mocks = vi.hoisted(() => ({
  appSettingsSet: vi.fn(),
  useDisplayMetrics: vi.fn<() => DisplayMetrics | null>(),
}));

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return {
    ...actual,
    appSettingsSet: mocks.appSettingsSet,
  };
});

vi.mock("./layoutTheme", async (importActual) => {
  const actual = await importActual<typeof import("./layoutTheme")>();
  return {
    ...actual,
    useDisplayMetrics: mocks.useDisplayMetrics,
  };
});

vi.mock("@/bridge/events", () => ({
  listen: vi.fn(async () => () => {}),
  emit: vi.fn(),
}));

import i18n from "../i18n";
import { CardGroup } from "../components/CardGroup";
import { useAppSettingsStore } from "./appSettingsStore";
import { applySettingsSearch } from "./settingsSearch";
import { LayoutThemeControl } from "./LayoutThemeControl";

// jsdom has no PointerEvent constructor; MouseEvent carries the client coords
// Base UI's radio click handler reads.
(window as unknown as { PointerEvent: unknown }).PointerEvent = window.MouseEvent;

const DISPLAY_1080P: DisplayMetrics = {
  width: 1920,
  height: 1080,
  availWidth: 1920,
  availHeight: 1032,
  scalePercent: 100,
};

const DISPLAY_2K: DisplayMetrics = {
  width: 2560,
  height: 1440,
  availWidth: 2560,
  availHeight: 1392,
  scalePercent: 100,
};

const DISPLAY_4K_WIDE: DisplayMetrics = {
  width: 5120,
  height: 2880,
  availWidth: 5120,
  availHeight: 2832,
  scalePercent: 100,
};

let liveSettings: AppSettings;

function hydrateTheme(theme: LayoutTheme): void {
  liveSettings = { ...liveSettings, layout_theme: theme };
  useAppSettingsStore.getState().hydrate(liveSettings);
}

beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage("en-US");
  liveSettings = { ...APP_SETTINGS_DEFAULTS };
  useAppSettingsStore.getState().hydrate(liveSettings);
  mocks.useDisplayMetrics.mockReturnValue(DISPLAY_2K);
  mocks.appSettingsSet.mockImplementation(async (patch: AppSettingsPatch) => {
    liveSettings = {
      ...liveSettings,
      ...(patch.layout_theme !== undefined ? { layout_theme: patch.layout_theme } : {}),
    };
    return liveSettings;
  });
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function renderControl(onError: (msg: string) => void = vi.fn()) {
  return {
    onError,
    ...render(
      <CardGroup title="Basics" className="settings-section">
        <LayoutThemeControl onError={onError} />
      </CardGroup>,
    ),
  };
}

describe("LayoutThemeControl", () => {
  it("renders three size cards and a density segmented control with no combobox", () => {
    renderControl();

    expect(screen.queryByRole("combobox", { name: "Layout theme" })).toBeNull();

    const sizeGroup = screen.getByRole("radiogroup", { name: "Layout theme" });
    const sizeCards = within(sizeGroup).getAllByRole("radio");
    expect(sizeCards.map((el) => el.getAttribute("data-size"))).toEqual(["1080p", "2k", "4k"]);
    expect(sizeCards[0]?.getAttribute("aria-checked")).toBe("true");
    expect(sizeCards[0]?.tabIndex).toBe(0);
    expect(sizeCards[1]?.getAttribute("aria-checked")).toBe("false");
    expect(sizeCards[1]?.tabIndex).toBe(-1);
    expect(sizeCards[2]?.getAttribute("aria-checked")).toBe("false");
    expect(sizeCards[2]?.tabIndex).toBe(-1);

    // The decorative Aa preview stays hidden from the accessible name.
    expect(within(sizeGroup).getByRole("radio", { name: "1080p" })).toBe(sizeCards[0]);
    expect(within(sizeGroup).getByRole("radio", { name: "2K Recommended" })).toBe(sizeCards[1]);
    expect(within(sizeGroup).getByRole("radio", { name: "4K" })).toBe(sizeCards[2]);

    const densityGroup = screen.getByRole("radiogroup", { name: "Density" });
    expect(densityGroup.className).toContain("app-segmented");
    const densityRadios = within(densityGroup).getAllByRole("radio");
    expect(densityRadios.map((el) => el.textContent?.trim())).toEqual(["Standard", "Relaxed"]);
    expect(densityRadios[0]?.getAttribute("aria-checked")).toBe("true");
    expect(densityRadios[1]?.getAttribute("aria-checked")).toBe("false");
  });

  it("maps every persisted layout_theme id to its size card and density segment", () => {
    const expected: Record<LayoutTheme, { size: string; density: string }> = {
      "1080p-standard": { size: "1080p", density: "Standard" },
      "1080p-wide": { size: "1080p", density: "Relaxed" },
      "2k-standard": { size: "2k", density: "Standard" },
      "2k-wide": { size: "2k", density: "Relaxed" },
      "4k-standard": { size: "4k", density: "Standard" },
      "4k-wide": { size: "4k", density: "Relaxed" },
    };

    for (const id of LAYOUT_THEME_IDS) {
      hydrateTheme(id);
      renderControl();
      const { size, density } = expected[id];
      expect(screen.getByTestId(`layout-theme-size-${size}`).getAttribute("aria-checked")).toBe("true");
      expect(
        within(screen.getByRole("radiogroup", { name: "Density" }))
          .getByRole("radio", { name: density })
          .getAttribute("aria-checked"),
      ).toBe("true");
      cleanup();
    }
  });

  it("preserves the other axis when switching size or density and ignores re-selecting active options", async () => {
    const user = userEvent.setup();
    renderControl();

    const size1080 = screen.getByTestId("layout-theme-size-1080p");
    const size2k = screen.getByTestId("layout-theme-size-2k");
    const size4k = screen.getByTestId("layout-theme-size-4k");
    const densityGroup = screen.getByRole("radiogroup", { name: "Density" });
    const standard = within(densityGroup).getByRole("radio", { name: "Standard" });
    const relaxed = within(densityGroup).getByRole("radio", { name: "Relaxed" });

    // Re-clicking active options is a no-op.
    await user.click(size1080);
    await user.click(standard);
    expect(mocks.appSettingsSet).not.toHaveBeenCalled();

    // Switch density: 1080p-standard -> 1080p-wide.
    await user.click(relaxed);
    await waitFor(() =>
      expect(mocks.appSettingsSet).toHaveBeenLastCalledWith({ layout_theme: "1080p-wide" }),
    );

    // Switch size while Relaxed stays selected: 1080p-wide -> 2k-wide.
    await user.click(size2k);
    await waitFor(() =>
      expect(mocks.appSettingsSet).toHaveBeenLastCalledWith({ layout_theme: "2k-wide" }),
    );

    // Switch size again: 2k-wide -> 4k-wide.
    await user.click(size4k);
    await waitFor(() =>
      expect(mocks.appSettingsSet).toHaveBeenLastCalledWith({ layout_theme: "4k-wide" }),
    );

    // Switch density back: 4k-wide -> 4k-standard.
    await user.click(standard);
    await waitFor(() =>
      expect(mocks.appSettingsSet).toHaveBeenLastCalledWith({ layout_theme: "4k-standard" }),
    );
    expect(document.documentElement.dataset.layoutTheme).toBe("4k-standard");
  });

  it("composes rapid size and density clicks before the first IPC write resolves", async () => {
    hydrateTheme("1080p-wide");
    const resolvers: Array<() => void> = [];
    mocks.appSettingsSet.mockImplementation(
      (patch: AppSettingsPatch) =>
        new Promise<AppSettings>((resolve) => {
          const snapshot: AppSettings = {
            ...liveSettings,
            ...(patch.layout_theme !== undefined ? { layout_theme: patch.layout_theme } : {}),
          };
          resolvers.push(() => {
            liveSettings = snapshot;
            resolve(snapshot);
          });
        }),
    );

    const user = userEvent.setup();
    renderControl();

    // Click 2K, then immediately click Standard before the first write settles.
    await user.click(screen.getByTestId("layout-theme-size-2k"));
    await user.click(
      within(screen.getByRole("radiogroup", { name: "Density" })).getByRole("radio", {
        name: "Standard",
      }),
    );

    expect(mocks.appSettingsSet).toHaveBeenNthCalledWith(1, { layout_theme: "2k-wide" });
    expect(mocks.appSettingsSet).toHaveBeenNthCalledWith(2, { layout_theme: "2k-standard" });

    await act(async () => {
      resolvers[0]?.();
      await Promise.resolve();
      resolvers[1]?.();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByTestId("layout-theme-size-2k").getAttribute("aria-checked")).toBe("true");
      expect(
        within(screen.getByRole("radiogroup", { name: "Density" }))
          .getByRole("radio", { name: "Standard" })
          .getAttribute("aria-checked"),
      ).toBe("true");
    });
  });

  it("moves focus and selection across size cards with arrow keys, wraps at ends, and stops propagation", async () => {
    const user = userEvent.setup();
    const parentKeyDown = vi.fn();
    render(
      <div onKeyDown={parentKeyDown}>
        <CardGroup title="Basics" className="settings-section">
          <LayoutThemeControl onError={vi.fn()} />
        </CardGroup>
      </div>,
    );

    const size1080 = screen.getByTestId("layout-theme-size-1080p");
    const size2k = screen.getByTestId("layout-theme-size-2k");
    const size4k = screen.getByTestId("layout-theme-size-4k");

    act(() => {
      size1080.focus();
    });
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(size2k);
    await waitFor(() =>
      expect(mocks.appSettingsSet).toHaveBeenLastCalledWith({ layout_theme: "2k-standard" }),
    );
    expect(parentKeyDown).not.toHaveBeenCalled();

    // Wrap backwards from 1080p to 4K via ArrowLeft -> 1080p -> ArrowLeft -> 4K.
    await user.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(size1080);
    await user.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(size4k);
    await waitFor(() =>
      expect(mocks.appSettingsSet).toHaveBeenLastCalledWith({ layout_theme: "4k-standard" }),
    );

    // Wrap forwards from 4K back to 1080p via ArrowDown.
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(size1080);
    await waitFor(() =>
      expect(mocks.appSettingsSet).toHaveBeenLastCalledWith({ layout_theme: "1080p-standard" }),
    );

    // Modifier chords are ignored and bubble normally.
    fireEvent.keyDown(size1080, { key: "ArrowRight", metaKey: true });
    expect(document.activeElement).toBe(size1080);
    expect(parentKeyDown).toHaveBeenCalledTimes(1);
  });

  it("tags the display-recommended size card and omits badges when display metrics are unavailable", () => {
    mocks.useDisplayMetrics.mockReturnValue(DISPLAY_1080P);
    renderControl();
    expect(screen.getByTestId("layout-theme-size-1080p").textContent).toContain("Recommended");
    expect(screen.getByTestId("layout-theme-size-1080p").getAttribute("title")).toBe(
      "Suits this display: 1920×1080 at 100% scaling",
    );
    expect(screen.getByTestId("layout-theme-size-2k").textContent).not.toContain("Recommended");
    expect(screen.getByTestId("layout-theme-size-4k").textContent).not.toContain("Recommended");
    cleanup();

    mocks.useDisplayMetrics.mockReturnValue(DISPLAY_4K_WIDE);
    hydrateTheme("4k-standard");
    renderControl();
    expect(screen.getByTestId("layout-theme-size-4k").textContent).toContain("Recommended");
    // When on the recommended size, the matching density segment carries the tooltip.
    expect(screen.getByTestId("layout-theme-density-wide").getAttribute("title")).toBe(
      "Suits this display: 5120×2880 at 100% scaling",
    );
    expect(screen.getByTestId("layout-theme-density-standard").getAttribute("title")).toBeNull();
    cleanup();

    mocks.useDisplayMetrics.mockReturnValue(null);
    renderControl();
    expect(document.querySelector(".layout-theme-recommended")).toBeNull();
  });

  it("clears previous errors on retry and forwards IPC failures to onError", async () => {
    const user = userEvent.setup();
    mocks.appSettingsSet.mockRejectedValueOnce(new Error("disk full"));
    const onError = vi.fn();
    renderControl(onError);

    await user.click(screen.getByTestId("layout-theme-size-2k"));
    await waitFor(() => expect(onError).toHaveBeenCalledWith("Error: disk full"));
    expect(onError).toHaveBeenNthCalledWith(1, "");

    // Next attempt clears error and succeeds.
    await user.click(screen.getByTestId("layout-theme-size-2k"));
    await waitFor(() =>
      expect(mocks.appSettingsSet).toHaveBeenLastCalledWith({ layout_theme: "2k-standard" }),
    );
    expect(onError).toHaveBeenLastCalledWith("");
  });

  it("renders localized Russian copy and stays discoverable by Settings cross-page search", async () => {
    await act(async () => {
      await i18n.changeLanguage("ru-RU");
    });

    const { container } = renderControl();

    const sizeGroup = screen.getByRole("radiogroup", { name: "Схема интерфейса" });
    expect(within(sizeGroup).getByRole("radio", { name: "1080p" })).toBeTruthy();
    expect(within(sizeGroup).getByRole("radio", { name: "2K Рекомендуется" })).toBeTruthy();
    expect(within(sizeGroup).getByRole("radio", { name: "4K" })).toBeTruthy();

    const densityGroup = screen.getByRole("radiogroup", { name: "Плотность" });
    expect(within(densityGroup).getByRole("radio", { name: "Стандартная" })).toBeTruthy();
    expect(within(densityGroup).getByRole("radio", { name: "Свободная" })).toBeTruthy();

    // Cross-page search finds the card by size, density, and localized terms.
    for (const query of ["4K", "Плотность", "Свободная", "Рекомендуется"]) {
      expect(applySettingsSearch(container, query, "Общие")).toBe(1);
    }
    expect(applySettingsSearch(container, "неизвестное", "Общие")).toBe(0);
  });

  it("defines a 3-column scaled card grid with proportional Aa samples in settings.css", () => {
    const cssPath = resolve(dirname(fileURLToPath(import.meta.url)), "../styles/settings.css");
    const css = readFileSync(cssPath, "utf8");

    expect(css).toMatch(/\.layout-theme-cards\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/s);
    expect(css).toMatch(/\.layout-theme-card\s*\{[^}]*font-size:\s*var\(--font-size-body\)/s);
    expect(css).toMatch(/\.layout-theme-card\[data-size="1080p"\]\s+\.layout-theme-card-sample\s*\{[^}]*font-size:\s*var\(--font-size-body\)/s);
    expect(css).toMatch(/\.layout-theme-card\[data-size="2k"\]\s+\.layout-theme-card-sample\s*\{[^}]*font-size:\s*calc\(var\(--font-size-body\)\s*\*\s*1\.2\)/s);
    expect(css).toMatch(/\.layout-theme-card\[data-size="4k"\]\s+\.layout-theme-card-sample\s*\{[^}]*font-size:\s*calc\(var\(--font-size-body\)\s*\*\s*1\.5\)/s);
  });
});
