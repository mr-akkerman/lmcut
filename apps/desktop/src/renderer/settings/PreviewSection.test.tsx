// @vitest-environment jsdom
//
// Covers the "Preview" Settings section (PreviewSection.tsx): the decode
// engine and playback resolution segmented controls. The app-settings store
// and decode-component store are stubbed at the module boundary so each test
// drives exactly one state combination.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const stores = vi.hoisted(() => ({
  setAppSettings: vi.fn(),
  decodeEngine: "auto" as "auto" | "ffmpeg" | "webcodecs",
  playbackResolution: "full" as "full" | "half" | "quarter",
  componentAvailable: true,
  componentReason: null as string | null,
}));

vi.mock("./appSettingsStore", () => ({
  setAppSettings: stores.setAppSettings,
  useDecodeEngine: () => stores.decodeEngine,
  usePlaybackResolution: () => stores.playbackResolution,
}));

vi.mock("./decodeComponentStore", () => ({
  useDecodeComponentAvailable: () => stores.componentAvailable,
  useDecodeComponentReason: () => stores.componentReason,
}));

import i18n from "../i18n";
import { PreviewSection } from "./PreviewSection";

// jsdom has no PointerEvent constructor; MouseEvent carries the same client
// coordinates Base UI's radio click handler reads.
(window as unknown as { PointerEvent: unknown }).PointerEvent =
  window.MouseEvent;

const onError = vi.fn();

afterEach(cleanup);
beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  onError.mockReset();
  stores.setAppSettings.mockReset().mockResolvedValue({});
  stores.decodeEngine = "auto";
  stores.playbackResolution = "full";
  stores.componentAvailable = true;
  stores.componentReason = null;
});

describe("PreviewSection", () => {
  it("shows the decode engine as a segmented control with the active trade-off hint and per-option tooltips", () => {
    render(<PreviewSection onError={onError} />);

    const group = screen.getByRole("radiogroup", { name: "Decode engine" });
    const auto = within(group).getByRole("radio", { name: "Automatic" });
    const standard = within(group).getByRole("radio", { name: "Standard" });
    const lite = within(group).getByRole("radio", { name: "Lite" });

    expect(auto.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Picks the best engine for each clip")).toBeTruthy();
    expect(auto.getAttribute("title")).toBe("Picks the best engine for each clip");
    expect(standard.getAttribute("title")).toBe("Decodes every format, accurate colors");
    expect(lite.getAttribute("title")).toBe(
      "Lighter on resources; supports fewer formats; colors may be slightly off",
    );
  });

  it("shows the playback resolution as a segmented control with the export note", () => {
    render(<PreviewSection onError={onError} />);

    const group = screen.getByRole("radiogroup", { name: "Playback resolution" });
    const quarter = within(group).getByRole("radio", { name: "1/4" });
    const half = within(group).getByRole("radio", { name: "1/2" });
    const full = within(group).getByRole("radio", { name: "Full" });

    expect(quarter.getAttribute("aria-checked")).toBe("false");
    expect(half.getAttribute("aria-checked")).toBe("false");
    expect(full.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Export always renders at full resolution.")).toBeTruthy();
  });

  it("applies a new engine on segment click", async () => {
    const user = userEvent.setup();
    render(<PreviewSection onError={onError} />);

    await user.click(screen.getByRole("radio", { name: "Lite" }));
    await waitFor(() =>
      expect(stores.setAppSettings).toHaveBeenCalledWith({
        decode_engine: "webcodecs",
      }),
    );
  });

  it("applies a new resolution on keyboard step", async () => {
    const user = userEvent.setup();
    render(<PreviewSection onError={onError} />);

    const full = screen.getByRole("radio", { name: "Full" });
    act(() => {
      full.focus();
    });
    await user.keyboard("{ArrowLeft}");
    await waitFor(() =>
      expect(stores.setAppSettings).toHaveBeenCalledWith({
        playback_resolution: "half",
      }),
    );
  });

  it("disables the Standard segment with the reason when its component is missing", async () => {
    const user = userEvent.setup();
    stores.componentAvailable = false;
    stores.componentReason = "component not installed";
    render(<PreviewSection onError={onError} />);

    const standard = screen.getByRole("radio", { name: "Standard" });
    expect(standard.getAttribute("aria-disabled")).toBe("true");
    expect(
      screen.getByText(/Standard engine unavailable: component not installed/),
    ).toBeTruthy();

    await user.click(standard);
    expect(stores.setAppSettings).not.toHaveBeenCalled();
  });

  it("reports a failed patch through onError", async () => {
    const user = userEvent.setup();
    stores.setAppSettings.mockRejectedValue(new Error("disk write failed"));
    render(<PreviewSection onError={onError} />);

    await user.click(screen.getByRole("radio", { name: "Lite" }));
    await waitFor(() =>
      expect(onError).toHaveBeenCalledWith("Error: disk write failed"),
    );
  });
});
