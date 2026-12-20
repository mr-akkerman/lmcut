import { open as openDialog } from "@/bridge/dialog";
import { documentDir } from "@/bridge/path";
import type { TFunction } from "i18next";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { useNativeMenu } from "../menu/nativeMenu";
import {
  ShortcutBindingsProvider,
  useEffectiveBindings,
} from "../shortcuts/bindings-context";
import { ariaKeyShortcut, resolveAccelerator } from "../shortcuts/match";
import {
  useShortcuts,
  type HandlerMap,
  type OverrideMap,
} from "../shortcuts/useShortcuts";
import { wireDecodeComponent } from "../settings/decodeComponentStore";
import { SettingsPanel } from "../settings/SettingsPanel";
import { AppInput } from "../components/AppInput";
import { AppNumberField } from "../components/AppNumberField";
import { CardGroup, CardGroupRow } from "../components/CardGroup";
import {
  SegmentedControl,
  type SegmentedControlOption,
} from "../components/SegmentedControl";
import { SidebarRow } from "../components/SidebarRow";
import { WindowControls } from "../components/WindowControls";
import { ShellFrame } from "../shell/ShellFrame";
import { SidebarCollapseButton } from "../shell/SidebarCollapseButton";
import {
  loadShell,
  toggleSidebarCollapsed,
  useSidebarCollapsed,
} from "../shell/shellStore";
import { DiagnosticReport } from '../app/DiagnosticReport';
import { UpdateButton } from '../app/UpdateButton';
import { Button } from "@/components/ui/button";
import {
  BugIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ClapperboardIcon,
  FilmIcon,
  FolderOpenIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  XIcon,
} from "lucide-react";
import {
  keybindingsGet,
  projectNewWorkspace,
  projectOpen,
  recentsLastNewProjectParent,
  recentsList,
  recentsRemove,
  type KeybindingsMap,
  type RecentEntry,
} from "../ipc";
import {
  DEFAULT_CANVAS,
  FPS_OPTIONS,
  canvasSizeError,
  formatFps,
  fpsLabel,
  resolutionLabel,
} from "./canvasPresets";
import { validateProjectName } from "../../shared/newProject";
import {
  cleanIpcDetail,
  describeCreateError,
  describeOpenError,
  isDeadRecentError,
} from "./openError";
import { AppIcon } from "@/components/AppIcon";
import { onProjectFolderDropped } from "@/bridge/startup";
import { isMac } from "../platform";
import {
  CANVAS_FORMATS,
  SHORT_SIDES,
  canvasSize,
  matchCanvas,
  shortSideLabel,
  type CanvasFormatId,
  type ShortSide,
} from "./canvasFormats";

interface Props {
  /// Called once the user has successfully picked or created a workspace.
  /// The host (`main.tsx`) flips the rendered tree to `<App />`.
  onWorkspaceReady: () => void;
}

/// Top-level entry surface on the shared floating-sidebar shell (ADR 0170).
/// Every editor session starts here; the user picks New / Open / Recent or
/// drops a project folder to advance into the editor.
export function StartupScreen({ onWorkspaceReady }: Props) {
  const { t } = useTranslation();
  const sidebarCollapsed = useSidebarCollapsed();
  const [recents, setRecents] = useState<RecentEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [keybindings, setKeybindings] = useState<KeybindingsMap>({});
  const [recentsExpanded, setRecentsExpanded] = useState(readRecentsExpanded);
  const sidebarRecentsListId = useId();
  const recentListId = useId();
  const [recentQuery, setRecentQuery] = useState("");
  const [newProjectFormat, setNewProjectFormat] = useState<CanvasFormatId | "custom" | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const homeRef = useRef<HTMLElement>(null);
  const screenBusy = busy || creatingProject;
  const toggleRecentsExpanded = useCallback(() => {
    const next = !recentsExpanded;
    setRecentsExpanded(next);
    writeRecentsExpanded(next);
  }, [recentsExpanded]);

  // Read shell.json so the floating sidebar starts with the same collapsed
  // state the editor will keep when a project opens (ADR 0170).
  useEffect(() => {
    void loadShell();
  }, []);

  // Settings and sidebar collapse are the catalogued actions this screen can
  // run — there is no project yet to save or export — so only `openSettings`
  // projects into the macOS App menu while both work via `useShortcuts`.
  // `keybindings` is a Record<string, string[]> from main; the cast narrows it
  // to the catalogue's ids, exactly as App.tsx does.
  const settingsHandlers = useMemo<HandlerMap>(
    () => ({
      openSettings: () => setSettingsOpen(true),
      toggleSidebar: toggleSidebarCollapsed,
    }),
    [],
  );
  const settingsOverrides = keybindings as OverrideMap;
  useShortcuts({ handlers: settingsHandlers, overrides: settingsOverrides });
  useNativeMenu({ handlers: settingsHandlers, overrides: settingsOverrides });

  const refreshRecents = useCallback(async () => {
    try {
      setRecents(await recentsList());
    } catch (e) {
      // Reading the list has no refusal vocabulary of its own — a failure here
      // is the store's fs or JSON, which stays English (see cleanIpcDetail).
      setError(t("startup.recents_load_failed", { detail: cleanIpcDetail(e) }));
    }
  }, [t]);

  useEffect(() => {
    void refreshRecents();
  }, [refreshRecents]);

  // Effective bindings are needed before the Settings dialog is ever opened:
  // this screen dispatches Cmd+, itself and projects that chord into the macOS
  // App menu. Reading them only alongside the dialog (below) would show — and
  // on macOS bind — the catalogue default to a user who had rebound it.
  useEffect(() => {
    keybindingsGet()
      .then(setKeybindings)
      .catch(() => {});
  }, []);

  // App preferences are wired at the renderer root. Load dialog-only services
  // here and refresh shortcuts in case another window changed them.
  useEffect(() => {
    if (!settingsOpen) return;
    void wireDecodeComponent();
    keybindingsGet()
      .then(setKeybindings)
      .catch(() => {});
  }, [settingsOpen]);

  useEffect(() => {
    if (homeRef.current) homeRef.current.scrollTop = 0;
  }, [newProjectOpen]);

  const runProtected = useCallback(
    async (
      action: () => Promise<void>,
      formatError?: (err: unknown) => string,
    ) => {
      if (screenBusy) return;
      setBusy(true);
      setError(null);
      try {
        await action();
      } catch (e) {
        setError(formatError ? formatError(e) : String(e));
      } finally {
        setBusy(false);
      }
    },
    [screenBusy],
  );

  const openWorkspaceFolder = useCallback(async () => {
    const picked = await openDialog({
      title: t("startup.open_dialog_title"),
      directory: true,
      multiple: false,
    });
    if (typeof picked !== "string") return;
    await runProtected(
      async () => {
        await projectOpen(picked);
        onWorkspaceReady();
      },
      (e) => describeOpenError(e, picked, t),
    );
  }, [t, runProtected, onWorkspaceReady]);

  const openRecent = useCallback(
    async (entry: RecentEntry) => {
      await runProtected(
        async () => {
          try {
            await projectOpen(entry.path);
            onWorkspaceReady();
          } catch (e) {
            // Folder was moved/deleted (PROJECT_FOLDER_MISSING) or stopped
            // being a project (NOT_PROJECT_FOLDER). Either way the entry is
            // permanently dead — drop it so the list doesn't keep offering
            // it. Transient errors keep the entry for a retry.
            if (isDeadRecentError(e)) {
              await recentsRemove(entry.path).catch(() => {});
              await refreshRecents();
            }
            throw e;
          }
        },
        (e) => describeOpenError(e, entry.path, t),
      );
    },
    [t, runProtected, onWorkspaceReady, refreshRecents],
  );

  const shownRecents = useMemo(() => {
    if (recents === null) return [];
    // The query filters only while its field is on screen: removing recents
    // down to the collapsed count hides the field, and with it the filter.
    const q = recents.length > COLLAPSED_RECENT_COUNT ? recentQuery.trim().toLowerCase() : "";
    if (q) {
      return recents.filter(
        (r) => r.name.toLowerCase().includes(q) || r.path.toLowerCase().includes(q),
      );
    }
    return recentsExpanded ? recents : recents.slice(0, COLLAPSED_RECENT_COUNT);
  }, [recents, recentQuery, recentsExpanded]);
  const sidebarRecents = useMemo(() => {
    if (recents === null) return [];
    return recentsExpanded ? recents : recents.slice(0, COLLAPSED_RECENT_COUNT);
  }, [recents, recentsExpanded]);
  const canSearchRecents = recents !== null && recents.length > COLLAPSED_RECENT_COUNT;

  const startNewProject = useCallback(
    (format: CanvasFormatId | "custom" | null) => {
      if (screenBusy) return;
      setError(null);
      // Clicking the active sidebar row or pressing Mod+N while the inline form
      // is already shown keeps the user's in-progress fields intact.
      if (newProjectOpen && format === null) return;
      setNewProjectFormat(format);
      setNewProjectOpen(true);
    },
    [newProjectOpen, screenBusy],
  );

  // The screen's two actions on the platform's own chords. Only while no modal
  // sits on top of it: a dialog owns the keyboard, whereas the inline New
  // project view stays part of the startup screen so Mod+O still works. Some
  // dialogs (Update) keep their open state to themselves, so the DOM is asked
  // as well. Matched by physical key, so the chords work on any layout.
  const modalOpen = settingsOpen || reportOpen;
  useEffect(() => {
    if (modalOpen) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (!mod || e.altKey || e.shiftKey || e.repeat || screenBusy) return;
      if (hasOpenDialog()) return;
      if (e.code === "KeyN") {
        e.preventDefault();
        startNewProject(null);
      } else if (e.code === "KeyO") {
        e.preventDefault();
        void openWorkspaceFolder();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modalOpen, screenBusy, startNewProject, openWorkspaceFolder]);

  // A project folder dropped anywhere on the screen opens like Open project….
  const openDroppedFolder = useCallback(
    async (dropped: string) => {
      setDropActive(false);
      if (screenBusy || hasOpenDialog()) return;
      // A dropped project.json stands for the folder that holds it.
      const picked = /[\\/]project\.json$/i.test(dropped)
        ? dropped.replace(/[\\/]project\.json$/i, "")
        : dropped;
      await runProtected(
        async () => {
          await projectOpen(picked);
          onWorkspaceReady();
        },
        (e) => describeOpenError(e, picked, t),
      );
    },
    [screenBusy, runProtected, onWorkspaceReady, t],
  );
  // A modal dialog on top owns the screen: a drop under it opens nothing.
  useEffect(
    () => (modalOpen ? undefined : onProjectFolderDropped((p) => void openDroppedFolder(p))),
    [modalOpen, openDroppedFolder],
  );
  const dragDepth = useRef(0);
  // A drag that leaves through the window's drag region may skip dragleave;
  // the drag's end always arrives, so it clears the overlay.
  useEffect(() => {
    const reset = () => {
      dragDepth.current = 0;
      setDropActive(false);
    };
    window.addEventListener("dragend", reset);
    window.addEventListener("drop", reset);
    return () => {
      window.removeEventListener("dragend", reset);
      window.removeEventListener("drop", reset);
    };
  }, []);
  const isFileDrag = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files");

  const newProjectShortcut = resolveAccelerator("Mod+N");
  const newProjectKeyShortcuts = ariaKeyShortcut("Mod+N");
  const openProjectShortcut = resolveAccelerator("Mod+O");
  const openProjectKeyShortcuts = ariaKeyShortcut("Mod+O");

  return (
    <ShortcutBindingsProvider overrides={settingsOverrides}>
      <div
        className="startup-screen"
        onDragEnter={(e) => {
          if (!isFileDrag(e) || modalOpen || screenBusy || hasOpenDialog()) return;
          dragDepth.current += 1;
          setDropActive(true);
        }}
        onDragLeave={(e) => {
          if (!isFileDrag(e)) return;
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setDropActive(false);
        }}
        onDrop={() => {
          dragDepth.current = 0;
          setDropActive(false);
        }}
      >
        <ShellFrame
          className="startup-shell"
          sidebarLabel={t("shell.sidebar.label")}
          sidebarCollapsed={sidebarCollapsed}
          sidebarTopBar={<SidebarCollapseButton />}
          sidebarBody={
            <>
              <div
                className="startup-sidebar-actions"
                role="group"
                aria-label={t("startup.actions_label")}
                data-testid="startup-sidebar-actions"
              >
                <SidebarRow
                  icon={<AppIcon icon={PlusIcon} size="heading" aria-hidden />}
                  iconTone="accent"
                  label={t("startup.new_project")}
                  shortcut={newProjectShortcut}
                  keyShortcuts={newProjectKeyShortcuts}
                  active={newProjectOpen}
                  {...(newProjectOpen ? { "aria-current": "page" as const } : {})}
                  collapsed={sidebarCollapsed}
                  disabled={screenBusy}
                  data-testid="startup-sidebar-new-project"
                  onClick={() => startNewProject(null)}
                />
                <SidebarRow
                  icon={<AppIcon icon={FolderOpenIcon} size="heading" aria-hidden />}
                  label={t("startup.open_project")}
                  shortcut={openProjectShortcut}
                  keyShortcuts={openProjectKeyShortcuts}
                  collapsed={sidebarCollapsed}
                  disabled={screenBusy}
                  data-testid="startup-sidebar-open-project"
                  onClick={openWorkspaceFolder}
                />
              </div>

              {recents !== null && recents.length > 0 && (
                <nav
                  className={cn(
                    "startup-sidebar-recents",
                    sidebarCollapsed && "startup-sidebar-recents--collapsed",
                  )}
                  aria-label={t("startup.recent_heading")}
                  data-testid="startup-sidebar-recents"
                >
                  <div className="shell-sidebar-section-header">
                    <span className="shell-sidebar-section-title" aria-hidden="true">
                      {t("startup.recent_heading")}
                    </span>
                  </div>
                  <div id={sidebarRecentsListId} className="startup-sidebar-recents-list">
                    {sidebarRecents.map((entry) => (
                      <SidebarRow
                        key={entry.path}
                        icon={<AppIcon icon={FilmIcon} size="heading" aria-hidden />}
                        label={entry.name}
                        subtitle={`${parentLabel(entry.path)} · ${formatLastOpened(entry.last_opened, t)}`}
                        title={sidebarCollapsed ? `${entry.name} — ${entry.path}` : entry.path}
                        collapsed={sidebarCollapsed}
                        disabled={screenBusy}
                        data-testid="startup-sidebar-recent"
                        onClick={() => openRecent(entry)}
                      />
                    ))}
                    {!sidebarCollapsed && canSearchRecents && (
                      <SidebarRow
                        muted
                        indent
                        label={
                          recentsExpanded
                            ? t("startup.recent_show_less")
                            : t("startup.recent_show_all", { count: recents.length })
                        }
                        aria-expanded={recentsExpanded}
                        aria-controls={sidebarRecentsListId}
                        data-testid="startup-sidebar-recents-toggle"
                        onClick={toggleRecentsExpanded}
                      />
                    )}
                  </div>
                </nav>
              )}
            </>
          }
          sidebarFooter={
            <StartupSidebarFooter
              collapsed={sidebarCollapsed}
              onOpenSettings={() => setSettingsOpen(true)}
              onOpenReport={() => setReportOpen(true)}
            />
          }
          header={
            <div className="app-top-chrome">
              <header
                className="startup-header"
                data-testid="startup-header"
                data-drag-region
              >
                {/* Decorative brand in the quiet content header: the <h1>
                    below names the product. */}
                <span className="startup-header-brand" aria-hidden="true" data-drag-region>
                  <img
                    className="app-header-logo"
                    src="./icons/icon.svg"
                    alt=""
                    width={18}
                    height={18}
                    data-drag-region
                  />
                  <span className="startup-header-wordmark" data-drag-region>
                    {t("app.title")}
                  </span>
                </span>
                <div className="header-right">
                  <WindowControls />
                </div>
              </header>
            </div>
          }
          overlays={
            <>
              {dropActive && (
                <div className="startup-drop-overlay" aria-hidden="true">
                  <AppIcon icon={FolderOpenIcon} size="display" strokeWidth={1.25} />
                  <span>{t("startup.drop_overlay")}</span>
                </div>
              )}

              {settingsOpen && (
                // No composition props: there is no open project here, so the
                // project-scoped "Project" category hides itself (see SettingsPanel).
                <SettingsPanel
                  onClose={() => setSettingsOpen(false)}
                  keybindings={keybindings}
                  onKeybindingsChanged={setKeybindings}
                />
              )}
              {reportOpen && <DiagnosticReport onClose={() => setReportOpen(false)} />}
            </>
          }
        >
          <main className="startup-home" ref={homeRef}>
            {newProjectOpen ? (
              <div className="project-create-page">
                {error && <p className="startup-error" role="alert">{error}</p>}
                <NewProjectForm
                  initialFormat={newProjectFormat}
                  disabled={busy}
                  onCancel={() => {
                    setCreatingProject(false);
                    setNewProjectOpen(false);
                  }}
                  onCreated={() => {
                    setCreatingProject(false);
                    setNewProjectOpen(false);
                    onWorkspaceReady();
                  }}
                  onBusyChange={setCreatingProject}
                />
              </div>
            ) : (
            <div className="startup-home-inner">
              <header className="startup-hero">
                <div className="startup-hero-text">
                  <h1>{t("app.title")}</h1>
                  <p className="startup-subtitle">{t("startup.subtitle")}</p>
                </div>
              </header>

              {error && <p className="startup-error" role="alert">{error}</p>}

              <section className="startup-formats" aria-labelledby="startup-formats-heading">
                <h2 id="startup-formats-heading" className="startup-section-title">
                  {t("startup.formats_heading")}
                </h2>
                <div className="startup-format-grid">
                  {[...CANVAS_FORMATS.map((f) => f.id), "custom" as const].map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="startup-format"
                      onClick={() => startNewProject(id)}
                      disabled={busy}
                    >
                      <span className="startup-format-stage" aria-hidden="true">
                        <FormatGlyph format={id} />
                      </span>
                      <span className="startup-format-name">{t(`canvas_format.${id}`)}</span>
                      <span className="startup-format-hint">
                        {formatRatioLabel(id) ? `${formatRatioLabel(id)} · ` : ""}
                        {t(`canvas_format.${id}_hint`)}
                      </span>
                    </button>
                  ))}
                </div>
              </section>

              <section className="startup-recent" aria-labelledby="startup-recent-heading">
                <div className="startup-recent-header">
                  <h2 id="startup-recent-heading" className="startup-section-title">
                    {t("startup.recent_heading")}
                  </h2>
                  {canSearchRecents && (
                    <label className="startup-recent-search">
                      <AppIcon icon={SearchIcon} size="body" aria-hidden />
                      <input
                        type="search"
                        value={recentQuery}
                        onChange={(e) => setRecentQuery(e.target.value)}
                        placeholder={t("startup.recent_search_placeholder")}
                        aria-label={t("startup.recent_search_placeholder")}
                        spellCheck={false}
                      />
                    </label>
                  )}
                  {canSearchRecents && !recentQuery.trim() && (
                    <button
                      type="button"
                      className="startup-recent-toggle"
                      onClick={toggleRecentsExpanded}
                      aria-expanded={recentsExpanded}
                      aria-controls={recentListId}
                    >
                      {recentsExpanded
                        ? t("startup.recent_show_less")
                        : t("startup.recent_show_all", { count: recents!.length })}
                      <span className="startup-recent-toggle-chevron" aria-hidden="true">
                        {recentsExpanded ? (
                          <AppIcon icon={ChevronUpIcon} size="body" />
                        ) : (
                          <AppIcon icon={ChevronDownIcon} size="body" />
                        )}
                      </span>
                    </button>
                  )}
                </div>
                {recents === null ? (
                  <p className="startup-recent-empty">{t("startup.recent_loading")}</p>
                ) : recents.length === 0 ? (
                  <div className="startup-recent-empty">
                    <AppIcon icon={ClapperboardIcon} size="display" strokeWidth={1.25} aria-hidden />
                    <p>{t("startup.recent_empty")}</p>
                  </div>
                ) : shownRecents.length === 0 ? (
                  <p className="startup-recent-empty">{t("startup.recent_no_match")}</p>
                ) : (
                  <ul id={recentListId} className="startup-recent-list">
                    {shownRecents.map((entry) => (
                      <li key={entry.path}>
                        <button
                          type="button"
                          className="startup-recent-item"
                          onClick={() => openRecent(entry)}
                          disabled={busy}
                          title={entry.path}
                        >
                          <span
                            className={`startup-recent-thumb tone-${toneOf(entry.name)}`}
                            aria-hidden="true"
                          >
                            {monogram(entry.name)}
                          </span>
                          <span className="startup-recent-text">
                            <span className="startup-recent-name">{entry.name}</span>
                            <span className="startup-recent-meta">
                              <span className="startup-recent-path">{parentLabel(entry.path)}</span>
                              <span aria-hidden="true"> · </span>
                              {formatLastOpened(entry.last_opened, t)}
                            </span>
                          </span>
                        </button>
                        <button
                          type="button"
                          className="startup-recent-remove"
                          onClick={async (e) => {
                            e.stopPropagation();
                            await recentsRemove(entry.path).catch(() => {});
                            await refreshRecents();
                          }}
                          title={t("startup.recent_remove_hint")}
                          aria-label={t("startup.recent_remove_hint")}
                        >
                          <AppIcon icon={XIcon} size="body" aria-hidden />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <StartupHomeFooter />
            </div>
            )}
          </main>
        </ShellFrame>
      </div>
    </ShortcutBindingsProvider>
  );
}

function hasOpenDialog(): boolean {
  return document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
}

/// Bottom utility rows inside Startup's floating sidebar (ADR 0170): update
/// notice, issue report, and app settings with its live shortcut override.
function StartupSidebarFooter({
  collapsed,
  onOpenSettings,
  onOpenReport,
}: {
  collapsed: boolean;
  onOpenSettings: () => void;
  onOpenReport: () => void;
}) {
  const { t } = useTranslation();
  const settingsBinding = useEffectiveBindings("openSettings");
  const settingsShortcut = settingsBinding ? resolveAccelerator(settingsBinding) : "";
  const settingsKeyShortcuts = settingsBinding ? ariaKeyShortcut(settingsBinding) : undefined;

  return (
    <>
      <UpdateButton collapsed={collapsed} />
      <SidebarRow
        className="startup-report-toggle"
        data-testid="startup-sidebar-report"
        icon={<AppIcon icon={BugIcon} size="heading" aria-hidden />}
        label={t("help.report_issue")}
        muted
        collapsed={collapsed}
        onClick={onOpenReport}
      />
      <SidebarRow
        className="startup-settings-toggle"
        data-testid="startup-sidebar-settings"
        icon={<AppIcon icon={SettingsIcon} size="heading" aria-hidden />}
        label={t("settings.heading")}
        shortcut={settingsShortcut || undefined}
        keyShortcuts={settingsKeyShortcuts}
        muted
        collapsed={collapsed}
        onClick={onOpenSettings}
      />
    </>
  );
}

function StartupHomeFooter() {
  const { t } = useTranslation();
  const settingsBinding = useEffectiveBindings("openSettings");
  const settingsShortcut = settingsBinding ? resolveAccelerator(settingsBinding) : "";

  return (
    <footer className="startup-home-foot">
      <span>{t("startup.drop_hint")}</span>
      {settingsShortcut && (
        <>
          <span aria-hidden="true">·</span>
          <span>
            <kbd className="startup-kbd">{settingsShortcut}</kbd> {t("settings.heading")}
          </span>
        </>
      )}
    </footer>
  );
}

/// Up to two letters for a recent project's tile: the initials of its first two
/// words, else its first two characters.
export function monogram(name: string): string {
  const words = name.trim().split(/[\s_\-.]+/).filter(Boolean);
  const letters =
    words.length >= 2 ? `${words[0]![0]}${words[1]![0]}` : (words[0] ?? "").slice(0, 2);
  return letters.toUpperCase() || "·";
}

/// A stable tone for a recent project's tile, from its name, so a project keeps
/// its colour from one launch to the next.
export function toneOf(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return h % RECENT_TONES;
}
const RECENT_TONES = 6;

/// The folder a project sits in, kept short: its last two segments.
export function parentLabel(path: string): string {
  const sep = path.includes("\\") ? "\\" : "/";
  const parts = path.split(/[\\/]+/).filter(Boolean);
  parts.pop();
  if (parts.length === 0) return path;
  const tail = parts.slice(-2).join(sep);
  return parts.length > 2 ? `…${sep}${tail}` : tail;
}

function formatRatioLabel(id: CanvasFormatId | "custom"): string | null {
  const f = CANVAS_FORMATS.find((x) => x.id === id);
  return f ? `${f.ratio[0]}:${f.ratio[1]}` : null;
}

/// An outline of a format's shape, drawn at its true proportions inside a
/// square box; Custom is a dashed frame.
export function FormatGlyph({ format }: { format: CanvasFormatId | "custom" }) {
  const f = CANVAS_FORMATS.find((x) => x.id === format);
  const [w, h] = f ? f.ratio : [4, 3];
  const scale = 1 / Math.max(w, h);
  return (
    <span
      className={f ? "format-glyph" : "format-glyph is-custom"}
      style={{ width: `${w * scale * 100}%`, height: `${h * scale * 100}%` }}
    />
  );
}

/// How many recents to show before the disclosure toggle appears. Main caps
/// the store at 10 (`main/recents.ts::MAX_RECENTS`), so the "expanded" view
/// reveals at most 6 additional entries.
const COLLAPSED_RECENT_COUNT = 4;

/// The recents disclosure is remembered for the window's session: it survives
/// the hop back from the editor and a renderer reload, and a new window or app
/// launch starts collapsed. Not an app setting.
const RECENTS_EXPANDED_KEY = "lmcut.startup.recentsExpanded";

function readRecentsExpanded(): boolean {
  return sessionStorage.getItem(RECENTS_EXPANDED_KEY) === "1";
}

function writeRecentsExpanded(expanded: boolean): void {
  sessionStorage.setItem(RECENTS_EXPANDED_KEY, expanded ? "1" : "0");
}

/// Join a parent folder + project name into a full path. Picks the
/// separator from whatever the parent uses (`\` if it contains one,
/// else `/`); defaults to `\` since the primary target is Windows.
function joinPath(parent: string, name: string): string {
  const sep = parent.includes("\\") ? "\\" : parent.includes("/") ? "/" : "\\";
  const trimmed = parent.replace(/[\\/]+$/, "");
  return `${trimmed}${sep}${name}`;
}

/// The integer rates offered as one click each; the NTSC rates sit behind More.
const QUICK_RATE_DENS = 1;

/// Exported for NewProjectForm.test.tsx (same arrangement as CanvasSection).
/// Arrow keys inside a radio group move to the next choice and pick it, as a
/// native radio group does. Disabled choices are skipped.
function radioArrows(e: ReactKeyboardEvent<HTMLElement>) {
  const step =
    e.key === "ArrowRight" || e.key === "ArrowDown" ? 1
    : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1
    : 0;
  if (step === 0) return;
  const radios = Array.from(
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)'),
  );
  if (radios.length === 0) return;
  const at = radios.indexOf(document.activeElement as HTMLButtonElement);
  const next = radios[(at + step + radios.length) % radios.length];
  if (!next) return;
  e.preventDefault();
  next.focus();
  next.click();
}

export function NewProjectForm({
  initialFormat = null,
  disabled = false,
  inDialog = false,
  beforeCreate,
  onCreateError,
  onCancel,
  onCreated,
  onBusyChange,
}: {
  /// The format the start screen's format row picked, or null for the default.
  initialFormat?: CanvasFormatId | "custom" | null;
  /// Disables the form while the host runs another workspace transition
  /// (such as opening a recent or dropped project from the sidebar).
  disabled?: boolean;
  /// True when hosted inside an `AppDialog` modal sheet over the editor: omits
  /// the duplicate heading and lets `AppDialog` own Escape dismissal while
  /// keeping `Mod+Enter` working inside the sheet.
  inDialog?: boolean;
  /// Optional hook run immediately before `projectNewWorkspace` (used by the
  /// editor sheet to flush and suspend `view.json` edits before main swaps workspaces).
  beforeCreate?: (() => Promise<void>) | undefined;
  /// Optional hook run when creation fails so the host can undo `beforeCreate`
  /// side effects (such as resuming `view.json` writes).
  onCreateError?: (() => void) | undefined;
  onCancel: () => void;
  onCreated: () => void;
  /// Reports in-flight creation to the host so sibling startup actions stay
  /// disabled while workspace creation runs.
  onBusyChange?: (busy: boolean) => void;
}) {
  const { t } = useTranslation();
  const formRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const nameInputId = useId();
  const nameErrorId = useId();
  const formatLabelId = useId();
  const resolutionLabelId = useId();
  const rateLabelId = useId();
  const sizeErrorId = useId();
  const [name, setName] = useState("");
  const [parentFolder, setParentFolder] = useState<string>("");
  /// Shape and size are two choices: the format (where the film is watched) and
  /// the resolution (its short side). Custom leaves the grid for typed sizes.
  /// The rate is a separate decision, as in Settings › Canvas: a 4K project is
  /// not automatically a 60 fps one.
  const defaults = matchCanvas(DEFAULT_CANVAS) ?? { format: "landscape" as const, side: 1080 as const };
  const [format, setFormat] = useState<CanvasFormatId | "custom">(
    initialFormat ?? defaults.format,
  );
  const [side, setSide] = useState<ShortSide>(defaults.side);
  const [customSize, setCustomSize] = useState<{ width: number; height: number }>(() =>
    canvasSize(
      initialFormat && initialFormat !== "custom" ? initialFormat : defaults.format,
      defaults.side,
    ),
  );
  const [fps, setFps] = useState<{ num: number; den: number }>({
    num: DEFAULT_CANVAS.fpsNum,
    den: DEFAULT_CANVAS.fpsDen,
  });
  const [moreRates, setMoreRates] = useState(false);
  const [busy, setBusy] = useState(false);
  const submittingRef = useRef(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const formBusy = busy || disabled;

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  // First-launch: ask the backend for the last-used parent. If the
  // user never created a project before, fall back to the OS Documents
  // directory so they don't start at `C:\Users\<name>\`.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const last = await recentsLastNewProjectParent();
        if (cancelled) return;
        if (last) {
          setParentFolder(last);
          return;
        }
        const docs = await documentDir();
        if (cancelled) return;
        if (docs) setParentFolder(docs);
      } catch {
        // Leave parentFolder empty; the picker still works.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const pickParent = useCallback(async () => {
    if (formBusy) return;
    const picked = await openDialog({
      title: t("new_project.pick_parent_title"),
      directory: true,
      multiple: false,
      ...(parentFolder ? { defaultPath: parentFolder } : {}),
    });
    if (typeof picked === "string") {
      setParentFolder(picked);
      setSubmitError(null);
    }
  }, [formBusy, t, parentFolder]);

  const isCustom = format === "custom";
  const size = isCustom ? customSize : canvasSize(format, side);
  const chooseFormat = (next: CanvasFormatId | "custom") => {
    // Custom is a MODE, not a size: its fields start from whatever size was
    // last shown, so switching to it never jumps the preview.
    if (next === "custom") setCustomSize(size);
    setFormat(next);
  };

  const nameValidationKey = validateProjectName(name);
  const showNameError = Boolean(nameValidationKey && name.length > 0);
  /// Same rule as Settings › Canvas, from the same validator. There is no Apply
  /// button here to hold a bad size back — nothing exists until Create — so an
  /// invalid size gates Create instead.
  const sizeFault = isCustom ? canvasSizeError(size.width, size.height) : null;
  const sizeError =
    sizeFault === null ? null : t(sizeFault.key, sizeFault.params ?? {});
  const canCreate =
    !formBusy && !nameValidationKey && parentFolder.length > 0 && sizeError === null;
  const previewPath = name.trim() && parentFolder
    ? joinPath(parentFolder, name.trim())
    : null;

  const quickRates = FPS_OPTIONS.filter((f) => f.den === QUICK_RATE_DENS)
    .slice()
    .sort((a, b) => a.num - b.num);
  const ntscRates = FPS_OPTIONS.filter((f) => f.den !== QUICK_RATE_DENS);
  const showNtsc = moreRates || fps.den !== QUICK_RATE_DENS;
  const visibleRates = showNtsc ? [...quickRates, ...ntscRates] : quickRates;

  const resolutionOptions: SegmentedControlOption<string>[] = isCustom
    ? []
    : SHORT_SIDES.map((s) => {
        const dims = canvasSize(format, s);
        return {
          value: String(s),
          label: shortSideLabel(s),
          ariaLabel: `${shortSideLabel(s)} (${resolutionLabel(dims)})`,
          title: resolutionLabel(dims),
        };
      });

  const rateOptions: SegmentedControlOption<string>[] = visibleRates.map((f) => ({
    value: `${f.num}/${f.den}`,
    label: formatFps(f.num, f.den),
    ariaLabel: fpsLabel(f, t),
    title: fpsLabel(f, t),
  }));

  const submit = useCallback(async () => {
    if (!canCreate || submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    setSubmitError(null);
    try {
      await beforeCreate?.();
      await projectNewWorkspace({
        parentFolder,
        name: name.trim(),
        canvas: {
          width: size.width,
          height: size.height,
          fpsNum: fps.num,
          fpsDen: fps.den,
        },
      });
      onCreated();
    } catch (e) {
      // The refusal carries no path — main composed the same target this form
      // is already previewing — so hand the copy map that, not a parsed-back one.
      onCreateError?.();
      submittingRef.current = false;
      setSubmitError(describeCreateError(e, previewPath ?? "", t));
      setBusy(false);
    }
  }, [canCreate, beforeCreate, onCreateError, parentFolder, name, size.width, size.height, fps, previewPath, t, onCreated]);

  // Handle Escape (inline startup mode) and Mod+Enter (create) at the window
  // level so they keep working after SegmentedControl releases pointer focus,
  // while yielding to fields that consumed Escape and to stacked modal dialogs.
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing) return;
      if (inDialog) {
        const dialogs = document.querySelectorAll('[role="dialog"], [role="alertdialog"]');
        const topDialog = dialogs.length > 0 ? dialogs.item(dialogs.length - 1) : null;
        if (topDialog !== null && formRef.current && !topDialog.contains(formRef.current)) return;
      } else if (hasOpenDialog()) {
        return;
      }
      if (
        !inDialog &&
        e.key === "Escape" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        if (formBusy) return;
        e.preventDefault();
        onCancel();
      } else if (
        e.key === "Enter" &&
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey &&
        canCreate
      ) {
        e.preventDefault();
        void submit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inDialog, formBusy, canCreate, onCancel, submit]);

  const orientation =
    size.width === size.height
      ? t("new_project.orientation_square")
      : size.width > size.height
        ? t("new_project.orientation_landscape")
        : t("new_project.orientation_vertical");

  return (
    <section
      ref={formRef}
      className={inDialog ? "project-create project-create--dialog" : "project-create"}
      {...(inDialog
        ? { "aria-label": t("new_project.title") }
        : { "aria-labelledby": titleId })}
      data-testid="new-project-form"
    >
      {!inDialog && (
        <header className="project-create-header">
          <h1 id={titleId}>{t("new_project.title")}</h1>
        </header>
      )}

      <div className="project-create-grid">
        <div className="project-create-form">
          <CardGroup className="project-create-card">
            <CardGroupRow
              label={t("new_project.name")}
              htmlFor={nameInputId}
              align={showNameError ? "start" : "center"}
              controlClassName="project-create-name-control"
            >
              <AppInput
                id={nameInputId}
                className="project-create-name"
                value={name}
                placeholder={t("new_project.name_placeholder")}
                ariaLabel={t("new_project.name")}
                invalid={showNameError}
                {...(showNameError
                  ? { "aria-invalid": true as const, "aria-describedby": nameErrorId }
                  : {})}
                onValueChange={setName}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing && canCreate) {
                    e.preventDefault();
                    void submit();
                  }
                }}
                spellCheck={false}
                disabled={formBusy}
                autoFocus
              />
              {showNameError && nameValidationKey && (
                <span id={nameErrorId} className="new-project-validation">
                  {t(nameValidationKey)}
                </span>
              )}
            </CardGroupRow>

            <CardGroupRow
              label={t("new_project.parent_folder")}
              hint={
                <span
                  className="project-create-folder-path"
                  {...(parentFolder ? { title: parentFolder } : {})}
                >
                  {parentFolder || t("new_project.parent_folder_placeholder")}
                </span>
              }
              hintMono={parentFolder.length > 0}
              className="project-create-location-row"
            >
              <Button size="sm" onClick={pickParent} disabled={formBusy}>
                {t("new_project.choose_folder")}
              </Button>
            </CardGroupRow>
          </CardGroup>

          <CardGroup className="project-create-card">
            <CardGroupRow
              label={t("new_project.format")}
              labelId={formatLabelId}
              stacked
            >
              <div
                className="project-create-formats"
                role="radiogroup"
                aria-labelledby={formatLabelId}
                onKeyDown={radioArrows}
              >
                {[...CANVAS_FORMATS.map((f) => f.id), "custom" as const].map((id) => {
                  const f = CANVAS_FORMATS.find((x) => x.id === id);
                  const checked = format === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      tabIndex={checked ? 0 : -1}
                      aria-label={
                        f ? `${f.ratio[0]}:${f.ratio[1]} ${t(`canvas_format.${id}`)}` : t(`canvas_format.${id}`)
                      }
                      title={t(`canvas_format.${id}_hint`)}
                      className={checked ? "project-create-format is-on" : "project-create-format"}
                      onClick={() => chooseFormat(id)}
                      disabled={formBusy}
                    >
                      <span className="project-create-format-stage" aria-hidden="true">
                        <FormatGlyph format={id} />
                      </span>
                      <span className="project-create-format-name" aria-hidden="true">
                        {f ? `${f.ratio[0]}:${f.ratio[1]}` : t("canvas_format.custom")}
                      </span>
                    </button>
                  );
                })}
              </div>
            </CardGroupRow>

            {isCustom ? (
              <CardGroupRow
                label={t("new_project.custom_size")}
                align={sizeError !== null ? "start" : "center"}
                controlClassName="project-create-size-control"
              >
                <div className="new-project-size-fields">
                  {/* Deliberately NO min/max on the fields, for the reason Settings ›
                      Canvas gives: Base UI clamps the value it reports while leaving the
                      typed text alone, so a typed 9000 would read 9000 and create 7680.
                      One authority (the validator), one visible message. */}
                  <AppNumberField
                    value={customSize.width}
                    disabled={formBusy}
                    step={2}
                    align="center"
                    ariaLabel={t("new_project.width")}
                    {...(sizeError !== null ? { ariaDescribedBy: sizeErrorId } : {})}
                    onValueChange={(v) => setCustomSize((s) => ({ ...s, width: v }))}
                  />
                  <span aria-hidden="true">×</span>
                  <AppNumberField
                    value={customSize.height}
                    disabled={formBusy}
                    step={2}
                    align="center"
                    ariaLabel={t("new_project.height")}
                    {...(sizeError !== null ? { ariaDescribedBy: sizeErrorId } : {})}
                    onValueChange={(v) => setCustomSize((s) => ({ ...s, height: v }))}
                  />
                </div>
                {sizeError !== null && (
                  <span id={sizeErrorId} className="new-project-validation" role="alert">
                    {sizeError}
                  </span>
                )}
              </CardGroupRow>
            ) : (
              <CardGroupRow
                label={t("new_project.resolution")}
                labelId={resolutionLabelId}
              >
                <SegmentedControl
                  value={String(side)}
                  onValueChange={(next) => {
                    const match = SHORT_SIDES.find((s) => String(s) === next);
                    if (match !== undefined) setSide(match);
                  }}
                  options={resolutionOptions}
                  aria-labelledby={resolutionLabelId}
                  disabled={formBusy}
                  className="project-create-res-seg"
                  data-testid="new-project-resolution"
                />
              </CardGroupRow>
            )}

            <CardGroupRow
              label={t("new_project.frame_rate")}
              labelId={rateLabelId}
              stacked={showNtsc}
              controlClassName="project-create-rates"
            >
              <SegmentedControl
                value={`${fps.num}/${fps.den}`}
                onValueChange={(next) => {
                  const match = visibleRates.find((f) => `${f.num}/${f.den}` === next);
                  if (match) setFps({ num: match.num, den: match.den });
                }}
                options={rateOptions}
                aria-labelledby={rateLabelId}
                disabled={formBusy}
                className="project-create-rate-seg"
                data-testid="new-project-fps"
              />
              {fps.den === QUICK_RATE_DENS && (
                <button
                  type="button"
                  className="project-create-more"
                  aria-expanded={showNtsc}
                  onClick={() => setMoreRates((v) => !v)}
                  disabled={formBusy}
                >
                  {showNtsc ? t("new_project.fewer_rates") : t("new_project.more_rates")}
                </button>
              )}
            </CardGroupRow>
          </CardGroup>
        </div>

        <aside className="project-create-summary">
          <div className="project-create-stage" aria-hidden="true">
            <CanvasPreview width={size.width} height={size.height} />
          </div>
          <div className="project-create-dims" data-testid="new-project-summary">
            <strong>{resolutionLabel(size)}</strong>
            <span>
              {`${formatFps(fps.num, fps.den)} fps`} · {orientation}
            </span>
          </div>
          <p className="project-create-path" title={previewPath ?? undefined}>
            {previewPath
              ? t("new_project.saved_to", { path: previewPath })
              : t("new_project.name_needed")}
          </p>
          {submitError && (
            <p className="new-project-error" role="alert">
              {submitError}
            </p>
          )}
          <footer className="project-create-actions">
            <Button size="lg" onClick={onCancel} disabled={formBusy}>
              {t("new_project.cancel")}
            </Button>
            <Button variant="default" size="lg" onClick={submit} disabled={!canCreate}>
              {busy ? t("new_project.creating") : t("new_project.create")}
            </Button>
          </footer>
        </aside>
      </div>
    </section>
  );
}

/// The canvas outline at its true proportions, fitted into the stage. Invalid
/// custom sizes (zero, negative) draw nothing rather than a broken box.
function CanvasPreview({ width, height }: { width: number; height: number }) {
  if (!(width > 0 && height > 0)) return null;
  const scale = 1 / Math.max(width, height);
  return (
    <span
      className="project-create-canvas"
      style={{ width: `${width * scale * 100}%`, height: `${height * scale * 100}%` }}
    >
      {aspectLabel(width, height)}
    </span>
  );
}

/// "16:9", "9:16", "1:1" for sizes that reduce to small terms, else the decimal ratio.
function aspectLabel(width: number, height: number): string {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const g = gcd(Math.round(width), Math.round(height)) || 1;
  const w = Math.round(width) / g;
  const h = Math.round(height) / g;
  return w <= 32 && h <= 32 ? `${w}:${h}` : `${(width / height).toFixed(2)}:1`;
}

function formatLastOpened(iso: string, t: TFunction): string {
  const opened = new Date(iso);
  if (isNaN(opened.getTime())) return iso;
  const now = new Date();
  const diffMs = now.getTime() - opened.getTime();
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diffMs < minute) return t("startup.time_just_now");
  if (diffMs < hour) {
    return t("startup.time_minutes_ago", {
      count: Math.floor(diffMs / minute),
    });
  }
  if (diffMs < day) {
    return t("startup.time_hours_ago", { count: Math.floor(diffMs / hour) });
  }
  if (diffMs < 7 * day) {
    return t("startup.time_days_ago", { count: Math.floor(diffMs / day) });
  }
  return opened.toLocaleDateString();
}
