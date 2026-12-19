// @vitest-environment jsdom
// The before/after compare ends with its button: switching mode or closing
// the project unmounts it, and the preview must not stay effect-less.
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "../i18n";
import { BeforeAfterToggle } from "./BeforeAfterToggle";
import { useBeforeAfterStore } from "./beforeAfter";

afterEach(cleanup);

it("turns the compare off when its button unmounts", () => {
  const { unmount } = render(<BeforeAfterToggle />);
  fireEvent.click(screen.getByTestId("preview-before-after"));
  expect(useBeforeAfterStore.getState().before).toBe(true);
  unmount();
  expect(useBeforeAfterStore.getState().before).toBe(false);
});
