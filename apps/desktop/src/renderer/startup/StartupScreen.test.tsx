// @vitest-environment jsdom
//
// The recents disclosure on the startup screen: a choice the user makes is
// remembered for the window's session (sessionStorage), so returning from the
// editor (which unmounts and remounts the screen) keeps it, while a fresh
// session opens collapsed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { shellDocumentDefaults } from "../../shared/shell";
import type { RecentEntry } from "../ipc";
import { resetShellForTests } from "../shell/shellStore";

const RECENTS: RecentEntry[] = Array.from({ length: 6 }, (_, i) => ({
  path: `/home/u/Videos/Project ${i}`,
  name: `Project ${i}`,
  last_opened: "2026-01-01T00:00:00.000Z",
}));

const ipc = vi.hoisted(() => ({
  recentsList: vi.fn(),
  keybindingsGet: vi.fn(async () => ({})),
  shellGet: vi.fn(),
  shellSet: vi.fn(async () => {}),
}));

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return { ...actual, ...ipc };
});
// Chrome around the list reaches `window.api`, which jsdom does not have.
vi.mock("@/bridge/dialog", () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("../menu/nativeMenu", () => ({ useNativeMenu: () => {} }));
vi.mock("../components/WindowControls", () => ({ WindowControls: () => null }));
vi.mock("../app/UpdateButton", () => ({ UpdateButton: () => null }));

import "../i18n";
import { StartupScreen } from "./StartupScreen";

/// Renders the screen and waits for the recents grid to load; returns the toggle.
async function renderScreen(): Promise<HTMLElement> {
  render(<StartupScreen onWorkspaceReady={() => {}} />);
  await waitFor(() => expect(shownProjects().length).toBeGreaterThan(0));
  return document.querySelector<HTMLElement>(".startup-recent-toggle")!;
}

function shownProjects(): string[] {
  return [...document.querySelectorAll(".startup-recent-name")].map(
    (el) => el.textContent ?? "",
  );
}

beforeEach(() => {
  sessionStorage.clear();
  resetShellForTests();
  ipc.recentsList.mockResolvedValue(RECENTS);
  ipc.shellGet.mockResolvedValue(shellDocumentDefaults());
  ipc.shellSet.mockClear();
});

afterEach(cleanup);

describe("recents disclosure", () => {
  it("opens collapsed in a fresh session", async () => {
    const toggle = await renderScreen();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(shownProjects().length).toBeLessThan(RECENTS.length);
  });

  it("keeps the user's expansion across a remount in the same session", async () => {
    const user = userEvent.setup();
    await user.click(await renderScreen());
    expect(shownProjects()).toHaveLength(RECENTS.length);

    cleanup();
    const toggle = await renderScreen();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(shownProjects()).toHaveLength(RECENTS.length);
  });

  it("keeps a collapse made after expanding", async () => {
    const user = userEvent.setup();
    const toggle = await renderScreen();
    await user.click(toggle);
    await user.click(toggle);

    cleanup();
    expect((await renderScreen()).getAttribute("aria-expanded")).toBe("false");
  });
});

describe("recents search", () => {
  it("narrows the list to matching projects, across collapsed ones too", async () => {
    const user = userEvent.setup();
    await renderScreen();
    await user.type(screen.getByRole("searchbox", { name: "Search projects" }), "Project 5");
    expect(shownProjects()).toEqual(["Project 5"]);

    await user.clear(screen.getByRole("searchbox", { name: "Search projects" }));
    await user.type(screen.getByRole("searchbox", { name: "Search projects" }), "nothing like it");
    expect(shownProjects()).toEqual([]);
    expect(screen.getByText("No project matches that search.")).toBeTruthy();
  });
});

describe("format row", () => {
  it("opens New project with the picked format already chosen", async () => {
    const user = userEvent.setup();
    await renderScreen();
    await user.click(screen.getByRole("button", { name: /Vertical/ }));
    const vertical = await screen.findByRole("radio", { name: "9:16 Vertical" });
    expect(vertical.getAttribute("aria-checked")).toBe("true");
  });
});

describe("recent card labels", () => {
  it("names a project by its initials and its folder by the last two segments", async () => {
    const { monogram, parentLabel } = await import("./StartupScreen");
    expect(monogram("Harbour cut")).toBe("HC");
    expect(monogram("trailer")).toBe("TR");
    expect(parentLabel("/home/u/Videos/clients/Reel")).toBe("…/Videos/clients");
    expect(parentLabel("C:\\Users\\u\\Reel")).toBe("…\\Users\\u");
  });
});
