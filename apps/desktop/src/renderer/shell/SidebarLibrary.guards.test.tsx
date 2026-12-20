// @vitest-environment jsdom
// Guard tests for the sidebar Library section: keyboard tab navigation while
// collapsed with a maximized zone, decorative section heading a11y, and CSS
// geometry invariants (proportional inner width and stable header height).
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { ShellDocument } from "../../shared/shell";
import i18n from "../i18n";
import { drawerOpenOf, drawerTabOf } from "./drawerModel";
import { DrawerRail } from "./EditingDrawer";
import { restoreMaximizedZone, useMaximizedZone } from "./editingZones";
import { resetShellForTests, setDrawer, useShell } from "./shellStore";

vi.mock("../panels/PanelBodies", () => {
  const body = (kind: string) => () => <div data-testid={`body-${kind}`} />;
  return {
    MediaPanelBody: body("media"),
    TransitionsPanelBody: body("transitions"),
    FiltersPanelBody: body("filters"),
    CaptionPanelBody: body("caption"),
    MarkerPanelBody: body("marker"),
    RoleMixerPanelBody: body("role-mixer"),
    ShotsPanelBody: body("shots"),
    PlayheadPanelBody: body("playhead"),
    HistoryPanelBody: body("history"),
  };
});

vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  shellGet: vi.fn(),
  shellSet: vi.fn<(doc: ShellDocument) => Promise<ShellDocument>>(async (d) => d),
}));

const here = dirname(fileURLToPath(import.meta.url));

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  restoreMaximizedZone();
  resetShellForTests();
});

afterEach(() => {
  cleanup();
  restoreMaximizedZone();
  resetShellForTests();
});

describe("Sidebar Library section guards", () => {
  it("keeps a maximized zone intact when walking tabs with arrow keys while the drawer is collapsed", () => {
    setDrawer({ tab: "media", open: false });
    useMaximizedZone.setState({ region: "preview" });
    render(<DrawerRail />);

    const media = screen.getByRole("tab", { name: "Media Pool" });
    fireEvent.keyDown(media, { key: "ArrowDown" });
    expect(drawerTabOf(useShell.getState().doc)).toBe("transitions");
    expect(drawerOpenOf(useShell.getState().doc)).toBe(false);
    expect(useMaximizedZone.getState().region).toBe("preview");

    fireEvent.keyDown(screen.getByRole("tab", { name: "Transitions" }), { key: "End" });
    expect(drawerTabOf(useShell.getState().doc)).toBe("history");
    expect(useMaximizedZone.getState().region).toBe("preview");

    fireEvent.keyDown(screen.getByRole("tab", { name: "History" }), { key: "Home" });
    expect(drawerTabOf(useShell.getState().doc)).toBe("media");
    expect(useMaximizedZone.getState().region).toBe("preview");

    // When the drawer is open, arrow navigation restores a different maximized zone.
    act(() => {
      setDrawer({ tab: "media", open: true });
    });
    fireEvent.keyDown(screen.getByRole("tab", { name: "Media Pool" }), { key: "ArrowDown" });
    expect(drawerTabOf(useShell.getState().doc)).toBe("transitions");
    expect(useMaximizedZone.getState().region).toBeNull();
  });

  it("marks the visible section title aria-hidden so nav and tablist own the accessible name", () => {
    render(<DrawerRail />);

    const library = screen.getByTestId("shell-sidebar-library");
    const title = library.querySelector(".shell-sidebar-section-title");
    expect(title?.getAttribute("aria-hidden")).toBe("true");
    expect(library.getAttribute("aria-label")).toBe("Library");
    expect(screen.getByRole("tablist", { name: "Library" })).toBeTruthy();
  });

  it("keeps inner sidebar width proportional across themes and holds section header height steady", () => {
    const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");

    const sidebarRule = shellCss.match(/\.shell-sidebar\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(sidebarRule).toContain("width: calc(230 * var(--ui-px) + 2px);");

    const headerRule = shellCss.match(/\.shell-sidebar-section-header\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(headerRule).toContain("min-height: calc(36 * var(--ui-px));");

    const collapsedHeaderRule =
      shellCss.match(
        /\.shell-sidebar-library--collapsed\s*>\s*\.shell-sidebar-section-header\s*\{[^}]*\}/s,
      )?.[0] ?? "";
    expect(collapsedHeaderRule).toContain("display: none;");
  });
});
