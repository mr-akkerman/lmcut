// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppInput } from "./AppInput";
import { AppSwitch } from "./AppSwitch";
import { CardGroup, CardGroupRow } from "./CardGroup";

afterEach(cleanup);

describe("CardGroup", () => {
  it("renders rows with label on the left and control(s) on the right", () => {
    render(
      <CardGroup data-testid="group">
        <CardGroupRow label="Position" data-testid="position-row">
          <button type="button">X</button>
          <button type="button">Y</button>
        </CardGroupRow>
        <CardGroupRow label="Opacity" data-testid="opacity-row">
          <button type="button">100%</button>
        </CardGroupRow>
      </CardGroup>,
    );

    const group = screen.getByTestId("group");
    expect(group.className).toContain("app-card-group");
    expect(group.dataset.density).toBe("default");
    expect(group.children).toHaveLength(2);

    const positionRow = screen.getByTestId("position-row");
    expect(positionRow.children[0]?.className).toContain("app-card-row-copy");
    expect(positionRow.children[0]?.textContent).toBe("Position");
    expect(positionRow.children[1]?.className).toContain("app-card-row-control");
    expect(within(positionRow.children[1] as HTMLElement).getAllByRole("button")).toHaveLength(2);
  });

  it("renders an optional section title linked via aria-labelledby", () => {
    render(
      <CardGroup title="Timeline" titleAs="h4">
        <CardGroupRow label="Scroll axis">
          <button type="button">Time</button>
        </CardGroupRow>
      </CardGroup>,
    );

    const region = screen.getByRole("region", { name: "Timeline" });
    const heading = within(region).getByRole("heading", { level: 4, name: "Timeline" });
    expect(heading.className).toContain("app-card-group-title");
    expect(heading.id).toBeTruthy();
    expect(region.getAttribute("aria-labelledby")).toBe(heading.id);
    expect(region.querySelector(".app-card-group")).not.toBeNull();
  });

  it("exposes role=group when ariaLabel is provided without a visible title", () => {
    render(
      <CardGroup ariaLabel="Project basics">
        <CardGroupRow label="Name">
          <button type="button">Edit</button>
        </CardGroupRow>
      </CardGroup>,
    );

    const group = screen.getByRole("group", { name: "Project basics" });
    expect(group.className).toContain("app-card-group");
  });

  it("preserves an explicit role override alongside ariaLabel", () => {
    render(
      <CardGroup ariaLabel="Density" role="radiogroup">
        <CardGroupRow label="Standard">
          <button type="button">Select</button>
        </CardGroupRow>
      </CardGroup>,
    );

    expect(screen.getByRole("radiogroup", { name: "Density" })).toBeTruthy();
  });

  it("applies compact density for narrow side panels", () => {
    render(
      <CardGroup density="compact" title="Frame" data-testid="compact-section">
        <CardGroupRow label="Rotation">
          <span>0°</span>
        </CardGroupRow>
      </CardGroup>,
    );

    const section = screen.getByTestId("compact-section");
    expect(section.dataset.density).toBe("compact");
    const card = section.querySelector(".app-card-group");
    expect(card?.className).toContain("app-card-group--compact");
  });
});

describe("CardGroupRow", () => {
  it("renders a secondary hint, mono modifier, and explicit ARIA ids", () => {
    render(
      <CardGroup>
        <CardGroupRow
          label="Data folder"
          labelId="data-folder-label"
          hint="/home/u/data"
          hintId="data-folder-hint"
          hintMono
        >
          <button
            type="button"
            aria-labelledby="data-folder-label"
            aria-describedby="data-folder-hint"
          >
            Reveal
          </button>
        </CardGroupRow>
      </CardGroup>,
    );

    const label = document.getElementById("data-folder-label");
    const hint = document.getElementById("data-folder-hint");
    expect(label?.textContent).toBe("Data folder");
    expect(hint?.textContent).toBe("/home/u/data");
    expect(hint?.className).toContain("app-card-row-hint--mono");
  });

  it("links label text to a control via htmlFor without wrapping the control in <label>", async () => {
    const user = userEvent.setup();
    render(
      <CardGroup>
        <CardGroupRow label="Project name" htmlFor="project-name-input" data-testid="row">
          <AppInput id="project-name-input" value="Untitled" onValueChange={() => {}} />
        </CardGroupRow>
      </CardGroup>,
    );

    const row = screen.getByTestId("row");
    expect(row.tagName).toBe("DIV");
    const input = screen.getByLabelText("Project name");
    expect(input.closest("label")).toBeNull();

    await user.click(screen.getByText("Project name"));
    expect(document.activeElement).toBe(input);
  });

  it("supports as=label toggle rows with valid phrasing wrappers so clicking the label toggles AppSwitch", async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn();
    render(
      <CardGroup>
        <CardGroupRow
          as="label"
          label="Delete empty tracks"
          hint="Removes tracks with no remaining clips."
          data-testid="toggle-row"
        >
          <AppSwitch
            checked={false}
            onCheckedChange={onCheckedChange}
            ariaLabel="Delete empty tracks"
          />
        </CardGroupRow>
      </CardGroup>,
    );

    const row = screen.getByTestId("toggle-row");
    expect(row.tagName).toBe("LABEL");
    expect(row.className).toContain("app-card-row--interactive");
    // HTML5 forbids nested <label> and block <div> wrappers inside <label>.
    expect(row.querySelector("label")).toBeNull();
    expect(row.querySelector("div")).toBeNull();

    await user.click(screen.getByText("Delete empty tracks"));
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  it("never nests <label> when as=label is combined with htmlFor", async () => {
    const user = userEvent.setup();
    render(
      <>
        <CardGroup>
          <CardGroupRow
            as="label"
            htmlFor="external-field"
            label="External target"
            data-testid="label-for-row"
          />
        </CardGroup>
        <input id="external-field" type="text" />
      </>,
    );

    const row = screen.getByTestId("label-for-row");
    expect(row.tagName).toBe("LABEL");
    expect(row.getAttribute("for")).toBe("external-field");
    expect(row.querySelector("label")).toBeNull();

    await user.click(screen.getByText("External target"));
    expect(document.activeElement).toBe(document.getElementById("external-field"));
  });

  it("supports stacked layout, start alignment, disabled state, and control-less rows", () => {
    render(
      <CardGroup>
        <CardGroupRow label="Interface size" stacked data-testid="stacked-row">
          <div>Size cards</div>
        </CardGroupRow>
        <CardGroupRow label="Notes" align="start" disabled data-testid="disabled-row">
          <button type="button" disabled>
            Edit
          </button>
        </CardGroupRow>
        <CardGroupRow label="Read-only info" hint="No controls" data-testid="info-row" />
      </CardGroup>,
    );

    const stacked = screen.getByTestId("stacked-row");
    expect(stacked.className).toContain("app-card-row--stacked");

    const disabledRow = screen.getByTestId("disabled-row");
    expect(disabledRow.className).toContain("app-card-row--align-start");
    expect(disabledRow.className).toContain("app-card-row--disabled");
    expect(disabledRow.hasAttribute("data-disabled")).toBe(true);

    const infoRow = screen.getByTestId("info-row");
    expect(infoRow.querySelector(".app-card-row-control")).toBeNull();
  });

  it("keeps hidden rows as direct children so CSS hairlines skip hidden leading rows", () => {
    render(
      <CardGroup data-testid="filtered-group">
        <CardGroupRow label="Hidden row" hidden data-testid="r1">
          <span>A</span>
        </CardGroupRow>
        <CardGroupRow label="Visible first" data-testid="r2">
          <span>B</span>
        </CardGroupRow>
        <CardGroupRow label="Visible second" data-testid="r3">
          <span>C</span>
        </CardGroupRow>
      </CardGroup>,
    );

    const group = screen.getByTestId("filtered-group");
    expect(group.children).toHaveLength(3);
    expect(screen.getByTestId("r1").hidden).toBe(true);
    expect(screen.getByTestId("r2").hidden).toBe(false);
    expect(screen.getByTestId("r3").hidden).toBe(false);
  });
});

describe("CardGroup stylesheet contract", () => {
  const controlsCss = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "../styles/controls.css"),
    "utf8",
  );

  it("uses design tokens for card surface, border and radius", () => {
    const groupRule = controlsCss.match(/\.app-card-group\s*\{[^}]*\}/)?.[0] ?? "";
    expect(groupRule).toContain("background: var(--card)");
    expect(groupRule).toContain("border: 1px solid var(--border-soft)");
    expect(groupRule).toContain("border-radius: var(--radius-card)");
  });

  it("draws dividers only between visible sibling rows and hides [hidden] rows", () => {
    expect(controlsCss).toMatch(
      /\.app-card-group\s*>\s*:not\(\[hidden\]\)\s*~\s*\.app-card-row:not\(\[hidden\]\)\s*\{[^}]*border-top:\s*1px solid var\(--border-soft\)/,
    );
    expect(controlsCss).toMatch(/\.app-card-row\[hidden\]\s*\{[^}]*display:\s*none/);
  });
});
