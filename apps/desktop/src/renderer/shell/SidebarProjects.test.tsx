// @vitest-environment jsdom
// Editor floating-sidebar Projects section (ADR 0170): recent projects list
// placed below Library, active project marking, second-line agent status and
// dot driven by live agent presence (ADR 0167), Show all / Show less toggle,
// collapsed icon-rail mode, localization, and optional switch/new-project hooks.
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

import type {
  AgentActivity,
  AgentActivitySnapshot,
  AgentWorkSession,
} from "../../shared/agent-activity";
import type { ShellDocument } from "../../shared/shell";
import { useAgentActivity } from "../agent/activityStore";
import { useAgentPresenceStore } from "../agent/presence";
import i18n from "../i18n";
import type { RecentEntry } from "../ipc";
import { ShortcutBindingsProvider } from "../shortcuts/bindings-context";
import { DrawerRail } from "./EditingDrawer";
import { ModeSwitch } from "./ModeSwitch";
import { ShellFrame } from "./ShellFrame";
import { SidebarProjects, type SidebarProjectsProps } from "./SidebarProjects";
import { COLLAPSED_PROJECTS_COUNT } from "./sidebarProjectsModel";
import { resetShellForTests } from "./shellStore";

const mocks = vi.hoisted(() => ({
  recentsList: vi.fn<() => Promise<RecentEntry[]>>(),
  workspaceDir: vi.fn<() => Promise<string | null>>(),
  shellSet: vi.fn<(doc: ShellDocument) => Promise<ShellDocument>>(async (d) => d),
}));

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
  recentsList: mocks.recentsList,
  workspaceDir: mocks.workspaceDir,
  shellGet: vi.fn(),
  shellSet: mocks.shellSet,
}));

const here = dirname(fileURLToPath(import.meta.url));

const RECENTS: RecentEntry[] = [
  {
    path: "/home/u/Videos/Reel",
    name: "Reel",
    last_opened: "2026-09-10T11:00:00.000Z",
    project_id: "proj-reel",
  },
  {
    path: "/home/u/Videos/Harbour",
    name: "Harbour cut",
    last_opened: "2026-09-10T10:00:00.000Z",
    project_id: "proj-harbour",
  },
  {
    path: "/home/u/Videos/Teaser",
    name: "Teaser",
    last_opened: "2026-09-10T09:00:00.000Z",
    project_id: "proj-teaser",
  },
  {
    path: "/home/u/Videos/Interview",
    name: "Interview",
    last_opened: "2026-09-10T08:00:00.000Z",
    project_id: "proj-interview",
  },
];

let snapshotRevision = 1;

function makeSession(ended = false): AgentWorkSession {
  return {
    id: "session-1",
    connection_id: "conn-1",
    client: "Test agent",
    reason: "rough cut",
    started_at: "2026-09-10T10:00:00.000Z",
    ended_at: ended ? "2026-09-10T10:05:00.000Z" : null,
    end_reason: ended ? "agent" : null,
    checkpoint_id: "cp-1",
  };
}

function makeActivity(
  kind: "operation" | "read",
  state: "running" | "done",
): AgentActivity {
  const iso = new Date().toISOString();
  return {
    id: `act-${snapshotRevision}`,
    session_id: "session-1",
    connection_id: "conn-1",
    client: "Test agent",
    tool: kind === "operation" ? "split_layer" : "render_frames",
    kind,
    state,
    started_at: iso,
    ended_at: state === "running" ? null : iso,
    duration_ms: state === "running" ? null : 120,
    message: "",
    args: {},
    affected: [],
    entity_labels: [],
    history_ids: [],
    error: null,
    effect: null,
  };
}

function setActivitySnapshot(
  session: AgentWorkSession | null,
  activities: AgentActivity[] = [],
) {
  const snapshot: AgentActivitySnapshot = {
    workspace_id: "proj-harbour",
    revision: ++snapshotRevision,
    session,
    sessions: [],
    activities,
    evicted: 0,
    lock_reason: null,
    checkpoints: [],
    tacks: [],
  };
  useAgentActivity.setState({ snapshot, ready: true });
}

function ShellHarness({
  collapsed = false,
  ...projectsProps
}: SidebarProjectsProps) {
  return (
    <ShortcutBindingsProvider overrides={{}}>
      <ShellFrame
        sidebarLabel="Sidebar"
        sidebarCollapsed={collapsed}
        sidebarBody={
          <>
            <ModeSwitch collapsed={collapsed} />
            <DrawerRail collapsed={collapsed} />
            <SidebarProjects collapsed={collapsed} {...projectsProps} />
          </>
        }
      >
        <div data-testid="stage">Stage</div>
      </ShellFrame>
    </ShortcutBindingsProvider>
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  resetShellForTests();
  snapshotRevision = 1;
  useAgentActivity.setState({ snapshot: null, ready: false });
  useAgentPresenceStore.setState({ presence: null });
  mocks.recentsList.mockReset().mockResolvedValue(RECENTS);
  mocks.workspaceDir.mockReset().mockResolvedValue("/home/u/Videos/Harbour");
  mocks.shellSet.mockClear();
});

afterEach(() => {
  cleanup();
  resetShellForTests();
  useAgentActivity.setState({ snapshot: null, ready: false });
  useAgentPresenceStore.setState({ presence: null });
});

describe("SidebarProjects", () => {
  it("renders below Library in the floating sidebar, marks the current project, and expands via Show all", async () => {
    render(
      <ShellHarness
        currentProjectId="proj-harbour"
        currentProjectName="Harbour cut"
      />,
    );

    const projects = await screen.findByTestId("shell-sidebar-projects");
    const sidebar = screen.getByTestId("shell-sidebar");
    const body = sidebar.querySelector(".shell-sidebar-body");

    expect(body?.children[0]).toBe(screen.getByTestId("shell-mode-switch"));
    expect(body?.children[1]).toBe(screen.getByTestId("shell-sidebar-library"));
    expect(body?.children[2]).toBe(projects);

    // Decorative title is aria-hidden while the landmark nav owns the name.
    expect(projects.getAttribute("aria-label")).toBe("Projects");
    const title = projects.querySelector(".shell-sidebar-section-title");
    expect(title?.textContent).toBe("Projects");
    expect(title?.getAttribute("aria-hidden")).toBe("true");

    // Current project is pinned first and marked active with aria-current="page".
    await waitFor(() => {
      expect(within(projects).getAllByTestId("shell-sidebar-project")).toHaveLength(
        COLLAPSED_PROJECTS_COUNT,
      );
    });

    const initialRows = within(projects).getAllByTestId("shell-sidebar-project");
    expect(
      initialRows.map((row) => row.querySelector(".app-sidebar-row-label")?.textContent),
    ).toEqual(["Harbour cut", "Reel", "Teaser"]);

    const currentRow = initialRows[0]!;
    expect(currentRow.hasAttribute("data-active")).toBe(true);
    expect(currentRow.getAttribute("aria-current")).toBe("page");
    expect(currentRow.getAttribute("data-current-project")).toBe("true");
    expect(currentRow.querySelector(".app-sidebar-row-subtitle")).toBeNull();
    expect(currentRow.querySelector(".app-sidebar-row-dot")).toBeNull();

    // Non-current rows are not marked active and carry no agent subtitle/dot.
    for (const row of initialRows.slice(1)) {
      expect(row.hasAttribute("data-active")).toBe(false);
      expect(row.getAttribute("aria-current")).toBeNull();
      expect(row.getAttribute("data-current-project")).toBeNull();
      expect(row.querySelector(".app-sidebar-row-subtitle")).toBeNull();
    }

    // Without onSelectProject or onNewProject, rows stay non-interactive divs
    // and no dead "+" header button is shown.
    expect(initialRows.every((row) => row.tagName === "DIV")).toBe(true);
    expect(within(projects).queryByTestId("shell-sidebar-new-project")).toBeNull();

    // "Show all (4)" expands the full list; "Show less" collapses back.
    const toggle = within(projects).getByTestId("shell-sidebar-projects-toggle");
    expect(toggle.textContent).toBe("Show all (4)");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(toggle);
    expect(within(projects).getAllByTestId("shell-sidebar-project")).toHaveLength(4);
    expect(toggle.textContent).toBe("Show less");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(toggle);
    expect(within(projects).getAllByTestId("shell-sidebar-project")).toHaveLength(
      COLLAPSED_PROJECTS_COUNT,
    );
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("shows live agent working, viewing, and idle status on the current project's second line and clears when the session ends", async () => {
    setActivitySnapshot(makeSession(), [makeActivity("operation", "running")]);

    render(
      <ShellHarness
        currentProjectId="proj-harbour"
        currentProjectName="Harbour cut"
      />,
    );

    const projects = await screen.findByTestId("shell-sidebar-projects");
    await waitFor(() => {
      expect(within(projects).getAllByTestId("shell-sidebar-project")).toHaveLength(
        COLLAPSED_PROJECTS_COUNT,
      );
    });

    const getCurrentRow = () =>
      within(projects).getAllByTestId("shell-sidebar-project")[0]!;
    const getOtherRows = () =>
      within(projects).getAllByTestId("shell-sidebar-project").slice(1);

    // Working: agent-toned subtitle and pulsing violet dot on current row only.
    await waitFor(() => {
      expect(getCurrentRow().getAttribute("data-agent-state")).toBe("working");
    });
    expect(
      getCurrentRow().querySelector(".app-sidebar-row-subtitle")?.textContent,
    ).toBe("Agent working");
    expect(
      getCurrentRow()
        .querySelector(".app-sidebar-row-subtitle")
        ?.classList.contains("app-sidebar-row-subtitle--agent"),
    ).toBe(true);
    const workingDot = getCurrentRow().querySelector(".app-sidebar-row-dot");
    expect(workingDot?.getAttribute("data-dot-tone")).toBe("agent");
    expect(workingDot?.classList.contains("app-sidebar-row-dot--pulse")).toBe(true);
    expect(getCurrentRow().getAttribute("title")).toContain("Agent working");

    for (const row of getOtherRows()) {
      expect(row.querySelector(".app-sidebar-row-subtitle")).toBeNull();
      expect(row.querySelector(".app-sidebar-row-dot")).toBeNull();
    }

    // Viewing: agent-toned subtitle and steady (non-pulsing) agent dot.
    act(() => {
      setActivitySnapshot(makeSession(), [makeActivity("read", "running")]);
    });
    await waitFor(() => {
      expect(getCurrentRow().getAttribute("data-agent-state")).toBe("viewing");
    });
    expect(
      getCurrentRow().querySelector(".app-sidebar-row-subtitle")?.textContent,
    ).toBe("Agent viewing");
    expect(
      getCurrentRow()
        .querySelector(".app-sidebar-row-dot")
        ?.classList.contains("app-sidebar-row-dot--pulse"),
    ).toBe(false);

    // Idle: muted subtitle and steady muted dot.
    act(() => {
      setActivitySnapshot(makeSession(), []);
    });
    await waitFor(() => {
      expect(getCurrentRow().getAttribute("data-agent-state")).toBe("idle");
    });
    expect(
      getCurrentRow().querySelector(".app-sidebar-row-subtitle")?.textContent,
    ).toBe("Agent idle");
    expect(
      getCurrentRow()
        .querySelector(".app-sidebar-row-dot")
        ?.getAttribute("data-dot-tone"),
    ).toBe("muted");

    // Ended session clears the second line and status dot while keeping the
    // current project marked active.
    act(() => {
      setActivitySnapshot(makeSession(true), []);
    });
    await waitFor(() => {
      expect(getCurrentRow().getAttribute("data-agent-state")).toBeNull();
    });
    expect(getCurrentRow().hasAttribute("data-active")).toBe(true);
    expect(getCurrentRow().querySelector(".app-sidebar-row-subtitle")).toBeNull();
    expect(getCurrentRow().querySelector(".app-sidebar-row-dot")).toBeNull();
  });

  it("localizes heading, agent states, and Show all / Show less in Russian", async () => {
    await i18n.changeLanguage("ru-RU");
    setActivitySnapshot(makeSession(), [makeActivity("operation", "running")]);

    render(
      <ShellHarness
        currentProjectId="proj-harbour"
        currentProjectName="Harbour cut"
      />,
    );

    const projects = await screen.findByTestId("shell-sidebar-projects");
    expect(projects.getAttribute("aria-label")).toBe("Проекты");
    expect(projects.querySelector(".shell-sidebar-section-title")?.textContent).toBe(
      "Проекты",
    );

    await waitFor(() => {
      expect(
        within(projects)
          .getAllByTestId("shell-sidebar-project")[0]
          ?.querySelector(".app-sidebar-row-subtitle")?.textContent,
      ).toBe("Агент работает");
    });

    const toggle = within(projects).getByTestId("shell-sidebar-projects-toggle");
    expect(toggle.textContent).toBe("Показать все (4)");
    fireEvent.click(toggle);
    expect(toggle.textContent).toBe("Свернуть");
  });

  it("adapts to collapsed icon-rail mode with corner status dot, tooltips, and hidden toggle", async () => {
    setActivitySnapshot(makeSession(), [makeActivity("operation", "running")]);

    render(
      <ShellHarness
        collapsed
        currentProjectId="proj-harbour"
        currentProjectName="Harbour cut"
        onNewProject={() => {}}
      />,
    );

    const projects = await screen.findByTestId("shell-sidebar-projects");
    await waitFor(() => {
      expect(within(projects).getAllByTestId("shell-sidebar-project")).toHaveLength(
        COLLAPSED_PROJECTS_COUNT,
      );
    });

    expect(projects.classList.contains("shell-sidebar-projects--collapsed")).toBe(true);
    expect(within(projects).queryByTestId("shell-sidebar-projects-toggle")).toBeNull();
    expect(within(projects).queryByTestId("shell-sidebar-new-project")).toBeNull();

    const rows = within(projects).getAllByTestId("shell-sidebar-project");
    for (const row of rows) {
      expect(row.hasAttribute("data-collapsed")).toBe(true);
      expect(row.getAttribute("title")).toBeTruthy();
    }
    expect(rows[0]?.hasAttribute("data-active")).toBe(true);
    expect(rows[0]?.querySelector(".app-sidebar-row-dot")).not.toBeNull();
    expect(rows[0]?.getAttribute("title")).toContain("Harbour cut");
    expect(rows[0]?.getAttribute("title")).toContain("Agent working");
  });

  it("still shows the open project when recents fails to load or omits it", async () => {
    mocks.recentsList.mockRejectedValue(new Error("disk read failed"));
    mocks.workspaceDir.mockResolvedValue("/home/u/Videos/Fallback");

    render(
      <ShellHarness
        currentProjectId="proj-fallback"
        currentProjectName="Fallback cut"
      />,
    );

    const projects = await screen.findByTestId("shell-sidebar-projects");
    const rows = within(projects).getAllByTestId("shell-sidebar-project");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.querySelector(".app-sidebar-row-label")?.textContent).toBe(
      "Fallback cut",
    );
    expect(rows[0]?.hasAttribute("data-active")).toBe(true);
    expect(rows[0]?.getAttribute("aria-current")).toBe("page");
  });

  it("exposes interactive non-current rows and the header + action when handlers are wired", async () => {
    const onSelectProject = vi.fn();
    const onNewProject = vi.fn();

    const { rerender } = render(
      <ShellHarness
        currentProjectId="proj-harbour"
        currentProjectName="Harbour cut"
        onSelectProject={onSelectProject}
        onNewProject={onNewProject}
      />,
    );

    const projects = await screen.findByTestId("shell-sidebar-projects");
    await waitFor(() => {
      expect(within(projects).getAllByTestId("shell-sidebar-project")).toHaveLength(
        COLLAPSED_PROJECTS_COUNT,
      );
    });

    const rows = within(projects).getAllByTestId("shell-sidebar-project");
    // Current project stays a static active div; other recent projects are buttons.
    expect(rows[0]?.tagName).toBe("DIV");
    expect(rows[1]?.tagName).toBe("BUTTON");
    expect(rows[2]?.tagName).toBe("BUTTON");

    fireEvent.click(rows[1]!);
    expect(onSelectProject).toHaveBeenCalledTimes(1);
    expect(onSelectProject).toHaveBeenCalledWith(RECENTS[0]);

    const addButton = within(projects).getByTestId("shell-sidebar-new-project");
    expect(addButton.getAttribute("aria-label")).toBe("New project");
    fireEvent.click(addButton);
    expect(onNewProject).toHaveBeenCalledTimes(1);

    // switchDisabled disables both non-current project buttons and the "+" trigger.
    rerender(
      <ShellHarness
        currentProjectId="proj-harbour"
        currentProjectName="Harbour cut"
        onSelectProject={onSelectProject}
        onNewProject={onNewProject}
        switchDisabled
      />,
    );
    const disabledRows = within(projects).getAllByTestId("shell-sidebar-project");
    expect((disabledRows[1] as HTMLButtonElement).disabled).toBe(true);
    expect(
      (within(projects).getByTestId("shell-sidebar-new-project") as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("refreshes recents and workspaceDir when refreshKey bumps after Save As with the same project id and name", async () => {
    const { rerender } = render(
      <ShellHarness
        currentProjectId="proj-harbour"
        currentProjectName="Harbour cut"
        refreshKey={0}
      />,
    );

    const projects = await screen.findByTestId("shell-sidebar-projects");
    await waitFor(() => {
      expect(
        within(projects).getAllByTestId("shell-sidebar-project")[0]?.getAttribute("title"),
      ).toContain("/home/u/Videos/Harbour");
    });

    // Save As keeps project_id and name identical, moves workspaceDir, and
    // prepends the new folder to recents.
    const savedAsEntry: RecentEntry = {
      path: "/home/u/Videos/Harbour v2",
      name: "Harbour cut",
      last_opened: "2026-09-10T12:00:00.000Z",
      project_id: "proj-harbour",
    };
    mocks.recentsList.mockResolvedValue([savedAsEntry, ...RECENTS]);
    mocks.workspaceDir.mockResolvedValue(savedAsEntry.path);

    rerender(
      <ShellHarness
        currentProjectId="proj-harbour"
        currentProjectName="Harbour cut"
        refreshKey={1}
      />,
    );

    await waitFor(() => {
      expect(
        within(projects).getAllByTestId("shell-sidebar-project")[0]?.getAttribute("title"),
      ).toContain("/home/u/Videos/Harbour v2");
    });
    expect(
      within(projects).getByTestId("shell-sidebar-projects-toggle").textContent,
    ).toBe("Show all (5)");
  });

  it("drops a cached workspace path from a previous project id when workspaceDir rejects on project swap", async () => {
    const { rerender } = render(
      <ShellHarness
        currentProjectId="proj-harbour"
        currentProjectName="Harbour cut"
      />,
    );

    const projects = await screen.findByTestId("shell-sidebar-projects");
    // Wait until both recentsList() and workspaceDir() have settled and populated
    // the cached workspace path for proj-harbour before swapping projects.
    await waitFor(() => {
      const rows = within(projects).getAllByTestId("shell-sidebar-project");
      expect(rows).toHaveLength(COLLAPSED_PROJECTS_COUNT);
      expect(rows[0]?.getAttribute("title")).toContain("/home/u/Videos/Harbour");
    });

    mocks.workspaceDir.mockRejectedValue(new Error("ipc failed"));
    rerender(
      <ShellHarness
        currentProjectId="proj-reel"
        currentProjectName="Reel"
      />,
    );

    // Must fall back to currentProjectId ("proj-reel") instead of keeping the
    // stale Harbour path and mis-marking Harbour as Reel.
    await waitFor(() => {
      const rows = within(projects).getAllByTestId("shell-sidebar-project");
      expect(rows[0]?.getAttribute("title")).toContain("/home/u/Videos/Reel");
      expect(rows[0]?.getAttribute("data-current-project")).toBe("true");
      expect(rows[1]?.getAttribute("title")).toContain("/home/u/Videos/Harbour");
      expect(rows[1]?.getAttribute("data-current-project")).toBeNull();
    });
  });

  it("returns focus to the sidebar focus region when a focused project button, toggle, or + button unmounts on collapse", async () => {
    const onSelectProject = vi.fn();
    const onNewProject = vi.fn();
    const { rerender } = render(
      <ShellHarness
        currentProjectId="proj-harbour"
        currentProjectName="Harbour cut"
        onSelectProject={onSelectProject}
        onNewProject={onNewProject}
      />,
    );

    const sidebar = screen.getByTestId("shell-sidebar");
    const projects = await screen.findByTestId("shell-sidebar-projects");
    await waitFor(() => {
      expect(within(projects).getAllByTestId("shell-sidebar-project")).toHaveLength(
        COLLAPSED_PROJECTS_COUNT,
      );
    });

    // Expand to 4 rows, focus the 4th button, then collapse to the 3-row icon rail.
    fireEvent.click(within(projects).getByTestId("shell-sidebar-projects-toggle"));
    const expandedRows = within(projects).getAllByTestId("shell-sidebar-project");
    expect(expandedRows).toHaveLength(4);
    const fourthButton = expandedRows[3] as HTMLButtonElement;
    fourthButton.focus();
    expect(document.activeElement).toBe(fourthButton);

    rerender(
      <ShellHarness
        collapsed
        currentProjectId="proj-harbour"
        currentProjectName="Harbour cut"
        onSelectProject={onSelectProject}
        onNewProject={onNewProject}
      />,
    );
    expect(within(projects).getAllByTestId("shell-sidebar-project")).toHaveLength(
      COLLAPSED_PROJECTS_COUNT,
    );
    expect(document.activeElement).toBe(sidebar);

    // Re-expand, focus the "+" header button, and collapse again.
    rerender(
      <ShellHarness
        collapsed={false}
        currentProjectId="proj-harbour"
        currentProjectName="Harbour cut"
        onSelectProject={onSelectProject}
        onNewProject={onNewProject}
      />,
    );
    const addButton = within(projects).getByTestId("shell-sidebar-new-project");
    addButton.focus();
    expect(document.activeElement).toBe(addButton);

    rerender(
      <ShellHarness
        collapsed
        currentProjectId="proj-harbour"
        currentProjectName="Harbour cut"
        onSelectProject={onSelectProject}
        onNewProject={onNewProject}
      />,
    );
    expect(document.activeElement).toBe(sidebar);

    // Re-expand, focus the disclosure toggle, and collapse again.
    rerender(
      <ShellHarness
        collapsed={false}
        currentProjectId="proj-harbour"
        currentProjectName="Harbour cut"
        onSelectProject={onSelectProject}
        onNewProject={onNewProject}
      />,
    );
    const toggle = within(projects).getByTestId("shell-sidebar-projects-toggle");
    toggle.focus();
    expect(document.activeElement).toBe(toggle);

    rerender(
      <ShellHarness
        collapsed
        currentProjectId="proj-harbour"
        currentProjectName="Harbour cut"
        onSelectProject={onSelectProject}
        onNewProject={onNewProject}
      />,
    );
    expect(document.activeElement).toBe(sidebar);
  });

  it("keeps the Projects CSS rules and App wiring in place without adding a nested focus region", () => {
    const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");
    const appTsx = readFileSync(resolve(here, "../App.tsx"), "utf8");
    const componentTsx = readFileSync(
      resolve(here, "SidebarProjects.tsx"),
      "utf8",
    );

    expect(shellCss).toContain(".shell-sidebar-projects");
    expect(shellCss).toContain(".shell-sidebar-projects-list");
    expect(shellCss).toContain(".shell-sidebar-projects--collapsed");
    expect(appTsx).toContain("<SidebarProjects");
    expect(appTsx).toContain("refreshKey={projectsRefreshKey}");
    expect(appTsx).toContain("switchDisabledReason={");
    expect(componentTsx).not.toContain("FOCUS_REGION_ATTR");
    expect(componentTsx).not.toContain("data-focus-region");
  });

  it("explains why project rows and the New project button are disabled via title and aria-describedby", async () => {
    const reason =
      "Finish or discard the active export before switching or creating a project.";
    render(
      <ShellHarness
        currentProjectId="proj-harbour"
        currentProjectName="Harbour cut"
        onSelectProject={vi.fn()}
        onNewProject={vi.fn()}
        switchDisabled
        switchDisabledReason={reason}
      />,
    );

    const projects = await screen.findByTestId("shell-sidebar-projects");
    const addButton = within(projects).getByTestId("shell-sidebar-new-project");
    const rows = within(projects).getAllByTestId("shell-sidebar-project");
    const otherRow = rows[1]!;

    expect(addButton.hasAttribute("disabled")).toBe(true);
    expect(addButton.getAttribute("title")).toBe(reason);
    const addDescId = addButton.getAttribute("aria-describedby");
    expect(addDescId).toBeTruthy();
    expect(document.getElementById(addDescId!)?.textContent).toBe(reason);

    expect(otherRow.hasAttribute("disabled")).toBe(true);
    expect(otherRow.getAttribute("title")).toBe(reason);
    const rowDescId = otherRow.getAttribute("aria-describedby");
    expect(rowDescId).toBe(addDescId);
  });
});
