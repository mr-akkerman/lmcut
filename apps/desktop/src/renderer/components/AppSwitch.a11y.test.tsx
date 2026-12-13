// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppSwitch } from "./AppSwitch";
import { CardGroup, CardGroupRow } from "./CardGroup";

afterEach(cleanup);

describe("AppSwitch — accessible naming inside <label>", () => {
  it("keeps the exact ariaLabel name inside a CardGroupRow label without doubling", () => {
    const onCheckedChange = vi.fn();
    render(
      <CardGroup>
        <CardGroupRow as="label" label="Locked">
          <AppSwitch
            checked={false}
            onCheckedChange={onCheckedChange}
            ariaLabel="Locked"
          />
        </CardGroupRow>
      </CardGroup>,
    );

    const sw = screen.getByRole("switch", { name: "Locked" });
    expect(sw.getAttribute("aria-label")).toBe("Locked");
    expect(sw.hasAttribute("aria-labelledby")).toBe(false);

    fireEvent.click(sw);
    expect(onCheckedChange).toHaveBeenCalledTimes(1);
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  it("keeps the exact ariaLabel name when the label row also carries a hint, and label clicks still toggle", async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn();
    render(
      <CardGroup>
        <CardGroupRow
          as="label"
          label="Locked"
          hint="The track is locked. Unlock it to edit clip timing."
        >
          <AppSwitch
            checked={false}
            onCheckedChange={onCheckedChange}
            ariaLabel="Locked"
          />
        </CardGroupRow>
      </CardGroup>,
    );

    const sw = screen.getByRole("switch", { name: "Locked" });
    expect(sw.hasAttribute("aria-labelledby")).toBe(false);

    await user.click(screen.getByText("Locked"));
    expect(onCheckedChange).toHaveBeenCalledTimes(1);
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  it("falls back to the enclosing <label> when no explicit ariaLabel is provided", () => {
    const onCheckedChange = vi.fn();
    render(
      <label>
        <span>Auto-open last project</span>
        <AppSwitch checked={false} onCheckedChange={onCheckedChange} />
      </label>,
    );

    const sw = screen.getByRole("switch", { name: "Auto-open last project" });
    expect(sw.getAttribute("aria-labelledby")).toBeTruthy();

    fireEvent.click(sw);
    expect(onCheckedChange).toHaveBeenCalledTimes(1);
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });
});
