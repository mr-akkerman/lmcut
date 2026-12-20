// @vitest-environment jsdom
// The before/after compare ends with its button: switching mode or closing
// the project unmounts it, and the preview must not stay effect-less.
import { afterEach, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import "../i18n";
import { BeforeAfterToggle } from "./BeforeAfterToggle";
import { useBeforeAfterStore } from "./beforeAfter";
import { useAppSettingsStore } from "../settings/appSettingsStore";

afterEach(() => {
  cleanup();
  useAppSettingsStore.setState((s) => ({ settings: { ...s.settings, preview_effects_enabled: true } }));
});

it("turns the compare off when its button unmounts", () => {
  const { unmount } = render(<BeforeAfterToggle />);
  fireEvent.click(screen.getByTestId("preview-before-after"));
  expect(useBeforeAfterStore.getState().before).toBe(true);
  unmount();
  expect(useBeforeAfterStore.getState().before).toBe(false);
});

it("is off while effects are switched off for the preview: there is no after", () => {
  useAppSettingsStore.setState((s) => ({ settings: { ...s.settings, preview_effects_enabled: false } }));
  render(<BeforeAfterToggle />);
  const button = screen.getByTestId("preview-before-after");
  expect(button).toHaveProperty("disabled", true);
  expect(button.getAttribute("aria-pressed")).toBe("false");
});

it("ends a running compare when effects are switched off, so switching them on shows them", () => {
  render(<BeforeAfterToggle />);
  fireEvent.click(screen.getByTestId("preview-before-after"));
  expect(useBeforeAfterStore.getState().before).toBe(true);
  act(() => useAppSettingsStore.setState((s) => ({ settings: { ...s.settings, preview_effects_enabled: false } })));
  expect(useBeforeAfterStore.getState().before).toBe(false);
  act(() => useAppSettingsStore.setState((s) => ({ settings: { ...s.settings, preview_effects_enabled: true } })));
  expect(screen.getByTestId("preview-before-after").className).not.toContain("--on");
});
