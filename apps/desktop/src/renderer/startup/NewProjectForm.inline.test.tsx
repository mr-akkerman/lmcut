// @vitest-environment jsdom
//
// Inline NewProjectForm inside StartupScreen's content area (ADR 0170):
// no modal dialog, CardGroup form cards with format tiles, shared
// SegmentedControl for resolution and frame rate (with NTSC rates behind
// More…), right-side summary, keyboard shortcuts, and sidebar/drop coexistence.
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
import { WorkspaceFailure } from "../../shared/workspaceErrors";
import type { RecentEntry } from "../ipc";
import { resetShellForTests } from "../shell/shellStore";

const RECENTS: RecentEntry[] = [
  {
    path: "/home/u/Videos/Harbour cut",
    name: "Harbour cut",
    last_opened: "2026-01-01T00:00:00.000Z",
  },
];

const mocks = vi.hoisted(() => {
  let dropCallback: ((path: string) => void) | null = null;
  return {
    openDialog: vi.fn(),
    recentsList: vi.fn(),
    recentsRemove: vi.fn(async () => {}),
    recentsLastNewProjectParent: vi.fn(),
    projectNewWorkspace: vi.fn(),
    projectOpen: vi.fn(),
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
    projectNewWorkspace: mocks.projectNewWorkspace,
    projectOpen: mocks.projectOpen,
    keybindingsGet: mocks.keybindingsGet,
    shellGet: mocks.shellGet,
    shellSet: mocks.shellSet,
  };
});
vi.mock("../menu/nativeMenu", () => ({ useNativeMenu: () => {} }));
vi.mock("../components/WindowControls", () => ({ WindowControls: () => null }));
vi.mock("../app/UpdateButton", () => ({ UpdateButton: () => null }));
vi.mock("../settings/decodeComponentStore", () => ({
  wireDecodeComponent: vi.fn(async () => {}),
}));
vi.mock("../settings/SettingsPanel", () => ({
  SettingsPanel: ({ onClose }: { onClose: () => void }) => (
    <div
      role="dialog"
      aria-label="Settings"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <button type="button" onClick={onClose}>
        Close settings
      </button>
    </div>
  ),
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

import i18n from "../i18n";
import { NewProjectForm, StartupScreen } from "./StartupScreen";

beforeEach(async () => {
  sessionStorage.clear();
  resetShellForTests();
  await i18n.changeLanguage("en-US");
  mocks.openDialog.mockReset();
  mocks.recentsList.mockReset().mockResolvedValue(RECENTS);
  mocks.recentsRemove.mockReset().mockResolvedValue(undefined);
  mocks.recentsLastNewProjectParent.mockReset().mockResolvedValue("/home/u/Videos");
  mocks.projectNewWorkspace.mockReset().mockResolvedValue("/home/u/Videos/Demo");
  mocks.projectOpen.mockReset().mockResolvedValue(undefined);
  mocks.keybindingsGet.mockReset().mockResolvedValue({});
  mocks.shellGet.mockReset().mockResolvedValue(shellDocumentDefaults());
  mocks.shellSet.mockReset().mockResolvedValue(undefined);
  mocks.onProjectFolderDropped.mockClear();
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("NewProjectForm inline primitives and keyboard", () => {
  it("renders inline without a dialog using CardGroup, format tiles, shared SegmentedControls and a right summary", async () => {
    const user = userEvent.setup();
    render(<NewProjectForm onCancel={() => {}} onCreated={() => {}} />);
    await screen.findByText("/home/u/Videos");

    // No modal dialog wrapper.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector(".app-dialog")).toBeNull();

    const form = screen.getByTestId("new-project-form");
    expect(within(form).getByRole("heading", { level: 1, name: "New project" })).toBeTruthy();
    expect(form.querySelectorAll(".app-card-group").length).toBe(2);

    // Resolution and Frame rate both use the shared SegmentedControl.
    const resolutionSeg = screen.getByTestId("new-project-resolution");
    const fpsSeg = screen.getByTestId("new-project-fps");
    expect(resolutionSeg.classList.contains("app-segmented")).toBe(true);
    expect(fpsSeg.classList.contains("app-segmented")).toBe(true);

    // Arrow navigation inside the Resolution SegmentedControl updates the summary.
    const res1080 = within(resolutionSeg).getByRole("radio", { name: "1080p (1920 × 1080)" });
    res1080.focus();
    await user.keyboard("{ArrowRight}");
    const res1440 = within(resolutionSeg).getByRole("radio", { name: "1440p (2560 × 1440)" });
    await waitFor(() => expect(res1440.getAttribute("aria-checked")).toBe("true"));
    expect(screen.getByTestId("new-project-summary").textContent).toContain("2560 × 1440");

    // More… expands NTSC rates in the same SegmentedControl; Fewer collapses them
    // back while an integer rate is selected; picking an NTSC rate hides More/Fewer.
    const moreBtn = screen.getByRole("button", { name: "More…" });
    expect(moreBtn.getAttribute("aria-expanded")).toBe("false");
    await user.click(moreBtn);
    const fewerBtn = screen.getByRole("button", { name: "Fewer" });
    expect(fewerBtn.getAttribute("aria-expanded")).toBe("true");
    expect(within(fpsSeg).getByRole("radio", { name: "23.976 fps (NTSC film)" })).toBeTruthy();

    await user.click(fewerBtn);
    expect(within(fpsSeg).queryByRole("radio", { name: "23.976 fps (NTSC film)" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "More…" }));
    await user.click(within(fpsSeg).getByRole("radio", { name: "59.94 fps (NTSC)" }));
    expect(screen.queryByRole("button", { name: "Fewer" })).toBeNull();
    expect(screen.queryByRole("button", { name: "More…" })).toBeNull();
    expect(screen.getByTestId("new-project-summary").textContent).toContain("59.94 fps");
  });

  it("supports Escape to cancel and Mod+Enter to create even after clicking a segment releases focus", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onCreated = vi.fn();
    render(<NewProjectForm onCancel={onCancel} onCreated={onCreated} />);
    await screen.findByText("/home/u/Videos");

    await user.type(screen.getByLabelText("Project name"), "Demo");

    // Clicking a segment calls blurAfterMouseActivation; Mod+Enter still submits.
    const res4k = screen.getByRole("radio", { name: "4K (3840 × 2160)" });
    fireEvent(res4k, new MouseEvent("click", { detail: 1, bubbles: true, cancelable: true }));
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(mocks.projectNewWorkspace).toHaveBeenCalledTimes(1));
    expect(mocks.projectNewWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({
        canvas: { width: 3840, height: 2160, fpsNum: 60, fpsDen: 1 },
      }),
    );
    expect(onCreated).toHaveBeenCalledTimes(1);

    // Escape cancels back to startup home.
    cleanup();
    onCancel.mockReset();
    render(<NewProjectForm onCancel={onCancel} onCreated={onCreated} />);
    await screen.findByText("/home/u/Videos");
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("lets Custom AppNumberField consume Escape first without cancelling the whole form", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<NewProjectForm onCancel={onCancel} onCreated={() => {}} />);
    await screen.findByText("/home/u/Videos");

    await user.click(screen.getByRole("radio", { name: "Custom" }));
    const widthInput = screen.getByLabelText("Width");
    await user.clear(widthInput);
    await user.type(widthInput, "1200");
    await user.keyboard("{Escape}");

    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByTestId("new-project-summary").textContent).toContain("1920 × 1080");
  });
});

describe("StartupScreen inline NewProjectForm integration", () => {
  it("swaps content inline between Startup home and New project, preserving in-progress edits on repeated sidebar clicks", async () => {
    const user = userEvent.setup();
    render(<StartupScreen onWorkspaceReady={() => {}} />);
    await waitFor(() =>
      expect(screen.getAllByTestId("startup-sidebar-recent")).toHaveLength(1),
    );

    const sidebar = screen.getByTestId("shell-sidebar");
    const content = screen.getByTestId("shell-content");
    const newRow = within(sidebar).getByTestId("startup-sidebar-new-project");

    await user.click(newRow);
    const form = await within(content).findByTestId("new-project-form");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(newRow.hasAttribute("data-active")).toBe(true);
    expect(newRow.getAttribute("aria-current")).toBe("page");
    expect(document.querySelector(".startup-hero")).toBeNull();

    // Typing a name and clicking the active New project row again keeps the draft.
    const nameInput = within(form).getByLabelText("Project name") as HTMLInputElement;
    await user.type(nameInput, "Work in progress");
    await user.click(newRow);
    expect(nameInput.value).toBe("Work in progress");

    // Cancel returns to the Startup home screen.
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("new-project-form")).toBeNull();
    expect(document.querySelector(".startup-hero")).not.toBeNull();
    expect(newRow.hasAttribute("data-active")).toBe(false);
    expect(newRow.hasAttribute("aria-current")).toBe(false);
  });

  it("keeps sidebar Open/Recents, folder drops and Settings modal working alongside the inline form", async () => {
    const user = userEvent.setup();
    const onReady = vi.fn();
    render(<StartupScreen onWorkspaceReady={onReady} />);
    await waitFor(() =>
      expect(screen.getAllByTestId("startup-sidebar-recent")).toHaveLength(1),
    );

    const sidebar = screen.getByTestId("shell-sidebar");
    await user.click(within(sidebar).getByTestId("startup-sidebar-new-project"));
    await screen.findByTestId("new-project-form");
    await user.type(screen.getByLabelText("Project name"), "Keep me");

    // Opening Settings over the inline form does not close the form on Escape.
    await user.click(screen.getByTestId("startup-sidebar-settings"));
    const settingsDialog = await screen.findByRole("dialog", { name: "Settings" });
    await user.keyboard("{Escape}");
    // Settings stays modal-owned; closing it via its Close button leaves the inline form intact.
    if (screen.queryByRole("dialog", { name: "Settings" })) {
      await user.click(within(settingsDialog).getByRole("button", { name: "Close settings" }));
    }
    expect(screen.getByTestId("new-project-form")).toBeTruthy();
    expect((screen.getByLabelText("Project name") as HTMLInputElement).value).toBe("Keep me");

    // A failed sidebar Open surfaces its alert inside the inline view.
    mocks.openDialog.mockResolvedValue("/home/u/NotAProject");
    mocks.projectOpen.mockRejectedValueOnce(
      new WorkspaceFailure({ error: "NotProjectFolder" }),
    );
    await user.click(within(sidebar).getByTestId("startup-sidebar-open-project"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("isn't an LMCut project");

    // Folder drop still works while the inline form is active.
    mocks.projectOpen.mockResolvedValueOnce(undefined);
    await act(async () => {
      mocks.emitDrop("/home/u/Videos/Dropped");
    });
    await waitFor(() =>
      expect(mocks.projectOpen).toHaveBeenCalledWith("/home/u/Videos/Dropped"),
    );
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it("disables sibling sidebar actions and blocks Escape while workspace creation is in-flight", async () => {
    const user = userEvent.setup();
    let resolveCreate!: (value: string) => void;
    mocks.projectNewWorkspace.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveCreate = resolve;
        }),
    );
    const onReady = vi.fn();
    render(<StartupScreen onWorkspaceReady={onReady} />);
    await waitFor(() =>
      expect(screen.getAllByTestId("startup-sidebar-recent")).toHaveLength(1),
    );

    const sidebar = screen.getByTestId("shell-sidebar");
    await user.click(within(sidebar).getByTestId("startup-sidebar-new-project"));
    await screen.findByText("/home/u/Videos");
    await user.type(screen.getByLabelText("Project name"), "Slow project");
    await user.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() =>
      expect(within(sidebar).getByTestId("startup-sidebar-open-project").hasAttribute("disabled")).toBe(
        true,
      ),
    );
    expect(within(sidebar).getByTestId("startup-sidebar-recent").hasAttribute("disabled")).toBe(true);

    // Escape cannot cancel while creation is running.
    await user.keyboard("{Escape}");
    expect(screen.getByTestId("new-project-form")).toBeTruthy();

    await act(async () => {
      resolveCreate("/home/u/Videos/Slow project");
    });
    await waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));
  });

  it("disables the inline form and blocks Mod+Enter and Escape while a sidebar project open is in-flight", async () => {
    const user = userEvent.setup();
    let resolveOpen!: () => void;
    mocks.projectOpen.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveOpen = resolve;
        }),
    );
    const onReady = vi.fn();
    render(<StartupScreen onWorkspaceReady={onReady} />);
    await waitFor(() =>
      expect(screen.getAllByTestId("startup-sidebar-recent")).toHaveLength(1),
    );

    const sidebar = screen.getByTestId("shell-sidebar");
    await user.click(within(sidebar).getByTestId("startup-sidebar-new-project"));
    await screen.findByText("/home/u/Videos");
    await user.type(screen.getByLabelText("Project name"), "Draft");

    const createBtn = screen.getByRole("button", { name: "Create" });
    const cancelBtn = screen.getByRole("button", { name: "Cancel" });
    expect(createBtn.hasAttribute("disabled")).toBe(false);

    // Start opening a recent project from the sidebar while the inline form is ready.
    await user.click(within(sidebar).getByTestId("startup-sidebar-recent"));
    await waitFor(() => expect(createBtn.hasAttribute("disabled")).toBe(true));
    expect(cancelBtn.hasAttribute("disabled")).toBe(true);
    expect(screen.getByLabelText("Project name").hasAttribute("disabled")).toBe(true);
    expect(createBtn.textContent).toBe("Create");

    // Neither Mod+Enter nor Escape can race projectNewWorkspace or dismiss the form.
    await user.keyboard("{Control>}{Enter}{/Control}");
    await user.keyboard("{Escape}");
    expect(mocks.projectNewWorkspace).not.toHaveBeenCalled();
    expect(screen.getByTestId("new-project-form")).toBeTruthy();

    await act(async () => {
      resolveOpen();
    });
    await waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));
  });

  it("localizes inline New project controls in ru-RU", async () => {
    await i18n.changeLanguage("ru-RU");
    render(<NewProjectForm onCancel={() => {}} onCreated={() => {}} />);
    await screen.findByText("/home/u/Videos");

    expect(screen.getByRole("heading", { level: 1, name: "Новый проект" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ещё…" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Отмена" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Создать" })).toBeTruthy();
  });

  it("removes retired modal/custom-segment CSS while keeping shared .new-project-panel rules", () => {
    const startupCss = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), "../styles/startup.css"),
      "utf8",
    );
    expect(startupCss).not.toContain(".project-create-panel");
    expect(startupCss).not.toContain(".project-create-seg");
    expect(startupCss).not.toContain(".project-create-location {");
    expect(startupCss).toContain(".project-create-page");
    expect(startupCss).toContain(".new-project-panel");
  });
});
