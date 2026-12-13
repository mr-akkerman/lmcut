// @vitest-environment jsdom
// Regression tests for standalone menu keyboard-to-dialog focus handoff and
// submenu sibling-switch focus isolation (ADR 0041, ADR 0170).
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

const unregisters: Array<() => void> = [];

function provide(defs: CommandDef[]): void {
  unregisters.push(registerCommandProvider(() => defs));
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => queueMicrotask(resolve));
}

function DialogHarness() {
  const [dialogOpen, setDialogOpen] = useState(false);

  useCommandProvider(
    () => [
      {
        id: "createCheckpoint",
        labelKey: "actions.create_checkpoint",
        run: () => setDialogOpen(true),
      },
      {
        id: "export",
        labelKey: "actions.export",
        run: () => setDialogOpen(true),
      },
    ],
    [],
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
              title="Prompt"
              panelClassName="new-project-panel"
              onClose={() => setDialogOpen(false)}
            >
              <input
                type="text"
                data-testid="dialog-autofocus-input"
                aria-label="Prompt input"
                autoFocus
              />
            </AppDialog>
          ) : null
        }
      >
        <main>Stage</main>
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

describe("Keyboard activation opening an autoFocus dialog", () => {
  it("keeps focus inside the dialog input when opened by Enter from SidebarMenuButton", async () => {
    const user = userEvent.setup();
    render(<DialogHarness />);

    const trigger = screen.getByTestId("shell-sidebar-menu");
    trigger.focus();
    await user.keyboard("{ArrowDown}");

    const rootPopup = await screen.findByTestId("shell-sidebar-menu-popup");
    const fileItem = within(rootPopup).getByRole("menuitem", { name: "File" });
    await waitFor(() => {
      expect(document.activeElement).toBe(fileItem);
    });

    await user.keyboard("{ArrowDown}");
    const editItem = within(rootPopup).getByRole("menuitem", { name: "Edit" });
    await waitFor(() => {
      expect(document.activeElement).toBe(editItem);
    });

    await user.keyboard("{ArrowRight}");
    const checkpointItem = await screen.findByRole("menuitem", {
      name: i18n.t("actions.create_checkpoint"),
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(checkpointItem);
    });

    await user.keyboard("{Enter}");
    const input = await screen.findByTestId("dialog-autofocus-input");
    await waitFor(() => {
      expect(screen.queryByTestId("shell-sidebar-menu-popup")).toBeNull();
      expect(screen.getByRole("dialog")).toBeTruthy();
      expect(document.activeElement).toBe(input);
    });

    await flushMicrotasks();
    expect(document.activeElement).toBe(input);
    expect(document.activeElement).not.toBe(trigger);
  });

  it("keeps focus inside the dialog input when opened by Enter from ProjectHeaderMenu", async () => {
    const user = userEvent.setup();
    render(<DialogHarness />);

    const trigger = screen.getByTestId("header-project-menu");
    trigger.focus();
    await user.keyboard("{ArrowDown}");

    const popup = await screen.findByTestId("header-project-menu-popup");
    const exportItem = within(popup).getByRole("menuitem", {
      name: i18n.t("actions.export"),
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(exportItem);
    });

    await user.keyboard("{Enter}");
    const input = await screen.findByTestId("dialog-autofocus-input");
    await waitFor(() => {
      expect(screen.queryByTestId("header-project-menu-popup")).toBeNull();
      expect(screen.getByRole("dialog")).toBeTruthy();
      expect(document.activeElement).toBe(input);
    });

    await flushMicrotasks();
    expect(document.activeElement).toBe(input);
    expect(document.activeElement).not.toBe(trigger);
  });
});

describe("SubMenu finalFocus whitelist", () => {
  it("does not pull DOM focus back to File when switching to sibling submenu Edit", async () => {
    provide([
      { id: "save", actionId: "save", labelKey: "actions.save", run: vi.fn() },
      {
        id: "createCheckpoint",
        labelKey: "actions.create_checkpoint",
        run: vi.fn(),
      },
    ]);

    render(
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
        >
          <main>Stage</main>
        </ShellFrame>
      </ShortcutBindingsProvider>,
    );

    const trigger = screen.getByTestId("shell-sidebar-menu");
    trigger.focus();
    fireEvent.click(trigger, { detail: 1 });
    const rootPopup = await screen.findByTestId("shell-sidebar-menu-popup");
    const fileItem = within(rootPopup).getByRole("menuitem", { name: "File" });
    const editItem = within(rootPopup).getByRole("menuitem", { name: "Edit" });

    fireEvent.click(fileItem, { detail: 1 });
    await screen.findByRole("menuitem", { name: /Save/ });

    // Switching to sibling Edit dismisses File with `reason === "sibling-open"`.
    fireEvent.mouseEnter(editItem);
    fireEvent.mouseMove(editItem);
    editItem.focus();
    fireEvent.click(editItem, { detail: 1 });

    const checkpointItem = await screen.findByRole("menuitem", {
      name: i18n.t("actions.create_checkpoint"),
    });
    await waitFor(() => {
      expect(screen.queryByRole("menuitem", { name: /Save/ })).toBeNull();
    });
    await flushMicrotasks();

    const editMenu = checkpointItem.closest('[role="menu"]');
    expect(document.activeElement).not.toBe(fileItem);
    expect(
      document.activeElement === editItem ||
        (document.activeElement !== null &&
          editMenu?.contains(document.activeElement) === true),
    ).toBe(true);
  });

  it("still returns focus to the submenu trigger on keyboard Escape", async () => {
    const user = userEvent.setup();
    provide([
      { id: "save", actionId: "save", labelKey: "actions.save", run: vi.fn() },
    ]);

    render(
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
        >
          <main>Stage</main>
        </ShellFrame>
      </ShortcutBindingsProvider>,
    );

    const trigger = screen.getByTestId("shell-sidebar-menu");
    trigger.focus();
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

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("menuitem", { name: /Save/ })).toBeNull();
      expect(document.activeElement).toBe(fileItem);
    });
  });
});
