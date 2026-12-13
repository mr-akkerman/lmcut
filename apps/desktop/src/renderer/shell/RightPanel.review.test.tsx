// @vitest-environment jsdom
// Focus-region integration for RightPanel (ADR 0041, ADR 0170):
// body tabIndex omission inside focus regions so canceled pointer gestures
// commit active inputs, mouse-expand focus transfer after `data-focus-region`
// mounts, and collapse focus handoff from both the panel root and inner inputs
// without leaving a stale active focus region.
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { PillTabItem } from "@/components/PillTabs";
import { FOCUS_REGION_ATTR, pressMovesFocus } from "../focus/focusRegion";
import { activeRegion, setActiveRegion } from "../focus/focusRegionStore";
import { useFocusRegions } from "../focus/useFocusRegions";
import i18n from "../i18n";
import { RightPanel } from "./RightPanel";

// jsdom does not implement PointerEvent; alias to MouseEvent as in useFocusRegions.test.tsx.
if (typeof window !== "undefined" && !window.PointerEvent) {
  (window as unknown as Record<string, unknown>).PointerEvent = window.MouseEvent;
}

type InspectorTab = "frame" | "effects";

const INSPECTOR_TABS: readonly PillTabItem<InspectorTab>[] = [
  { value: "frame", label: "Frame" },
  { value: "effects", label: "Effects" },
];

function FocusRegionInspectorHarness({
  initialCollapsed = false,
  onInputBlur,
  onGesturePointerDown,
}: {
  initialCollapsed?: boolean;
  onInputBlur?: ((connectedAtBlur: boolean) => void) | undefined;
  onGesturePointerDown?: (() => void) | undefined;
}) {
  useFocusRegions();
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [tab, setTab] = useState<InspectorTab>("frame");

  return (
    <div>
      <button
        type="button"
        data-testid="ext-collapse"
        onClick={() => setCollapsed(true)}
      >
        Collapse
      </button>
      <button
        type="button"
        data-testid="ext-expand"
        onClick={() => setCollapsed(false)}
      >
        Expand
      </button>
      <RightPanel
        id="inspector-panel"
        data-testid="inspector-panel"
        title="Clip"
        tabs={INSPECTOR_TABS}
        activeTab={tab}
        onTabChange={setTab}
        tabsIdPrefix="inspector"
        tabPanelId="inspector-tabpanel"
        bodyTestId="inspector-body"
        collapsed={collapsed}
        onCollapsedChange={setCollapsed}
        focusRegion="attribute"
      >
        <input
          type="text"
          defaultValue="100"
          data-testid="inspector-input"
          onBlur={(e) => onInputBlur?.(e.currentTarget.isConnected)}
        />
        <span data-testid="inspector-label">Opacity</span>
        <div
          data-testid="inspector-gesture"
          onPointerDown={(e) => {
            e.preventDefault();
            onGesturePointerDown?.();
          }}
        >
          Scrub
        </div>
      </RightPanel>
    </div>
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  setActiveRegion(null);
});

afterEach(() => {
  cleanup();
  setActiveRegion(null);
});

describe("RightPanel focus-region review regressions", () => {
  it("omits body tabIndex when focusRegion is set so canceled body gestures commit active inputs", () => {
    const onInputBlur = vi.fn<(connectedAtBlur: boolean) => void>();
    const onGesturePointerDown = vi.fn();

    render(
      <FocusRegionInspectorHarness
        onInputBlur={onInputBlur}
        onGesturePointerDown={onGesturePointerDown}
      />,
    );

    const panel = screen.getByTestId("inspector-panel");
    const body = screen.getByRole("tabpanel");
    const input = screen.getByTestId("inspector-input");
    const label = screen.getByTestId("inspector-label");
    const gesture = screen.getByTestId("inspector-gesture");

    // Body remains a semantic tabpanel without creating a nested [tabindex] trap.
    expect(body.hasAttribute("tabindex")).toBe(false);
    expect(body.getAttribute("aria-labelledby")).toBe("inspector-tab-frame");
    expect(pressMovesFocus(label, panel)).toBe(false);
    expect(pressMovesFocus(gesture, panel)).toBe(false);

    // Focus input, then start a pointerdown gesture that calls preventDefault().
    act(() => {
      input.focus();
    });
    expect(document.activeElement).toBe(input);
    expect(activeRegion()).toBe("attribute");

    act(() => {
      gesture.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, cancelable: true }),
      );
    });

    expect(onGesturePointerDown).toHaveBeenCalledTimes(1);
    expect(onInputBlur).toHaveBeenCalledWith(true);
    expect(document.activeElement).toBe(panel);
    expect(activeRegion()).toBe("attribute");
  });

  it("transfers focus and activeRegion to the panel root after mouse-expanding a focusRegion panel", () => {
    render(<FocusRegionInspectorHarness initialCollapsed />);

    const panel = screen.getByTestId("inspector-panel");
    const toggle = screen.getByTestId("right-panel-toggle");

    expect(panel.hasAttribute(FOCUS_REGION_ATTR)).toBe(false);
    expect(activeRegion()).toBeNull();

    toggle.focus();
    fireEvent.click(toggle, { detail: 1 });

    expect(panel.getAttribute(FOCUS_REGION_ATTR)).toBe("attribute");
    expect(panel.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(panel);
    expect(activeRegion()).toBe("attribute");
  });

  it("does not leak a pending mouse-expand flag into a later keyboard or external expand", async () => {
    function GatedExpandHarness() {
      useFocusRegions();
      const [collapsed, setCollapsed] = useState(true);
      const [allowExpand, setAllowExpand] = useState(false);

      return (
        <div>
          <button
            type="button"
            data-testid="outside-btn"
            onClick={() => setCollapsed(false)}
          >
            External expand
          </button>
          <button
            type="button"
            data-testid="unlock-btn"
            onClick={() => setAllowExpand(true)}
          >
            Unlock
          </button>
          <RightPanel
            data-testid="gated-panel"
            title="Clip"
            collapsed={collapsed}
            onCollapsedChange={(next) => {
              if (!next && !allowExpand) return;
              setCollapsed(next);
            }}
            focusRegion="attribute"
          >
            <div>Body</div>
          </RightPanel>
        </div>
      );
    }

    render(<GatedExpandHarness />);

    const toggle = screen.getByTestId("right-panel-toggle");
    const outsideBtn = screen.getByTestId("outside-btn");

    // Ignored mouse expand still blurs toggle and drops the pending flag on microtask.
    toggle.focus();
    fireEvent.click(toggle, { detail: 1 });
    expect(document.activeElement).not.toBe(toggle);
    await act(async () => {
      await Promise.resolve();
    });

    // External expand while outside button holds focus must not steal focus to the panel.
    outsideBtn.focus();
    fireEvent.click(outsideBtn);
    expect(document.activeElement).toBe(outsideBtn);
    expect(activeRegion()).toBeNull();

    // Keyboard expand keeps focus on toggle even after a prior mouse click.
    fireEvent.click(screen.getByTestId("unlock-btn"));
    fireEvent.click(toggle, { detail: 1 });
    expect(screen.getByTestId("gated-panel").hasAttribute("data-collapsed")).toBe(true);
    toggle.focus();
    fireEvent.click(toggle, { detail: 0 });
    expect(screen.getByTestId("gated-panel").hasAttribute("data-collapsed")).toBe(false);
    expect(document.activeElement).toBe(toggle);
  });

  it("hands focus from the panel root to toggle on external collapse and clears stale activeRegion", () => {
    render(<FocusRegionInspectorHarness />);

    const panel = screen.getByTestId("inspector-panel");
    const toggle = screen.getByTestId("right-panel-toggle");

    act(() => {
      panel.focus();
    });
    expect(document.activeElement).toBe(panel);
    expect(activeRegion()).toBe("attribute");

    fireEvent.click(screen.getByTestId("ext-collapse"));

    expect(panel.hasAttribute(FOCUS_REGION_ATTR)).toBe(false);
    expect(panel.hasAttribute("tabindex")).toBe(false);
    expect(document.activeElement).toBe(toggle);
    expect(activeRegion()).toBeNull();
  });

  it("commits inner input before unmount and focuses toggle only after data-focus-region is removed", () => {
    const events: string[] = [];
    const onInputBlur = vi.fn((connectedAtBlur: boolean) => {
      events.push(`input-blur:connected=${String(connectedAtBlur)}`);
    });

    render(<FocusRegionInspectorHarness onInputBlur={onInputBlur} />);

    const panel = screen.getByTestId("inspector-panel");
    const toggle = screen.getByTestId("right-panel-toggle");
    const input = screen.getByTestId("inspector-input");

    toggle.addEventListener("focus", () => {
      events.push(
        `toggle-focus:hasRegion=${String(panel.hasAttribute(FOCUS_REGION_ATTR))}`,
      );
    });

    act(() => {
      input.focus();
    });
    expect(activeRegion()).toBe("attribute");

    fireEvent.click(screen.getByTestId("ext-collapse"));

    expect(events).toEqual([
      "input-blur:connected=true",
      "toggle-focus:hasRegion=false",
    ]);
    expect(document.activeElement).toBe(toggle);
    expect(activeRegion()).toBeNull();
  });

  it("does not re-focus toggle on mouse collapse even when panel root held focus beforehand", () => {
    render(<FocusRegionInspectorHarness />);

    const panel = screen.getByTestId("inspector-panel");
    const toggle = screen.getByTestId("right-panel-toggle");

    act(() => {
      panel.focus();
    });
    expect(document.activeElement).toBe(panel);

    fireEvent.click(toggle, { detail: 1 });

    expect(panel.hasAttribute("data-collapsed")).toBe(true);
    expect(document.activeElement).not.toBe(toggle);
    expect(document.activeElement).not.toBe(panel);
  });
});
