// Editor-side project switching and new-project modal sheet (ADR 0170).
// Switching uses main's atomic `replaceWorkspace` path (`projectSwitch`):
// flushes pending `view.json` edits before asking main to swap, skips remount
// when main answers `{ switched: false }` (`sameFolder` no-op), keeps the
// active project open and untouched on failure (pruning dead recents entries
// and surfacing a localized non-modal notice), and remounts the editor only
// after main commits the swap.

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CircleAlert, X } from "lucide-react";

import { AppDialog } from "@/components/AppDialog";
import { AppIcon } from "@/components/AppIcon";
import {
  logEmit,
  projectSwitch,
  recentsRemove,
  type RecentEntry,
} from "../ipc";
import { NewProjectForm } from "../startup/StartupScreen";
import { describeOpenError, isDeadRecentError } from "../startup/openError";
import { resumeViewState, suspendViewState } from "../state/viewState";

export interface ProjectSwitchNoticeData {
  message: string;
  seq: number;
}

export interface UseProjectSwitchingOptions {
  /** True while another App-level lifecycle/edit action is running. */
  busy: boolean;
  /** True while an export job is active in main (including `awaiting_retry`). */
  exportActive: boolean;
  /** True while a clip-compute job (transcription or video description) is active. */
  computeActive?: boolean | undefined;
  /** Signals `Root` to reset session stores and remount `<App>` on the swapped workspace. */
  onWorkspaceReady: () => void;
  /** Bumps `SidebarProjects`'s refresh counter after pruning a dead recent entry. */
  onRefreshProjects: () => void;
}

export function useProjectSwitching({
  busy,
  exportActive,
  computeActive = false,
  onWorkspaceReady,
  onRefreshProjects,
}: UseProjectSwitchingOptions) {
  const { t } = useTranslation();
  const [switchingProject, setSwitchingProject] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [switchNotice, setSwitchNotice] =
    useState<ProjectSwitchNoticeData | null>(null);
  const switchingRef = useRef(false);
  const noticeSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const switchDisabled =
    busy || switchingProject || creatingProject || exportActive || computeActive;

  const dismissSwitchNotice = useCallback(() => {
    setSwitchNotice(null);
  }, []);

  const handleSelectProject = useCallback(
    async (entry: RecentEntry) => {
      if (switchingRef.current || busy || creatingProject || exportActive || computeActive) return;
      switchingRef.current = true;
      setSwitchingProject(true);
      setSwitchNotice(null);
      let didSwitch = false;
      try {
        await suspendViewState();
        const result = await projectSwitch(entry.path);
        if (!result.switched) return;
        didSwitch = true;
        onWorkspaceReady();
      } catch (e) {
        if (isDeadRecentError(e)) {
          await recentsRemove(entry.path).catch(() => {});
          if (mountedRef.current) onRefreshProjects();
        }
        const message = describeOpenError(e, entry.path, t);
        if (mountedRef.current) {
          noticeSeqRef.current += 1;
          setSwitchNotice({ message, seq: noticeSeqRef.current });
        }
        void logEmit({
          level: "error",
          category: { kind: "Project" },
          source: { kind: "User" },
          message,
          details: { path: entry.path, surfaced: true },
        }).catch(() => {});
      } finally {
        switchingRef.current = false;
        if (!didSwitch) {
          resumeViewState();
          if (mountedRef.current) {
            setSwitchingProject(false);
          }
        }
      }
    },
    [busy, computeActive, creatingProject, exportActive, onRefreshProjects, onWorkspaceReady, t],
  );

  const openNewProject = useCallback(() => {
    if (switchingRef.current || busy || creatingProject || exportActive || computeActive) return;
    setSwitchNotice(null);
    setNewProjectOpen(true);
  }, [busy, computeActive, creatingProject, exportActive]);

  const closeNewProject = useCallback(() => {
    if (creatingProject) return;
    setNewProjectOpen(false);
  }, [creatingProject]);

  const handleNewProjectCreated = useCallback(() => {
    setCreatingProject(false);
    setNewProjectOpen(false);
    onWorkspaceReady();
  }, [onWorkspaceReady]);

  return {
    switchingProject,
    creatingProject,
    newProjectOpen,
    switchDisabled,
    switchNotice,
    dismissSwitchNotice,
    handleSelectProject,
    openNewProject,
    closeNewProject,
    handleNewProjectCreated,
    setCreatingProject,
  };
}

/** Modal sheet hosting the shared `NewProjectForm` over the editor (ADR 0170). */
export function EditorNewProjectDialog({
  open,
  creating,
  disabled,
  onClose,
  onCreated,
  onBusyChange,
}: {
  open: boolean;
  creating: boolean;
  disabled: boolean;
  onClose: () => void;
  onCreated: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useTranslation();
  if (!open) return null;
  return (
    <AppDialog
      title={t("new_project.title")}
      onClose={creating ? undefined : onClose}
      panelClassName="project-create-dialog"
    >
      <NewProjectForm
        inDialog
        disabled={disabled}
        beforeCreate={suspendViewState}
        onCreateError={resumeViewState}
        onCancel={onClose}
        onCreated={onCreated}
        onBusyChange={onBusyChange}
      />
    </AppDialog>
  );
}

/** Non-modal corner notice shown when switching projects from the sidebar fails.
 *  Reuses `.compute-notice` so it never steals focus and stays readable until
 *  dismissed or superseded by the next switch attempt. */
export function ProjectSwitchNotice({
  notice,
  onDismiss,
}: {
  notice: ProjectSwitchNoticeData | null;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  if (notice === null) return null;
  return (
    <aside
      className="compute-notice outcome-error"
      data-testid="project-switch-notice"
      key={notice.seq}
    >
      <AppIcon
        icon={CircleAlert}
        size="body"
        className="compute-notice-icon"
        aria-hidden
      />
      <div role="alert" className="compute-notice-copy">
        <strong>{t("shell.sidebar.switch_failed_title")}</strong>
        <p>{notice.message}</p>
      </div>
      <button
        type="button"
        className="compute-notice-dismiss"
        aria-label={t("shell.sidebar.notice_dismiss")}
        title={t("shell.sidebar.notice_dismiss")}
        onClick={onDismiss}
      >
        <AppIcon icon={X} size="label" aria-hidden />
      </button>
    </aside>
  );
}
