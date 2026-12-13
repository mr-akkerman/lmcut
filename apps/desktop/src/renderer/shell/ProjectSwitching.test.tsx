// @vitest-environment jsdom
//
// Covers editor-side project switching and the modal New Project sheet
// (ADR 0170): atomic switch via `projectSwitch`, `viewState` flush before
// swap, `projectEpoch` remount only after main commits, `sameFolder` no-op,
// active-export disablement, failure recovery with dead-recent pruning and
// localized notices, and creating a new project from the editor's modal sheet.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { useEffect, useState } from "react";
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

import { WorkspaceFailure } from "../../shared/workspaceErrors";
import { viewStateDefaults, type ViewState } from "../../shared/view-state";
import type { LogEntryInput, ProjectSwitchResult, RecentEntry } from "../ipc";

const here = dirname(fileURLToPath(import.meta.url));

const RECENTS: RecentEntry[] = [
  {
    path: "/home/u/Videos/Harbour cut",
    name: "Harbour cut",
    project_id: "proj-harbour",
    last_opened: "2026-01-02T00:00:00.000Z",
  },
  {
    path: "/home/u/Videos/Night reel",
    name: "Night reel",
    project_id: "proj-night",
    last_opened: "2026-01-01T00:00:00.000Z",
  },
];

const mocks = vi.hoisted(() => ({
  recentsList: vi.fn<() => Promise<RecentEntry[]>>(),
  recentsRemove: vi.fn<(path: string) => Promise<void>>(),
  recentsLastNewProjectParent: vi.fn<() => Promise<string | null>>(),
  workspaceDir: vi.fn<() => Promise<string | null>>(),
  projectSwitch: vi.fn<(path: string) => Promise<ProjectSwitchResult>>(),
  projectNewWorkspace: vi.fn<(...args: unknown[]) => Promise<string>>(),
  viewStateGet: vi.fn<() => Promise<ViewState>>(),
  viewStateSet: vi.fn<(state: ViewState) => Promise<void>>(),
  logEmit: vi.fn<(input: LogEntryInput) => Promise<void>>(),
}));

vi.mock("@/bridge/dialog", () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("@/bridge/path", () => ({
  documentDir: vi.fn(async () => "/home/u/Documents"),
  join: vi.fn(),
  tempDir: vi.fn(),
}));
vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return {
    ...actual,
    recentsList: mocks.recentsList,
    recentsRemove: mocks.recentsRemove,
    recentsLastNewProjectParent: mocks.recentsLastNewProjectParent,
    workspaceDir: mocks.workspaceDir,
    projectSwitch: mocks.projectSwitch,
    projectNewWorkspace: mocks.projectNewWorkspace,
    viewStateGet: mocks.viewStateGet,
    viewStateSet: mocks.viewStateSet,
    logEmit: mocks.logEmit,
  };
});

import i18n from "../i18n";
import { playheadTimeUs, setPlayheadTimeUs } from "../state/playheadStore";
import { resetEditorSession } from "../state/editorSessionReset";
import { loadViewState, noteTabZoom, resetViewState } from "../state/viewState";
import {
  EditorNewProjectDialog,
  ProjectSwitchNotice,
  useProjectSwitching,
} from "./ProjectSwitching";
import { SidebarProjects } from "./SidebarProjects";

function EditorHarness({
  busy = false,
  exportActive = false,
  epoch,
  onWorkspaceReady,
  onMount,
}: {
  busy?: boolean;
  exportActive?: boolean;
  epoch: number;
  onWorkspaceReady: () => void;
  onMount: (epoch: number) => void;
}) {
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(() => {
    onMount(epoch);
  }, [epoch, onMount]);

  const switching = useProjectSwitching({
    busy,
    exportActive,
    onWorkspaceReady,
    onRefreshProjects: () => setRefreshKey((n) => n + 1),
  });

  return (
    <div data-testid="editor-root" data-epoch={String(epoch)}>
      <SidebarProjects
        currentProjectId="proj-harbour"
        currentProjectName="Harbour cut"
        onSelectProject={switching.handleSelectProject}
        onNewProject={switching.openNewProject}
        switchDisabled={switching.switchDisabled}
        refreshKey={refreshKey}
      />
      <EditorNewProjectDialog
        open={switching.newProjectOpen}
        creating={switching.creatingProject}
        disabled={busy || switching.switchingProject || exportActive}
        onClose={switching.closeNewProject}
        onCreated={switching.handleNewProjectCreated}
        onBusyChange={switching.setCreatingProject}
      />
      <ProjectSwitchNotice
        notice={switching.switchNotice}
        onDismiss={switching.dismissSwitchNotice}
      />
    </div>
  );
}

function RootHarness({
  busy = false,
  exportActive = false,
  onMount = () => {},
}: {
  busy?: boolean;
  exportActive?: boolean;
  onMount?: (epoch: number) => void;
}) {
  const [epoch, setEpoch] = useState(0);
  const handleWorkspaceReady = () => {
    resetEditorSession();
    setEpoch((n) => n + 1);
  };
  return (
    <EditorHarness
      key={epoch}
      epoch={epoch}
      busy={busy}
      exportActive={exportActive}
      onWorkspaceReady={handleWorkspaceReady}
      onMount={onMount}
    />
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  resetViewState();
  resetEditorSession();
  mocks.recentsList.mockReset().mockResolvedValue(RECENTS);
  mocks.recentsRemove.mockReset().mockResolvedValue(undefined);
  mocks.recentsLastNewProjectParent.mockReset().mockResolvedValue("/home/u/Videos");
  mocks.workspaceDir.mockReset().mockResolvedValue("/home/u/Videos/Harbour cut");
  mocks.projectSwitch.mockReset().mockResolvedValue({ switched: true });
  mocks.projectNewWorkspace.mockReset().mockResolvedValue("/home/u/Videos/Fresh");
  mocks.viewStateGet.mockReset().mockResolvedValue(viewStateDefaults());
  mocks.viewStateSet.mockReset().mockResolvedValue(undefined);
  mocks.logEmit.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  resetViewState();
  resetEditorSession();
});

describe("Editor project switching and New Project sheet", () => {
  it("flushes viewState before switching, resets session stores, and remounts the editor via projectEpoch", async () => {
    const user = userEvent.setup();
    const order: string[] = [];
    mocks.viewStateSet.mockImplementation(async () => {
      order.push("viewStateSet");
    });
    mocks.projectSwitch.mockImplementation(async (path: string) => {
      order.push(`projectSwitch:${path}`);
      return { switched: true };
    });

    const mountedEpochs: number[] = [];
    render(<RootHarness onMount={(e) => mountedEpochs.push(e)} />);
    const otherButton = await screen.findByRole("button", { name: "Night reel" });

    // Seed dirty view.json and non-zero playhead to verify flush + session reset.
    await loadViewState();
    noteTabZoom("comp-root", 220);
    setPlayheadTimeUs(5_000_000);

    await user.click(otherButton);

    await waitFor(() =>
      expect(screen.getByTestId("editor-root").getAttribute("data-epoch")).toBe("1"),
    );
    expect(order).toEqual(["viewStateSet", "projectSwitch:/home/u/Videos/Night reel"]);
    expect(mountedEpochs).toEqual([0, 1]);
    expect(playheadTimeUs()).toBe(0);
  });

  it("does not remount or reset session state when main answers { switched: false } (sameFolder no-op)", async () => {
    const user = userEvent.setup();
    mocks.projectSwitch.mockResolvedValueOnce({ switched: false });
    const mountedEpochs: number[] = [];

    render(<RootHarness onMount={(e) => mountedEpochs.push(e)} />);
    const otherButton = await screen.findByRole("button", { name: "Night reel" });
    setPlayheadTimeUs(3_000_000);

    await user.click(otherButton);
    await waitFor(() => expect(mocks.projectSwitch).toHaveBeenCalledTimes(1));

    expect(screen.getByTestId("editor-root").getAttribute("data-epoch")).toBe("0");
    expect(mountedEpochs).toEqual([0]);
    expect(playheadTimeUs()).toBe(3_000_000);
    expect(screen.queryByTestId("project-switch-notice")).toBeNull();
  });

  it("disables project rows and + while a switch is in flight or an export is active", async () => {
    const user = userEvent.setup();
    let resolveSwitch!: (v: { switched: boolean }) => void;
    mocks.projectSwitch.mockImplementationOnce(
      () =>
        new Promise<{ switched: boolean }>((resolve) => {
          resolveSwitch = resolve;
        }),
    );

    const { rerender } = render(<RootHarness />);
    const otherButton = await screen.findByRole("button", { name: "Night reel" });
    const addButton = screen.getByTestId("shell-sidebar-new-project");

    await user.click(otherButton);
    await waitFor(() => expect(otherButton.hasAttribute("disabled")).toBe(true));
    expect(addButton.hasAttribute("disabled")).toBe(true);
    // Repeated click while in-flight is ignored.
    fireEvent.click(otherButton);
    expect(mocks.projectSwitch).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSwitch({ switched: false });
    });
    await waitFor(() => expect(otherButton.hasAttribute("disabled")).toBe(false));

    // Active export disables switching and "+".
    rerender(<RootHarness exportActive />);
    expect(otherButton.hasAttribute("disabled")).toBe(true);
    expect(addButton.hasAttribute("disabled")).toBe(true);
  });

  it("keeps the editor mounted on failure, prunes dead recents, and shows a localized dismissible notice", async () => {
    const user = userEvent.setup();
    let currentRecents = [...RECENTS];
    mocks.recentsList.mockImplementation(async () => currentRecents);
    mocks.recentsRemove.mockImplementation(async (p: string) => {
      currentRecents = currentRecents.filter((e) => e.path !== p);
    });
    mocks.projectSwitch.mockRejectedValueOnce(
      new WorkspaceFailure({ error: "ProjectFolderMissing" }),
    );

    render(<RootHarness />);
    const otherButton = await screen.findByRole("button", { name: "Night reel" });

    await user.click(otherButton);

    const notice = await screen.findByTestId("project-switch-notice");
    expect(within(notice).getByRole("alert").textContent).toContain("no longer exists");
    expect(screen.getByTestId("editor-root").getAttribute("data-epoch")).toBe("0");
    expect(mocks.recentsRemove).toHaveBeenCalledWith("/home/u/Videos/Night reel");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Night reel" })).toBeNull(),
    );
    expect(mocks.logEmit).toHaveBeenCalledWith(
      expect.objectContaining({ level: "error", category: { kind: "Project" } }),
    );

    await user.click(within(notice).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("project-switch-notice")).toBeNull();
  });

  it("keeps non-dead failures in recents and localizes export-busy refusal in ru-RU", async () => {
    await i18n.changeLanguage("ru-RU");
    const user = userEvent.setup();
    mocks.projectSwitch.mockRejectedValueOnce(
      new Error(
        "Error invoking remote method 'backend:invoke': Error: An export is active; finish or discard it before editing or switching projects",
      ),
    );

    render(<RootHarness />);
    const otherButton = await screen.findByRole("button", { name: "Night reel" });
    await user.click(otherButton);

    const notice = await screen.findByTestId("project-switch-notice");
    expect(notice.textContent).toContain("Не удалось переключить проект");
    expect(notice.textContent).toContain("активный экспорт");
    expect(mocks.recentsRemove).not.toHaveBeenCalled();
    expect(screen.getByTestId("editor-root").getAttribute("data-epoch")).toBe("0");
  });

  it("opens NewProjectForm in a modal sheet over the editor, keeps the project intact on Cancel/Escape, and remounts on Create", async () => {
    const user = userEvent.setup();
    const order: string[] = [];
    mocks.viewStateSet.mockImplementation(async () => {
      order.push("viewStateSet");
    });
    mocks.projectNewWorkspace.mockImplementation(async () => {
      order.push("projectNewWorkspace");
      return "/home/u/Videos/Fresh";
    });

    render(<RootHarness />);
    const addButton = await screen.findByTestId("shell-sidebar-new-project");

    await user.click(addButton);
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    expect(dialog.classList.contains("project-create-dialog")).toBe(true);
    // Modal sheet uses AppDialog's heading, without duplicating an inline <h1>.
    expect(within(dialog).queryByRole("heading", { level: 1 })).toBeNull();
    expect(within(dialog).getByRole("heading", { level: 2, name: "New project" })).toBeTruthy();

    // Cancel keeps current project intact with no remount.
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByTestId("editor-root").getAttribute("data-epoch")).toBe("0");

    // Reopen, fill name, mark view state dirty, and submit with Mod+Enter inside the modal sheet.
    await loadViewState();
    await user.click(addButton);
    const reopened = await screen.findByRole("dialog", { name: "New project" });
    await within(reopened).findByText("/home/u/Videos");
    await user.type(within(reopened).getByLabelText("Project name"), "Fresh");
    noteTabZoom("comp-root", 180);
    await user.keyboard("{Control>}{Enter}{/Control}");

    await waitFor(() =>
      expect(screen.getByTestId("editor-root").getAttribute("data-epoch")).toBe("1"),
    );
    expect(order).toEqual(["viewStateSet", "projectNewWorkspace"]);
  });

  it("locks modal dismissal while creating a project and keeps the current project open when creation fails", async () => {
    const user = userEvent.setup();
    let rejectCreate!: (err: Error) => void;
    mocks.projectNewWorkspace.mockImplementationOnce(
      () =>
        new Promise<string>((_resolve, reject) => {
          rejectCreate = reject;
        }),
    );

    render(<RootHarness />);
    await user.click(await screen.findByTestId("shell-sidebar-new-project"));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    await within(dialog).findByText("/home/u/Videos");
    await user.type(within(dialog).getByLabelText("Project name"), "Existing");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));

    // While in-flight, Escape cannot dismiss the modal sheet.
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(
        true,
      ),
    );
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "New project" })).toBeTruthy();

    // Creation error stays inside the sheet without remounting the active project.
    await act(async () => {
      rejectCreate(new WorkspaceFailure({ error: "ProjectFolderExists" }));
    });
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toContain("already there");
    expect(screen.getByTestId("editor-root").getAttribute("data-epoch")).toBe("0");
  });

  it("keeps App.tsx and main.tsx wired for sidebar switching, modal creation, and epoch remount", () => {
    const appTsx = readFileSync(resolve(here, "../App.tsx"), "utf8");
    const mainTsx = readFileSync(resolve(here, "../main.tsx"), "utf8");

    expect(appTsx).toContain("onSelectProject={handleSelectProject}");
    expect(appTsx).toContain("onNewProject={openNewProject}");
    expect(appTsx).toContain("switchDisabled={switchDisabled}");
    expect(appTsx).toContain("<EditorNewProjectDialog");
    expect(appTsx).toContain("<ProjectSwitchNotice");
    expect(appTsx).toContain("await suspendViewState()");
    expect(appTsx).toContain("resumeViewState()");
    expect(mainTsx).toContain("resetEditorSession()");
    expect(mainTsx).toContain("setProjectEpoch((n) => n + 1)");
  });
});
