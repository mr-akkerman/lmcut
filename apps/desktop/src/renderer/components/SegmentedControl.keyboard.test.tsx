// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SegmentedControl } from "./SegmentedControl";

afterEach(cleanup);

function ControlledPair() {
  const [value, setValue] = useState("a");
  return (
    <SegmentedControl
      value={value}
      onValueChange={setValue}
      ariaLabel="Pair"
      options={[
        { value: "a", label: "Alpha" },
        { value: "b", label: "Beta" },
      ]}
    />
  );
}

describe("SegmentedControl arrow-key containment", () => {
  it("swallows arrow keys on a single-option group so global shortcuts never fire", () => {
    const parentKeyDown = vi.fn();
    const windowKeyDown = vi.fn();
    window.addEventListener("keydown", windowKeyDown);

    try {
      render(
        <div onKeyDown={parentKeyDown}>
          <SegmentedControl
            value="only"
            onValueChange={() => {}}
            ariaLabel="Single option"
            options={[{ value: "only", label: "Only" }]}
          />
        </div>,
      );

      const only = screen.getByRole("radio", { name: "Only" });
      only.focus();

      for (const init of [
        { key: "ArrowLeft" },
        { key: "ArrowRight" },
        { key: "ArrowUp" },
        { key: "ArrowDown" },
        { key: "ArrowRight", shiftKey: true },
      ]) {
        const event = new KeyboardEvent("keydown", {
          ...init,
          bubbles: true,
          cancelable: true,
        });
        fireEvent(only, event);
        expect(event.defaultPrevented).toBe(true);
      }

      expect(parentKeyDown).not.toHaveBeenCalled();
      expect(windowKeyDown).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", windowKeyDown);
    }
  });

  it("swallows arrow keys when all sibling options are disabled", () => {
    const parentKeyDown = vi.fn();
    const windowKeyDown = vi.fn();
    window.addEventListener("keydown", windowKeyDown);

    try {
      render(
        <div onKeyDown={parentKeyDown}>
          <SegmentedControl
            value="active"
            onValueChange={() => {}}
            ariaLabel="One enabled option"
            options={[
              { value: "first", label: "First", disabled: true },
              { value: "active", label: "Active" },
              { value: "last", label: "Last", disabled: true },
            ]}
          />
        </div>,
      );

      const active = screen.getByRole("radio", { name: "Active" });
      active.focus();

      for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
        const event = new KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
        });
        fireEvent(active, event);
        expect(event.defaultPrevented).toBe(true);
      }

      expect(parentKeyDown).not.toHaveBeenCalled();
      expect(windowKeyDown).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", windowKeyDown);
    }
  });

  it("lets modified arrow chords and non-arrow keys bubble to ancestors", () => {
    const parentKeyDown = vi.fn();
    const windowKeyDown = vi.fn();
    window.addEventListener("keydown", windowKeyDown);

    try {
      render(
        <div onKeyDown={parentKeyDown}>
          <SegmentedControl
            value="only"
            onValueChange={() => {}}
            ariaLabel="Single option"
            options={[{ value: "only", label: "Only" }]}
          />
        </div>,
      );

      const only = screen.getByRole("radio", { name: "Only" });
      only.focus();

      const chords = [
        { key: "ArrowRight", ctrlKey: true },
        { key: "ArrowLeft", metaKey: true },
        { key: "ArrowDown", altKey: true },
        { key: "Escape" },
      ];
      for (const init of chords) {
        const event = new KeyboardEvent("keydown", {
          ...init,
          bubbles: true,
          cancelable: true,
        });
        fireEvent(only, event);
        expect(event.defaultPrevented).toBe(false);
      }

      expect(parentKeyDown).toHaveBeenCalledTimes(chords.length);
      expect(windowKeyDown).toHaveBeenCalledTimes(chords.length);
    } finally {
      window.removeEventListener("keydown", windowKeyDown);
    }
  });

  it("keeps arrow navigation working across multiple enabled options while swallowing arrows", async () => {
    const user = userEvent.setup();
    const parentKeyDown = vi.fn();

    render(
      <div onKeyDown={parentKeyDown}>
        <ControlledPair />
      </div>,
    );

    const alpha = screen.getByRole("radio", { name: "Alpha" });
    const beta = screen.getByRole("radio", { name: "Beta" });
    alpha.focus();

    await user.keyboard("{ArrowRight}");
    await waitFor(() => {
      expect(beta.getAttribute("aria-checked")).toBe("true");
      expect(document.activeElement).toBe(beta);
    });
    expect(parentKeyDown).not.toHaveBeenCalled();
  });
});

describe("SegmentedControl font-weight stability", () => {
  const controlsCss = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "../styles/controls.css"),
    "utf8",
  );

  it("keeps font-weight unchanged on [data-checked] so inline controls do not shift width", () => {
    const baseRule =
      controlsCss.match(/\.app-segmented\s*>\s*\.app-segmented-item\s*\{[^}]*\}/)?.[0] ??
      "";
    const checkedRule =
      controlsCss.match(
        /\.app-segmented\s*>\s*\.app-segmented-item\[data-checked\]\s*\{[^}]*\}/,
      )?.[0] ?? "";

    expect(baseRule).toContain("font-weight: 500");
    expect(checkedRule).not.toMatch(/\bfont-weight\s*:/);
  });
});
