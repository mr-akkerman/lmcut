// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const platformState = vi.hoisted(() => ({ isMac: false }));
vi.mock("@/platform", async (importActual) => ({
  ...(await importActual<typeof import("@/platform")>()),
  get isMac() {
    return platformState.isMac;
  },
}));
vi.mock("../agent/presence", async (importActual) => ({
  ...(await importActual<typeof import("../agent/presence")>()),
  useAgentPresence: () => null,
}));
vi.mock("../state/briefsStore", async (importActual) => ({
  ...(await importActual<typeof import("../state/briefsStore")>()),
  useBriefsConsumer: () => {},
}));
vi.mock("../components/WindowControls", () => ({ WindowControls: () => null }));
vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  logEmit: vi.fn(() => Promise.resolve()),
}));

import i18n from "../i18n";
import { registerCommandProvider } from "../commands/registry";
import { AppMenuBar } from "./AppMenuBar";
import { HelpMenu } from "./HelpMenu";

const unregisters: Array<() => void> = [];

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  platformState.isMac = false;
});

afterEach(() => {
  cleanup();
  for (const un of unregisters.splice(0)) un();
});

describe("AppMenuBar quiet content header (ADR 0170)", () => {
  it("omits the in-app menu bar on macOS where the system menu bar owns all menus", () => {
    platformState.isMac = true;
    const { container } = render(<AppMenuBar pong="ok" projectName="Demo" />);
    expect(container.querySelector(".menu-bar")).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "File" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "View" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Insert" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Help" })).toBeNull();
  });

  it("omits the in-app menu bar on Windows and Linux too (moved to the sidebar menu button)", () => {
    platformState.isMac = false;
    const { container } = render(<AppMenuBar pong="ok" projectName="Demo" />);
    expect(container.querySelector(".menu-bar")).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "File" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "View" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Insert" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Help" })).toBeNull();
  });
});

describe("HelpMenu command-registry delegation", () => {
  it("dispatches Help items through registered commands when App hosts the dialogs", async () => {
    const checkForUpdates = vi.fn();
    const reportIssue = vi.fn();
    const openAbout = vi.fn();
    unregisters.push(
      registerCommandProvider(() => [
        { id: "checkForUpdates", labelKey: "help.check_updates", run: checkForUpdates },
        { id: "reportIssue", labelKey: "help.report_issue", run: reportIssue },
        { id: "openAbout", labelKey: "help.about", run: openAbout },
      ]),
    );

    render(<HelpMenu />);
    fireEvent.click(screen.getByRole("button", { name: /Help/ }));
    fireEvent.click(await screen.findByText("About LMCut"));
    expect(openAbout).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
