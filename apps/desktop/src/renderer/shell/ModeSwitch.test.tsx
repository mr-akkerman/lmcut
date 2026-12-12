// @vitest-environment jsdom
// Top two mode rows of the floating sidebar (ADR 0170): Directing and Editing,
// built on SidebarRow with active accent icon, live shortcut hints/rebinds,
// persistence to shell.json, collapsed rail mode, and localization.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { isMac } from "@/platform";
import type { ShellDocument } from "../../shared/shell";
import i18n from "../i18n";
import { ShortcutBindingsProvider } from "../shortcuts/bindings-context";
import { resolveAccelerator } from "../shortcuts/match";
import type { OverrideMap } from "../shortcuts/useShortcuts";
import { ModeSwitch } from "./ModeSwitch";
import { ShellFrame } from "./ShellFrame";
import { resetShellForTests, useShell } from "./shellStore";

const mocks = vi.hoisted(() => ({
  shellSet: vi.fn<(doc: ShellDocument) => Promise<ShellDocument>>(async (d) => d),
}));

vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  shellSet: mocks.shellSet,
}));

function renderSwitch(overrides: OverrideMap = {}, collapsed = false) {
  render(
    <ShortcutBindingsProvider overrides={overrides}>
      <ModeSwitch collapsed={collapsed} />
    </ShortcutBindingsProvider>,
  );
}

const titleOf = (name: string) =>
  screen.getByRole("button", { name }).getAttribute("title");

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  resetShellForTests();
  mocks.shellSet.mockClear();
});

afterEach(() => {
  cleanup();
  resetShellForTests();
});

describe("ModeSwitch in floating sidebar", () => {
  it("renders Directing and Editing as the two top rows with active highlight, accent icon, and shortcuts", () => {
    renderSwitch();

    const group = screen.getByRole("group", { name: "Mode" });
    const buttons = Array.from(group.querySelectorAll("button"));
    expect(
      buttons.map((b) => b.querySelector(".app-sidebar-row-label")?.textContent),
    ).toEqual(["Directing", "Editing"]);

    const directing = screen.getByRole("button", { name: "Directing" });
    const editing = screen.getByRole("button", { name: "Editing" });

    // First-open mode is Editing: active highlight and accent-tinted icon.
    expect(editing.className).toContain("app-sidebar-row");
    expect(editing.getAttribute("aria-pressed")).toBe("true");
    expect(editing.hasAttribute("data-active")).toBe(true);
    expect(
      editing.querySelector(".app-sidebar-row-icon")?.className,
    ).toContain("app-sidebar-row-icon--accent");

    expect(directing.className).toContain("app-sidebar-row");
    expect(directing.getAttribute("aria-pressed")).toBe("false");
    expect(directing.hasAttribute("data-active")).toBe(false);
    expect(
      directing.querySelector(".app-sidebar-row-icon")?.className,
    ).not.toContain("app-sidebar-row-icon--accent");

    const directingKey = resolveAccelerator("Mod+1");
    const editingKey = resolveAccelerator("Mod+2");
    const modPrefix = isMac ? "Meta" : "Control";

    expect(
      directing.querySelector("kbd.app-sidebar-row-shortcut")?.textContent,
    ).toBe(directingKey);
    expect(
      directing
        .querySelector("kbd.app-sidebar-row-shortcut")
        ?.getAttribute("aria-hidden"),
    ).toBe("true");
    expect(directing.getAttribute("aria-keyshortcuts")).toBe(`${modPrefix}+1`);
    expect(titleOf("Directing")).toBe(`Directing (${directingKey})`);

    expect(
      editing.querySelector("kbd.app-sidebar-row-shortcut")?.textContent,
    ).toBe(editingKey);
    expect(editing.getAttribute("aria-keyshortcuts")).toBe(`${modPrefix}+2`);
    expect(titleOf("Editing")).toBe(`Editing (${editingKey})`);
  });

  it("switches mode, moves active state and accent icon, and persists without redundant writes", () => {
    renderSwitch();

    const directing = screen.getByRole("button", { name: "Directing" });
    const editing = screen.getByRole("button", { name: "Editing" });

    fireEvent.click(directing);
    expect(useShell.getState().doc.mode).toBe("screening");
    expect(mocks.shellSet).toHaveBeenCalledTimes(1);
    expect(mocks.shellSet).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "screening" }),
    );
    expect(directing.getAttribute("aria-pressed")).toBe("true");
    expect(directing.hasAttribute("data-active")).toBe(true);
    expect(
      directing.querySelector(".app-sidebar-row-icon")?.className,
    ).toContain("app-sidebar-row-icon--accent");
    expect(editing.getAttribute("aria-pressed")).toBe("false");
    expect(editing.hasAttribute("data-active")).toBe(false);
    expect(
      editing.querySelector(".app-sidebar-row-icon")?.className,
    ).not.toContain("app-sidebar-row-icon--accent");

    // Clicking the active mode is a no-op.
    fireEvent.click(directing);
    expect(mocks.shellSet).toHaveBeenCalledTimes(1);

    fireEvent.click(editing);
    expect(useShell.getState().doc.mode).toBe("editing");
    expect(mocks.shellSet).toHaveBeenCalledTimes(2);
    expect(mocks.shellSet).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: "editing" }),
    );
  });

  it("follows a rebind and drops shortcut, aria-keyshortcuts and tooltip key when unbound", () => {
    renderSwitch({ goToScreening: ["Mod+Alt+S"], goToEditing: [] });

    const directing = screen.getByRole("button", { name: "Directing" });
    const editing = screen.getByRole("button", { name: "Editing" });
    const rebound = resolveAccelerator("Mod+Alt+S");

    expect(
      directing.querySelector("kbd.app-sidebar-row-shortcut")?.textContent,
    ).toBe(rebound);
    expect(directing.getAttribute("aria-keyshortcuts")).toBe(
      isMac ? "Alt+Meta+S" : "Control+Alt+S",
    );
    expect(titleOf("Directing")).toBe(`Directing (${rebound})`);

    expect(editing.querySelector("kbd.app-sidebar-row-shortcut")).toBeNull();
    expect(editing.hasAttribute("aria-keyshortcuts")).toBe(false);
    expect(titleOf("Editing")).toBe("Editing");
  });

  // A keybindings file saved before the mode keys existed can hold Mod+1 or
  // Mod+2 on another action; the override owns the chord, so neither the row
  // hint nor its tooltip may claim it.
  it("shows no key for a mode whose default chord another action took by override", () => {
    renderSwitch({ seekNextMarker: ["Mod+1"], seekPrevMarker: ["Mod+2"] });

    const directing = screen.getByRole("button", { name: "Directing" });
    const editing = screen.getByRole("button", { name: "Editing" });

    expect(directing.querySelector("kbd.app-sidebar-row-shortcut")).toBeNull();
    expect(directing.hasAttribute("aria-keyshortcuts")).toBe(false);
    expect(titleOf("Directing")).toBe("Directing");

    expect(editing.querySelector("kbd.app-sidebar-row-shortcut")).toBeNull();
    expect(editing.hasAttribute("aria-keyshortcuts")).toBe(false);
    expect(titleOf("Editing")).toBe("Editing");
  });

  it("localizes the group and rows in Russian", async () => {
    await i18n.changeLanguage("ru-RU");
    renderSwitch();

    const group = screen.getByRole("group", { name: "Режим" });
    const directing = screen.getByRole("button", { name: "Режиссура" });
    const editing = screen.getByRole("button", { name: "Монтаж" });

    expect(group.contains(directing) && group.contains(editing)).toBe(true);
    expect(titleOf("Режиссура")).toBe(
      `Режиссура (${resolveAccelerator("Mod+1")})`,
    );
    expect(titleOf("Монтаж")).toBe(`Монтаж (${resolveAccelerator("Mod+2")})`);
  });

  it("supports collapsed icon-rail mode with intact accessible names, pressed state, and tooltips", () => {
    renderSwitch({}, true);

    const directing = screen.getByRole("button", { name: "Directing" });
    const editing = screen.getByRole("button", { name: "Editing" });

    expect(directing.hasAttribute("data-collapsed")).toBe(true);
    expect(directing.className).toContain("app-sidebar-row--collapsed");
    expect(editing.hasAttribute("data-collapsed")).toBe(true);
    expect(editing.getAttribute("aria-pressed")).toBe("true");
    expect(titleOf("Directing")).toBe(
      `Directing (${resolveAccelerator("Mod+1")})`,
    );
    expect(titleOf("Editing")).toBe(`Editing (${resolveAccelerator("Mod+2")})`);
  });

  it("mounts as the first block inside ShellFrame's sidebar and removes header mode-switch CSS", () => {
    render(
      <ShortcutBindingsProvider overrides={{}}>
        <ShellFrame
          sidebarLabel="Sidebar"
          sidebarBody={<ModeSwitch />}
          header={<header data-testid="content-header">Header</header>}
        >
          <div>Stage</div>
        </ShellFrame>
      </ShortcutBindingsProvider>,
    );

    const sidebar = screen.getByTestId("shell-sidebar");
    const sidebarBody = sidebar.querySelector(".shell-sidebar-body");
    const modeSwitch = screen.getByTestId("shell-mode-switch");
    const content = screen.getByTestId("shell-content");

    expect(sidebarBody?.firstElementChild).toBe(modeSwitch);
    expect(content.contains(modeSwitch)).toBe(false);

    const shellCss = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), "../styles/shell.css"),
      "utf8",
    );
    expect(shellCss).toContain(".shell-sidebar-modes");
    expect(shellCss).not.toContain(".shell-mode-switch");
    expect(shellCss).not.toContain(".shell-mode-button");
    expect(shellCss).not.toContain(".shell-mode-label");
    expect(shellCss).not.toContain('data-squeeze~="modes"');
  });
});
