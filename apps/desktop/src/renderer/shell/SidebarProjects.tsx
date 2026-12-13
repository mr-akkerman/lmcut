// Editor floating-sidebar Projects section (ADR 0170): lists recent projects,
// marks the currently open project, and displays live agent presence (ADR 0167)
// on the current project's second line with a matching status dot.
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { FilmIcon, PlusIcon } from "lucide-react";

import { AppIcon } from "@/components/AppIcon";
import { SidebarRow } from "@/components/SidebarRow";
import { blurAfterMouseActivation } from "@/components/blurAfterMouseActivation";
import { cn } from "@/lib/utils";
import { useAgentPresence } from "../agent/presence";
import { regionRootOf } from "../focus/focusRegion";
import { recentsList, workspaceDir, type RecentEntry } from "../ipc";
import { rendererOS } from "../platform";
import {
  buildSidebarProjects,
  sidebarProjectAgentStatus,
  sidebarProjectTooltip,
  visibleSidebarProjects,
  type SidebarProjectItem,
} from "./sidebarProjectsModel";

export interface SidebarProjectsProps {
  /** Icon-rail mode: collapses rows to centered icons while keeping tooltips,
   *  accessible names, active marking, and the corner agent status dot. */
  collapsed?: boolean | undefined;
  /** Active project's id from `useProjectSummary()`, used to refresh recents on
   *  project changes and as a fallback match when the workspace path is
   *  unavailable. */
  currentProjectId?: string | null | undefined;
  /** Active project's display name from `useProjectSummary()`. */
  currentProjectName?: string | null | undefined;
  /** Optional handler invoked when the user activates a non-current recent
   *  project row. When omitted, project rows render statically. */
  onSelectProject?: ((entry: RecentEntry) => void) | undefined;
  /** Optional handler for the section header's "+" button to create a new
   *  project. Omitted until a handler is provided. */
  onNewProject?: (() => void) | undefined;
  /** Disables project-switching and new-project actions while a transition or
   *  blocking operation is in progress. */
  switchDisabled?: boolean | undefined;
  /** Localized explanation surfaced on disabled project rows and the "+" button
   *  (e.g. while an export or clip-compute job blocks switching). */
  switchDisabledReason?: string | undefined;
  /** Monotonic counter bumped after workspace-relocating actions that keep the
   *  same project id and name (e.g. Save As) so recents and `workspaceDir`
   *  re-fetch without remounting the sidebar. */
  refreshKey?: number | undefined;
}

/** Hands focus back to the enclosing focus region (`.shell-sidebar`) if a
 *  sidebar-owned control unmounts while focused (for example on sidebar
 *  collapse, ADR 0041). */
function useReturnFocusOnUnmount<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const region = regionRootOf(el);
    return () => {
      if (!el.contains(document.activeElement)) return;
      const target = regionRootOf(el) ?? region;
      if (target?.isConnected) target.focus({ preventScroll: true });
    };
  }, []);
  return ref;
}

/** Recent projects section inside the editor's floating sidebar. Shows the
 *  active project marked at the top of the list with live agent state on its
 *  second line, collapses past the default cap behind "Show all", and adapts to
 *  icon-rail mode when the sidebar collapses. */
export function SidebarProjects({
  collapsed = false,
  currentProjectId = null,
  currentProjectName = null,
  onSelectProject,
  onNewProject,
  switchDisabled = false,
  switchDisabledReason,
  refreshKey = 0,
}: SidebarProjectsProps = {}) {
  const { t } = useTranslation();
  const disabledReasonId = useId();
  const [recents, setRecents] = useState<RecentEntry[]>([]);
  const [workspaceState, setWorkspaceState] = useState<{
    path: string | null;
    projectId: string | null;
  }>({ path: null, projectId: null });
  const [expanded, setExpanded] = useState(false);

  // Refresh recents and current workspace path on mount, on project identity
  // or name changes, and after Save As (`refreshKey`, where id and name stay
  // unchanged while `workspaceDir` and `recents` move to the new folder).
  useEffect(() => {
    let cancelled = false;
    void Promise.allSettled([recentsList(), workspaceDir()]).then(
      ([recentsResult, dirResult]) => {
        if (cancelled) return;
        if (
          recentsResult.status === "fulfilled" &&
          Array.isArray(recentsResult.value)
        ) {
          setRecents(recentsResult.value);
        }
        if (dirResult.status === "fulfilled") {
          setWorkspaceState({
            path: dirResult.value ?? null,
            projectId: currentProjectId,
          });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [currentProjectId, currentProjectName, refreshKey]);

  // Discard a cached path if it was fetched for a different non-null project
  // id, so a slow or failed `workspaceDir()` never mis-marks the previous
  // project while falling back to `currentProjectId`.
  const currentPath =
    workspaceState.projectId !== null &&
    currentProjectId !== null &&
    workspaceState.projectId !== currentProjectId
      ? null
      : workspaceState.path;

  const presence = useAgentPresence();
  const agentStatus = sidebarProjectAgentStatus(presence);
  const agentSubtitle = agentStatus ? t(agentStatus.labelKey) : undefined;

  const windows = rendererOS === "windows";
  const items = useMemo(
    () =>
      buildSidebarProjects({
        recents,
        currentPath,
        currentProjectId,
        currentProjectName,
        windows,
      }),
    [recents, currentPath, currentProjectId, currentProjectName, windows],
  );
  const { shown, canExpand } = useMemo(
    () => visibleSidebarProjects(items, { expanded, collapsed }),
    [items, expanded, collapsed],
  );

  if (items.length === 0) return null;

  const sectionLabel = t("shell.sidebar.projects");
  const newProjectLabel = t("startup.new_project");
  const activeDisabledReason =
    switchDisabled && switchDisabledReason?.trim()
      ? switchDisabledReason.trim()
      : undefined;

  return (
    <nav
      className={cn(
        "shell-sidebar-projects",
        collapsed && "shell-sidebar-projects--collapsed",
      )}
      aria-label={sectionLabel}
      data-testid="shell-sidebar-projects"
    >
      {activeDisabledReason && (
        <span id={disabledReasonId} hidden>
          {activeDisabledReason}
        </span>
      )}
      <div className="shell-sidebar-section-header">
        <span className="shell-sidebar-section-title" aria-hidden="true">
          {sectionLabel}
        </span>
        {!collapsed && onNewProject && (
          <NewProjectHeaderButton
            label={newProjectLabel}
            disabled={switchDisabled}
            disabledReason={activeDisabledReason}
            disabledReasonId={activeDisabledReason ? disabledReasonId : undefined}
            onClick={onNewProject}
          />
        )}
      </div>

      <ul className="shell-sidebar-projects-list">
        {shown.map((item) => {
          const icon = <AppIcon icon={FilmIcon} size="heading" aria-hidden />;

          if (item.current) {
            return (
              <li key={item.key} className="shell-sidebar-projects-item">
                <SidebarRow
                  as="div"
                  icon={icon}
                  label={item.name}
                  subtitle={agentSubtitle}
                  subtitleTone={agentStatus?.subtitleTone}
                  dot={agentStatus?.dotTone}
                  dotPulse={agentStatus?.pulse}
                  active
                  collapsed={collapsed}
                  aria-current="page"
                  title={sidebarProjectTooltip(item, agentSubtitle)}
                  dataAttributes={{
                    "data-current-project": "true",
                    ...(agentStatus
                      ? { "data-agent-state": agentStatus.state }
                      : {}),
                  }}
                  data-testid="shell-sidebar-project"
                />
              </li>
            );
          }

          if (onSelectProject && item.entry !== null) {
            const entry = item.entry;
            return (
              <li key={item.key} className="shell-sidebar-projects-item">
                <SidebarProjectButtonRow
                  item={item}
                  entry={entry}
                  icon={icon}
                  collapsed={collapsed}
                  disabled={switchDisabled}
                  disabledReason={activeDisabledReason}
                  disabledReasonId={activeDisabledReason ? disabledReasonId : undefined}
                  onSelect={onSelectProject}
                />
              </li>
            );
          }

          return (
            <li key={item.key} className="shell-sidebar-projects-item">
              <SidebarRow
                as="div"
                icon={icon}
                label={item.name}
                collapsed={collapsed}
                title={sidebarProjectTooltip(item)}
                data-testid="shell-sidebar-project"
              />
            </li>
          );
        })}
      </ul>

      {!collapsed && canExpand && (
        <ProjectsDisclosureRow
          expanded={expanded}
          totalCount={items.length}
          onToggle={() => setExpanded((prev) => !prev)}
        />
      )}
    </nav>
  );
}

function SidebarProjectButtonRow({
  item,
  entry,
  icon,
  collapsed,
  disabled,
  disabledReason,
  disabledReasonId,
  onSelect,
}: {
  item: SidebarProjectItem;
  entry: RecentEntry;
  icon: ReactNode;
  collapsed: boolean;
  disabled: boolean;
  disabledReason?: string | undefined;
  disabledReasonId?: string | undefined;
  onSelect: (entry: RecentEntry) => void;
}) {
  const ref = useReturnFocusOnUnmount<HTMLButtonElement>();
  const tooltip =
    disabled && disabledReason ? disabledReason : sidebarProjectTooltip(item);

  return (
    <SidebarRow
      ref={ref}
      as="button"
      icon={icon}
      label={item.name}
      collapsed={collapsed}
      disabled={disabled}
      title={tooltip}
      {...(disabled && disabledReasonId ? { "aria-describedby": disabledReasonId } : {})}
      data-testid="shell-sidebar-project"
      onClick={() => onSelect(entry)}
    />
  );
}

function NewProjectHeaderButton({
  label,
  disabled,
  disabledReason,
  disabledReasonId,
  onClick,
}: {
  label: string;
  disabled: boolean;
  disabledReason?: string | undefined;
  disabledReasonId?: string | undefined;
  onClick: () => void;
}) {
  const ref = useReturnFocusOnUnmount<HTMLButtonElement>();

  const handleClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    onClick();
    if (document.activeElement === event.currentTarget) {
      blurAfterMouseActivation(event);
    }
  };

  return (
    <button
      ref={ref}
      type="button"
      className="shell-sidebar-section-action"
      aria-label={label}
      title={disabled && disabledReason ? disabledReason : label}
      {...(disabled && disabledReasonId ? { "aria-describedby": disabledReasonId } : {})}
      disabled={disabled}
      data-testid="shell-sidebar-new-project"
      onClick={handleClick}
    >
      <AppIcon icon={PlusIcon} size="caption" aria-hidden />
    </button>
  );
}

function ProjectsDisclosureRow({
  expanded,
  totalCount,
  onToggle,
}: {
  expanded: boolean;
  totalCount: number;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const ref = useReturnFocusOnUnmount<HTMLButtonElement>();

  return (
    <SidebarRow
      ref={ref}
      muted
      indent
      label={
        expanded
          ? t("startup.recent_show_less")
          : t("startup.recent_show_all", { count: totalCount })
      }
      aria-expanded={expanded}
      data-testid="shell-sidebar-projects-toggle"
      onClick={onToggle}
    />
  );
}
