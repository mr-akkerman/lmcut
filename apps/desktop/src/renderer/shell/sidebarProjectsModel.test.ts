// Pure view-model tests for the editor sidebar's Projects section (ADR 0170):
// cross-platform path normalization, current-project matching and pinning,
// synthetic current-project fallback, list slicing, tooltips, and agent status.
import { describe, expect, it } from "vitest";
import type { RecentEntry } from "../../shared/recents";
import type { AgentPresence } from "../agent/presence";
import {
  COLLAPSED_PROJECTS_COUNT,
  buildSidebarProjects,
  normalizeProjectPath,
  sidebarProjectAgentStatus,
  sidebarProjectTooltip,
  visibleSidebarProjects,
} from "./sidebarProjectsModel";

function recent(
  path: string,
  name: string,
  project_id?: string,
  last_opened = "2026-09-10T12:00:00.000Z",
): RecentEntry {
  return {
    path,
    name,
    last_opened,
    ...(project_id !== undefined ? { project_id } : {}),
  };
}

function presence(state: AgentPresence["state"]): AgentPresence {
  return {
    state,
    session_id: "session-1",
    client: "Test agent",
    connection_id: "conn-1",
    place: null,
    ...(state !== "idle" ? { step: "split_layer" } : {}),
  };
}

describe("normalizeProjectPath", () => {
  it("strips trailing POSIX slashes while preserving root and case", () => {
    expect(normalizeProjectPath("/home/u/Videos/Harbour/")).toBe(
      "/home/u/Videos/Harbour",
    );
    expect(normalizeProjectPath("/home/u/Videos/Harbour///")).toBe(
      "/home/u/Videos/Harbour",
    );
    expect(normalizeProjectPath("/")).toBe("/");
    expect(normalizeProjectPath("///")).toBe("/");
    expect(normalizeProjectPath("/Home/u/Harbour")).not.toBe(
      normalizeProjectPath("/home/u/harbour"),
    );
  });

  it("unifies Windows separators and case while preserving drive roots", () => {
    expect(normalizeProjectPath("C:/Users/u/Videos/Harbour/", true)).toBe(
      "c:\\users\\u\\videos\\harbour",
    );
    expect(normalizeProjectPath("c:\\Users\\u\\Videos\\Harbour\\", true)).toBe(
      "c:\\users\\u\\videos\\harbour",
    );
    expect(normalizeProjectPath("C:\\", true)).toBe("c:\\");
    expect(normalizeProjectPath("C://", true)).toBe("c:\\");
    expect(normalizeProjectPath("\\\\server\\share\\Harbour\\", true)).toBe(
      "\\\\server\\share\\harbour",
    );
  });
});

describe("buildSidebarProjects", () => {
  it("marks the matching recent project as current, pins it first, and prefers the live project name", () => {
    const recents = [
      recent("/home/u/Videos/Reel", "Reel", "proj-reel"),
      recent("/home/u/Videos/Harbour", "Harbour (old)", "proj-harbour"),
      recent("/home/u/Videos/Teaser", "Teaser", "proj-teaser"),
    ];

    const items = buildSidebarProjects({
      recents,
      currentPath: "/home/u/Videos/Harbour/",
      currentProjectId: "proj-harbour",
      currentProjectName: "Harbour cut",
    });

    expect(items.map((item) => [item.name, item.current])).toEqual([
      ["Harbour cut", true],
      ["Reel", false],
      ["Teaser", false],
    ]);
    expect(items[0]?.entry).toBe(recents[1]);
    expect(items[1]?.entry).toBe(recents[0]);
  });

  it("matches Windows paths case-insensitively across slash styles", () => {
    const recents = [
      recent("C:\\Users\\u\\Videos\\Reel", "Reel", "proj-reel"),
      recent("C:\\Users\\u\\Videos\\Harbour", "Harbour", "proj-harbour"),
    ];

    const items = buildSidebarProjects({
      recents,
      currentPath: "c:/users/u/videos/harbour/",
      currentProjectId: "proj-harbour",
      currentProjectName: "Harbour",
      windows: true,
    });

    expect(items[0]?.current).toBe(true);
    expect(items[0]?.name).toBe("Harbour");
    expect(items).toHaveLength(2);
  });

  it("falls back to project_id only when the workspace path is unavailable", () => {
    const recents = [
      recent("/home/u/Videos/Reel", "Reel", "proj-reel"),
      recent("/home/u/Videos/Harbour", "Harbour", "proj-harbour"),
    ];

    const matchedById = buildSidebarProjects({
      recents,
      currentPath: null,
      currentProjectId: "proj-harbour",
      currentProjectName: "Harbour",
    });
    expect(matchedById.map((item) => [item.name, item.current])).toEqual([
      ["Harbour", true],
      ["Reel", false],
    ]);

    // When the current workspace path IS known (for example after Save As into
    // a new folder that shares project_id), do not mis-mark the old folder.
    const savedElsewhere = buildSidebarProjects({
      recents,
      currentPath: "/home/u/Videos/Harbour v2",
      currentProjectId: "proj-harbour",
      currentProjectName: "Harbour v2",
    });
    expect(savedElsewhere.map((item) => [item.name, item.path, item.current])).toEqual([
      ["Harbour v2", "/home/u/Videos/Harbour v2", true],
      ["Reel", "/home/u/Videos/Reel", false],
      ["Harbour", "/home/u/Videos/Harbour", false],
    ]);
    expect(savedElsewhere[0]?.entry).toBeNull();
  });

  it("synthesizes the open project when recents is empty and deduplicates equivalent paths", () => {
    const synthesized = buildSidebarProjects({
      recents: [],
      currentPath: "/home/u/Videos/Solo",
      currentProjectId: "proj-solo",
      currentProjectName: "Solo cut",
    });
    expect(synthesized).toEqual([
      {
        key: "/home/u/Videos/Solo",
        name: "Solo cut",
        path: "/home/u/Videos/Solo",
        current: true,
        entry: null,
      },
    ]);

    const deduped = buildSidebarProjects({
      recents: [
        recent("/home/u/Videos/Harbour", "Harbour"),
        recent("/home/u/Videos/Harbour/", "Harbour duplicate"),
      ],
      currentPath: "/home/u/Videos/Harbour",
      currentProjectId: null,
      currentProjectName: "Harbour",
    });
    expect(deduped).toHaveLength(1);
    expect(deduped[0]?.current).toBe(true);

    // An empty currentPath normalizes to null on a synthesized row instead of
    // leaking "" into item.path.
    const emptyPath = buildSidebarProjects({
      recents: [],
      currentPath: "",
      currentProjectId: "proj-solo",
      currentProjectName: "Solo cut",
    });
    expect(emptyPath).toEqual([
      {
        key: "current:proj-solo",
        name: "Solo cut",
        path: null,
        current: true,
        entry: null,
      },
    ]);
  });

  it("returns an empty list before either recents or the current project name is known", () => {
    expect(
      buildSidebarProjects({
        recents: [],
        currentPath: null,
        currentProjectId: null,
        currentProjectName: null,
      }),
    ).toEqual([]);
  });
});

describe("visibleSidebarProjects", () => {
  const five = buildSidebarProjects({
    recents: [
      recent("/home/u/Videos/P1", "P1"),
      recent("/home/u/Videos/P2", "P2"),
      recent("/home/u/Videos/P3", "P3"),
      recent("/home/u/Videos/P4", "P4"),
      recent("/home/u/Videos/P5", "P5"),
    ],
    currentPath: "/home/u/Videos/P5",
    currentProjectId: null,
    currentProjectName: "P5",
  });

  it("caps the list by default while keeping the pinned current project visible", () => {
    const collapsed = visibleSidebarProjects(five, {
      expanded: false,
      collapsed: false,
    });
    expect(collapsed.canExpand).toBe(true);
    expect(collapsed.shown).toHaveLength(COLLAPSED_PROJECTS_COUNT);
    expect(collapsed.shown[0]?.current).toBe(true);
    expect(collapsed.shown[0]?.name).toBe("P5");

    const expanded = visibleSidebarProjects(five, {
      expanded: true,
      collapsed: false,
    });
    expect(expanded.canExpand).toBe(true);
    expect(expanded.shown).toHaveLength(5);
  });

  it("keeps icon-rail mode capped even if the user previously expanded the list", () => {
    const rail = visibleSidebarProjects(five, {
      expanded: true,
      collapsed: true,
    });
    expect(rail.shown).toHaveLength(COLLAPSED_PROJECTS_COUNT);
    expect(rail.shown[0]?.current).toBe(true);
  });
});

describe("sidebarProjectAgentStatus", () => {
  it("returns null without an active session and maps working, viewing, and idle states", () => {
    expect(sidebarProjectAgentStatus(null)).toBeNull();

    expect(sidebarProjectAgentStatus(presence("working"))).toEqual({
      state: "working",
      labelKey: "shell.sidebar.project_agent.working",
      subtitleTone: "agent",
      dotTone: "agent",
      pulse: true,
    });

    expect(sidebarProjectAgentStatus(presence("viewing"))).toEqual({
      state: "viewing",
      labelKey: "shell.sidebar.project_agent.viewing",
      subtitleTone: "agent",
      dotTone: "agent",
      pulse: false,
    });

    expect(sidebarProjectAgentStatus(presence("idle"))).toEqual({
      state: "idle",
      labelKey: "shell.sidebar.project_agent.idle",
      subtitleTone: "muted",
      dotTone: "muted",
      pulse: false,
    });
  });
});

describe("sidebarProjectTooltip", () => {
  it("combines project name, active agent status, and path cleanly", () => {
    expect(
      sidebarProjectTooltip(
        { name: "Harbour cut", path: "/home/u/Videos/Harbour" },
        "Agent working",
      ),
    ).toBe("Harbour cut · Agent working\n/home/u/Videos/Harbour");

    expect(
      sidebarProjectTooltip({
        name: "Reel",
        path: "/home/u/Videos/Reel",
      }),
    ).toBe("Reel — /home/u/Videos/Reel");

    expect(
      sidebarProjectTooltip(
        { name: "Harbour cut", path: null },
        "Agent idle",
      ),
    ).toBe("Harbour cut · Agent idle");

    expect(sidebarProjectTooltip({ name: "Solo", path: null })).toBe("Solo");
  });
});
