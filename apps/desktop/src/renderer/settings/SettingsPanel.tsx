import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  BotIcon,
  CaptionsIcon,
  ClapperboardIcon,
  GaugeIcon,
  KeyboardIcon,
  ScanEyeIcon,
  SearchIcon,
  SearchXIcon,
  SlidersHorizontalIcon,
  type LucideIcon,
} from "lucide-react";
import { AppIcon } from "@/components/AppIcon";
import { applySettingsSearch, normalizeQuery } from "./settingsSearch";
import { useTranslation } from "react-i18next";
import {
  type DataRootCurrent,
  type DataRootProgress,
  type KeybindingsMap,
  type TimelineWheelAxis,
  DATA_ROOT_EVENTS,
  dataRootCurrent,
  dataRootDeleteOld,
  dataRootDismissCleanup,
  dataRootOpenFolder,
  dataRootPendingCleanup,
  dataRootPickAndMigrate,
  dataRootRelaunch,
  recentsGetReopenOnLaunch,
  recentsSetReopenOnLaunch,
} from "../ipc";
import { fitCompositionToLayersOf, setCompositionOf } from "../ipc/compositionScoped";
import { listen, type UnlistenFn } from "@/bridge/events";
import { formatTimecode, wallClockAside } from "../frames";
import { refusalText } from "../errors/tryMutate";
import { AppDialog } from "../components/AppDialog";
import { AppTimecodeField } from "../components/AppTimecodeField";
import { AppNumberField } from "../components/AppNumberField";
import { AppSelect } from "../components/AppSelect";
import { AppSlider } from "../components/AppSlider";
import { AppSwitch } from "../components/AppSwitch";
import { CardGroup, CardGroupRow } from "../components/CardGroup";
import { SegmentedControl } from "../components/SegmentedControl";
import { SidebarRow } from "../components/SidebarRow";
import { Button } from "@/components/ui/button";
import { KeybindingPanel } from "./KeybindingPanel";
import { LanguageControl } from "./LanguageControl";
import { LayoutThemeControl } from "./LayoutThemeControl";
import { AgentSection } from "./AgentSection";
import { PreviewSection } from "./PreviewSection";
import { PerformanceSection } from "./PerformanceSection";
import { ModelSection } from "./ModelSection";
import { VlmSection } from "./VlmSection";
import {
  setAppSettings,
  usePrebakeMotifsEnabled,
  usePreviewSnapEnabled,
  usePreviewSnapStrengthPx,
  useTailSnapEnabled,
  useTailSnapStrengthPx,
  useTimelineWheelAxis,
  useAutoDeleteEmptyTracks,
  useDefaultTextFont,
  useAutoInstallUpdatesOnQuit,
} from "./appSettingsStore";
import { FontSelect } from "../components/FontSelect";
import { setPreferProxies, useProxyPrefStore } from "../state/proxyPreferenceStore";
import {
  FPS_OPTIONS,
  RESOLUTION_PRESETS,
  canvasSizeError,
  fpsLabel,
  resolutionLabel,
} from "../startup/canvasPresets";
// Straight from the shared module the main process clamps against, so the
// slider's ends and the persisted range cannot drift apart.
import {
  PREVIEW_SNAP_STRENGTH_MAX_PX,
  PREVIEW_SNAP_STRENGTH_MIN_PX,
} from "../../shared/app-settings";

const TAIL_SNAP_MIN_PX = 2;
const TAIL_SNAP_MAX_PX = 80;

function clampTailSnapStrength(value: number): number {
  return Math.round(Math.min(TAIL_SNAP_MAX_PX, Math.max(TAIL_SNAP_MIN_PX, value)));
}

function clampPreviewSnapStrength(value: number): number {
  return Math.round(
    Math.min(PREVIEW_SNAP_STRENGTH_MAX_PX, Math.max(PREVIEW_SNAP_STRENGTH_MIN_PX, value)),
  );
}

/// The sidebar's tabs. Exported because App holds the selected one as state and
/// deep-links into it: a capability notice's recovery card and the describe
/// dialog's "no engine configured" button both name a category, and a narrower
/// type at that boundary would let one of them name a tab that does not exist.
export type SettingsCategory =
  | "general"
  | "performance"
  | "project"
  | "keyboard"
  | "speech"
  | "vlm"
  | "agent";

type SettingsGroupId = "app" | "project" | "capabilities";

interface SettingsCategoryDef {
  id: SettingsCategory;
  group: SettingsGroupId;
  labelKey: string;
  icon: LucideIcon;
}

/// Sidebar order grouped into App, Project and Capabilities (ADR 0170).
/// Every pane stays mounted (toggled via `hidden`) so in-progress input,
/// per-section fetches and cross-page search survive tab switches.
const CATEGORY_GROUPS: ReadonlyArray<{
  id: SettingsGroupId;
  headingKey: string | null;
  items: readonly SettingsCategoryDef[];
}> = [
  {
    id: "app",
    headingKey: null,
    items: [
      { id: "general", group: "app", labelKey: "settings.cat_general", icon: SlidersHorizontalIcon },
      { id: "keyboard", group: "app", labelKey: "settings.cat_keyboard", icon: KeyboardIcon },
      { id: "performance", group: "app", labelKey: "performance.heading", icon: GaugeIcon },
    ],
  },
  {
    id: "project",
    headingKey: "settings.group_project",
    items: [
      { id: "project", group: "project", labelKey: "settings.cat_project_canvas", icon: ClapperboardIcon },
    ],
  },
  {
    id: "capabilities",
    headingKey: "settings.group_capabilities",
    items: [
      { id: "agent", group: "capabilities", labelKey: "settings.cat_agent", icon: BotIcon },
      { id: "speech", group: "capabilities", labelKey: "settings.cat_speech", icon: CaptionsIcon },
      // Next to Transcription, not folded into it: both configure a model that
      // reads the footage, and a user looking for one will look beside the other.
      { id: "vlm", group: "capabilities", labelKey: "settings.cat_vlm", icon: ScanEyeIcon },
    ],
  },
];

/** Every section the panel can show, for checking a requested one. */
export const SETTINGS_CATEGORIES: readonly SettingsCategory[] = CATEGORY_GROUPS.flatMap((g) => g.items.map((c) => c.id));

export interface CompositionState {
  /// The composition these fields describe — the OPEN one, which is also the
  /// one the form's `set_composition` / `fit_composition_to_layers` name.
  id: string;
  durationUs: number;
  durationPinned: boolean;
  /// Live `max(layer.t_end_us)` — the floor a pinned duration can't sit
  /// below. Pre-validation only; the actor-side overflow guard is the
  /// source of truth.
  layersMaxEndUs: number;
  fpsNum: number;
  fpsDen: number;
  width: number;
  height: number;
  /// `set_composition { fps }` would be rejected (spec R2-D1, history-scoped).
  /// Straight from the summary — never recomputed here, because the condition
  /// spans stored snapshots the renderer cannot see.
  fpsLocked: boolean;
}

interface Props {
  readDecodeDevices?: () => import('../render/decoder/session').PreviewDecodeDevice[];
  /** The editor's cache use, from the Settings window. */
  readCacheUsage?: () => import('./PerformanceSection').CacheUsage;
  /// Category selected when the window mounts. System-status actions use this
  /// to deep-link directly to the relevant recovery controls.
  initialCategory?: SettingsCategory;
  /// Bumped with each request to show `initialCategory` again — the window
  /// raised on a section while already open (ADR 0178).
  categoryRequest?: number;
  /// Shortcut overrides owned by App.tsx. Threaded through so the
  /// Keyboard section can render the current bindings and the
  /// dispatcher re-resolves the moment the user edits.
  keybindings: KeybindingsMap;
  onKeybindingsChanged: (next: KeybindingsMap) => void;
  /// Live state of the ROOT composition, for the Canvas and Duration
  /// sections. The root and not the focused composition: these are the film's
  /// own canvas and runtime, and a Group's are read-only everywhere else
  /// (`App.tsx` says why). `null` while the project summary is still loading.
  /// Omitted entirely (together with `onCompositionChanged`) when no project
  /// is open — e.g. on the startup screen.
  composition?: CompositionState | null;
  /// Refresh the parent project summary after Pin / Fit actions so the
  /// section's labels reflect the new state immediately. Its presence is
  /// the "a project is open" signal: the project category only renders
  /// when this is provided, so callers without a workspace (the startup
  /// screen) simply omit both composition props and the project-scoped
  /// tab drops out — no separate flag to keep in sync.
  onCompositionChanged?: () => Promise<void> | void;
  /// The editor is in Screening, where the root's canvas and duration are
  /// shown, not changed. The editor publishes it (ADR 0178).
  screening?: boolean;
}

function sameHits(
  a: Partial<Record<SettingsCategory, number>>,
  b: Partial<Record<SettingsCategory, number>>,
): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<SettingsCategory>;
  for (const k of keys) if (a[k] !== b[k]) return false;
  return true;
}

export function SettingsPanel({
  readDecodeDevices,
  readCacheUsage,
  initialCategory = "general",
  categoryRequest = 0,
  keybindings,
  onKeybindingsChanged,
  composition = null,
  onCompositionChanged,
  screening = false,
}: Props) {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const defaultTextFont = useDefaultTextFont();
  const autoInstallUpdatesOnQuit = useAutoInstallUpdatesOnQuit();
  const [reopenOnLaunch, setReopenOnLaunch] = useState<boolean | null>(null);
  // Screening does not edit the project (ADR 0169 § Keyboard), and the root's
  // canvas and duration are the project, with no undo behind them: shown there,
  // changed in Editing.
  const compositionReadOnly = screening;
  // Project-scoped sections (composition pin, per-project toggles) talk to
  // workspace IPC, so the whole category unmounts — not just hides — when
  // there is no open project behind the panel.
  const showProjectCategory = onCompositionChanged !== undefined;
  const visibleGroups = showProjectCategory
    ? CATEGORY_GROUPS
    : CATEGORY_GROUPS.filter((g) => g.id !== "project");
  const visibleCategories = visibleGroups.flatMap((g) => g.items);
  const [category, setCategory] = useState<SettingsCategory>(
    initialCategory === "project" && !showProjectCategory
      ? "general"
      : initialCategory,
  );
  const tabRefs = useRef<
    Partial<Record<SettingsCategory, HTMLButtonElement | null>>
  >({});
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState("");
  const searching = normalizeQuery(query) !== "";
  // A later request moves to its section; the first is the initial state.
  const shownRequest = useRef(categoryRequest);
  useEffect(() => {
    if (shownRequest.current === categoryRequest) return;
    shownRequest.current = categoryRequest;
    setQuery("");
    setCategory(initialCategory === "project" && !showProjectCategory ? "general" : initialCategory);
  }, [categoryRequest, initialCategory, showProjectCategory]);
  // The project closing under an open Project section leaves for General.
  useEffect(() => {
    if (!showProjectCategory && category === "project") setCategory("general");
  }, [showProjectCategory, category]);
  /// Matches per page while a search runs; empty when it does not.
  const [hits, setHits] = useState<Partial<Record<SettingsCategory, number>>>({});

  // Filter every mounted page on each keystroke. Layout effect: the marks land
  // before paint, so a page never flashes unfiltered. When the open page has no
  // match, move to the first page that has one.
  const runSearch = useCallback((): Partial<Record<SettingsCategory, number>> | null => {
    const root = contentRef.current;
    if (!root) return null;
    const next: Partial<Record<SettingsCategory, number>> = {};
    for (const c of visibleCategories) {
      const pane = root.querySelector<HTMLElement>(`#settings-panel-${c.id}`);
      if (pane) next[c.id] = applySettingsSearch(pane, query, t(c.labelKey));
    }
    setHits((prev) => (sameHits(prev, next) ? prev : next));
    return next;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, showProjectCategory, t]);
  useLayoutEffect(() => {
    const next = runSearch();
    if (next === null) return;
    if (normalizeQuery(query) !== "" && !next[category]) {
      const first = visibleCategories.find((c) => (next[c.id] ?? 0) > 0);
      if (first) setCategory(first.id);
    }
    // `category` is read, not watched: a tab the user picks mid-search stays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runSearch]);
  // Sections that mount after their data arrives, and rows whose text changes,
  // join a running search. Attributes are not watched: the search's own marks
  // are attributes.
  useEffect(() => {
    const root = contentRef.current;
    if (!root || !searching) return;
    let frame = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => void runSearch());
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [searching, runSearch]);
  const noHits = searching && visibleCategories.every((c) => !hits[c.id]);

  /// Roving-tabindex keyboard nav for the vertical tablist (WAI-ARIA
  /// tabs pattern): arrows move + activate, Home/End jump to the ends.
  const onNavKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const order = visibleCategories.map((c) => c.id);
    const idx = order.indexOf(category);
    let next: SettingsCategory | undefined;
    if (e.key === "ArrowDown") next = order[(idx + 1) % order.length];
    else if (e.key === "ArrowUp")
      next = order[(idx - 1 + order.length) % order.length];
    else if (e.key === "Home") next = order[0];
    else if (e.key === "End") next = order[order.length - 1];
    if (next) {
      e.preventDefault();
      setCategory(next);
      tabRefs.current[next]?.focus();
    }
  };

  useEffect(() => {
    recentsGetReopenOnLaunch()
      .then(setReopenOnLaunch)
      .catch((e) => setError(String(e)));
  }, []);

  return (
    <main
      className="settings-panel settings-panel--prefs settings-window"
      aria-label={t("settings.heading")}
    >
      <div className="settings-layout">
        <div className="settings-sidebar">
          <label className="settings-search">
            <AppIcon icon={SearchIcon} size="body" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                // Escape clears a search before it closes the dialog.
                if (e.key === "Escape" && query !== "") {
                  e.preventDefault();
                  e.stopPropagation();
                  setQuery("");
                }
              }}
              placeholder={t("settings.search_placeholder")}
              aria-label={t("settings.search_placeholder")}
              spellCheck={false}
            />
          </label>
          <div
            className="settings-nav"
            role="tablist"
            aria-orientation="vertical"
            aria-label={t("settings.heading")}
            onKeyDown={onNavKeyDown}
          >
            {visibleGroups.map((group) => (
              <div
                key={group.id}
                className="settings-nav-group"
                role="presentation"
                data-settings-group={group.id}
              >
                {group.headingKey && (
                  <div className="settings-nav-group-title" aria-hidden="true">
                    {t(group.headingKey)}
                  </div>
                )}
                {group.items.map((c) => {
                  const count = hits[c.id] ?? 0;
                  const isActive = category === c.id;
                  const isDim = searching && count === 0;
                  const showBeta = c.id === "performance" && !searching;
                  const trailing = showBeta ? (
                    <span
                      id="settings-performance-beta"
                      className="settings-badge settings-badge-beta"
                    >
                      beta
                    </span>
                  ) : searching && count > 0 ? (
                    <span className="settings-nav-count" aria-hidden="true">
                      {count}
                    </span>
                  ) : undefined;
                  return (
                    <SidebarRow
                      key={c.id}
                      ref={(el) => {
                        tabRefs.current[c.id] = el;
                      }}
                      role="tab"
                      id={`settings-tab-${c.id}`}
                      label={t(c.labelKey)}
                      ariaLabel={t(c.labelKey)}
                      {...(showBeta ? { "aria-describedby": "settings-performance-beta" } : {})}
                      aria-selected={isActive}
                      aria-controls={`settings-panel-${c.id}`}
                      tabIndex={isActive ? 0 : -1}
                      active={isActive}
                      muted={isDim}
                      icon={<AppIcon icon={c.icon} size="heading" strokeWidth={1.75} aria-hidden />}
                      iconTone={isActive ? "default" : "muted"}
                      trailing={trailing}
                      releaseFocusOnMouseClick={false}
                      className={isDim ? "settings-sidebar-row is-dim" : "settings-sidebar-row"}
                      onClick={() => setCategory(c.id)}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        <div className="settings-content" ref={contentRef} data-searching={searching || undefined}>
          {noHits && (
            <div className="settings-search-empty" role="status">
              <AppIcon icon={SearchXIcon} size="display" strokeWidth={1.25} aria-hidden />
              <p>{t("settings.search_empty", { query: query.trim() })}</p>
            </div>
          )}
          {error && (
            <p className="settings-error" role="alert">
              {error}
            </p>
          )}

          <div
            role="tabpanel"
            id="settings-panel-general"
            aria-labelledby="settings-tab-general"
            hidden={category !== "general"}
            className="settings-pane"
          >
            <PageHeader title={t("settings.cat_general")} description={t("settings.page_desc_general")} />
            <CardGroup title={t("settings.preferences_heading")} className="settings-section">
              <CardGroupRow
                as="label"
                label={t("settings.reopen_on_launch")}
                hint={t("settings.reopen_on_launch_hint")}
                disabled={reopenOnLaunch === null}
              >
                <AppSwitch
                  checked={reopenOnLaunch === true}
                  disabled={reopenOnLaunch === null}
                  ariaLabel={t("settings.reopen_on_launch")}
                  onCheckedChange={async (next) => {
                    setReopenOnLaunch(next);
                    try {
                      await recentsSetReopenOnLaunch(next);
                    } catch (err) {
                      setError(String(err));
                      setReopenOnLaunch(!next);
                    }
                  }}
                />
              </CardGroupRow>
              <CardGroupRow
                as="label"
                label={t("settings.auto_install_updates_on_quit")}
                hint={t("settings.auto_install_updates_on_quit_hint")}
              >
                <AppSwitch
                  checked={autoInstallUpdatesOnQuit}
                  ariaLabel={t("settings.auto_install_updates_on_quit")}
                  onCheckedChange={next => {
                    void setAppSettings({ auto_install_updates_on_quit: next }).catch(err => setError(String(err)));
                  }}
                />
              </CardGroupRow>
              <LanguageControl />
              <LayoutThemeControl onError={setError} />
            </CardGroup>

            <CardGroup className="settings-section" ariaLabel={t("settings.data_location_heading")}>
              <DataLocationSection onError={setError} />
              <CardGroupRow
                label={t("settings.default_text_font")}
                hint={t("settings.default_text_font_hint")}
                controlClassName="settings-font-control"
              >
                <FontSelect
                  value={defaultTextFont ?? ""}
                  defaultValue=""
                  ariaLabel={t("settings.default_text_font")}
                  onValueChange={(family) => {
                    void setAppSettings({ default_text_font: family }).catch((err) => setError(String(err)));
                  }}
                />
              </CardGroupRow>
            </CardGroup>

            <CardGroup title={t("settings.timeline_heading")} className="settings-section">
              <TimelineWheelSection onError={setError} />
              <EmptyTrackCleanupSection onError={setError} />
              <TimelineSnapSection onError={setError} />
            </CardGroup>

            <CardGroup title={t("settings.preview_heading")} className="settings-section">
              <PreviewSection onError={setError} />
              <PrebakeSection onError={setError} />
              <PreviewSnapSection onError={setError} />
            </CardGroup>
          </div>

          <div
            role="tabpanel"
            id="settings-panel-performance"
            aria-labelledby="settings-tab-performance"
            hidden={category !== "performance"}
            className="settings-pane"
          >
            <PageHeader title={t("performance.heading")} description={t("settings.page_desc_performance")} />
            <PerformanceSection onError={setError} readDecodeDevices={readDecodeDevices} readCacheUsage={readCacheUsage} />
          </div>

          {showProjectCategory && (
            <div
              role="tabpanel"
              id="settings-panel-project"
              aria-labelledby="settings-tab-project"
              hidden={category !== "project"}
              className="settings-pane"
            >
              <PageHeader title={t("settings.cat_project_canvas")} description={t("settings.page_desc_project")} />
              <p className="settings-blurb">{t("settings.project_scope_blurb")}</p>
              {compositionReadOnly && (
                <p className="settings-toggle-hint settings-read-only-note" data-testid="composition-read-only-hint">
                  {t("settings.composition_read_only_in_screening")}
                </p>
              )}
              <CardGroup title={t("settings.canvas_heading")} className="settings-section">
                <p className="settings-card-note">{t("settings.canvas_blurb")}</p>
                <CanvasSection
                  composition={composition}
                  readOnly={compositionReadOnly}
                  onChanged={onCompositionChanged}
                  onError={setError}
                />
              </CardGroup>

              <CardGroup title={t("settings.duration_heading")} className="settings-section">
                <CompositionSection
                  composition={composition}
                  readOnly={compositionReadOnly}
                  onChanged={onCompositionChanged}
                  onError={setError}
                />
              </CardGroup>

              <CardGroup title={t("settings.playback_heading")} className="settings-section">
                <PreferProxiesToggle onError={setError} />
              </CardGroup>
            </div>
          )}

          <div
            role="tabpanel"
            id="settings-panel-keyboard"
            aria-labelledby="settings-tab-keyboard"
            hidden={category !== "keyboard"}
            className="settings-pane"
          >
            <PageHeader title={t("settings.cat_keyboard")} description={t("settings.page_desc_keyboard")} />
            <CardGroup className="settings-section settings-keybindings-section" ariaLabel={t("settings.cat_keyboard")}>
              <p className="settings-card-note">{t("settings.keybindings_blurb")}</p>
              <KeybindingPanel
                keybindings={keybindings}
                onChanged={onKeybindingsChanged}
                onError={setError}
              />
            </CardGroup>
          </div>

          <div
            role="tabpanel"
            id="settings-panel-speech"
            aria-labelledby="settings-tab-speech"
            hidden={category !== "speech"}
            className="settings-pane"
          >
            <PageHeader title={t("settings.cat_speech")} description={t("settings.page_desc_speech")} />
            <SpeechSection onError={setError} />
          </div>

          <div
            role="tabpanel"
            id="settings-panel-vlm"
            aria-labelledby="settings-tab-vlm"
            hidden={category !== "vlm"}
            className="settings-pane"
          >
            <PageHeader title={t("settings.cat_vlm")} description={t("settings.page_desc_vlm")} />
            <VlmSection onError={setError} />
          </div>

          <div
            role="tabpanel"
            id="settings-panel-agent"
            aria-labelledby="settings-tab-agent"
            hidden={category !== "agent"}
            className="settings-pane"
          >
            <PageHeader title={t("settings.cat_agent")} description={t("settings.page_desc_agent")} />
            <AgentSection
              active={category === "agent"}
              hasProject={showProjectCategory}
            />
          </div>
        </div>
      </div>
    </main>
  );
}

/// The title and one-line summary each page opens with. Part of the page's text,
/// so a search for its words finds the page (settingsSearch.ts).
function PageHeader({ title, description }: { title: string; description: string }) {
  return (
    <header className="settings-page-header">
      <h3 className="settings-page-title">{title}</h3>
      <p className="settings-page-desc">{description}</p>
    </header>
  );
}

/// Which axis the bare wheel moves the timeline along. A segmented control
/// rather than a switch: neither value is "off", and each segment names the
/// axis directly.
function TimelineWheelSection({
  onError,
}: {
  onError: (msg: string) => void;
}) {
  const { t } = useTranslation();
  const axis = useTimelineWheelAxis();

  return (
    <CardGroupRow
      label={t("settings.timeline_wheel_axis")}
      hint={t("settings.timeline_wheel_axis_hint")}
    >
      <SegmentedControl<TimelineWheelAxis>
        value={axis}
        ariaLabel={t("settings.timeline_wheel_axis")}
        onValueChange={async (next) => {
          onError("");
          try {
            await setAppSettings({
              timeline_wheel_axis: next,
            });
          } catch (err) {
            onError(String(err));
          }
        }}
        options={[
          {
            value: "horizontal",
            label: t("settings.timeline_wheel_axis_horizontal"),
          },
          {
            value: "vertical",
            label: t("settings.timeline_wheel_axis_vertical"),
          },
        ]}
      />
    </CardGroupRow>
  );
}

function EmptyTrackCleanupSection({ onError }: { onError: (msg: string) => void }) {
  const { t } = useTranslation();
  const enabled = useAutoDeleteEmptyTracks();
  return (
    <CardGroupRow
      as="label"
      label={t("settings.auto_delete_empty_tracks")}
      hint={t("settings.auto_delete_empty_tracks_hint")}
    >
      <AppSwitch
        checked={enabled}
        ariaLabel={t("settings.auto_delete_empty_tracks")}
        onCheckedChange={async (next) => {
          onError("");
          try {
            await setAppSettings({ auto_delete_empty_tracks: next });
          } catch (err) {
            onError(String(err));
          }
        }}
      />
    </CardGroupRow>
  );
}

function TimelineSnapSection({
  onError,
}: {
  onError: (msg: string) => void;
}) {
  const { t } = useTranslation();
  const enabled = useTailSnapEnabled();
  const strengthPx = useTailSnapStrengthPx();
  const [draftStrengthPx, setDraftStrengthPx] = useState(strengthPx);

  useEffect(() => {
    setDraftStrengthPx(strengthPx);
  }, [strengthPx]);

  const commitStrength = async (value: number) => {
    const next = clampTailSnapStrength(value);
    setDraftStrengthPx(next);
    onError("");
    try {
      await setAppSettings({ tail_snap_strength_px: next });
    } catch (e) {
      onError(String(e));
      setDraftStrengthPx(strengthPx);
    }
  };

  return (
    <>
      <CardGroupRow
        as="label"
        label={t("settings.tail_snap_enabled")}
        hint={t("settings.tail_snap_enabled_hint")}
      >
        <AppSwitch
          checked={enabled}
          ariaLabel={t("settings.tail_snap_enabled")}
          onCheckedChange={async (next) => {
            onError("");
            try {
              await setAppSettings({ tail_snap_enabled: next });
            } catch (err) {
              onError(String(err));
            }
          }}
        />
      </CardGroupRow>
      <CardGroupRow
        label={t("settings.tail_snap_strength")}
        hint={t("settings.tail_snap_strength_hint")}
        disabled={!enabled}
        controlClassName="settings-slider-control"
      >
        <AppSlider
          min={TAIL_SNAP_MIN_PX}
          max={TAIL_SNAP_MAX_PX}
          value={draftStrengthPx}
          disabled={!enabled}
          onValueChange={setDraftStrengthPx}
          onValueCommitted={(v) => void commitStrength(v)}
          ariaLabel={t("settings.tail_snap_strength")}
        />
        <AppNumberField
          value={draftStrengthPx}
          min={TAIL_SNAP_MIN_PX}
          max={TAIL_SNAP_MAX_PX}
          disabled={!enabled}
          align="center"
          className="settings-input-narrow"
          ariaLabel={t("settings.tail_snap_strength")}
          onValueChange={setDraftStrengthPx}
          onCommit={(v) => void commitStrength(v)}
        />
        <span className="settings-slider-unit">px</span>
      </CardGroupRow>
    </>
  );
}

/// The preview gizmo's snapping, deliberately its own pair rather than a reuse
/// of the timeline's: the target densities differ by an order of magnitude, so
/// one radius cannot be tuned for both. Same shape as `TimelineSnapSection`
/// otherwise — draft state on the slider, commit on release, roll back on error.
function PreviewSnapSection({
  onError,
}: {
  onError: (msg: string) => void;
}) {
  const { t } = useTranslation();
  const enabled = usePreviewSnapEnabled();
  const strengthPx = usePreviewSnapStrengthPx();
  const [draftStrengthPx, setDraftStrengthPx] = useState(strengthPx);

  useEffect(() => {
    setDraftStrengthPx(strengthPx);
  }, [strengthPx]);

  const commitStrength = async (value: number) => {
    const next = clampPreviewSnapStrength(value);
    setDraftStrengthPx(next);
    onError("");
    try {
      await setAppSettings({ preview_snap_strength_px: next });
    } catch (e) {
      onError(String(e));
      setDraftStrengthPx(strengthPx);
    }
  };

  return (
    <>
      <CardGroupRow
        as="label"
        label={t("settings.preview_snap_enabled")}
        hint={t("settings.preview_snap_enabled_hint")}
      >
        <AppSwitch
          checked={enabled}
          ariaLabel={t("settings.preview_snap_enabled")}
          onCheckedChange={async (next) => {
            onError("");
            try {
              await setAppSettings({ preview_snap_enabled: next });
            } catch (err) {
              onError(String(err));
            }
          }}
        />
      </CardGroupRow>
      <CardGroupRow
        label={t("settings.preview_snap_strength")}
        hint={t("settings.preview_snap_strength_hint")}
        disabled={!enabled}
        controlClassName="settings-slider-control"
      >
        <AppSlider
          min={PREVIEW_SNAP_STRENGTH_MIN_PX}
          max={PREVIEW_SNAP_STRENGTH_MAX_PX}
          value={draftStrengthPx}
          disabled={!enabled}
          onValueChange={setDraftStrengthPx}
          onValueCommitted={(v) => void commitStrength(v)}
          ariaLabel={t("settings.preview_snap_strength")}
        />
        <AppNumberField
          value={draftStrengthPx}
          min={PREVIEW_SNAP_STRENGTH_MIN_PX}
          max={PREVIEW_SNAP_STRENGTH_MAX_PX}
          disabled={!enabled}
          align="center"
          className="settings-input-narrow"
          ariaLabel={t("settings.preview_snap_strength")}
          onValueChange={setDraftStrengthPx}
          onCommit={(v) => void commitStrength(v)}
        />
        <span className="settings-slider-unit">px</span>
      </CardGroupRow>
    </>
  );
}

/// Per-project toggle (`Project.settings.prefer_proxies`) — it travels with
/// the .vproj rather than the app settings. The value is already hydrated and
/// kept in sync by `proxyPreferenceStore` (PixiPreview reads it live per
/// `ensureClip`), so this reads the store directly instead of fetching on
/// mount, and writes through `setPreferProxies` instead of the generic
/// `updateProjectSettings` call.
function PreferProxiesToggle({
  onError,
}: {
  onError: (msg: string) => void;
}) {
  const { t } = useTranslation();
  const enabled = useProxyPrefStore((s) => s.preferProxies);

  return (
    <CardGroupRow
      as="label"
      label={t("settings.prefer_proxies")}
      hint={t("settings.prefer_proxies_hint")}
    >
      <AppSwitch
        checked={enabled}
        ariaLabel={t("settings.prefer_proxies")}
        onCheckedChange={async (next) => {
          onError("");
          try {
            await setPreferProxies(next);
          } catch (err) {
            onError(String(err));
          }
        }}
      />
    </CardGroupRow>
  );
}

function PrebakeSection({ onError }: { onError: (msg: string) => void }) {
  const { t } = useTranslation();
  const enabled = usePrebakeMotifsEnabled();
  return (
    <CardGroupRow
      as="label"
      label={t("settings.prebake_motifs")}
      hint={t("settings.prebake_motifs_hint")}
    >
      <AppSwitch
        checked={enabled}
        ariaLabel={t("settings.prebake_motifs")}
        onCheckedChange={async (next) => {
          onError("");
          try {
            await setAppSettings({ prebake_motifs: next });
          } catch (err) {
            onError(String(err));
          }
        }}
      />
    </CardGroupRow>
  );
}

/// Migration lifecycle for the "Change…" action. `running` holds the latest
/// progress tick (null until the first arrives — ADOPT never emits one, so the
/// bar stays indeterminate through an instant adopt). `success`/`error` are
/// terminal: success offers the relaunch affordance, error shows the rollback
/// message (the resolver already reverted; `data_root` is unchanged).
type MigrateState =
  | { kind: "idle" }
  | { kind: "running"; progress: DataRootProgress | null }
  | { kind: "success"; mode: "adopt" | "copy"; newPath: string }
  | { kind: "error"; message: string };

/// "Data location" section — shows the effective data root, drives the
/// copy/adopt migration (Change…), opens the folder, and — after a relaunch onto
/// a new root — offers to delete the old copy. Exported for the component test.
export function DataLocationSection({
  onError,
}: {
  onError: (msg: string) => void;
}) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState<DataRootCurrent | null>(null);
  const [migrate, setMigrate] = useState<MigrateState>({ kind: "idle" });
  /// The old copy the user may delete post-relaunch; null while nothing pends.
  const [pendingOld, setPendingOld] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  /// The live progress subscription for the in-flight migration only. Held in a
  /// ref so the unmount cleanup can drop it even mid-copy.
  const unlistenRef = useRef<UnlistenFn | null>(null);

  // Per-section fetch-on-mount (the general pane stays mounted and toggles via
  // `hidden`, so this effect runs once). Also probes for a pending delete-old
  // marker left by a completed relaunch onto a new root.
  useEffect(() => {
    dataRootCurrent()
      .then(setCurrent)
      .catch((e) => onError(String(e)));
    dataRootPendingCleanup()
      .then((p) => {
        if (p) setPendingOld(p.oldPath);
      })
      .catch((e) => onError(String(e)));
    return () => {
      unlistenRef.current?.();
      unlistenRef.current = null;
    };
  }, [onError]);

  const change = async () => {
    onError("");
    setMigrate({ kind: "running", progress: null });
    try {
      // Subscribe to copy progress for the duration of this migration only.
      // Delivered out-of-band on `evt:dataRoot:progress` (see DATA_ROOT_EVENTS);
      // ADOPT emits no copy ticks — just a final `done` — so the bar stays
      // indeterminate until totalFiles is counted (never, for adopt).
      unlistenRef.current = await listen<DataRootProgress>(
        DATA_ROOT_EVENTS.progress,
        (e) => {
          setMigrate((s) =>
            s.kind === "running"
              ? { kind: "running", progress: e.payload }
              : s,
          );
        },
      );
      const result = await dataRootPickAndMigrate();
      if (result.ok) {
        setMigrate({
          kind: "success",
          mode: result.mode,
          newPath: result.newPath,
        });
      } else if ("cancelled" in result) {
        // User dismissed the native picker — silently return to idle.
        setMigrate({ kind: "idle" });
      } else {
        setMigrate({ kind: "error", message: result.error });
      }
    } catch (e) {
      setMigrate({ kind: "error", message: String(e) });
    } finally {
      unlistenRef.current?.();
      unlistenRef.current = null;
    }
  };

  const openFolder = async () => {
    onError("");
    try {
      await dataRootOpenFolder();
    } catch (e) {
      onError(String(e));
    }
  };

  const restart = async () => {
    onError("");
    try {
      await dataRootRelaunch();
    } catch (e) {
      setMigrate({ kind: "error", message: String(e) });
    }
  };

  const deleteOld = async () => {
    setDeleteBusy(true);
    onError("");
    try {
      await dataRootDeleteOld();
      setPendingOld(null);
    } catch (e) {
      onError(String(e));
    } finally {
      setDeleteBusy(false);
    }
  };

  /// Keep the old copy: dismiss the prompt AND clear the marker so it is a
  /// one-time offer (no re-prompt next launch). Resolves every non-destructive
  /// close path (the Keep button, Escape, backdrop, ✕). Non-destructive — the
  /// old folder stays on disk for the user to remove manually.
  const keepOld = () => {
    setPendingOld(null);
    void dataRootDismissCleanup().catch((e) => onError(String(e)));
  };

  const busy = migrate.kind === "running";
  const prog = migrate.kind === "running" ? migrate.progress : null;
  const percentKnown = prog !== null && prog.totalFiles > 0;
  const percent = percentKnown
    ? Math.round((prog.copiedFiles / prog.totalFiles) * 100)
    : 0;

  return (
    <>
      <CardGroupRow
        label={
          <span className="settings-data-location-label">
            <span>{t("settings.data_location_heading")}</span>
            {current?.isFallback && (
              <span className="settings-badge settings-badge-off">
                {t("settings.data_location_fallback")}
              </span>
            )}
          </span>
        }
        hint={
          <span className="settings-data-location-hint">
            <span className="settings-data-path-inline">
              {current ? current.path : "…"}
            </span>
            <span>{t("settings.data_location_blurb")}</span>
          </span>
        }
        align="start"
        controlClassName="settings-data-location-actions"
      >
        <Button
          size="sm"
          variant="outline"
          onClick={() => void openFolder()}
          disabled={busy || current === null}
        >
          {t("settings.data_location_open_folder")}
        </Button>
        <Button size="sm" variant="outline" onClick={() => void change()} disabled={busy}>
          {t("settings.data_location_change")}
        </Button>
      </CardGroupRow>

      {migrate.kind !== "idle" && (
        <div className="settings-data-location-status">
          {migrate.kind === "running" && (
            <div className="settings-data-migrate" aria-live="polite">
              <p className="settings-toggle-hint">
                {prog
                  ? t(`settings.data_location_phase_${prog.phase}`)
                  : t("settings.data_location_working")}
                {percentKnown &&
                  ` — ${t("settings.data_location_progress_count", {
                    copied: prog.copiedFiles,
                    total: prog.totalFiles,
                  })}`}
              </p>
              <div
                className="progress-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                {...(percentKnown ? { "aria-valuenow": percent } : {})}
              >
                <div
                  className="progress-fill"
                  style={{ width: `${percent}%` }}
                />
              </div>
            </div>
          )}

          {migrate.kind === "success" && (
            <div className="settings-data-migrate">
              <p className="settings-test-ok">
                {migrate.mode === "adopt"
                  ? t("settings.data_location_success_adopt", {
                      path: migrate.newPath,
                    })
                  : t("settings.data_location_success_copy", {
                      path: migrate.newPath,
                    })}
              </p>
              <div className="settings-key-input-row">
                <Button size="sm" onClick={() => void restart()}>
                  {t("settings.data_location_restart")}
                </Button>
              </div>
            </div>
          )}

          {migrate.kind === "error" && (
            <p className="settings-test-err" role="alert">
              {t("settings.data_location_error", { message: migrate.message })}
            </p>
          )}
        </div>
      )}

      {pendingOld !== null && (
        <AppDialog
          title={t("settings.data_location_cleanup_title")}
          onClose={keepOld}
          panelClassName="settings-panel"
        >
          <div className="settings-body">
            <div className="settings-card">
              <p className="settings-blurb">
                {t("settings.data_location_cleanup_body", { path: pendingOld })}
              </p>
              <div className="export-actions">
                {/* Non-destructive default: Keep is the primary, auto-focused
                    action and is what the dialog's Escape / backdrop / ✕ close
                    resolve to. Deletion is the clearly-labelled destructive
                    secondary and only ever runs on this explicit click. */}
                <Button
                  size="lg"
                  autoFocus
                  onClick={keepOld}
                  disabled={deleteBusy}
                >
                  {t("settings.data_location_cleanup_keep")}
                </Button>
                <Button
                  variant="destructive"
                  size="lg"
                  onClick={() => void deleteOld()}
                  disabled={deleteBusy}
                >
                  {deleteBusy
                    ? t("settings.data_location_cleanup_deleting")
                    : t("settings.data_location_cleanup_delete")}
                </Button>
              </div>
            </div>
          </div>
        </AppDialog>
      )}
    </>
  );
}

/// Canvas size + frame rate. Both are composition SETUP: neither records onto the
/// undo stack (the patch is applied to every history snapshot), which is why this
/// lives in its own section away from the duration control.
/// Exported for CanvasSection.test.tsx (same arrangement as DataLocationSection).
export function CanvasSection({
  composition,
  readOnly = false,
  onChanged,
  onError,
}: {
  composition: CompositionState | null;
  /// Values shown, every control disabled: Screening's answer (ADR 0169).
  readOnly?: boolean;
  onChanged: () => Promise<void> | void;
  onError: (msg: string) => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  /// Draft is a PAIR, and there is an explicit Apply: committing each field on its
  /// own blur would walk through a bogus intermediate canvas (1920×1080 → 3840×2160
  /// via 3840×1080), and each intermediate really lands — evicting and rebuilding
  /// every image sprite and patching every snapshot for a size nobody asked for.
  const [draft, setDraft] = useState<{ width: number; height: number } | null>(null);
  /// Section-wide lock, engaged on every mount. Nothing here is undoable and the
  /// rate is effectively one-way, so an idle mis-click carries a cost no Ctrl-Z
  /// pays back — the switch is as much the warning as it is the guard. Deliberately
  /// NOT persisted: re-locking each time the dialog opens is the point.
  const [locked, setLocked] = useState(true);
  /// "Custom" is a MODE, not a size. Selecting it only reveals the fields; the
  /// patch still waits for Apply. Sticky until a preset is picked, so applying a
  /// size that happens to match a preset doesn't yank the fields away mid-edit.
  const [customMode, setCustomMode] = useState(false);

  // Re-seed from upstream whenever the canvas changes under us (a preset click,
  // another surface's patch). A live draft is left alone — that's the user typing.
  useEffect(() => {
    setDraft(null);
  }, [composition?.width, composition?.height]);

  // Re-locking must also drop any half-typed draft and leave custom mode, so
  // releasing the lock again never resumes an edit the user has walked away from.
  const relock = () => {
    setLocked(true);
    setDraft(null);
    setCustomMode(false);
  };

  const disabled = composition === null || busy || locked || readOnly;
  const width = draft?.width ?? composition?.width ?? 0;
  const height = draft?.height ?? composition?.height ?? 0;
  const dirty =
    composition !== null && (width !== composition.width || height !== composition.height);

  /// Run on every keystroke so feedback arrives while typing. The rule itself is
  /// shared with the New Project dialog; only the wording is resolved here.
  const sizeError = ((): string | null => {
    if (composition === null || !dirty) return null;
    const err = canvasSizeError(width, height);
    return err === null ? null : t(err.key, err.params ?? {});
  })();

  const patch = async (fields: Record<string, unknown>) => {
    if (composition === null || busy || readOnly) return;
    setBusy(true);
    onError("");
    try {
      await setCompositionOf(composition.id, fields);
      await onChanged();
      setDraft(null);
    } catch (e) {
      // The refusal line in the panel's own error slot — notably
      // FpsLockedByContent when the timeline (or its history) holds layers.
      onError(refusalText(e));
    } finally {
      setBusy(false);
    }
  };

  /// A size off the preset ladder forces custom mode: the ladder can't represent
  /// it, so the fields are the only honest readout (and a project can arrive here
  /// with any size an MCP caller set).
  const matchesPreset =
    composition !== null &&
    RESOLUTION_PRESETS.some((p) => p.width === composition.width && p.height === composition.height);
  const isCustom = composition !== null && (customMode || !matchesPreset);
  const presetValue =
    composition === null ? "" : isCustom ? "custom" : `${composition.width}x${composition.height}`;

  const fpsValue = composition === null ? "" : `${composition.fpsNum}/${composition.fpsDen}`;
  /// A project can carry a rate this list doesn't offer (an MCP `set_composition`
  /// takes any rational). Surface it rather than rendering a blank trigger.
  const fpsOptions = [
    ...(composition !== null && !FPS_OPTIONS.some((f) => f.num === composition.fpsNum && f.den === composition.fpsDen)
      ? [{ num: composition.fpsNum, den: composition.fpsDen }]
      : []),
    ...FPS_OPTIONS,
  ];

  return (
    <>
      <CardGroupRow
        as="label"
        label={t("settings.canvas_lock")}
        hint={t("settings.canvas_lock_hint")}
        disabled={composition === null || busy || readOnly}
      >
        <AppSwitch
          checked={locked}
          disabled={composition === null || busy || readOnly}
          ariaLabel={t("settings.canvas_lock")}
          onCheckedChange={(next) => {
            if (next) relock();
            else setLocked(false);
          }}
        />
      </CardGroupRow>

      <CardGroupRow label={t("settings.canvas_resolution")} disabled={disabled}>
        <AppSelect
          className="settings-select"
          value={presetValue}
          disabled={disabled}
          ariaLabel={t("settings.canvas_resolution")}
          onValueChange={(v) => {
            // "Custom" only switches the editor on — no patch until Apply. Picking a
            // preset is the one path that leaves custom mode.
            if (v === "custom") {
              setCustomMode(true);
              return;
            }
            setCustomMode(false);
            const [w, h] = v.split("x").map(Number);
            void patch({ width: w, height: h });
          }}
          options={[
            ...RESOLUTION_PRESETS.map((p) => ({
              value: `${p.width}x${p.height}`,
              label: resolutionLabel(p),
            })),
            { value: "custom", label: t("settings.canvas_resolution_custom") },
          ]}
        />
      </CardGroupRow>

      {isCustom && (
        <>
          <CardGroupRow
            label={t("settings.canvas_custom_size")}
            disabled={disabled}
            controlClassName="settings-size-fields"
          >
            {/* Deliberately NO min/max on the fields: Base UI clamps the value it
                reports while leaving the typed text alone, so a typed 9000 would
                read 9000 and Apply 7680. One authority (the validator below), one
                visible message. `step` only drives the +/- steppers — it does not
                snap typed input, so the even rule needs the validator too. */}
            <AppNumberField
              value={width}
              disabled={disabled}
              step={2}
              align="center"
              ariaLabel={t("settings.canvas_width")}
              onValueChange={(v) => setDraft({ width: v, height })}
            />
            <span aria-hidden="true">×</span>
            <AppNumberField
              value={height}
              disabled={disabled}
              step={2}
              align="center"
              ariaLabel={t("settings.canvas_height")}
              onValueChange={(v) => setDraft({ width, height: v })}
            />
            <Button
              variant="secondary"
              size="sm"
              disabled={disabled || !dirty || sizeError !== null}
              onClick={() => void patch({ width, height })}
            >
              {t("settings.canvas_apply")}
            </Button>
          </CardGroupRow>
          {sizeError !== null && (
            <p className="settings-error settings-card-error" role="alert">
              {sizeError}
            </p>
          )}
        </>
      )}

      {/* One unconditional statement of the rule rather than a locked/unlocked
          pair: it reads the same either way, and the disabled control already
          says which side of it this project is on. */}
      <CardGroupRow
        label={t("settings.canvas_fps")}
        hint={t("settings.canvas_fps_hint")}
        disabled={disabled || (composition?.fpsLocked ?? false)}
      >
        <AppSelect
          className="settings-select"
          value={fpsValue}
          disabled={disabled || (composition?.fpsLocked ?? false)}
          ariaLabel={t("settings.canvas_fps")}
          onValueChange={(v) => {
            const [num, den] = v.split("/").map(Number);
            void patch({ fps: { num, den } });
          }}
          options={fpsOptions.map((f) => ({
            value: `${f.num}/${f.den}`,
            label: fpsLabel(f, t),
          }))}
        />
      </CardGroupRow>
    </>
  );
}

function CompositionSection({
  composition,
  readOnly = false,
  onChanged,
  onError,
}: {
  composition: CompositionState | null;
  /// Values shown, every control disabled: Screening's answer (ADR 0169).
  readOnly?: boolean;
  onChanged: () => Promise<void> | void;
  onError: (msg: string) => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  // Clear feedback when the project or its authoritative timing changes.
  useEffect(() => {
    setLocalError(null);
  }, [composition?.id, composition?.durationUs, composition?.durationPinned, composition?.fpsNum, composition?.fpsDen]);

  const pinned = composition?.durationPinned ?? false;
  const disabled = composition === null || busy || readOnly;
  const displayValue =
    composition === null
      ? ""
      : formatTimecode(composition.durationUs, composition.fpsNum, composition.fpsDen);
  const floorDisplay =
    composition === null
      ? ""
      : formatTimecode(composition.layersMaxEndUs, composition.fpsNum, composition.fpsDen);
  // Both readouts here are DURATIONS, so at 23.976/29.97/59.94 their NDF digits
  // under-report real time by ~0.1% and the wall-clock figure says so. Null at
  // integer rates — the two figures would be identical (spec R2-D3).
  const durationWallClock =
    composition === null
      ? null
      : wallClockAside(composition.durationUs, composition.fpsNum, composition.fpsDen);
  const floorWallClock =
    composition === null
      ? null
      : wallClockAside(composition.layersMaxEndUs, composition.fpsNum, composition.fpsDen);

  const validateDuration = (us: number): string | null => {
    if (!composition) return null;
    if (us < composition.layersMaxEndUs) {
      return t("settings.composition_duration_below_floor", { floor: floorDisplay });
    }
    return null;
  };

  const togglePin = async (next: boolean) => {
    if (!composition || busy || readOnly) return;
    setBusy(true);
    onError("");
    setLocalError(null);
    try {
      if (next) {
        // Pin at the current auto-fitted value — the user can edit the
        // input afterward to change it.
        await setCompositionOf(composition.id, { duration_us: composition.durationUs });
      } else {
        await fitCompositionToLayersOf(composition.id);
      }
      await onChanged();
    } catch (e) {
      onError(refusalText(e));
    } finally {
      setBusy(false);
    }
  };

  const commit = async (us: number) => {
    if (!composition || busy || readOnly || !pinned) return;
    const error = validateDuration(us);
    setLocalError(error);
    if (error !== null || us === composition.durationUs) return;
    setBusy(true);
    onError("");
    try {
      await setCompositionOf(composition.id, { duration_us: us });
      await onChanged();
    } catch (e) {
      onError(refusalText(e));
    } finally {
      setBusy(false);
    }
  };

  const durationHint = (
    <>
      {t("settings.pin_composition_duration_hint", { floor: floorDisplay })}
      {durationWallClock !== null ? (
        <>
          {" "}
          {t("settings.duration_wall_clock", {
            tc: displayValue,
            wall: durationWallClock,
          })}
          {floorWallClock !== null
            ? ` ${t("settings.content_end_wall_clock", { tc: floorDisplay, wall: floorWallClock })}`
            : ""}
        </>
      ) : null}
    </>
  );

  return (
    <>
      <CardGroupRow
        as="label"
        label={t("settings.pin_composition_duration")}
        hint={t("settings.duration_blurb")}
        disabled={disabled}
      >
        <AppSwitch
          checked={pinned}
          disabled={disabled}
          ariaLabel={t("settings.pin_composition_duration")}
          onCheckedChange={(next) => {
            void togglePin(next);
          }}
        />
      </CardGroupRow>
      <CardGroupRow
        label={t("settings.composition_duration_label")}
        {...(!localError ? { hint: durationHint, hintId: "composition-duration-hint" } : {})}
        disabled={disabled || !pinned}
      >
        <AppTimecodeField
          key={`${composition?.id ?? "none"}:${pinned}`}
          valueUs={composition?.durationUs ?? 0}
          fpsNum={composition?.fpsNum ?? 30}
          fpsDen={composition?.fpsDen ?? 1}
          disabled={disabled || !pinned}
          invalid={localError !== null}
          className="settings-input"
          ariaLabel={t("settings.composition_duration_label")}
          ariaDescribedBy={localError ? "composition-duration-error" : "composition-duration-hint"}
          onValueChange={(us) => setLocalError(validateDuration(us))}
          onCommit={(us) => void commit(us)}
          onCancel={() => setLocalError(null)}
        />
      </CardGroupRow>
      {localError && (
        <p
          id="composition-duration-error"
          className="settings-error settings-card-error"
          role="alert"
        >
          {localError}
        </p>
      )}
    </>
  );
}

function SpeechSection({ onError }: { onError: (msg: string) => void }) {
  return <ModelSection family="speech" onError={onError} />;
}
