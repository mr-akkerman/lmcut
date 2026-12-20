// @vitest-environment jsdom
//
// StartupScreen on the shared floating-sidebar shell (ADR 0170): sidebar rows
// for New project, Open project…, Recents, and bottom utilities (Settings,
// Report an Issue, Update); buttonless hero, format tiles and searchable
// recents grid in content; folder drag-and-drop and CSS band contracts.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { shellDocumentDefaults } from "../../shared/shell";
import type { UpdateStatus } from "../../shared/updates";
import type { RecentEntry } from "../ipc";
import { resetShellForTests } from "../shell/shellStore";

const RECENTS: RecentEntry[] = [
  {
    path: "/home/u/Videos/clients/Harbour cut",
    name: "Harbour cut",
    last_opened: new Date(Date.now() - 5 * 60_000).toISOString(),
  },
  {
    path: "/home/u/Videos/Reel",
    name: "Reel",
    last_opened: new Date(Date.now() - 2 * 3_600_000).toISOString(),
  },
];

const mocks = vi.hoisted(() => {
  let dropCallback: ((path: string) => void) | null = null;
  let noticedUpdate: UpdateStatus | null = null;
  return {
    openDialog: vi.fn(),
    recentsList: vi.fn(),
    recentsRemove: vi.fn(async () => {}),
    recentsLastNewProjectParent: vi.fn(async () => "/home/u/Videos"),
    projectOpen: vi.fn(async () => {}),
    keybindingsGet: vi.fn(async () => ({})),
    shellGet: vi.fn(),
    shellSet: vi.fn(async () => {}),
    onProjectFolderDropped: vi.fn((cb: (path: string) => void) => {
      dropCallback = cb;
      return () => {
        if (dropCallback === cb) dropCallback = null;
      };
    }),
    emitDrop(path: string) {
      dropCallback?.(path);
    },
    getNoticedUpdate: () => noticedUpdate,
    setNoticedUpdate(next: UpdateStatus | null) {
      noticedUpdate = next;
    },
  };
});

vi.mock("@/bridge/dialog", () => ({
  open: mocks.openDialog,
  save: vi.fn(),
}));
vi.mock("@/bridge/path", () => ({
  documentDir: vi.fn(async () => "/home/u/Documents"),
  join: vi.fn(),
  tempDir: vi.fn(),
}));
vi.mock("@/bridge/startup", () => ({
  onProjectFolderDropped: mocks.onProjectFolderDropped,
}));
vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return {
    ...actual,
    recentsList: mocks.recentsList,
    recentsRemove: mocks.recentsRemove,
    recentsLastNewProjectParent: mocks.recentsLastNewProjectParent,
    projectOpen: mocks.projectOpen,
    keybindingsGet: mocks.keybindingsGet,
    shellGet: mocks.shellGet,
    shellSet: mocks.shellSet,
  };
});
vi.mock("../menu/nativeMenu", () => ({ useNativeMenu: () => {} }));
vi.mock("../components/WindowControls", () => ({
  WindowControls: () => <div data-testid="window-controls-stub" />,
}));
vi.mock("../settings/decodeComponentStore", () => ({
  wireDecodeComponent: vi.fn(async () => {}),
}));
// Settings open in a window of their own (ADR 0178).
const settingsWindow = vi.hoisted(() => ({ open: vi.fn(async () => {}) }));
vi.mock("../settings/settingsWindowHost", () => ({
  openSettingsWindow: settingsWindow.open,
  useKeybindingsFromSettingsWindow: () => {},
  usePublishSettingsContext: () => {},
}));
vi.mock("../app/DiagnosticReport", () => ({
  DiagnosticReport: ({ onClose }: { onClose: () => void }) => (
    <div role="dialog" aria-label="Report an Issue">
      <button type="button" onClick={onClose}>
        Close report
      </button>
    </div>
  ),
}));
vi.mock("../app/UpdateDialog", () => ({
  UpdateDialog: ({ onClose }: { onClose: () => void }) => (
    <div role="dialog" aria-label="Updates">
      <button type="button" onClick={onClose}>
        Close updates
      </button>
    </div>
  ),
}));
vi.mock("../app/updateStatus", async (importActual) => {
  const actual = await importActual<typeof import("../app/updateStatus")>();
  return {
    ...actual,
    useNoticedUpdate: () => mocks.getNoticedUpdate(),
  };
});

import i18n from "../i18n";
import { StartupScreen } from "./StartupScreen";

beforeEach(async () => {
  sessionStorage.clear();
  resetShellForTests();
  await i18n.changeLanguage("en-US");
  mocks.openDialog.mockReset();
  mocks.recentsList.mockReset().mockResolvedValue(RECENTS);
  mocks.recentsRemove.mockReset().mockResolvedValue(undefined);
  mocks.projectOpen.mockReset().mockResolvedValue(undefined);
  mocks.keybindingsGet.mockReset().mockResolvedValue({});
  mocks.shellGet.mockReset().mockResolvedValue(shellDocumentDefaults());
  mocks.shellSet.mockReset().mockResolvedValue(undefined);
  mocks.onProjectFolderDropped.mockClear();
  mocks.setNoticedUpdate(null);
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("StartupScreen on the shared shell", () => {
  it("renders inside ShellFrame with a quiet content header and buttonless hero", async () => {
    render(<StartupScreen onWorkspaceReady={() => {}} />);
    await waitFor(() =>
      expect(screen.getAllByTestId("startup-sidebar-recent")).toHaveLength(2),
    );

    const sidebar = screen.getByTestId("shell-sidebar");
    const content = screen.getByTestId("shell-content");
    expect(sidebar.getAttribute("data-focus-region")).toBe("sidebar");
    expect(screen.getByTestId("shell-sidebar-topbar").hasAttribute("data-drag-region")).toBe(true);

    // Quiet content header keeps drag-region, wordmark and caption controls;
    // retired titlebar, locale toggle and editor .app-header are absent.
    const header = screen.getByTestId("startup-header");
    expect(content.contains(header)).toBe(true);
    expect(header.hasAttribute("data-drag-region")).toBe(true);
    expect(header.textContent).toContain("LMCut");
    expect(within(header).getByTestId("window-controls-stub")).toBeTruthy();
    expect(document.querySelector(".startup-titlebar")).toBeNull();
    expect(document.querySelector(".startup-locale-toggle")).toBeNull();
    expect(document.querySelector(".app-header")).toBeNull();

    // Hero carries heading + subtitle without project action buttons.
    const hero = document.querySelector(".startup-hero")!;
    expect(hero).not.toBeNull();
    expect(within(hero as HTMLElement).getByRole("heading", { level: 1, name: "LMCut" })).toBeTruthy();
    expect(within(hero as HTMLElement).queryAllByRole("button")).toEqual([]);
  });

  it("places New project, Open project… and Recents rows in the sidebar and opens projects from them", async () => {
    const user = userEvent.setup();
    const onReady = vi.fn();
    mocks.openDialog.mockResolvedValue("/home/u/Videos/Picked");

    render(<StartupScreen onWorkspaceReady={onReady} />);
    await waitFor(() =>
      expect(screen.getAllByTestId("startup-sidebar-recent")).toHaveLength(2),
    );

    const sidebar = screen.getByTestId("shell-sidebar");
    const newRow = within(sidebar).getByRole("button", { name: "New project" });
    const openRow = within(sidebar).getByRole("button", { name: "Open project…" });
    expect(newRow.getAttribute("aria-keyshortcuts")).toMatch(/^(Meta|Control)\+N$/);
    expect(openRow.getAttribute("aria-keyshortcuts")).toMatch(/^(Meta|Control)\+O$/);

    // Clicking Open project… picks a folder and advances to the editor.
    await user.click(openRow);
    await waitFor(() => expect(mocks.projectOpen).toHaveBeenCalledWith("/home/u/Videos/Picked"));
    expect(onReady).toHaveBeenCalledTimes(1);

    // Sidebar recent rows show name, shortened parent folder and relative time.
    const recentRows = within(sidebar).getAllByTestId("startup-sidebar-recent");
    expect(recentRows[0]!.textContent).toContain("Harbour cut");
    expect(recentRows[0]!.textContent).toContain("…/Videos/clients");

    await user.click(recentRows[1]!);
    await waitFor(() => expect(mocks.projectOpen).toHaveBeenCalledWith("/home/u/Videos/Reel"));
    expect(onReady).toHaveBeenCalledTimes(2);

    // Clicking New project renders the form inline in the content pane (no modal dialog).
    await user.click(newRow);
    const content = screen.getByTestId("shell-content");
    expect(await within(content).findByTestId("new-project-form")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "New project" })).toBeNull();
    expect(newRow.hasAttribute("data-active")).toBe(true);
    expect(newRow.getAttribute("aria-current")).toBe("page");
  });

  it("omits the sidebar Recents section when there are no recent projects yet", async () => {
    mocks.recentsList.mockResolvedValue([]);
    render(<StartupScreen onWorkspaceReady={() => {}} />);

    await screen.findByText("No recent projects yet.");
    expect(screen.queryByTestId("startup-sidebar-recents")).toBeNull();
    // Only the content empty state renders the message (no duplicate text).
    expect(screen.getAllByText("No recent projects yet.")).toHaveLength(1);
  });

  it("collapses and expands the sidebar via the topbar button and persists in shellStore", async () => {
    const user = userEvent.setup();
    render(<StartupScreen onWorkspaceReady={() => {}} />);
    await waitFor(() => expect(mocks.shellGet).toHaveBeenCalledTimes(1));

    const sidebar = screen.getByTestId("shell-sidebar");
    const toggle = screen.getByTestId("shell-sidebar-toggle");
    expect(sidebar.hasAttribute("data-collapsed")).toBe(false);

    await user.click(toggle);
    expect(sidebar.hasAttribute("data-collapsed")).toBe(true);
    expect(mocks.shellSet).toHaveBeenCalledWith(
      expect.objectContaining({
        zones: expect.objectContaining({
          "shell.sidebar": expect.objectContaining({ collapsed: true }),
        }),
      }),
    );

    await user.click(toggle);
    expect(sidebar.hasAttribute("data-collapsed")).toBe(false);
  });

  it("places Settings, Report an Issue and Update in the sidebar footer", async () => {
    const user = userEvent.setup();
    mocks.setNoticedUpdate({ phase: "available", version: "9.9.0" });
    mocks.keybindingsGet.mockResolvedValue({ openSettings: ["Mod+Shift+Comma"] });

    render(<StartupScreen onWorkspaceReady={() => {}} />);
    const footer = document.querySelector<HTMLElement>(".shell-sidebar-footer")!;
    expect(footer).not.toBeNull();

    const updateRow = within(footer).getByTestId("startup-sidebar-update");
    const reportRow = within(footer).getByRole("button", { name: "Report an Issue…" });
    const settingsRow = within(footer).getByRole("button", { name: "Settings" });

    expect(updateRow.classList.contains("startup-update-toggle")).toBe(true);
    expect(updateRow.textContent).toContain("9.9.0");
    expect(updateRow.querySelector(".app-sidebar-row-dot--accent")).not.toBeNull();

    // Live keybinding override reflects on the Settings footer row.
    await waitFor(() =>
      expect(settingsRow.getAttribute("aria-keyshortcuts")).toMatch(/^(Meta|Control)\+Shift\+,$/),
    );

    await user.click(updateRow);
    expect(await screen.findByRole("dialog", { name: "Updates" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close updates" }));

    await user.click(reportRow);
    expect(await screen.findByRole("dialog", { name: "Report an Issue" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close report" }));

    await user.click(settingsRow);
    expect(settingsWindow.open).toHaveBeenCalledWith("general");
  });

  it("preserves folder drag-and-drop and ignores drops while a dialog is open", async () => {
    const user = userEvent.setup();
    const onReady = vi.fn();
    render(<StartupScreen onWorkspaceReady={onReady} />);
    await waitFor(() => expect(mocks.onProjectFolderDropped).toHaveBeenCalled());

    const screenRoot = document.querySelector<HTMLElement>(".startup-screen")!;
    fireEvent.dragEnter(screenRoot, { dataTransfer: { types: ["Files"] } });
    expect(screen.getByText("Drop to open the project")).toBeTruthy();
    fireEvent.dragLeave(screenRoot, { dataTransfer: { types: ["Files"] } });
    expect(screen.queryByText("Drop to open the project")).toBeNull();

    // Dropping a project.json opens its enclosing project folder.
    await act(async () => {
      mocks.emitDrop("/home/u/Videos/Dropped/project.json");
    });
    await waitFor(() =>
      expect(mocks.projectOpen).toHaveBeenCalledWith("/home/u/Videos/Dropped"),
    );
    expect(onReady).toHaveBeenCalledTimes(1);

    // While a modal dialog owns the screen, drops do nothing.
    await user.click(screen.getByRole("button", { name: "Report an Issue…" }));
    expect(await screen.findByRole("dialog", { name: "Report an Issue" })).toBeTruthy();
    mocks.projectOpen.mockClear();
    await act(async () => {
      mocks.emitDrop("/home/u/Videos/Ignored");
    });
    expect(mocks.projectOpen).not.toHaveBeenCalled();

    // Even a self-owned dialog (UpdateDialog, outside overlayOpen) blocks drops.
    mocks.setNoticedUpdate({ phase: "available", version: "9.9.0" });
    await user.click(screen.getByRole("button", { name: "Close report" }));
    await user.click(screen.getByTestId("startup-sidebar-update"));
    expect(await screen.findByRole("dialog", { name: "Updates" })).toBeTruthy();
    await act(async () => {
      mocks.emitDrop("/home/u/Videos/IgnoredUnderUpdate");
    });
    expect(mocks.projectOpen).not.toHaveBeenCalled();
  });

  it("localizes startup sidebar copy in en-US and ru-RU", async () => {
    render(<StartupScreen onWorkspaceReady={() => {}} />);
    await waitFor(() =>
      expect(screen.getAllByTestId("startup-sidebar-recent")).toHaveLength(2),
    );
    expect(screen.getByTestId("startup-sidebar-actions").getAttribute("aria-label")).toBe(
      "Project actions",
    );

    await act(async () => {
      await i18n.changeLanguage("ru-RU");
    });
    expect(screen.getByTestId("startup-sidebar-actions").getAttribute("aria-label")).toBe(
      "Действия с проектами",
    );
    expect(screen.getByRole("button", { name: "Новый проект" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Открыть проект…" })).toBeTruthy();
  });

  it("removes retired titlebar/hero-action CSS and aligns .startup-header to the shell band", () => {
    const startupCss = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), "../styles/startup.css"),
      "utf8",
    );
    expect(startupCss).not.toContain(".startup-titlebar");
    expect(startupCss).not.toContain(".startup-locale-toggle");
    expect(startupCss).not.toContain(".startup-actions");
    expect(startupCss).toMatch(/\.startup-header\s*\{[^}]*min-height:\s*var\(--app-chrome-height\)/s);
    expect(startupCss).toMatch(/\.startup-header\s*\{[^}]*border-bottom:\s*1px solid var\(--border-soft\)/s);
  });
});
