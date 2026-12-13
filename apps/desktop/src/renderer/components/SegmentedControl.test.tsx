// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MousePointer2Icon, ScissorsIcon, TypeIcon } from "lucide-react";
import { FOCUS_REGION_ATTR } from "../focus/focusRegion";
import { AppIcon } from "./AppIcon";
import {
  SegmentedControl,
  type SegmentedControlOption,
} from "./SegmentedControl";

afterEach(cleanup);

const FPS_OPTIONS: readonly SegmentedControlOption<string>[] = [
  { value: "24", label: "24" },
  { value: "25", label: "25" },
  { value: "30", label: "30" },
  { value: "60", label: "60" },
];

function clickWithDetail(el: Element, detail: number): void {
  fireEvent(
    el,
    new MouseEvent("click", { detail, bubbles: true, cancelable: true }),
  );
}

function ControlledSegment({
  initial = "30",
  options = FPS_OPTIONS,
  onSpy,
}: {
  initial?: string | null;
  options?: readonly SegmentedControlOption<string>[];
  onSpy?: (value: string) => void;
}) {
  const [value, setValue] = useState<string | null>(initial);
  return (
    <SegmentedControl
      value={value}
      onValueChange={(next) => {
        setValue(next);
        onSpy?.(next);
      }}
      options={options}
      ariaLabel="Frame rate"
    />
  );
}

describe("SegmentedControl", () => {
  it("renders a radiogroup with one checked segment and prevents deselecting the active option", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <SegmentedControl
        value="16:9"
        onValueChange={onValueChange}
        ariaLabel="Canvas aspect"
        data-testid="aspect-seg"
        options={[
          { value: "16:9", label: "16:9" },
          { value: "9:16", label: "9:16" },
          { value: "1:1", label: "1:1" },
        ]}
      />,
    );

    const group = screen.getByRole("radiogroup", { name: "Canvas aspect" });
    expect(group).toBe(screen.getByTestId("aspect-seg"));
    expect(group.className).toContain("app-segmented");
    expect(group.dataset.size).toBe("default");

    const wide = screen.getByRole("radio", { name: "16:9" });
    const tall = screen.getByRole("radio", { name: "9:16" });
    const square = screen.getByRole("radio", { name: "1:1" });

    expect(wide.getAttribute("aria-checked")).toBe("true");
    expect(wide.hasAttribute("data-checked")).toBe(true);
    expect(wide.dataset.value).toBe("16:9");
    expect(tall.getAttribute("aria-checked")).toBe("false");
    expect(tall.hasAttribute("data-unchecked")).toBe(true);
    expect(square.getAttribute("aria-checked")).toBe("false");

    // Clicking the already-active option must stay a no-op (single-select cannot empty).
    await user.click(wide);
    expect(onValueChange).not.toHaveBeenCalled();

    // Clicking another option notifies the caller with its value.
    await user.click(tall);
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith("9:16");
  });

  it("moves focus and selection with arrow keys, wraps at ends, and keeps roving tabindex on the active option", async () => {
    const user = userEvent.setup();
    const parentKeyDown = vi.fn();
    render(
      <div onKeyDown={parentKeyDown}>
        <ControlledSegment initial="30" />
      </div>,
    );

    const r24 = screen.getByRole("radio", { name: "24" });
    const r25 = screen.getByRole("radio", { name: "25" });
    const r30 = screen.getByRole("radio", { name: "30" });
    const r60 = screen.getByRole("radio", { name: "60" });

    // Initial roving tab stop lands directly on the checked segment.
    expect(r30.tabIndex).toBe(0);
    expect(r24.tabIndex).toBe(-1);
    expect(r25.tabIndex).toBe(-1);
    expect(r60.tabIndex).toBe(-1);

    r30.focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => {
      expect(r60.getAttribute("aria-checked")).toBe("true");
      expect(document.activeElement).toBe(r60);
    });
    expect(r30.getAttribute("aria-checked")).toBe("false");

    // Wrapping past the last segment lands on the first.
    await user.keyboard("{ArrowRight}");
    await waitFor(() => {
      expect(r24.getAttribute("aria-checked")).toBe("true");
      expect(document.activeElement).toBe(r24);
    });

    // Moving backward from the first segment wraps to the last.
    await user.keyboard("{ArrowLeft}");
    await waitFor(() => {
      expect(r60.getAttribute("aria-checked")).toBe("true");
      expect(document.activeElement).toBe(r60);
    });

    // Arrow keys handled by the radiogroup must not bubble out to ancestor timeline shortcuts.
    expect(parentKeyDown).not.toHaveBeenCalled();
  });

  it("skips individually disabled options during keyboard navigation and ignores clicks on them", async () => {
    const user = userEvent.setup();
    const onSpy = vi.fn();
    render(
      <ControlledSegment
        initial="low"
        onSpy={onSpy}
        options={[
          { value: "low", label: "Low" },
          { value: "medium", label: "Medium", disabled: true },
          { value: "high", label: "High" },
        ]}
      />,
    );

    const low = screen.getByRole("radio", { name: "Low" });
    const medium = screen.getByRole("radio", { name: "Medium" });
    const high = screen.getByRole("radio", { name: "High" });

    expect(medium.getAttribute("aria-disabled")).toBe("true");
    expect(medium.hasAttribute("data-disabled")).toBe(true);

    await user.click(medium);
    expect(onSpy).not.toHaveBeenCalled();
    expect(low.getAttribute("aria-checked")).toBe("true");

    low.focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => {
      expect(high.getAttribute("aria-checked")).toBe("true");
      expect(document.activeElement).toBe(high);
    });
    expect(onSpy).toHaveBeenCalledWith("high");
  });

  it("supports group-level disabled and readOnly without firing onValueChange", async () => {
    const user = userEvent.setup();
    const onDisabledChange = vi.fn();
    const onReadOnlyChange = vi.fn();

    render(
      <>
        <SegmentedControl
          value="time"
          onValueChange={onDisabledChange}
          disabled
          ariaLabel="Disabled group"
          options={[
            { value: "time", label: "Time" },
            { value: "tracks", label: "Tracks" },
          ]}
        />
        <SegmentedControl
          value="standard"
          onValueChange={onReadOnlyChange}
          readOnly
          ariaLabel="Read-only group"
          options={[
            { value: "standard", label: "Standard" },
            { value: "wide", label: "Relaxed" },
          ]}
        />
      </>,
    );

    const disabledGroup = screen.getByRole("radiogroup", { name: "Disabled group" });
    expect(disabledGroup.getAttribute("aria-disabled")).toBe("true");
    expect(disabledGroup.hasAttribute("data-disabled")).toBe(true);

    const tracks = screen.getByRole("radio", { name: "Tracks" });
    await user.click(tracks);
    expect(onDisabledChange).not.toHaveBeenCalled();

    const readOnlyGroup = screen.getByRole("radiogroup", { name: "Read-only group" });
    expect(readOnlyGroup.getAttribute("aria-readonly")).toBe("true");
    expect(readOnlyGroup.hasAttribute("data-readonly")).toBe(true);

    const standard = screen.getByRole("radio", { name: "Standard" });
    const relaxed = screen.getByRole("radio", { name: "Relaxed" });
    await user.click(relaxed);
    standard.focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => {
      expect(document.activeElement).toBe(relaxed);
    });
    expect(onReadOnlyChange).not.toHaveBeenCalled();
    expect(standard.getAttribute("aria-checked")).toBe("true");
  });

  it("supports null value (no active segment) while keeping a tab stop and Space activation", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <SegmentedControl
        value={null}
        onValueChange={onValueChange}
        ariaLabel="Editing tools"
        options={[
          { value: "select", label: "Selection" },
          { value: "blade", label: "Blade" },
        ]}
      />,
    );

    const select = screen.getByRole("radio", { name: "Selection" });
    const blade = screen.getByRole("radio", { name: "Blade" });

    expect(select.getAttribute("aria-checked")).toBe("false");
    expect(blade.getAttribute("aria-checked")).toBe("false");
    expect(select.tabIndex).toBe(0);
    expect(blade.tabIndex).toBe(-1);

    select.focus();
    await user.keyboard(" ");
    expect(onValueChange).toHaveBeenCalledWith("select");
    expect(document.activeElement).toBe(select);
  });

  it("releases focus after a mouse click to the focus region, and keeps focus on keyboard activation", () => {
    const onValueChange = vi.fn();
    render(
      <div {...{ [FOCUS_REGION_ATTR]: "preview" }} tabIndex={-1} data-testid="preview-region">
        <SegmentedControl
          value="select"
          onValueChange={onValueChange}
          ariaLabel="Tools"
          options={[
            { value: "select", label: "Select" },
            { value: "blade", label: "Blade" },
          ]}
        />
      </div>,
    );

    const region = screen.getByTestId("preview-region");
    const blade = screen.getByRole("radio", { name: "Blade" });

    // Real pointer click (detail > 0) returns focus to the enclosing focus region.
    blade.focus();
    expect(document.activeElement).toBe(blade);
    clickWithDetail(blade, 1);
    expect(document.activeElement).toBe(region);
    expect(onValueChange).toHaveBeenCalledWith("blade");

    // Keyboard activation (synthetic click, detail === 0) keeps focus on the radio.
    onValueChange.mockClear();
    blade.focus();
    clickWithDetail(blade, 0);
    expect(document.activeElement).toBe(blade);
    expect(onValueChange).toHaveBeenCalledWith("blade");
  });

  it("keeps pointer focus on the clicked segment inside modal dialogs instead of blurring to body", () => {
    const onValueChange = vi.fn();
    render(
      <div role="dialog" aria-label="Settings">
        <SegmentedControl
          value="standard"
          onValueChange={onValueChange}
          ariaLabel="Density"
          options={[
            { value: "standard", label: "Standard" },
            { value: "wide", label: "Relaxed" },
          ]}
        />
      </div>,
    );

    const relaxed = screen.getByRole("radio", { name: "Relaxed" });
    relaxed.focus();
    clickWithDetail(relaxed, 1);
    expect(document.activeElement).toBe(relaxed);
    expect(onValueChange).toHaveBeenCalledWith("wide");
  });

  it("supports icon-only segments with ariaLabel, title, keyShortcuts, and testId", () => {
    render(
      <SegmentedControl
        value="select"
        onValueChange={() => {}}
        size="compact"
        fullWidth
        name="tool"
        aria-labelledby="tools-heading"
        aria-describedby="tools-hint"
        options={[
          {
            value: "select",
            label: <AppIcon icon={MousePointer2Icon} size="body" aria-hidden />,
            ariaLabel: "Selection",
            title: "Selection (V)",
            keyShortcuts: "V",
            testId: "tool-select",
          },
          {
            value: "blade",
            label: <AppIcon icon={ScissorsIcon} size="body" aria-hidden />,
            ariaLabel: "Blade",
            title: "Blade (C)",
            keyShortcuts: "C",
            testId: "tool-blade",
          },
          {
            value: "text",
            label: <AppIcon icon={TypeIcon} size="body" aria-hidden />,
            ariaLabel: "Text",
            title: "Text (T)",
            keyShortcuts: "T",
          },
        ]}
      />,
    );

    const group = screen.getByRole("radiogroup");
    expect(group.className).toContain("app-segmented--compact");
    expect(group.className).toContain("app-segmented--full-width");
    expect(group.dataset.size).toBe("compact");
    expect(group.getAttribute("aria-labelledby")).toBe("tools-heading");
    expect(group.getAttribute("aria-describedby")).toBe("tools-hint");

    const select = screen.getByRole("radio", { name: "Selection" });
    const blade = screen.getByRole("radio", { name: "Blade" });
    expect(select).toBe(screen.getByTestId("tool-select"));
    expect(blade).toBe(screen.getByTestId("tool-blade"));
    expect(blade.getAttribute("title")).toBe("Blade (C)");
    expect(blade.getAttribute("aria-keyshortcuts")).toBe("C");

    // Named hidden radio inputs participate in form semantics.
    const hiddenInputs = group.querySelectorAll('input[type="radio"][name="tool"]');
    expect(hiddenInputs).toHaveLength(3);
  });

  it("omits blank accessible-name attributes and forwards hidden", () => {
    render(
      <SegmentedControl
        value="a"
        onValueChange={() => {}}
        ariaLabel="   "
        aria-labelledby="  "
        aria-describedby=""
        hidden
        data-testid="hidden-seg"
        options={[
          { value: "a", label: "Alpha", ariaLabel: "   ", title: "  ", keyShortcuts: "" },
          { value: "b", label: "Beta" },
        ]}
      />,
    );

    const group = screen.getByTestId("hidden-seg");
    expect(group.hidden).toBe(true);
    expect(group.hasAttribute("aria-label")).toBe(false);
    expect(group.hasAttribute("aria-labelledby")).toBe(false);
    expect(group.hasAttribute("aria-describedby")).toBe(false);

    const alpha = group.querySelector('[data-value="a"]');
    expect(alpha?.hasAttribute("aria-label")).toBe(false);
    expect(alpha?.hasAttribute("title")).toBe(false);
    expect(alpha?.hasAttribute("aria-keyshortcuts")).toBe(false);
  });
});

describe("SegmentedControl stylesheet contract", () => {
  const controlsCss = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "../styles/controls.css"),
    "utf8",
  );

  it("uses design tokens for track, active thumb, radius and focus ring", () => {
    const trackRule = controlsCss.match(/\.app-segmented\s*\{[^}]*\}/)?.[0] ?? "";
    expect(trackRule).toContain("background: var(--surface-raised)");
    expect(trackRule).toContain("border: 1px solid var(--border-soft)");
    expect(trackRule).toContain("border-radius: var(--radius-control)");

    const checkedRule =
      controlsCss.match(/\.app-segmented\s*>\s*\.app-segmented-item\[data-checked\]\s*\{[^}]*\}/)?.[0] ??
      "";
    expect(checkedRule).toContain("background: var(--active-neutral)");
    expect(checkedRule).toContain("color: var(--foreground)");

    const focusRule =
      controlsCss.match(/\.app-segmented\s*>\s*\.app-segmented-item:focus-visible\s*\{[^}]*\}/)?.[0] ??
      "";
    expect(focusRule).toContain("box-shadow: var(--focus-ring)");
  });

  it("hides [hidden] groups and avoids double-dimming disabled items inside a disabled group", () => {
    expect(controlsCss).toMatch(/\.app-segmented\[hidden\]\s*\{[^}]*display:\s*none/);
    expect(controlsCss).toMatch(
      /\.app-segmented:not\(\[data-disabled\]\)\s*>\s*\.app-segmented-item\[data-disabled\]\s*\{[^}]*opacity:/,
    );
  });
});
