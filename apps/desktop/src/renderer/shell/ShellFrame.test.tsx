// @vitest-environment jsdom
// Floating sidebar window frame (ADR 0170): sidebar on the left of the content
// column, drag-region on the sidebar top bar, collapsed rail state, and CSS
// contracts keeping macOS traffic lights enclosed inside the sidebar without
// duplicating their inset in the content header.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import i18n from "../i18n";
import { ShellFrame } from "./ShellFrame";

function readRendererCss(relativePath: string): string {
  return readFileSync(
    fileURLToPath(new URL(relativePath, import.meta.url)),
    "utf8",
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
});
afterEach(() => cleanup());

describe("ShellFrame", () => {
  it("places the floating sidebar landmark before the content column", () => {
    render(
      <ShellFrame
        className="app"
        sidebarLabel="Sidebar"
        sidebarBody={<div data-testid="nav-item">Items</div>}
        header={<header data-testid="content-header">Header</header>}
        footer={<div data-testid="content-footer">Footer</div>}
      >
        <main data-testid="content-main">Stage</main>
      </ShellFrame>,
    );

    const frame = document.querySelector(".shell-frame.app");
    expect(frame).not.toBeNull();

    const sidebar = screen.getByRole("complementary", { name: "Sidebar" });
    const content = screen.getByTestId("shell-content");

    // Sidebar precedes content in DOM and visual flex order (left of content).
    expect(
      sidebar.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(sidebar.contains(screen.getByTestId("nav-item"))).toBe(true);
    expect(content.contains(screen.getByTestId("content-header"))).toBe(true);
    expect(content.contains(screen.getByTestId("content-main"))).toBe(true);
    expect(content.contains(screen.getByTestId("content-footer"))).toBe(true);
  });

  it("marks only the sidebar top bar as a window drag region", () => {
    render(
      <ShellFrame
        sidebarLabel="Sidebar"
        sidebarTopBar={<button type="button">Collapse</button>}
        sidebarBody={<button type="button">Mode</button>}
      >
        <div>Body</div>
      </ShellFrame>,
    );

    const sidebar = screen.getByTestId("shell-sidebar");
    const topbar = screen.getByTestId("shell-sidebar-topbar");
    const content = screen.getByTestId("shell-content");

    expect(topbar.hasAttribute("data-drag-region")).toBe(true);
    expect(sidebar.hasAttribute("data-drag-region")).toBe(false);
    expect(content.hasAttribute("data-drag-region")).toBe(false);
    // Interactive controls placed in the top bar stay inside it so preload's
    // `[data-drag-region] :where(button, ...)` rule keeps them clickable.
    expect(topbar.contains(screen.getByRole("button", { name: "Collapse" }))).toBe(true);
  });

  it("omits the sidebar footer container when no renderable footer is provided", () => {
    const { rerender } = render(
      <ShellFrame sidebarLabel="Sidebar" sidebarFooter={[false, null, "   "]}>
        <div>Body</div>
      </ShellFrame>,
    );
    expect(document.querySelector(".shell-sidebar-footer")).toBeNull();

    rerender(
      <ShellFrame
        sidebarLabel="Sidebar"
        sidebarFooter={<button type="button">Settings</button>}
      >
        <div>Body</div>
      </ShellFrame>,
    );
    const footer = document.querySelector(".shell-sidebar-footer");
    expect(footer).not.toBeNull();
    expect(footer?.contains(screen.getByRole("button", { name: "Settings" }))).toBe(true);
  });

  it("exposes collapsed icon-rail state and keeps overlays inside the frame root", () => {
    render(
      <ShellFrame
        sidebarLabel="Sidebar"
        sidebarCollapsed
        overlays={<div data-testid="overlay-slot">Overlay</div>}
      >
        <div>Body</div>
      </ShellFrame>,
    );

    const sidebar = screen.getByTestId("shell-sidebar");
    expect(sidebar.classList.contains("shell-sidebar--collapsed")).toBe(true);
    expect(sidebar.hasAttribute("data-collapsed")).toBe(true);

    const frame = document.querySelector(".shell-frame")!;
    const content = screen.getByTestId("shell-content");
    const overlay = screen.getByTestId("overlay-slot");
    expect(frame.contains(overlay)).toBe(true);
    expect(sidebar.contains(overlay)).toBe(false);
    expect(content.contains(overlay)).toBe(false);
  });

  it("localizes the sidebar landmark label in en-US and ru-RU", async () => {
    expect(i18n.t("shell.sidebar.label")).toBe("Sidebar");
    await i18n.changeLanguage("ru-RU");
    expect(i18n.t("shell.sidebar.label")).toBe("Боковая панель");
  });

  it("wires CSS overlay env vars onto the sidebar and removes traffic-light inset from .app-header", () => {
    const shellCss = readRendererCss("../styles/shell.css");
    const appCss = readRendererCss("../styles/app.css");

    // Sidebar floats with rounded card chrome and clears macOS traffic lights via env().
    expect(shellCss).toMatch(/\.shell-sidebar\s*\{[^}]*border-radius:\s*var\(--radius-card\)/s);
    expect(shellCss).toMatch(
      /\.shell-sidebar-topbar\s*\{[^}]*env\(titlebar-area-x,\s*0px\)/s,
    );
    // Collapsed rail keeps the macOS traffic-light band enclosed outside fullscreen
    // and stacks topbar controls below env(titlebar-area-height).
    expect(shellCss).toMatch(
      /\.shell-sidebar--collapsed\s*\{[^}]*env\(titlebar-area-x,\s*0px\)/s,
    );
    expect(shellCss).toMatch(
      /\.shell-sidebar--collapsed\s*>\s*\.shell-sidebar-topbar\s*\{[^}]*env\(titlebar-area-height,\s*0px\)/s,
    );
    // Content header sits right of the sidebar, so it must not duplicate the
    // macOS traffic-light left inset.
    const appHeaderBlock = appCss.match(/\.app-header\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(appHeaderBlock).not.toContain("titlebar-area-x");
  });
});
