// @vitest-environment jsdom
// Standalone menu pointer-close focus policy (ADR 0041, ADR 0170), sidebar menu
// keyboard navigation / ARIA states, and content-column log console anchoring.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";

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

import { AppMenuBar } from "../app/AppMenuBar";
import {
  registerCommandProvider,
  useCommandProvider,
  type CommandDef,
} from "../commands/registry";
import { AppDialog } from "../components/AppDialog";
import i18n from "../i18n";
import { ShortcutBindingsProvider } from "../shortcuts/bindings-context";
import { ShellFrame } from "./ShellFrame";
import { SidebarMenuButton } from "./SidebarMenuButton";
import { resetShellForTests } from "./shellStore";

const here = dirname(fileURLToPath(import.meta.url));
const unregisters: Array<() => void> = [];

function provide(defs: CommandDef[]): void {
  unregisters.push(registerCommandProvider(() => defs));
}

function Harness({ withAboutDialog = false }: { withAboutDialog?: boolean } = {}) {
  const [dialogOpen, setDialogOpen] = useState(false);

  useCommandProvider(
    () =>
      withAboutDialog
        ? [
            {
              id: "openAbout",
              labelKey: "help.about",
              run: () => setDialogOpen(true),
            },
          ]
        : [],
    [withAboutDialog],
  );

  return (
    <ShortcutBindingsProvider overrides={{}}>
      <ShellFrame
        className="app"
        sidebarLabel={i18n.t("shell.sidebar.label")}
        sidebarTopBar={<SidebarMenuButton devEnabled={false} />}
        header={
          <div className="app-top-chrome">
            <AppMenuBar pong="pong" projectName="Demo film" />
          </div>
        }
        overlays={
          dialogOpen ? (
            <AppDialog
              title="Dialog title"
              panelClassName="about-panel"
              onClose={() => setDialogOpen(false)}
            >
              <button type="button" data-testid="dialog-ok">
                OK
              </button>
            </AppDialog>
          ) : null
        }
      >
        <main>
          <button type="button" data-testid="stage-control">
            Stage control
          </button>
        </main>
      </ShellFrame>
    </ShortcutBindingsProvider>
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  platformState.isMac = false;
  resetShellForTests();
});

afterEach(() => {
  cleanup();
  for (const un of unregisters.splice(0)) un();
  resetShellForTests();
});

describe("SidebarMenuButton pointer focus release and keyboard accessibility", () => {
  it("releases focus to the sidebar focus region after mouse item activation and trigger toggle", async () => {
    const save = vi.fn();
    provide([
      { id: "save", actionId: "save", labelKey: "actions.save", run: save },
    ]);

    render(<Harness />);
    const sidebar = screen.getByTestId("shell-sidebar");
    const trigger = screen.getByTestId("shell-sidebar-menu");

    // Mouse open -> submenu -> mouse item click releases focus to `.shell-sidebar`.
    trigger.focus();
    fireEvent.click(trigger, { detail: 1 });
    const rootPopup = await screen.findByTestId("shell-sidebar-menu-popup");
    fireEvent.click(within(rootPopup).getByRole("menuitem", { name: "File" }), {
      detail: 1,
    });
    const saveItem = await screen.findByRole("menuitem", { name: /Save/ });
    fireEvent.click(saveItem, { detail: 1 });

    expect(save).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(screen.queryByTestId("shell-sidebar-menu-popup")).toBeNull();
      expect(document.activeElement).toBe(sidebar);
    });

    // Clicking the trigger a second time with the mouse closes and hands focus
    // back to `.shell-sidebar` rather than leaving it on the `≡` button.
    trigger.focus();
    fireEvent.click(trigger, { detail: 1 });
    await screen.findByTestId("shell-sidebar-menu-popup");
    trigger.focus();
    fireEvent.click(trigger, { detail: 1 });
    await waitFor(() => {
      expect(screen.queryByTestId("shell-sidebar-menu-popup")).toBeNull();
      expect(document.activeElement).toBe(sidebar);
    });
  });

  it("does not steal focus from a dialog opened by a menu item", async () => {
    render(<Harness withAboutDialog />);
    const sidebar = screen.getByTestId("shell-sidebar");
    const trigger = screen.getByTestId("shell-sidebar-menu");

    trigger.focus();
    fireEvent.click(trigger, { detail: 1 });
    const rootPopup = await screen.findByTestId("shell-sidebar-menu-popup");
    fireEvent.click(within(rootPopup).getByRole("menuitem", { name: "Help" }), {
      detail: 1,
    });
    const aboutItem = await screen.findByRole("menuitem", { name: "About LMCut" });
    fireEvent.click(aboutItem, { detail: 1 });

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByTestId("shell-sidebar-menu-popup")).toBeNull();
      expect(dialog.contains(document.activeElement)).toBe(true);
    });
    expect(document.activeElement).not.toBe(sidebar);
    expect(document.activeElement).not.toBe(trigger);
  });

  it("supports keyboard navigation (Enter/ArrowDown/ArrowRight/ArrowLeft/Escape), ARIA states, and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    provide([
      { id: "save", actionId: "save", labelKey: "actions.save", run: save },
    ]);

    render(<Harness />);
    const trigger = screen.getByTestId("shell-sidebar-menu");

    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    // Enter opens the menu and Escape closes it, returning focus to `≡`.
    trigger.focus();
    await user.keyboard("{Enter}");
    const enterPopup = await screen.findByTestId("shell-sidebar-menu-popup");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    await waitFor(() => {
      expect(enterPopup.contains(document.activeElement)).toBe(true);
    });
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByTestId("shell-sidebar-menu-popup")).toBeNull();
      expect(document.activeElement).toBe(trigger);
    });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    // ArrowDown opens onto File; ArrowRight enters File submenu; ArrowLeft exits
    // back to the root menu; ArrowRight + Enter invokes Save and returns focus to `≡`.
    await user.keyboard("{ArrowDown}");
    const rootPopup = await screen.findByTestId("shell-sidebar-menu-popup");
    const fileItem = within(rootPopup).getByRole("menuitem", { name: "File" });
    await waitFor(() => {
      expect(document.activeElement).toBe(fileItem);
    });

    await user.keyboard("{ArrowRight}");
    const saveItem = await screen.findByRole("menuitem", { name: /Save/ });
    await waitFor(() => {
      expect(document.activeElement).toBe(saveItem);
    });

    await user.keyboard("{ArrowLeft}");
    await waitFor(() => {
      expect(screen.queryByRole("menuitem", { name: /Save/ })).toBeNull();
      expect(document.activeElement).toBe(fileItem);
    });

    await user.keyboard("{ArrowRight}");
    const saveItemAgain = await screen.findByRole("menuitem", { name: /Save/ });
    await waitFor(() => {
      expect(document.activeElement).toBe(saveItemAgain);
    });

    await user.keyboard("{Enter}");
    expect(save).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(screen.queryByTestId("shell-sidebar-menu-popup")).toBeNull();
      expect(document.activeElement).toBe(trigger);
    });
  });
});

describe("ProjectHeaderMenu pointer focus release", () => {
  it("does not return focus to the header project trigger on mouse selection or mouse toggle close", async () => {
    const save = vi.fn();
    provide([
      { id: "save", actionId: "save", labelKey: "actions.save", run: save },
    ]);

    render(<Harness />);
    const trigger = screen.getByTestId("header-project-menu");

    trigger.focus();
    fireEvent.click(trigger, { detail: 1 });
    const popup = await screen.findByTestId("header-project-menu-popup");
    fireEvent.click(within(popup).getByRole("menuitem", { name: /Save/ }), {
      detail: 1,
    });

    expect(save).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(screen.queryByTestId("header-project-menu-popup")).toBeNull();
      expect(document.activeElement).not.toBe(trigger);
    });

    // Clicking the trigger again with the mouse blurs it instead of leaving it focused.
    trigger.focus();
    fireEvent.click(trigger, { detail: 1 });
    await screen.findByTestId("header-project-menu-popup");
    trigger.focus();
    fireEvent.click(trigger, { detail: 1 });
    await waitFor(() => {
      expect(screen.queryByTestId("header-project-menu-popup")).toBeNull();
      expect(document.activeElement).not.toBe(trigger);
    });
  });

  it("keeps focus on an outside control when dismissed by an outside click and returns to trigger on keyboard Escape", async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    provide([
      { id: "save", actionId: "save", labelKey: "actions.save", run: save },
    ]);

    render(<Harness />);
    const trigger = screen.getByTestId("header-project-menu");
    const stageControl = screen.getByTestId("stage-control");

    // Keyboard open + Escape restores focus to the header trigger.
    trigger.focus();
    await user.keyboard("{Enter}");
    const popup = await screen.findByTestId("header-project-menu-popup");
    await waitFor(() => {
      expect(popup.contains(document.activeElement)).toBe(true);
    });
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByTestId("header-project-menu-popup")).toBeNull();
      expect(document.activeElement).toBe(trigger);
    });

    // Outside click leaves focus where the user clicked.
    fireEvent.click(trigger, { detail: 1 });
    await screen.findByTestId("header-project-menu-popup");
    fireEvent.pointerDown(stageControl);
    fireEvent.mouseDown(stageControl);
    stageControl.focus();
    fireEvent.click(stageControl, { detail: 1 });
    await waitFor(() => {
      expect(screen.queryByTestId("header-project-menu-popup")).toBeNull();
    });
    expect(document.activeElement).toBe(stageControl);
  });
});

describe("Log console anchored to .shell-content", () => {
  it("positions .log-console absolutely inside relative .shell-content above StatusBar", () => {
    const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");
    const logCss = readFileSync(resolve(here, "../styles/log.css"), "utf8");

    const shellContentRule =
      shellCss.match(/\.shell-content\s*\{[^}]*\}/)?.[0] ?? "";
    expect(shellContentRule).toContain("position: relative");

    const logConsoleRule = logCss.match(/\.log-console\s*\{[^}]*\}/)?.[0] ?? "";
    expect(logConsoleRule).toContain("position: absolute");
    expect(logConsoleRule).not.toContain("position: fixed");
  });
});
