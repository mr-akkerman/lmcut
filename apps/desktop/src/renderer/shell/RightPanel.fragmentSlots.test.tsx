// @vitest-environment jsdom
// Verifies RightPanel's recursive React.Fragment inspection for optional
// actions, tabsTrailing and footer slots so conditional fragments that render
// nothing never leave empty structural wrappers behind.
import { Fragment } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { SearchIcon } from "lucide-react";

import type { PillTabItem } from "@/components/PillTabs";
import i18n from "../i18n";
import { RightPanel, RightPanelIconButton } from "./RightPanel";

type TabId = "one" | "two";

const TABS: readonly PillTabItem<TabId>[] = [
  { value: "one", label: "One" },
  { value: "two", label: "Two" },
];

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
});

afterEach(() => {
  cleanup();
});

describe("RightPanel fragment-wrapped optional slots", () => {
  it("omits empty actions, tabsTrailing and footer wrappers when fragments contain no renderable content", () => {
    const show = false;
    const { rerender } = render(
      <RightPanel
        title="Tasks"
        actions={<>{show && <RightPanelIconButton icon={SearchIcon} label="Search" />}</>}
        tabs={TABS}
        activeTab="one"
        onTabChange={() => {}}
        tabsTrailing={
          <Fragment>
            <Fragment>
              {null}
              {show && <span>Extra</span>}
              {"   "}
            </Fragment>
          </Fragment>
        }
        footer={
          <>
            <>
              {show && <button type="button">Approve</button>}
              {""}
            </>
          </>
        }
      >
        <div>Body</div>
      </RightPanel>,
    );

    expect(document.querySelector(".right-panel-actions")).toBeNull();
    expect(document.querySelector(".right-panel-actions-slot")).toBeNull();
    expect(document.querySelector(".right-panel-tabs-trailing")).toBeNull();
    expect(document.querySelector(".right-panel-footer")).toBeNull();

    // When collapsible, the collapse button renders without an empty actions slot beside it.
    rerender(
      <RightPanel
        title="Tasks"
        actions={<>{show && <RightPanelIconButton icon={SearchIcon} label="Search" />}</>}
        footer={<>{show && <button type="button">Approve</button>}</>}
        collapsed={false}
        onCollapsedChange={() => {}}
      >
        <div>Body</div>
      </RightPanel>,
    );

    expect(screen.getByTestId("right-panel-toggle")).toBeTruthy();
    expect(document.querySelector(".right-panel-actions-slot")).toBeNull();
    expect(document.querySelector(".right-panel-footer")).toBeNull();
  });

  it("renders actions, tabsTrailing and footer wrappers when nested fragments hold renderable nodes", () => {
    render(
      <RightPanel
        title="Tasks"
        actions={
          <>
            <>
              <RightPanelIconButton
                icon={SearchIcon}
                label="Search"
                data-testid="fragment-action"
              />
            </>
          </>
        }
        tabs={TABS}
        activeTab="one"
        onTabChange={() => {}}
        tabsTrailing={<>{0}</>}
        footer={
          <Fragment>
            <Fragment>
              <button type="button" data-testid="fragment-footer-btn">
                Approve all
              </button>
            </Fragment>
          </Fragment>
        }
      >
        <div>Body</div>
      </RightPanel>,
    );

    expect(document.querySelector(".right-panel-actions-slot")).not.toBeNull();
    expect(screen.getByTestId("fragment-action")).toBeTruthy();
    expect(document.querySelector(".right-panel-tabs-trailing")?.textContent).toBe("0");
    expect(screen.getByTestId("right-panel-footer")).toBeTruthy();
    expect(screen.getByTestId("fragment-footer-btn")).toBeTruthy();
  });
});
