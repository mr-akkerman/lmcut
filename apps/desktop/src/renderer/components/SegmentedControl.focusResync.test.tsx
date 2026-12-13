// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  SegmentedControl,
  type SegmentedControlOption,
} from "./SegmentedControl";

afterEach(cleanup);

const STABLE_OPTIONS: readonly SegmentedControlOption<string>[] = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta" },
];

function ControlledStablePair() {
  const [value, setValue] = useState("a");
  return (
    <SegmentedControl
      value={value}
      onValueChange={setValue}
      ariaLabel="Stable pair"
      options={STABLE_OPTIONS}
    />
  );
}

describe("SegmentedControl focus-within resynchronization", () => {
  it("resets the entry tab stop to the newly active option after hiding and unhiding with stable options", () => {
    const { rerender } = render(
      <SegmentedControl
        value="a"
        onValueChange={() => {}}
        ariaLabel="Mode"
        options={STABLE_OPTIONS}
      />,
    );

    const alpha = screen.getByRole("radio", { name: "Alpha" });
    const beta = screen.getByRole("radio", { name: "Beta" });

    alpha.focus();
    expect(document.activeElement).toBe(alpha);

    // Hide the group without firing onBlur, then update value externally while hidden.
    rerender(
      <SegmentedControl
        value="a"
        onValueChange={() => {}}
        ariaLabel="Mode"
        options={STABLE_OPTIONS}
        hidden
      />,
    );
    rerender(
      <SegmentedControl
        value="b"
        onValueChange={() => {}}
        ariaLabel="Mode"
        options={STABLE_OPTIONS}
        hidden
      />,
    );
    rerender(
      <SegmentedControl
        value="b"
        onValueChange={() => {}}
        ariaLabel="Mode"
        options={STABLE_OPTIONS}
        hidden={false}
      />,
    );

    expect(beta.tabIndex).toBe(0);
    expect(alpha.tabIndex).toBe(-1);
  });

  it("resets the entry tab stop when value changes externally after silent DOM focus loss", () => {
    const { rerender } = render(
      <SegmentedControl
        value="a"
        onValueChange={() => {}}
        ariaLabel="Mode"
        options={STABLE_OPTIONS}
      />,
    );

    const alpha = screen.getByRole("radio", { name: "Alpha" });
    const beta = screen.getByRole("radio", { name: "Beta" });

    alpha.focus();
    expect(document.activeElement).toBe(alpha);

    // Simulate an ancestor switching to display:none: activeElement resets to body without onBlur.
    const activeSpy = vi
      .spyOn(document, "activeElement", "get")
      .mockReturnValue(document.body);
    try {
      rerender(
        <SegmentedControl
          value="b"
          onValueChange={() => {}}
          ariaLabel="Mode"
          options={STABLE_OPTIONS}
        />,
      );

      expect(beta.tabIndex).toBe(0);
      expect(alpha.tabIndex).toBe(-1);
    } finally {
      activeSpy.mockRestore();
    }
  });

  it("keeps arrow-key roving navigation intact when value updates while focus stays inside", async () => {
    const user = userEvent.setup();
    render(<ControlledStablePair />);

    const alpha = screen.getByRole("radio", { name: "Alpha" });
    const beta = screen.getByRole("radio", { name: "Beta" });

    alpha.focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => {
      expect(beta.getAttribute("aria-checked")).toBe("true");
      expect(document.activeElement).toBe(beta);
    });
  });
});
