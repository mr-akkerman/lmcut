// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { SidebarRow } from "./SidebarRow";

afterEach(cleanup);

describe("SidebarRow aria-disabled role conformance", () => {
  it("omits aria-disabled on non-interactive roles such as table and status while keeping data-disabled", () => {
    render(
      <>
        <SidebarRow
          as="div"
          role="table"
          label="Table row"
          disabled
          data-testid="table-row"
        />
        <SidebarRow
          as="div"
          role="status"
          label="Status row"
          disabled
          data-testid="status-row"
        />
        <SidebarRow
          as="div"
          role="option"
          label="Option row"
          disabled
          data-testid="option-row"
        />
      </>,
    );

    const tableRow = screen.getByTestId("table-row");
    expect(tableRow.hasAttribute("data-disabled")).toBe(true);
    expect(tableRow.hasAttribute("aria-disabled")).toBe(false);

    const statusRow = screen.getByTestId("status-row");
    expect(statusRow.hasAttribute("data-disabled")).toBe(true);
    expect(statusRow.hasAttribute("aria-disabled")).toBe(false);

    const optionRow = screen.getByTestId("option-row");
    expect(optionRow.hasAttribute("data-disabled")).toBe(true);
    expect(optionRow.getAttribute("aria-disabled")).toBe("true");
  });
});
