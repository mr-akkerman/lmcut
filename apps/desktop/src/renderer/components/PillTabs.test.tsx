// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FilmIcon, MusicIcon, SparklesIcon } from "lucide-react";
import { FOCUS_REGION_ATTR } from "../focus/focusRegion";
import { AppIcon } from "./AppIcon";
import {
  PillTabPanel,
  PillTabs,
  pillTabId,
  type PillTabItem,
  type PillTabsActivationMode,
  type PillTabsOrientation,
} from "./PillTabs";

afterEach(cleanup);

const PANEL_TABS: readonly PillTabItem<string>[] = [
  { value: "tasks", label: "Tasks" },
  { value: "versions", label: "Versions" },
  { value: "activity", label: "Activity" },
];

function clickWithDetail(el: Element, detail: number): void {
  fireEvent(
    el,
    new MouseEvent("click", { detail, bubbles: true, cancelable: true }),
  );
}

function ControlledPillTabs({
  initial = "tasks",
  tabs = PANEL_TABS,
  orientation = "horizontal",
  activationMode = "automatic",
  loop = true,
  onSpy,
}: {
  initial?: string | null;
  tabs?: readonly PillTabItem<string>[];
  orientation?: PillTabsOrientation;
  activationMode?: PillTabsActivationMode;
  loop?: boolean;
  onSpy?: (value: string) => void;
}) {
  const [value, setValue] = useState<string | null>(initial);
  return (
    <div>
      <PillTabs
        value={value}
        onValueChange={(next) => {
          setValue(next);
          onSpy?.(next);
        }}
        tabs={tabs}
        orientation={orientation}
        activationMode={activationMode}
        loop={loop}
        idPrefix="right-panel"
        panelId="right-panel-body"
        ariaLabel="Panel sections"
      />
      <PillTabPanel
        id="right-panel-body"
        labelledBy={value ? pillTabId("right-panel", value) : undefined}
        active
      >
        Active: {value ?? "none"}
      </PillTabPanel>
    </div>
  );
}

describe("PillTabs", () => {
  it("renders a WAI-ARIA tablist with aria-selected, ids, aria-controls, and no-op active click", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <PillTabs
        value="tasks"
        onValueChange={onValueChange}
        idPrefix="directing"
        panelId="shared-panel"
        ariaLabel="Directing column"
        data-testid="directing-tabs"
        tabs={[
          { value: "tasks", label: "Tasks", testId: "tab-tasks" },
          { value: "versions", label: "Versions", controlsId: "custom-versions-panel" },
          { value: "activity", label: "Activity", id: "explicit-activity-tab" },
        ]}
      />,
    );

    const tablist = screen.getByRole("tablist", { name: "Directing column" });
    expect(tablist).toBe(screen.getByTestId("directing-tabs"));
    expect(tablist.className).toContain("app-pill-tabs");
    expect(tablist.getAttribute("aria-orientation")).toBe("horizontal");
    expect(tablist.dataset.size).toBe("default");

    const tasks = screen.getByRole("tab", { name: "Tasks" });
    const versions = screen.getByRole("tab", { name: "Versions" });
    const activity = screen.getByRole("tab", { name: "Activity" });

    expect(tasks).toBe(screen.getByTestId("tab-tasks"));
    expect(tasks.id).toBe(pillTabId("directing", "tasks"));
    expect(tasks.getAttribute("aria-selected")).toBe("true");
    expect(tasks.getAttribute("aria-controls")).toBe("shared-panel");
    expect(tasks.hasAttribute("data-active")).toBe(true);
    expect(tasks.dataset.value).toBe("tasks");
    expect(tasks.tabIndex).toBe(0);
    expect(tasks.querySelector(".app-pill-tab-label")?.textContent).toBe("Tasks");

    expect(versions.id).toBe(pillTabId("directing", "versions"));
    expect(versions.getAttribute("aria-selected")).toBe("false");
    expect(versions.getAttribute("aria-controls")).toBe("custom-versions-panel");
    expect(versions.hasAttribute("data-active")).toBe(false);
    expect(versions.tabIndex).toBe(-1);

    expect(activity.id).toBe("explicit-activity-tab");
    expect(activity.getAttribute("aria-controls")).toBe("shared-panel");

    // Clicking the already-active tab must not re-fire onValueChange.
    await user.click(tasks);
    expect(onValueChange).not.toHaveBeenCalled();

    // Clicking an inactive tab notifies the caller with its value.
    await user.click(versions);
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith("versions");
  });

  it("navigates horizontally with ArrowLeft, ArrowRight, Home, and End in automatic mode and stops propagation", async () => {
    const user = userEvent.setup();
    const bubbledKeys: string[] = [];
    render(
      <div
        onKeyDown={(event) => {
          bubbledKeys.push(event.shiftKey ? `Shift+${event.key}` : event.key);
        }}
      >
        <ControlledPillTabs initial="tasks" />
      </div>,
    );

    const tasks = screen.getByRole("tab", { name: "Tasks" });
    const versions = screen.getByRole("tab", { name: "Versions" });
    const activity = screen.getByRole("tab", { name: "Activity" });

    tasks.focus();
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(versions);
    expect(versions.getAttribute("aria-selected")).toBe("true");
    expect(versions.tabIndex).toBe(0);
    expect(tasks.tabIndex).toBe(-1);

    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(activity);
    expect(activity.getAttribute("aria-selected")).toBe("true");

    // Wraps from last tab back to first.
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(tasks);
    expect(tasks.getAttribute("aria-selected")).toBe("true");

    // Wraps backward from first tab to last.
    await user.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(activity);
    expect(activity.getAttribute("aria-selected")).toBe("true");

    // Home jumps to first tab; pressing Home again at the first tab still stops propagation.
    await user.keyboard("{Home}");
    expect(document.activeElement).toBe(tasks);
    expect(tasks.getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{Home}");
    expect(document.activeElement).toBe(tasks);

    // End jumps to last tab; pressing End again at the last tab still stops propagation.
    await user.keyboard("{End}");
    expect(document.activeElement).toBe(activity);
    expect(activity.getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{End}");
    expect(document.activeElement).toBe(activity);

    // None of the handled tablist keys may leak to ancestor timeline shortcuts.
    expect(bubbledKeys).toEqual([]);

    // Cross-axis arrows and modified chords still pass through.
    await user.keyboard("{ArrowDown}");
    expect(bubbledKeys).toContain("ArrowDown");
    await user.keyboard("{Shift>}{ArrowLeft}{/Shift}");
    expect(bubbledKeys).toContain("Shift+ArrowLeft");
  });

  it("supports manual activation mode: arrows move focus only, Enter/Space activates, and blur restores tab stop", async () => {
    const user = userEvent.setup();
    const onSpy = vi.fn();
    render(<ControlledPillTabs initial="tasks" activationMode="manual" onSpy={onSpy} />);

    const tasks = screen.getByRole("tab", { name: "Tasks" });
    const versions = screen.getByRole("tab", { name: "Versions" });
    const activity = screen.getByRole("tab", { name: "Activity" });
    const panel = screen.getByRole("tabpanel");

    tasks.focus();
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(versions);
    expect(versions.tabIndex).toBe(0);
    expect(tasks.tabIndex).toBe(-1);
    // Selection stays on Tasks until Enter or Space is pressed.
    expect(tasks.getAttribute("aria-selected")).toBe("true");
    expect(versions.getAttribute("aria-selected")).toBe("false");
    expect(onSpy).not.toHaveBeenCalled();

    // Tabbing out of the tablist lands on the tabpanel and returns the tab stop to the active tab.
    await user.tab();
    expect(document.activeElement).toBe(panel);
    expect(tasks.tabIndex).toBe(0);
    expect(versions.tabIndex).toBe(-1);

    // Shift+Tab re-enters on the active tab (Tasks).
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(tasks);

    // Move to Activity and activate with Enter; focus stays on the tab.
    await user.keyboard("{End}");
    expect(document.activeElement).toBe(activity);
    expect(onSpy).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(onSpy).toHaveBeenCalledWith("activity");
    expect(activity.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(activity);

    // Move to Versions and activate with Space; focus stays on the tab.
    await user.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(versions);
    await user.keyboard(" ");
    expect(onSpy).toHaveBeenCalledWith("versions");
    expect(versions.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(versions);
  });

  it("clamps at bounds when loop=false and still consumes navigation keys", async () => {
    const user = userEvent.setup();
    const parentKeyDown = vi.fn();
    render(
      <div onKeyDown={parentKeyDown}>
        <ControlledPillTabs initial="tasks" loop={false} />
      </div>,
    );

    const tasks = screen.getByRole("tab", { name: "Tasks" });
    const activity = screen.getByRole("tab", { name: "Activity" });

    tasks.focus();
    await user.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(tasks);
    expect(tasks.getAttribute("aria-selected")).toBe("true");

    await user.keyboard("{End}");
    expect(document.activeElement).toBe(activity);
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(activity);
    expect(activity.getAttribute("aria-selected")).toBe("true");
    expect(parentKeyDown).not.toHaveBeenCalled();
  });

  it("supports vertical orientation with ArrowUp/ArrowDown and ignores ArrowLeft/ArrowRight", async () => {
    const user = userEvent.setup();
    const parentKeyDown = vi.fn();
    render(
      <div onKeyDown={parentKeyDown}>
        <ControlledPillTabs initial="tasks" orientation="vertical" />
      </div>,
    );

    const tablist = screen.getByRole("tablist");
    expect(tablist.getAttribute("aria-orientation")).toBe("vertical");
    expect(tablist.className).toContain("app-pill-tabs--vertical");

    const tasks = screen.getByRole("tab", { name: "Tasks" });
    const versions = screen.getByRole("tab", { name: "Versions" });
    const activity = screen.getByRole("tab", { name: "Activity" });

    tasks.focus();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(versions);
    expect(versions.getAttribute("aria-selected")).toBe("true");

    await user.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(tasks);
    await user.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(activity);
    expect(parentKeyDown).not.toHaveBeenCalled();

    // Horizontal arrows are not consumed in vertical orientation.
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(activity);
    expect(parentKeyDown).toHaveBeenCalledTimes(1);
  });

  it("reverses horizontal arrow direction in RTL layouts", async () => {
    const user = userEvent.setup();
    render(
      <div dir="rtl">
        <ControlledPillTabs initial="tasks" />
      </div>,
    );

    const tasks = screen.getByRole("tab", { name: "Tasks" });
    const versions = screen.getByRole("tab", { name: "Versions" });
    const activity = screen.getByRole("tab", { name: "Activity" });

    tasks.focus();
    await user.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(versions);
    expect(versions.getAttribute("aria-selected")).toBe("true");

    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(tasks);
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(activity);
  });

  it("skips disabled tabs on arrows, Home, and End, ignores clicks on them, and handles single enabled tab", async () => {
    const user = userEvent.setup();
    const parentKeyDown = vi.fn();
    const onSpy = vi.fn();
    render(
      <div onKeyDown={parentKeyDown}>
        <ControlledPillTabs
          initial="time"
          onSpy={onSpy}
          tabs={[
            { value: "frame", label: "Frame", disabled: true },
            { value: "time", label: "Time" },
            { value: "audio", label: "Audio", disabled: true },
            { value: "effects", label: "Effects" },
            { value: "captions", label: "Captions", disabled: true },
          ]}
        />
      </div>,
    );

    const frame = screen.getByRole("tab", { name: "Frame" }) as HTMLButtonElement;
    const time = screen.getByRole("tab", { name: "Time" }) as HTMLButtonElement;
    const audio = screen.getByRole("tab", { name: "Audio" }) as HTMLButtonElement;
    const effects = screen.getByRole("tab", { name: "Effects" }) as HTMLButtonElement;
    const captions = screen.getByRole("tab", { name: "Captions" }) as HTMLButtonElement;

    expect(frame.disabled).toBe(true);
    expect(frame.tabIndex).toBe(-1);
    expect(audio.disabled).toBe(true);
    expect(audio.hasAttribute("data-disabled")).toBe(true);

    await user.click(audio);
    expect(onSpy).not.toHaveBeenCalled();

    time.focus();
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(effects);
    expect(onSpy).toHaveBeenCalledWith("effects");

    // Home skips leading disabled Frame; End skips trailing disabled Captions.
    await user.keyboard("{Home}");
    expect(document.activeElement).toBe(time);
    await user.keyboard("{End}");
    expect(document.activeElement).toBe(effects);
    expect(captions.disabled).toBe(true);
    expect(parentKeyDown).not.toHaveBeenCalled();
  });

  it("consumes arrow keys even when only one tab is enabled", async () => {
    const user = userEvent.setup();
    const parentKeyDown = vi.fn();
    const onValueChange = vi.fn();
    render(
      <div onKeyDown={parentKeyDown}>
        <PillTabs
          value="only"
          onValueChange={onValueChange}
          ariaLabel="Single tab"
          tabs={[
            { value: "only", label: "Only" },
            { value: "off", label: "Off", disabled: true },
          ]}
        />
      </div>,
    );

    const only = screen.getByRole("tab", { name: "Only" });
    only.focus();
    await user.keyboard("{ArrowRight}{ArrowLeft}{Home}{End}");
    expect(document.activeElement).toBe(only);
    expect(onValueChange).not.toHaveBeenCalled();
    expect(parentKeyDown).not.toHaveBeenCalled();
  });

  it("keeps a valid roving tab stop across external value changes, null/disabled values, and disabled tablists", () => {
    const tabs: PillTabItem<string>[] = [
      { value: "frame", label: "Frame" },
      { value: "time", label: "Time" },
      { value: "audio", label: "Audio", disabled: true },
    ];
    const { rerender } = render(
      <PillTabs value="audio" onValueChange={() => {}} ariaLabel="Inspector" tabs={tabs} />,
    );

    const frame = screen.getByRole("tab", { name: "Frame" }) as HTMLButtonElement;
    const time = screen.getByRole("tab", { name: "Time" }) as HTMLButtonElement;
    const audio = screen.getByRole("tab", { name: "Audio" }) as HTMLButtonElement;

    // Selected tab is disabled -> tab stop falls back to first enabled tab.
    expect(audio.getAttribute("aria-selected")).toBe("true");
    expect(audio.tabIndex).toBe(-1);
    expect(frame.tabIndex).toBe(0);
    expect(time.tabIndex).toBe(-1);

    // Null value -> tab stop stays on first enabled tab.
    rerender(
      <PillTabs value={null} onValueChange={() => {}} ariaLabel="Inspector" tabs={tabs} />,
    );
    expect(frame.tabIndex).toBe(0);
    expect(time.tabIndex).toBe(-1);

    // External value update moves tab stop while unfocused.
    rerender(
      <PillTabs value="time" onValueChange={() => {}} ariaLabel="Inspector" tabs={tabs} />,
    );
    expect(time.tabIndex).toBe(0);
    expect(frame.tabIndex).toBe(-1);

    // Whole tablist disabled -> no tab holds tabIndex=0.
    rerender(
      <PillTabs
        value="time"
        onValueChange={() => {}}
        disabled
        ariaLabel="Inspector"
        tabs={tabs}
      />,
    );
    const tablist = screen.getByRole("tablist");
    expect(tablist.getAttribute("aria-disabled")).toBe("true");
    expect(tablist.hasAttribute("data-disabled")).toBe(true);
    expect(frame.disabled).toBe(true);
    expect(time.disabled).toBe(true);
    expect(frame.tabIndex).toBe(-1);
    expect(time.tabIndex).toBe(-1);
    expect(audio.tabIndex).toBe(-1);
  });

  it("releases focus back to the focus region on mouse click and preserves focus on keyboard activation", () => {
    const onValueChange = vi.fn();
    render(
      <div {...{ [FOCUS_REGION_ATTR]: "attribute" }} tabIndex={-1} data-testid="inspector-region">
        <PillTabs
          value="frame"
          onValueChange={onValueChange}
          ariaLabel="Inspector tabs"
          tabs={[
            { value: "frame", label: "Frame" },
            { value: "time", label: "Time" },
          ]}
        />
      </div>,
    );

    const region = screen.getByTestId("inspector-region");
    const time = screen.getByRole("tab", { name: "Time" });

    // Real pointer click (detail > 0) returns focus to the enclosing focus region.
    time.focus();
    expect(document.activeElement).toBe(time);
    clickWithDetail(time, 1);
    expect(document.activeElement).toBe(region);
    expect(onValueChange).toHaveBeenCalledWith("time");

    // Keyboard click (detail === 0) preserves focus on the tab.
    onValueChange.mockClear();
    time.focus();
    clickWithDetail(time, 0);
    expect(document.activeElement).toBe(time);
    expect(onValueChange).toHaveBeenCalledWith("time");
  });

  it("supports icons, badges, compact size, tooltips, context menus, and per-tab keydown hooks", async () => {
    const user = userEvent.setup();
    const onContextMenu = vi.fn();
    const onTabKeyDown = vi.fn((event: KeyboardEvent<HTMLButtonElement>) => {
      if (event.shiftKey && event.key === "F10") {
        event.preventDefault();
      }
    });
    const onValueChange = vi.fn();

    render(
      <PillTabs
        value="all"
        onValueChange={onValueChange}
        size="compact"
        aria-labelledby="filter-heading"
        aria-describedby="filter-hint"
        tabs={[
          {
            value: "all",
            label: "All",
            icon: <AppIcon icon={SparklesIcon} size="caption" aria-hidden />,
            badge: 12,
          },
          {
            value: "video",
            label: "Video",
            icon: <AppIcon icon={FilmIcon} size="caption" aria-hidden />,
            badge: 0,
            title: "Video clips",
            ariaHasPopup: "menu",
            keyShortcuts: "Shift+F10",
            onContextMenu,
            onKeyDown: onTabKeyDown,
          },
          {
            value: "audio",
            label: <AppIcon icon={MusicIcon} size="caption" aria-hidden />,
            ariaLabel: "Audio only",
            badge: false,
          },
        ]}
      />,
    );

    const tablist = screen.getByRole("tablist");
    expect(tablist.className).toContain("app-pill-tabs--compact");
    expect(tablist.dataset.size).toBe("compact");
    expect(tablist.getAttribute("aria-labelledby")).toBe("filter-heading");
    expect(tablist.getAttribute("aria-describedby")).toBe("filter-hint");

    const all = screen.getByRole("tab", { name: /All/ });
    expect(all.querySelector(".app-pill-tab-icon")?.getAttribute("aria-hidden")).toBe("true");
    expect(all.querySelector(".app-pill-tab-badge")?.textContent).toBe("12");

    const video = screen.getByRole("tab", { name: /Video/ });
    expect(video.getAttribute("title")).toBe("Video clips");
    expect(video.getAttribute("aria-haspopup")).toBe("menu");
    expect(video.getAttribute("aria-keyshortcuts")).toBe("Shift+F10");
    expect(video.querySelector(".app-pill-tab-badge")?.textContent).toBe("0");

    const audio = screen.getByRole("tab", { name: "Audio only" });
    expect(audio.querySelector(".app-pill-tab-badge")).toBeNull();

    fireEvent.contextMenu(video);
    expect(onContextMenu).toHaveBeenCalledTimes(1);

    video.focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    expect(onTabKeyDown).toHaveBeenCalled();
  });

  it("ignores keyboard events bubbling through React from portals outside the tablist", () => {
    const onValueChange = vi.fn();
    render(
      <PillTabs
        value="a"
        onValueChange={onValueChange}
        ariaLabel="Compositions"
        tabs={[
          {
            value: "a",
            label: (
              <>
                <span>Film</span>
                {createPortal(
                  <button type="button" data-testid="portal-menu-item">
                    Close
                  </button>,
                  document.body,
                )}
              </>
            ),
          },
          { value: "b", label: "Intro" },
        ]}
      />,
    );

    const portalItem = screen.getByTestId("portal-menu-item");
    portalItem.focus();
    fireEvent.keyDown(portalItem, { key: "ArrowRight" });
    expect(onValueChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(portalItem);
  });

  it("omits blank ARIA attributes and forwards hidden", () => {
    render(
      <PillTabs
        value="a"
        onValueChange={() => {}}
        ariaLabel="   "
        aria-labelledby="  "
        aria-describedby=""
        panelId="   "
        idPrefix="   "
        hidden
        data-testid="hidden-tabs"
        tabs={[
          {
            value: "a",
            label: "Alpha",
            ariaLabel: "  ",
            title: "",
            controlsId: "   ",
            keyShortcuts: " ",
          },
          { value: "b", label: "Beta" },
        ]}
      />,
    );

    const tablist = screen.getByTestId("hidden-tabs");
    expect(tablist.hidden).toBe(true);
    expect(tablist.hasAttribute("aria-label")).toBe(false);
    expect(tablist.hasAttribute("aria-labelledby")).toBe(false);
    expect(tablist.hasAttribute("aria-describedby")).toBe(false);

    const alpha = tablist.querySelector('[data-value="a"]');
    expect(alpha?.hasAttribute("aria-label")).toBe(false);
    expect(alpha?.hasAttribute("title")).toBe(false);
    expect(alpha?.hasAttribute("aria-controls")).toBe(false);
    expect(alpha?.hasAttribute("aria-keyshortcuts")).toBe(false);
    expect(alpha?.id).toBeTruthy();
  });
});

describe("PillTabPanel", () => {
  it("unmounts inactive panels by default and preserves mounted hidden panels when keepMounted is set", () => {
    const { rerender } = render(
      <>
        <PillTabPanel id="p-tasks" labelledBy="t-tasks" active>
          Tasks body
        </PillTabPanel>
        <PillTabPanel id="p-versions" labelledBy="t-versions" active={false}>
          Versions body
        </PillTabPanel>
        <PillTabPanel
          id="p-activity"
          aria-labelledby="t-activity"
          active={false}
          keepMounted
          data-testid="kept-panel"
        >
          Activity body
        </PillTabPanel>
      </>,
    );

    const activePanel = screen.getByRole("tabpanel");
    expect(activePanel.id).toBe("p-tasks");
    expect(activePanel.getAttribute("aria-labelledby")).toBe("t-tasks");
    expect(activePanel.tabIndex).toBe(0);
    expect(activePanel.hidden).toBe(false);
    expect(activePanel.hasAttribute("data-active")).toBe(true);

    // Non-keepMounted inactive panel is not rendered in DOM.
    expect(document.getElementById("p-versions")).toBeNull();

    // keepMounted inactive panel stays mounted, hidden, and out of Tab order.
    const kept = screen.getByTestId("kept-panel");
    expect(kept.hidden).toBe(true);
    expect(kept.tabIndex).toBe(-1);
    expect(kept.getAttribute("aria-labelledby")).toBe("t-activity");
    expect(kept.hasAttribute("data-active")).toBe(false);

    // Keep the Fragment tree shape so React updates the mounted panel in place
    // rather than unmounting the whole Fragment on root-type change.
    rerender(
      <>
        <PillTabPanel id="p-tasks" labelledBy="t-tasks" active={false}>
          Tasks body
        </PillTabPanel>
        <PillTabPanel id="p-versions" labelledBy="t-versions" active={false}>
          Versions body
        </PillTabPanel>
        <PillTabPanel
          id="p-activity"
          aria-labelledby="t-activity"
          active
          keepMounted
          data-testid="kept-panel"
        >
          Activity body
        </PillTabPanel>
      </>,
    );
    expect(document.getElementById("p-tasks")).toBeNull();
    expect(screen.getByTestId("kept-panel")).toBe(kept);
    expect(kept.hidden).toBe(false);
    expect(kept.tabIndex).toBe(0);
    expect(kept.hasAttribute("data-active")).toBe(true);
  });
});

describe("PillTabs stylesheet contract", () => {
  const controlsCss = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "../styles/controls.css"),
    "utf8",
  );

  it("uses design tokens and 999px pill radius with ellipsis-safe labels", () => {
    const tabRule =
      controlsCss.match(/\.app-pill-tabs\s*>\s*\.app-pill-tab\s*\{[^}]*\}/)?.[0] ?? "";
    expect(tabRule).toContain("border-radius: 999px");
    expect(tabRule).toContain("color: var(--muted-foreground)");
    expect(tabRule).toContain("font-size: var(--font-size-body)");
    expect(tabRule).toContain("overflow: hidden");

    const activeRule =
      controlsCss.match(/\.app-pill-tabs\s*>\s*\.app-pill-tab\[data-active\]\s*\{[^}]*\}/)?.[0] ??
      "";
    expect(activeRule).toContain("background: var(--hover-neutral-strong)");
    expect(activeRule).toContain("color: var(--foreground)");

    const focusRule =
      controlsCss.match(/\.app-pill-tabs\s*>\s*\.app-pill-tab:focus-visible\s*\{[^}]*\}/)?.[0] ??
      "";
    expect(focusRule).toContain("box-shadow: var(--focus-ring)");

    const labelRule =
      controlsCss.match(
        /\.app-pill-tabs\s*>\s*\.app-pill-tab\s*>\s*\.app-pill-tab-label\s*\{[^}]*\}/,
      )?.[0] ?? "";
    expect(labelRule).toContain("text-overflow: ellipsis");
    expect(labelRule).toContain("overflow: hidden");
  });

  it("hides [hidden] tablists and panels and avoids double-dimming disabled tabs", () => {
    expect(controlsCss).toMatch(/\.app-pill-tabs\[hidden\]\s*\{[^}]*display:\s*none/);
    expect(controlsCss).toMatch(/\.app-pill-panel\[hidden\]\s*\{[^}]*display:\s*none/);
    expect(controlsCss).toMatch(
      /\.app-pill-tabs:not\(\[data-disabled\]\)\s*>\s*\.app-pill-tab:disabled\s*\{[^}]*opacity:/,
    );
  });
});
