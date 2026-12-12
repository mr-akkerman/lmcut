// Editing's fixed layout («Монтаж», ADR 0169, ADR 0170): the open library
// column beside the floating sidebar, the preview beside it with the transport
// row under it (play, the tools, the palette), the inspector sliding in on the
// right while something is selected, and the timeline at the bottom with the
// Briefs row, under a header strip holding the composition tabs and the
// selection's actions. One layout owned by this file; the App frame around it
// owns the sidebar, the header, the dialogs and the status bar. Zone sizes are
// `editingLayoutModel.ts`'s and persist in shell.json.
//
// Each zone root is a focus region (ADR 0041) under the panel kind whose
// content it hosts, so `ActionDef.scope` resolves against it. The zone keys
// (cycle, maximise) are `editingZones.ts`'s.
import {
  forwardRef,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ForwardedRef,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { MousePointer2, Scissors, Search, Type, XIcon, type LucideIcon } from "lucide-react";

import { AppIcon } from "@/components/AppIcon";
import { AppMenuPositioner } from "../components/PopupPositioner";
import { PreviewSection } from "../app/PreviewSection";
import {
  commandRegistryVersion,
  getCommand,
  subscribeCommandRegistry,
} from "../commands/registry";
import { FOCUS_REGION_ATTR, FOCUS_REGION_INSTANCE_ATTR } from "../focus/focusRegion";
import { closeContextMenuOn, MenuItem, SubMenu } from "../menu/Menu";
import type { MediaSummary, ProjectSummary } from "../ipc";
import { AttributePanel } from "../panels/AttributePanel";
import type { PanelContracts } from "../panels/PanelBodies";
import { bumpPreviewLayoutEpoch } from "../preview/layoutRectCache";
import type { PreviewSurfaceHandle } from "../preview/PreviewSurface";
import { useUiScale } from "../settings/layoutTheme";
import { useEffectiveBindings } from "../shortcuts/bindings-context";
import type { ActionId } from "../shortcuts/defs";
import { resolveAccelerator } from "../shortcuts/match";
import {
  compositionPlacements,
  focusComposition,
  restoreCompositionTabs,
  switchAnchor,
  syncOpenCompositions,
  useAnchorPath,
  useCompositionAnchorStore,
} from "../state/compositionAnchorStore";
import { useFocusedPlayheadUsThrottled } from "../state/playheadProjection";
import {
  useComposition,
  useCompositionRefCounts,
  useGroupOrdinals,
  useOpenComposition,
  useProjectStore,
} from "../state/projectStore";
import { useCropEditingStore } from "../state/cropEditingStore";
import { setTool, useActiveTool, type Tool } from "../state/toolStore";
import { useCursorAnchor } from "../timeline/contextMenuAnchor";
import { Timeline } from "../timeline/Timeline";
import { anchorEntryLabel, compositionPathText, timelineTabLabel } from "./timelineTabName";
import { DrawerPanel } from "./EditingDrawer";
import {
  EDITING_ZONE_BOUNDS,
  EDITING_ZONES,
} from "./editingLayoutModel";
import { restoreMaximizedZone, useMaximizedZone } from "./editingZones";
import { SelectionBar } from "./SelectionBar";
import { Splitter, useRoom, useZone, type Zone } from "./ZoneSplitter";
import { useDrawer } from "./shellStore";

export interface EditingModeProps {
  /** What App lends the zones and the drawer's panels. */
  contracts: PanelContracts;
  /** Open the palette, as the header's search button does: the palette's own
   *  command leaves itself out of the registry. */
  onOpenPalette: () => void;
}

export const EditingMode = forwardRef(function EditingMode(
  { contracts, onOpenPalette }: EditingModeProps,
  previewRef: ForwardedRef<PreviewSurfaceHandle>,
) {
  const { t } = useTranslation();
  const scale = useUiScale();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const room = useRoom(rootRef, scale);
  const inspectorOpen = contracts.selectedLayerId !== null;
  const { open: drawerOpen, tab: drawerTab } = useDrawer();
  const maximized = useMaximizedZone((s) => s.region);
  // A maximised zone that left the screen (the selection cleared, the drawer
  // collapsed or moved to another tab) gives the room back.
  const maxShown =
    maximized === "preview" ||
    maximized === "timeline" ||
    (maximized === "attribute" && inspectorOpen) ||
    (drawerOpen && maximized === drawerTab)
      ? maximized
      : null;
  useEffect(() => {
    if (maximized !== null && maxShown === null) restoreMaximizedZone();
  }, [maximized, maxShown]);
  useEffect(() => () => restoreMaximizedZone(), []);
  // Whether a zone is on screen. One hidden by a maximised zone stays
  // mounted, so the preview keeps its one player and the timeline its scroll.
  const shows = (region: string) => maxShown === null || maxShown === region;
  const showDrawer = drawerOpen && shows(drawerTab);
  const showInspector = inspectorOpen && shows("attribute");
  const showSplitters = maxShown === null;

  const timeline = useEditingZone("timeline", room.height);
  // The top row is the open library column (when expanded), the preview and
  // the inspector. The drawer is fitted first, leaving the inspector its
  // floor, and the inspector takes what the drawer leaves; either way the
  // preview keeps its.
  const drawer = useEditingZone(
    "drawer",
    room.width > 0 ? room.width - (inspectorOpen ? EDITING_ZONE_BOUNDS.inspector.min : 0) : 0,
    "before",
  );
  const inspector = useEditingZone(
    "inspector",
    room.width > 0 ? room.width - (drawerOpen ? drawer.size : 0) : 0,
  );

  // The preview overlays read a cached canvas box (`preview/layoutRectCache.ts`);
  // a zone moving is a relayout no observer on the canvas sees by itself.
  useLayoutEffect(() => {
    bumpPreviewLayoutEpoch();
  }, [
    inspectorOpen,
    inspector.size,
    drawerOpen,
    drawer.size,
    timeline.size,
    room.width,
    room.height,
    scale,
    maxShown,
  ]);

  const columns =
    maxShown !== null
      ? "minmax(0, 1fr)"
      : [
          ...(drawerOpen ? [`${drawer.size * scale}px`, "auto"] : []),
          "minmax(0, 1fr)",
          ...(inspectorOpen ? ["auto", `${inspector.size * scale}px`] : []),
        ].join(" ");
  const rows =
    maxShown !== null ? "minmax(0, 1fr)" : `minmax(0, 1fr) auto ${timeline.size * scale}px`;
  const hiddenIf = (hidden: boolean) => (hidden ? { "data-zone-hidden": "" } : {});

  return (
    <div
      ref={rootRef}
      className="editing-shell"
      data-shell-mode="editing"
      {...(maxShown !== null ? { "data-maximized": maxShown } : {})}
      style={{ gridTemplateRows: rows }}
    >
      <div className="editing-top" style={{ gridTemplateColumns: columns }} {...hiddenIf(maxShown === "timeline")}>
        {showDrawer && <DrawerPanel contracts={contracts} />}
        {showDrawer && showSplitters && (
          <Splitter zone={drawer} axis="x" label={t("shell.zone.drawer_splitter")} />
        )}
        <section
          className="editing-zone editing-preview"
          aria-label={t("shell.zone.preview")}
          tabIndex={-1}
          {...{ [FOCUS_REGION_ATTR]: "preview" }}
          {...hiddenIf(!shows("preview"))}
        >
          <PreviewSection
            previewRef={previewRef as RefObject<PreviewSurfaceHandle | null>}
            summary={contracts.summary}
            onTogglePlay={contracts.onTogglePlay}
            previewDecodableOf={contracts.previewDecodableOf}
            visible={shows("preview")}
            tools={<EditingTools onOpenPalette={onOpenPalette} />}
          />
        </section>
        {showInspector && (
          <>
            {showSplitters && (
              <Splitter zone={inspector} axis="x" label={t("shell.zone.inspector_splitter")} />
            )}
            <aside
              className="editing-zone editing-inspector"
              aria-label={t("shell.zone.inspector")}
              data-testid="editing-inspector"
              tabIndex={-1}
              {...{ [FOCUS_REGION_ATTR]: "attribute" }}
            >
              <Inspector selectedLayerId={contracts.selectedLayerId} onMutated={contracts.onMutated} />
            </aside>
          </>
        )}
      </div>
      {showSplitters && <Splitter zone={timeline} axis="y" label={t("shell.zone.timeline_splitter")} />}
      <TimelineZone contracts={contracts} hidden={!shows("timeline")} />
    </div>
  );
});

/** One of Editing's zones, by its key. */
function useEditingZone(key: keyof typeof EDITING_ZONES, room: number, side: Zone["side"] = "after"): Zone {
  return useZone(EDITING_ZONES[key], EDITING_ZONE_BOUNDS[key], room, side);
}

function Inspector({
  selectedLayerId,
  onMutated,
}: {
  selectedLayerId: string | null;
  onMutated: () => Promise<void>;
}) {
  // Frame, Time, the clip's own kind and Effects in one column (ADR 0169).
  // Panel-rate and projected onto the editing target's clock.
  const currentTimeUs = useFocusedPlayheadUsThrottled(100, true);
  const comp = useOpenComposition();
  return (
    <div className="editing-zone-scroll">
      <AttributePanel
        tracks={comp?.tracks ?? []}
        selectedLayerId={selectedLayerId}
        onMutated={onMutated}
        fpsNum={comp?.fps_num ?? 30}
        fpsDen={comp?.fps_den ?? 1}
        currentTimeUs={currentTimeUs}
      />
    </div>
  );
}

const exitBladeTool = () => setTool("select");

const NO_MEDIA: MediaSummary[] = [];

/** The timeline zone shows the focused composition. A Group entered from the
 *  timeline or the palette becomes focused and shows here; the tabs above it
 *  lead back while more than one composition is open. */
function TimelineZone({ contracts: props, hidden }: { contracts: PanelContracts; hidden: boolean }) {
  const { t } = useTranslation();
  const focusedId = useCompositionAnchorStore((s) => s.focusedId);
  const comp = useComposition(focusedId);
  const bladeMode = useActiveTool() === "blade";
  const rootId = props.summary?.root_id ?? null;

  // The project's remembered Group tabs come back once its root is known.
  useEffect(() => {
    if (rootId !== null) void restoreCompositionTabs();
  }, [rootId]);

  const id = comp?.id ?? null;
  return (
    <section
      className="editing-zone editing-timeline"
      aria-label={t("shell.zone.timeline")}
      tabIndex={-1}
      {...{ [FOCUS_REGION_ATTR]: "timeline" }}
      {...(id === null ? {} : { [FOCUS_REGION_INSTANCE_ATTR]: id })}
      {...(hidden ? { "data-zone-hidden": "" } : {})}
    >
      {/* The header strip, always there so the tracks never move under the
          pointer: the composition tabs at the left, the selection's actions
          at the right, above the ruler and every lane. First in the DOM, so
          Tab from the zone root (a clicked clip) reaches the tabs, then the
          actions, before the timeline's own controls. */}
      <div className="editing-timeline-header">
        <CompositionTabs summary={props.summary} focusedId={id} />
        <SelectionBar />
      </div>
      <section className="timeline">
        <Timeline
          key={id ?? "root"}
          compositionId={id}
          tracks={comp?.tracks ?? []}
          links={comp?.links ?? []}
          transitions={comp?.transitions ?? []}
          durationUs={comp?.duration_us ?? 0}
          revealedTrackId={props.revealedTrackId}
          keybindings={props.keybindings}
          fpsNum={comp?.fps_num ?? 30}
          fpsDen={comp?.fps_den ?? 1}
          bladeMode={bladeMode}
          media={props.summary?.media ?? NO_MEDIA}
          readinessOf={props.readinessOf}
          onExitBlade={exitBladeTool}
          onSeek={props.onSeek}
          onMutated={props.onMutated}
          briefsRow
        />
      </section>
    </section>
  );
}

/** One tab per open composition while a Group is open: the root first, then
 *  the Groups in the order they were opened. A Group's tab closes it. */
function CompositionTabs({ summary, focusedId }: { summary: ProjectSummary | null; focusedId: string | null }) {
  const { t } = useTranslation();
  const anchors = useCompositionAnchorStore((s) => s.anchors);
  const ordinals = useGroupOrdinals();
  const ids = [...anchors.keys()];
  if (ids.length < 2 || summary === null) return null;
  const rootTitle = t("panels.timeline");
  const close = (id: string) => syncOpenCompositions(ids.filter((other) => other !== id));
  return (
    <div className="editing-composition-tabs" role="tablist" aria-label={t("shell.zone.compositions")}>
      {ids.map((id) => (
        <CompositionTab
          key={id}
          summary={summary}
          compositionId={id}
          label={timelineTabLabel(summary, id, ordinals, rootTitle, t)}
          active={id === focusedId}
          onClose={id === summary.root_id ? null : () => close(id)}
        />
      ))}
    </div>
  );
}

/** One composition's tab: its name, the route it was opened along as the
 *  tooltip, and a menu — right-click, or ContextMenu / Shift+F10 on the
 *  focused tab — that offers `Switch instance` where the Group is placed more
 *  than once, and Close on a Group's tab. */
function CompositionTab({
  summary,
  compositionId,
  label,
  active,
  onClose,
}: {
  summary: ProjectSummary;
  compositionId: string;
  label: string;
  active: boolean;
  /** Null for the root's tab, which never closes. */
  onClose: (() => void) | null;
}) {
  const { t } = useTranslation();
  const ordinals = useGroupOrdinals();
  const crumbs = useAnchorPath(compositionId);
  const placedMoreThanOnce = (useCompositionRefCounts().get(compositionId) ?? 0) > 1;
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  // The root placed once has no row to offer.
  const hasMenu = placedMoreThanOnce || onClose !== null;
  return (
    <span
      className="editing-composition-tab"
      data-active={active ? "true" : undefined}
      data-composition-id={compositionId}
    >
      <button
        type="button"
        role="tab"
        aria-selected={active}
        className="editing-composition-tab-name"
        title={compositionPathText(summary, crumbs, ordinals, t)}
        onClick={() => focusComposition(compositionId)}
        {...(hasMenu ? { "aria-haspopup": "menu" as const, "aria-keyshortcuts": "Shift+F10" } : {})}
        onContextMenu={(event) => {
          event.preventDefault();
          if (hasMenu) setMenuAt({ x: event.clientX, y: event.clientY });
        }}
        // The same menu from the keyboard, as the media pool's rows open theirs.
        onKeyDown={(event) => {
          if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
          event.preventDefault();
          event.stopPropagation();
          if (!hasMenu) return;
          const rect = event.currentTarget.getBoundingClientRect();
          setMenuAt({ x: rect.left + Math.min(32, rect.width / 2), y: rect.top + Math.min(32, rect.height / 2) });
        }}
      >
        {label}
      </button>
      {onClose && (
        <button
          type="button"
          className="editing-composition-tab-close"
          aria-label={t("shell.zone.close_composition", { name: label })}
          title={t("shell.zone.close_composition", { name: label })}
          onClick={onClose}
        >
          <AppIcon icon={XIcon} size="fine" aria-hidden />
        </button>
      )}
      {menuAt && (
        <CompositionTabMenu
          x={menuAt.x}
          y={menuAt.y}
          compositionId={compositionId}
          label={label}
          onClose={() => setMenuAt(null)}
          onCloseTab={onClose}
        />
      )}
    </span>
  );
}

/**
 * A composition tab's context menu, whose one non-obvious row is
 * `Switch instance`.
 *
 * Root-to-local projection is unambiguous, local-to-root is not, so a Group
 * placed more than once needs the tab to say WHICH placement its times are
 * read against (ADR 0053). Offered only where that ambiguity exists: with a
 * single placement there is nothing to choose, and a submenu holding one
 * checked row would be a question with one answer.
 *
 * The anchor rows carry no command form: an entry names one Group CLIP in one
 * project, so there is no id a catalogue could hold.
 */
function CompositionTabMenu({
  x,
  y,
  compositionId,
  label,
  onClose,
  onCloseTab,
}: {
  x: number;
  y: number;
  compositionId: string;
  label: string;
  onClose: () => void;
  onCloseTab: (() => void) | null;
}) {
  const { t } = useTranslation();
  const summary = useProjectStore((s) => s.summary);
  const ordinals = useGroupOrdinals();
  const refCounts = useCompositionRefCounts();
  const crumbs = useAnchorPath(compositionId);
  const anchor = useCursorAnchor(x, y);
  // Enumerated only where the ref count already says there is a choice, so the
  // common single-placement tab pays nothing for a walk of the whole project.
  const placements = useMemo(
    () =>
      summary && (refCounts.get(compositionId) ?? 0) > 1
        ? compositionPlacements(summary, compositionId)
        : [],
    [compositionId, refCounts, summary],
  );
  const anchoredOn = crumbs.at(-1)?.layerId ?? null;
  return (
    <MenuPrimitive.Root
      open
      modal={false}
      // A submenu lives in this menu, so the pointer-driven highlight has to go
      // — see the LANDMINE on `SubMenu` in `menu/Menu.tsx`.
      highlightItemOnHover={false}
      onOpenChange={closeContextMenuOn(onClose)}
    >
      <MenuPrimitive.Portal>
        <AppMenuPositioner
          anchor={anchor}
          side="bottom"
          align="start"
          sideOffset={0}
          className="app-popup-positioner"
        >
          <MenuPrimitive.Popup className="app-menu-list">
            {placements.length > 1 ? (
              <SubMenu
                label={t("timeline_tab.switch_anchor")}
                hint={t("timeline_tab.switch_anchor_hint")}
              >
                {placements.map((placement) => (
                  <MenuItem
                    key={placement.layerId}
                    label={anchorEntryLabel(summary, placement, ordinals, t)}
                    checked={placement.layerId === anchoredOn}
                    onSelect={() => {
                      onClose();
                      switchAnchor(compositionId, placement.layerId);
                    }}
                  />
                ))}
              </SubMenu>
            ) : null}
            {onCloseTab && (
              <MenuItem
                label={t("shell.zone.close_composition", { name: label })}
                onSelect={() => {
                  onClose();
                  onCloseTab();
                }}
              />
            )}
          </MenuPrimitive.Popup>
        </AppMenuPositioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}

/** The transport row's tools: Selection, Blade and Text (Hand stays on its
 *  key and in the View menu), and the palette. Each tool runs its registry command,
 *  so a press logs and behaves as the key does. */
const TOOLS: ReadonlyArray<{ tool: Tool; command: ActionId; icon: LucideIcon }> = [
  { tool: "select", command: "selectTool", icon: MousePointer2 },
  { tool: "blade", command: "toggleBladeMode", icon: Scissors },
  { tool: "text", command: "selectTextTool", icon: Type },
];

function EditingTools({ onOpenPalette }: { onOpenPalette: () => void }) {
  const { t } = useTranslation();
  // Re-read when providers come and go: `enabled` lives on the command.
  useSyncExternalStore(subscribeCommandRegistry, commandRegistryVersion);
  const tool = useActiveTool();
  // Cropping on the preview's overlay takes the pointer from the Selection
  // tool, so no tool reads as armed while it lasts.
  const cropping = useCropEditingStore((s) => s.layerId !== null);
  const active = cropping && tool === "select" ? null : tool;
  return (
    <div className="editing-tools">
      <div role="radiogroup" aria-label={t("shell.tools.label")} className="editing-tool-group">
        {TOOLS.map(({ tool, command, icon }) => (
          <ToolButton key={tool} command={command} icon={icon} checked={active === tool} />
        ))}
      </div>
      <PaletteButton onOpen={onOpenPalette} />
    </div>
  );
}

function ToolButton({ command, icon, checked }: { command: ActionId; icon: LucideIcon; checked: boolean }) {
  const { t } = useTranslation();
  const def = getCommand(command);
  const binding = useEffectiveBindings(command);
  const key = binding ? resolveAccelerator(binding) : "";
  if (!def) return null;
  const label = t(def.labelKey);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-label={label}
      title={key ? `${label} (${key})` : label}
      data-tool-command={command}
      className="editing-tool"
      disabled={def.enabled?.() === false}
      onClick={() => void def.run()}
    >
      <AppIcon icon={icon} size="heading" aria-hidden />
    </button>
  );
}

function PaletteButton({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  const binding = useEffectiveBindings("openSearchPalette");
  const key = binding ? resolveAccelerator(binding) : "";
  const label = t("actions.open_search");
  return (
    <button
      type="button"
      className="editing-palette"
      aria-label={label}
      title={key ? `${label} (${key})` : label}
      onClick={onOpen}
    >
      <AppIcon icon={Search} size="caption" aria-hidden />
      {key && <kbd className="editing-palette-key">{key}</kbd>}
    </button>
  );
}
