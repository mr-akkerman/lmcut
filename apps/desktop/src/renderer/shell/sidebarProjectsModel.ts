// Pure view-model helpers for the editor sidebar's Projects section (ADR 0170):
// normalizes workspace paths across platforms, identifies and pins the active
// project, slices the list for expanded/collapsed sidebar states, and maps live
// agent presence (ADR 0167) onto the current project row's second line.
import type { RecentEntry } from "../../shared/recents";
import type { AgentPresence, AgentPresenceState } from "../agent/presence";

/** Maximum projects shown in the editor sidebar before "Show all" and in the
 *  collapsed icon rail. */
export const COLLAPSED_PROJECTS_COUNT = 3;

export type SidebarProjectAgentLabelKey =
  | "shell.sidebar.project_agent.working"
  | "shell.sidebar.project_agent.viewing"
  | "shell.sidebar.project_agent.idle";

export interface SidebarProjectAgentStatus {
  state: AgentPresenceState;
  labelKey: SidebarProjectAgentLabelKey;
  subtitleTone: "agent" | "muted";
  dotTone: "agent" | "muted";
  pulse: boolean;
}

export interface SidebarProjectItem {
  /** Stable React key (normalized path when backed by a path, or a synthetic
   *  key when only the live project summary is known). */
  key: string;
  name: string;
  path: string | null;
  current: boolean;
  /** Underlying recent entry when backed by recents; null when synthesized from
   *  the currently open project alone. */
  entry: RecentEntry | null;
}

export interface BuildSidebarProjectsInput {
  recents: readonly RecentEntry[];
  currentPath: string | null;
  currentProjectId: string | null;
  currentProjectName: string | null;
  windows?: boolean | undefined;
}

/** Normalize a workspace path for equality comparison without touching the
 *  filesystem: unifies separators and lowercases on Windows, strips trailing
 *  separators while keeping POSIX `/` and Windows drive roots (`c:\`) intact. */
export function normalizeProjectPath(raw: string, windows = false): string {
  if (!raw) return "";
  if (windows) {
    let p = raw.replaceAll("/", "\\");
    if (/^[a-zA-Z]:\\+$/.test(p)) return `${p[0]!.toLowerCase()}:\\`;
    while (p.length > 1 && p.endsWith("\\")) {
      if (p.length === 3 && /^[a-zA-Z]:\\$/.test(p)) break;
      p = p.slice(0, -1);
    }
    return p.toLowerCase();
  }
  let p = raw;
  while (p.length > 1 && p.endsWith("/")) {
    p = p.slice(0, -1);
  }
  return p;
}

/** Build the ordered Projects list for the editor sidebar.
 *
 *  Matching prefers the normalized workspace path so a copied or Save-As
 *  project is never confused with an older directory sharing `project_id`;
 *  `project_id` is used as a fallback only when the workspace path is
 *  unavailable. The current project is always pinned at index 0 so collapsing
 *  the list never hides the open project, and is synthesized when absent from
 *  `recents` as long as `currentProjectName` is known. */
export function buildSidebarProjects(
  input: BuildSidebarProjectsInput,
): SidebarProjectItem[] {
  const windows = input.windows ?? false;
  const normCurrent = input.currentPath
    ? normalizeProjectPath(input.currentPath, windows)
    : null;
  const trimmedId = input.currentProjectId?.trim() || null;
  const trimmedName = input.currentProjectName?.trim() || null;

  const unique: Array<{ entry: RecentEntry; norm: string }> = [];
  const seen = new Set<string>();
  for (const entry of input.recents) {
    const norm = normalizeProjectPath(entry.path, windows);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    unique.push({ entry, norm });
  }

  let matchIndex = -1;
  if (normCurrent !== null) {
    matchIndex = unique.findIndex((item) => item.norm === normCurrent);
  } else if (trimmedId !== null) {
    matchIndex = unique.findIndex((item) => item.entry.project_id === trimmedId);
  }

  const items: SidebarProjectItem[] = [];
  if (matchIndex >= 0) {
    const matched = unique[matchIndex]!;
    items.push({
      key: matched.norm,
      name: trimmedName ?? matched.entry.name,
      path: matched.entry.path,
      current: true,
      entry: matched.entry,
    });
  } else if (trimmedName !== null) {
    items.push({
      key: normCurrent ?? `current:${trimmedId ?? trimmedName}`,
      name: trimmedName,
      path: normCurrent ? input.currentPath : null,
      current: true,
      entry: null,
    });
  }

  for (let i = 0; i < unique.length; i++) {
    if (i === matchIndex) continue;
    const { entry, norm } = unique[i]!;
    items.push({
      key: norm,
      name: entry.name,
      path: entry.path,
      current: false,
      entry,
    });
  }

  return items;
}

/** Slice the sidebar Projects list according to the user's "Show all" toggle
 *  and icon-rail collapsed mode. In icon-rail mode the disclosure toggle is
 *  hidden, so visible icons stay capped at `COLLAPSED_PROJECTS_COUNT`. */
export function visibleSidebarProjects(
  items: readonly SidebarProjectItem[],
  options: { expanded: boolean; collapsed: boolean },
): { shown: SidebarProjectItem[]; canExpand: boolean } {
  const canExpand = items.length > COLLAPSED_PROJECTS_COUNT;
  if (options.collapsed) {
    return {
      shown: items.slice(0, COLLAPSED_PROJECTS_COUNT),
      canExpand,
    };
  }
  return {
    shown:
      options.expanded || !canExpand
        ? [...items]
        : items.slice(0, COLLAPSED_PROJECTS_COUNT),
    canExpand,
  };
}

/** Map live agent presence (ADR 0167) to the current project row's second-line
 *  caption and status dot. Returns `null` when no work session is active. */
export function sidebarProjectAgentStatus(
  presence: AgentPresence | null,
): SidebarProjectAgentStatus | null {
  if (!presence) return null;
  const state: AgentPresenceState = presence.state;
  switch (state) {
    case "working":
      return {
        state,
        labelKey: "shell.sidebar.project_agent.working",
        subtitleTone: "agent",
        dotTone: "agent",
        pulse: true,
      };
    case "viewing":
      return {
        state,
        labelKey: "shell.sidebar.project_agent.viewing",
        subtitleTone: "agent",
        dotTone: "agent",
        pulse: false,
      };
    case "idle":
      return {
        state,
        labelKey: "shell.sidebar.project_agent.idle",
        subtitleTone: "muted",
        dotTone: "muted",
        pulse: false,
      };
  }
}

/** Native tooltip for a project row, combining the project name, active agent
 *  state when present, and workspace path when known. */
export function sidebarProjectTooltip(
  item: Pick<SidebarProjectItem, "name" | "path">,
  agentStatusLabel?: string | undefined,
): string {
  const heading = agentStatusLabel
    ? `${item.name} · ${agentStatusLabel}`
    : item.name;
  if (!item.path) return heading;
  return agentStatusLabel
    ? `${heading}\n${item.path}`
    : `${heading} — ${item.path}`;
}
