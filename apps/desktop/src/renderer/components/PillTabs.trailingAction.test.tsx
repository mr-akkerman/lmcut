// @vitest-environment jsdom
// Shared `PillTabs` extensions: trailing action buttons rendered beside the tab
// inside one shared pill capsule (never nested inside `<button role="tab">`),
// sanitized custom `data-*` attributes, ref forwarding, and keyboard isolation.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { XIcon } from "lucide-react";

import { AppIcon } from "./AppIcon";
import { PillTabs, type PillTabItem } from "./PillTabs";

afterEach(cleanup);

describe("PillTabs trailingAction, dataAttributes and ref forwarding", () => {
  it("renders trailingAction as a sibling button inside a shared pill capsule without nesting buttons", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onCloseIntro = vi.fn();

    render(
      <PillTabs
        value="intro"
        onValueChange={onSelect}
        ariaLabel="Open compositions"
        tabs={[
          {
            value: "root",
            label: "Timeline",
            className: "custom-pill",
            dataAttributes: { "data-composition-id": "comp-root" },
          },
          {
            value: "intro",
            label: "Intro",
            className: "custom-pill",
            dataAttributes: { "data-composition-id": "comp-intro" },
            trailingAction: {
              icon: <AppIcon icon={XIcon} size="fine" aria-hidden />,
              ariaLabel: "Close Intro",
              className: "custom-close",
              testId: "close-intro",
              onClick: onCloseIntro,
            },
          },
        ]}
      />,
    );

    const rootTab = screen.getByRole("tab", { name: "Timeline" });
    const introTab = screen.getByRole("tab", { name: "Intro" });
    const closeBtn = screen.getByRole("button", { name: "Close Intro" });

    // The root pill has no trailing action, so the tab button itself carries the outer attributes.
    expect(rootTab.className).toContain("app-pill-tab");
    expect(rootTab.className).toContain("custom-pill");
    expect(rootTab.getAttribute("data-composition-id")).toBe("comp-root");

    // The closeable pill wraps the tab and its sibling action in one `.app-pill-tab-item` capsule.
    const capsule = introTab.parentElement;
    expect(capsule?.className).toContain("app-pill-tab-item");
    expect(capsule?.className).toContain("custom-pill");
    expect(capsule?.getAttribute("data-composition-id")).toBe("comp-intro");
    expect(capsule?.hasAttribute("data-active")).toBe(true);
    expect(capsule?.contains(closeBtn)).toBe(true);
    expect(introTab.contains(closeBtn)).toBe(false);
    expect(closeBtn).toBe(screen.getByTestId("close-intro"));
    expect(closeBtn.className).toContain("app-pill-tab-action");
    expect(closeBtn.className).toContain("custom-close");
    expect(closeBtn.getAttribute("title")).toBe("Close Intro");

    // Both pills match the outer selector once each.
    const outerPills = document.querySelectorAll(".custom-pill[data-composition-id]");
    expect([...outerPills].map((el) => el.getAttribute("data-composition-id"))).toEqual([
      "comp-root",
      "comp-intro",
    ]);

    // Clicking the trailing action calls its handler without re-selecting the tab.
    await user.click(closeBtn);
    expect(onCloseIntro).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("ignores reserved state attributes and non-data keys in dataAttributes", () => {
    const unsafeAttrs = {
      "data-composition-id": "comp-1",
      "data-value": "forged",
      "data-active": "forged",
      "data-disabled": "forged",
      "data-testid": "forged",
      title: "forged",
    } as unknown as PillTabItem<string>["dataAttributes"];

    render(
      <PillTabs
        value="a"
        onValueChange={() => {}}
        ariaLabel="Tabs"
        tabs={[
          { value: "a", label: "A", testId: "tab-a", dataAttributes: unsafeAttrs },
          {
            value: "b",
            label: "B",
            testId: "tab-b",
            dataAttributes: unsafeAttrs,
            trailingAction: {
              icon: <AppIcon icon={XIcon} size="fine" aria-hidden />,
              ariaLabel: "Close B",
              title: "",
              onClick: () => {},
            },
          },
        ]}
      />,
    );

    const tabA = screen.getByTestId("tab-a");
    expect(tabA.getAttribute("data-composition-id")).toBe("comp-1");
    expect(tabA.getAttribute("data-value")).toBe("a");
    expect(tabA.getAttribute("data-active")).toBe("");
    expect(tabA.hasAttribute("data-disabled")).toBe(false);
    expect(tabA.hasAttribute("title")).toBe(false);

    const tabB = screen.getByTestId("tab-b");
    const capsuleB = tabB.parentElement!;
    expect(capsuleB.getAttribute("data-composition-id")).toBe("comp-1");
    expect(capsuleB.getAttribute("data-value")).toBe("b");
    expect(capsuleB.hasAttribute("data-active")).toBe(false);
    expect(capsuleB.hasAttribute("data-disabled")).toBe(false);
    expect(capsuleB.hasAttribute("data-testid")).toBe(false);
    // Explicit `title=""` omits the fallback native tooltip on the trailing action.
    expect(screen.getByRole("button", { name: "Close B" }).hasAttribute("title")).toBe(false);
  });

  it("does not switch tabs when arrow keys are pressed on a trailing action, while keeping arrow navigation on tabs", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();

    function Host() {
      const [active, setActive] = useState("root");
      return (
        <PillTabs
          value={active}
          onValueChange={(next) => {
            setActive(next);
            onSelect(next);
          }}
          ariaLabel="Compositions"
          tabs={[
            { value: "root", label: "Timeline" },
            {
              value: "g1",
              label: "Group 1",
              trailingAction: {
                icon: <AppIcon icon={XIcon} size="fine" aria-hidden />,
                ariaLabel: "Close Group 1",
                onClick: () => {},
              },
            },
            { value: "g2", label: "Group 2", disabled: true },
          ]}
        />
      );
    }

    render(<Host />);
    const tablist = screen.getByRole("tablist", { name: "Compositions" });
    const rootTab = screen.getByRole("tab", { name: "Timeline" });
    const g1Tab = screen.getByRole("tab", { name: "Group 1" });
    const closeBtn = screen.getByRole("button", { name: "Close Group 1" });

    // Arrow keys on the trailing close button (or dispatched on the tablist while
    // the trailing action holds focus) leave focus and selection untouched.
    closeBtn.focus();
    fireEvent.keyDown(closeBtn, { key: "ArrowRight" });
    fireEvent.keyDown(closeBtn, { key: "Home" });
    fireEvent.keyDown(tablist, { key: "ArrowRight" });
    expect(document.activeElement).toBe(closeBtn);
    expect(onSelect).not.toHaveBeenCalled();

    // Arrow keys on the tabs themselves still navigate and skip disabled tabs.
    rootTab.focus();
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(g1Tab);
    expect(onSelect).toHaveBeenCalledWith("g1");

    // Events dispatched directly on the tablist still navigate while a tab is focused.
    fireEvent.keyDown(tablist, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(rootTab);
    expect(onSelect).toHaveBeenCalledWith("root");
  });

  it("disables the trailing action when the tab or action is disabled and forwards ref to the tablist", async () => {
    const user = userEvent.setup();
    const onTabDisabledClose = vi.fn();
    const onActionDisabledClose = vi.fn();
    const listRef = createRef<HTMLDivElement>();

    render(
      <PillTabs
        ref={listRef}
        value="a"
        onValueChange={() => {}}
        ariaLabel="Tabs"
        tabs={[
          {
            value: "a",
            label: "Alpha",
            trailingAction: {
              icon: <AppIcon icon={XIcon} size="fine" aria-hidden />,
              ariaLabel: "Close Alpha",
              disabled: true,
              onClick: onActionDisabledClose,
            },
          },
          {
            value: "b",
            label: "Beta",
            disabled: true,
            trailingAction: {
              icon: <AppIcon icon={XIcon} size="fine" aria-hidden />,
              ariaLabel: "Close Beta",
              onClick: onTabDisabledClose,
            },
          },
        ]}
      />,
    );

    expect(listRef.current).toBe(screen.getByRole("tablist", { name: "Tabs" }));
    const closeA = screen.getByRole("button", { name: "Close Alpha" }) as HTMLButtonElement;
    const closeB = screen.getByRole("button", { name: "Close Beta" }) as HTMLButtonElement;
    expect(closeA.disabled).toBe(true);
    expect(closeB.disabled).toBe(true);

    await user.click(closeA);
    await user.click(closeB);
    expect(onActionDisabledClose).not.toHaveBeenCalled();
    expect(onTabDisabledClose).not.toHaveBeenCalled();
  });

  it("styles pill capsules and trailing actions in controls.css with 999px radius and design tokens", () => {
    const controlsCss = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), "../styles/controls.css"),
      "utf8",
    );
    const itemRule =
      controlsCss.match(/\.app-pill-tabs\s*>\s*\.app-pill-tab-item\s*\{[^}]*\}/)?.[0] ?? "";
    expect(itemRule).toContain("border-radius: 999px");
    expect(itemRule).toContain("color: var(--muted-foreground)");

    const activeItemRule =
      controlsCss.match(
        /\.app-pill-tabs\s*>\s*\.app-pill-tab-item\[data-active\][^\{]*\{[^}]*\}/,
      )?.[0] ?? "";
    expect(activeItemRule).toContain("background: var(--hover-neutral-strong)");
    expect(activeItemRule).toContain("color: var(--foreground)");

    const actionRule =
      controlsCss.match(
        /\.app-pill-tabs\s*>\s*\.app-pill-tab-item\s*>\s*\.app-pill-tab-action\s*\{[^}]*\}/,
      )?.[0] ?? "";
    expect(actionRule).toContain("border-radius: 999px");
    expect(actionRule).toContain("color: var(--muted-foreground)");
  });

  it("marks trailing-action capsules presentational and keeps inactive trailing actions out of Tab order", () => {
    render(
      <PillTabs
        value="g1"
        onValueChange={() => {}}
        ariaLabel="Open compositions"
        tabs={[
          { value: "root", label: "Timeline" },
          {
            value: "g1",
            label: "Group 1",
            trailingAction: {
              icon: <AppIcon icon={XIcon} size="fine" aria-hidden />,
              ariaLabel: "Close Group 1",
              onClick: () => {},
            },
          },
          {
            value: "g2",
            label: "Group 2",
            trailingAction: {
              icon: <AppIcon icon={XIcon} size="fine" aria-hidden />,
              ariaLabel: "Close Group 2",
              onClick: () => {},
            },
          },
        ]}
      />,
    );

    const g1Tab = screen.getByRole("tab", { name: "Group 1" });
    const g2Tab = screen.getByRole("tab", { name: "Group 2" });
    const closeG1 = screen.getByRole("button", { name: "Close Group 1" });
    const closeG2 = screen.getByRole("button", { name: "Close Group 2" });

    expect(g1Tab.parentElement?.getAttribute("role")).toBe("presentation");
    expect(g2Tab.parentElement?.getAttribute("role")).toBe("presentation");
    expect(closeG1.getAttribute("tabindex")).toBe("0");
    expect(closeG2.getAttribute("tabindex")).toBe("-1");
  });
});
