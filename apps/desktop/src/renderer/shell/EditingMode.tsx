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
import {
  MousePointer2Icon,
  ScissorsIcon,
  SearchIcon,
  TypeIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";

import { AppIcon } from "@/components/AppIcon";
import { blurAfterMouseActivation } from "../components/blurAfterMouseActivation";
import { PillTabs, type PillTabItem } from "../components/PillTabs";
import { AppMenuPositioner } from "../components/PopupPositioner";
import {
  SegmentedControl,
  type SegmentedControlOption,
} from "../components/SegmentedControl";
import { PreviewSection } from "../app/PreviewSection";
import { resolvePauseSubjectSummary } from "../commands/pauseCommands";
import {
  commandRegistryVersion,
  getCommand,
  subscribeCommandRegistry,
} from "../commands/registry";
import { useRateEditRequest } from "../commands/retimeCommands";
import { FOCUS_REGION_ATTR, FOCUS_REGION_INSTANCE_ATTR } from "../focus/focusRegion";
import { layerDisplayName } from "../lib/layerName";
import { closeContextMenuOn, MenuItem, SubMenu } from "../menu/Menu";
import type { MediaSummary, ProjectSummary } from "../ipc";
import { AttributePanel } from "../panels/AttributePanel";
import type { PanelContracts } from "../panels/PanelBodies";
import { findPanelLayer } from "../panels/panelLayer";
import {
  defaultInspectorTabFor,
  INSPECTOR_TABPANEL_ID,
  INSPECTOR_TABS,
  inspectorTabAvailability,
  resolveInspectorTab,
  sectionIdToInspectorTab,
  type InspectorTab,
} from "../properties/inspectorTabs";
import { subscribePropSectionExpand } from "../properties/PropSection";
import { bumpPreviewLayoutEpoch } from "../preview/layoutRectCache";
import type { PreviewSurfaceHandle } from "../preview/PreviewSurface";
import { useUiScale } from "../settings/layoutTheme";
import { useEffectiveBindings } from "../shortcuts/bindings-context";
import type { ActionId } from "../shortcuts/defs";
import { ariaKeyShortcut, resolveAccelerator } from "../shortcuts/match";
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
  drawerRoomWidth,
  EDITING_ZONE_BOUNDS,
  EDITING_ZONES,
  inspectorRoomWidth,
  timelineRoomHeight,
  type InspectorVisibility,
} from "./editingLayoutModel";
import { restoreMaximizedZone, useMaximizedZone } from "./editingZones";
import { RightPanel } from "./RightPanel";
import { SelectionBar } from "./SelectionBar";
import { Splitter, useRoom, useZone, type Zone } from "./ZoneSplitter";
import {
  EDITING_RIGHT_PANEL_ZONE,
  setInspectorTab,
  setRightPanelCollapsed,
  useDrawer,
  useRightPanelCollapsed,
  useShell,
} from "./shellStore";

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
  const inspectorCollapsed = useRightPanelCollapsed(EDITING_RIGHT_PANEL_ZONE);
  const inspectorExpanded = inspectorOpen && !inspectorCollapsed;
  const { open: drawerOpen, tab: drawerTab } = useDrawer();
  const maximized = useMaximizedZone((s) => s.region);
  // A maximised zone that left the screen (the selection cleared, the
  // inspector collapsed, or the drawer collapsed or moved to another tab)
  // gives the room back.
  const maxShown =
    maximized === "preview" ||
    maximized === "timeline" ||
    (maximized === "attribute" && inspectorExpanded) ||
    (drawerOpen && maximized === drawerTab)
      ? maximized
      : null;
  useEffect(() => {
    if (maximized !== null && maxShown === null) restoreMaximizedZone();
  }, [maximized, maxShown]);
  useEffect(() => () => restoreMaximizedZone(), []);

  // External section-expand requests (e.g. Detect pauses, Retime) switch to
  // the tab that hosts the section and expand the panel if collapsed so the
  // section mounts cleanly.
  useEffect(
    () =>
      subscribePropSectionExpand((_layerKind, sectionId) => {
        const tab = sectionIdToInspectorTab(sectionId);
        if (tab !== null) {
          setInspectorTab(tab);
          setRightPanelCollapsed(EDITING_RIGHT_PANEL_ZONE, false);
        }
      }),
    [],
  );
  const rateRequestLayerId = useRateEditRequest((s) => s.layerId);
  const rateRequestNonce = useRateEditRequest((s) => s.nonce);
  useEffect(() => {
    if (rateRequestLayerId !== null && rateRequestLayerId === contracts.selectedLayerId) {
      setInspectorTab("time");
      setRightPanelCollapsed(EDITING_RIGHT_PANEL_ZONE, false);
    }
  }, [rateRequestLayerId, rateRequestNonce, contracts.selectedLayerId]);

  // Whether a zone is on screen. One hidden by a maximised zone stays
  // mounted, so the preview keeps its one player and the timeline its scroll.
  const shows = (region: string) => maxShown === null || maxShown === region;
  const showDrawer = drawerOpen && shows(drawerTab);
  const showInspector = inspectorOpen && shows("attribute");
  const showSplitters = maxShown === null;

  const inspectorVisibility: InspectorVisibility = !inspectorOpen
    ? "closed"
    : inspectorCollapsed
      ? "collapsed"
      : "expanded";
  const timeline = useEditingZone("timeline", timelineRoomHeight(room.height));
  // The top row is the open library column (when expanded), the preview and
  // the inspector. Splitters and a collapsed inspector rail are taken out
  // first; the drawer is fitted next (reserving the expanded inspector's
  // floor), and the inspector takes what the drawer leaves so the preview
  // keeps its floor on both sides.
  const drawer = useEditingZone(
    "drawer",
    drawerRoomWidth(room.width, inspectorVisibility),
    "before",
  );
  const inspector = useEditingZone(
    "inspector",
    inspectorRoomWidth(room.width, drawerOpen, drawer.size),
  );

  // The preview overlays read a cached canvas box (`preview/layoutRectCache.ts`);
  // a zone moving or collapsing is a relayout no observer on the canvas sees by itself.
  useLayoutEffect(() => {
    bumpPreviewLayoutEpoch();
  }, [
    inspectorOpen,
    inspectorCollapsed,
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
          ...(inspectorOpen
            ? inspectorCollapsed
              ? ["auto"]
              : ["auto", `${inspector.size * scale}px`]
            : []),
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
            {showSplitters && !inspectorCollapsed && (
              <Splitter zone={inspector} axis="x" label={t("shell.zone.inspector_splitter")} />
            )}
            <Inspector
              selectedLayerId={contracts.selectedLayerId}
              onMutated={contracts.onMutated}
              collapsed={inspectorCollapsed}
              onCollapsedChange={(next) => setRightPanelCollapsed(EDITING_RIGHT_PANEL_ZONE, next)}
            />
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
  collapsed,
  onCollapsedChange,
}: {
  selectedLayerId: string | null;
  onMutated: () => Promise<void>;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
}) {
  // Clip inspector on the unified collapsible `RightPanel` frame (ADR 0170):
  // clip name in the header, pill tabs for Frame / Time / Audio / Effects,
  // and card-group sections in the scrollable body. Panel-rate playhead
  // projected onto the editing target's clock.
  const { t } = useTranslation();
  const currentTimeUs = useFocusedPlayheadUsThrottled(100, !collapsed);
  const comp = useOpenComposition();
  const groupOrdinals = useGroupOrdinals();
  const wantedTab = useShell((s) => s.inspectorTab);

  const tracks = comp?.tracks ?? [];
  const layer = useMemo(
    () => findPanelLayer(tracks, selectedLayerId),
    [tracks, selectedLayerId],
  );
  const title = layer
    ? layerDisplayName(layer, t, groupOrdinals)
    : t("shell.zone.inspector");
  const hasPausesSubject = useMemo(
    () => (layer ? resolvePauseSubjectSummary(layer, comp) !== null : false),
    [layer, comp],
  );
  const availability = useMemo(
    () => (layer ? inspectorTabAvailability(layer, hasPausesSubject) : null),
    [layer, hasPausesSubject],
  );
  const activeTab = useMemo<InspectorTab | null>(
    () =>
      layer && availability
        ? resolveInspectorTab(wantedTab, availability, defaultInspectorTabFor(layer))
        : null,
    [layer, availability, wantedTab],
  );
  const tabs = useMemo<readonly PillTabItem<InspectorTab>[] | undefined>(() => {
    if (!availability) return undefined;
    return INSPECTOR_TABS.map((id) => ({
      value: id,
      label: t(`property_panel.tab_${id}`),
      disabled: !availability[id],
    }));
  }, [availability, t]);

  return (
    <RightPanel<InspectorTab>
      className="editing-zone editing-inspector"
      data-testid="editing-inspector"
      ariaLabel={t("shell.zone.inspector")}
      focusRegion="attribute"
      title={title}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setInspectorTab}
      tabsLabel={t("property_panel.tabs_label")}
      tabsIdPrefix="inspector"
      tabPanelId={INSPECTOR_TABPANEL_ID}
      tabsSize="compact"
      bodyScrolls
      bodyClassName="editing-inspector-body"
      collapsed={collapsed}
      onCollapsedChange={onCollapsedChange}
    >
      <AttributePanel
        tracks={tracks}
        selectedLayerId={selectedLayerId}
        onMutated={onMutated}
        fpsNum={comp?.fps_num ?? 30}
        fpsDen={comp?.fps_den ?? 1}
        currentTimeUs={currentTimeUs}
        activeTab={activeTab ?? undefined}
      />
    </RightPanel>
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

/** One pill tab per open composition while a Group is open (ADR 0053, ADR 0170):
 *  the root first, then Groups in opening order. */
function CompositionTabs({ summary, focusedId }: { summary: ProjectSummary | null; focusedId: string | null }) {
  const anchors = useCompositionAnchorStore((s) => s.anchors);
  if (anchors.size < 2 || summary === null) return null;
  return <CompositionTabStrip summary={summary} focusedId={focusedId} />;
}

/** Pill-tab strip for open compositions: uses `PillTabs` for WAI-ARIA Tabs
 *  keyboard navigation, attaches a sibling close button inside each Group pill,
 *  and opens the tab's context menu on right-click or ContextMenu / Shift+F10. */
function CompositionTabStrip({ summary, focusedId }: { summary: ProjectSummary; focusedId: string | null }) {
  const { t } = useTranslation();
  const anchors = useCompositionAnchorStore((s) => s.anchors);
  const ordinals = useGroupOrdinals();
  const refCounts = useCompositionRefCounts();
  const stripRef = useRef<HTMLDivElement | null>(null);
  const pendingKeyboardFocusRef = useRef(false);
  const [menu, setMenu] = useState<{ compositionId: string; x: number; y: number } | null>(null);

  const ids = [...anchors.keys()];
  const rootTitle = t("panels.timeline");

  // Clear stale context-menu state if its composition disappears externally (e.g. Undo).
  useEffect(() => {
    if (menu !== null && !anchors.has(menu.compositionId)) {
      setMenu(null);
    }
  }, [anchors, menu]);

  // Hand the keyboard to the timeline focus region if the tab strip unmounts
  // while it owns focus (the last Group closed or was undone, ADR 0041).
  useLayoutEffect(() => {
    const el = stripRef.current;
    return () => {
      const heldFocus =
        pendingKeyboardFocusRef.current || Boolean(el && el.contains(document.activeElement));
      pendingKeyboardFocusRef.current = false;
      if (!heldFocus) return;
      el?.closest<HTMLElement>(`[${FOCUS_REGION_ATTR}]`)?.focus({ preventScroll: true });
    };
  }, []);

  // When a Group tab is closed with the keyboard while other tabs remain open,
  // focus the surviving active tab rather than dropping focus to `<body>`.
  useLayoutEffect(() => {
    if (!pendingKeyboardFocusRef.current) return;
    pendingKeyboardFocusRef.current = false;
    const el = stripRef.current;
    if (!el) return;
    const activeTab = el.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]');
    if (activeTab) {
      activeTab.focus({ preventScroll: true });
    } else {
      el.closest<HTMLElement>(`[${FOCUS_REGION_ATTR}]`)?.focus({ preventScroll: true });
    }
  }, [focusedId, ids.length]);

  const close = (id: string) => {
    setMenu((prev) => (prev?.compositionId === id ? null : prev));
    syncOpenCompositions(ids.filter((other) => other !== id));
  };

  const tabs: PillTabItem<string>[] = ids.map((id) => {
    const label = timelineTabLabel(summary, id, ordinals, rootTitle, t);
    const crumbs = anchors.get(id) ?? [];
    const isGroup = id !== summary.root_id;
    const placedMoreThanOnce = (refCounts.get(id) ?? 0) > 1;
    // The root placed once has no row to offer.
    const hasMenu = placedMoreThanOnce || isGroup;

    return {
      value: id,
      label,
      title: compositionPathText(summary, crumbs, ordinals, t),
      className: "editing-composition-tab",
      dataAttributes: { "data-composition-id": id },
      ariaHasPopup: hasMenu ? "menu" : undefined,
      keyShortcuts: hasMenu ? "Shift+F10" : undefined,
      onContextMenu: (event) => {
        event.preventDefault();
        if (hasMenu) setMenu({ compositionId: id, x: event.clientX, y: event.clientY });
      },
      // The same menu from the keyboard, as the media pool's rows open theirs.
      onKeyDown: (event) => {
        if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
        event.preventDefault();
        event.stopPropagation();
        if (!hasMenu) return;
        const rect = event.currentTarget.getBoundingClientRect();
        setMenu({
          compositionId: id,
          x: rect.left + Math.min(32, rect.width / 2),
          y: rect.top + Math.min(32, rect.height / 2),
        });
      },
      trailingAction: isGroup
        ? {
            icon: <AppIcon icon={XIcon} size="fine" aria-hidden />,
            ariaLabel: t("shell.zone.close_composition", { name: label }),
            title: t("shell.zone.close_composition", { name: label }),
            className: "editing-composition-tab-close",
            onClick: (event) => {
              const keyboard = (event.nativeEvent as UIEvent).detail === 0;
              if (keyboard) pendingKeyboardFocusRef.current = true;
              close(id);
              if (!keyboard) blurAfterMouseActivation(event);
            },
          }
        : undefined,
    };
  });

  const activeMenu = menu !== null && anchors.has(menu.compositionId) ? menu : null;
  const activeMenuLabel = activeMenu
    ? timelineTabLabel(summary, activeMenu.compositionId, ordinals, rootTitle, t)
    : "";
  const activeMenuCloseTab =
    activeMenu && activeMenu.compositionId !== summary.root_id
      ? () => {
          pendingKeyboardFocusRef.current = true;
          close(activeMenu.compositionId);
        }
      : null;

  return (
    <>
      <PillTabs<string>
        ref={stripRef}
        value={focusedId}
        onValueChange={focusComposition}
        tabs={tabs}
        ariaLabel={t("shell.zone.compositions")}
        className="editing-composition-tabs"
        data-testid="editing-composition-tabs"
      />
      {activeMenu && (
        <CompositionTabMenu
          x={activeMenu.x}
          y={activeMenu.y}
          compositionId={activeMenu.compositionId}
          label={activeMenuLabel}
          onClose={() => setMenu(null)}
          onCloseTab={activeMenuCloseTab}
        />
      )}
    </>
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

/** Editing tools shown in the transport segmented control (ADR 0169, ADR 0170):
 *  Selection, Blade and Text (Hand stays on its key and in the View menu). Each
 *  segment runs its registry command so a click or arrow-key switch logs and
 *  obeys the same gates as the keyboard shortcut. */
type TransportTool = Extract<Tool, "select" | "blade" | "text">;

const TOOLS: ReadonlyArray<{ tool: TransportTool; command: ActionId; icon: LucideIcon }> = [
  { tool: "select", command: "selectTool", icon: MousePointer2Icon },
  { tool: "blade", command: "toggleBladeMode", icon: ScissorsIcon },
  { tool: "text", command: "selectTextTool", icon: TypeIcon },
];

function EditingTools({ onOpenPalette }: { onOpenPalette: () => void }) {
  const { t } = useTranslation();
  // Re-read when providers come and go or when layers appear/disappear:
  // `enabled` lives on the command and checks `projectHasLayers()`.
  useSyncExternalStore(subscribeCommandRegistry, commandRegistryVersion);
  useProjectStore((s) => (s.summary?.layer_count ?? 0) > 0);
  const tool = useActiveTool();
  // Cropping on the preview's overlay takes the pointer from the Selection
  // tool, and Hand is not in this control, so no segment reads as checked while
  // either is active.
  const cropping = useCropEditingStore((s) => s.layerId !== null);
  const active: TransportTool | null =
    cropping && tool === "select"
      ? null
      : tool === "select" || tool === "blade" || tool === "text"
        ? tool
        : null;
  const bindings: Record<TransportTool, string | null> = {
    select: useEffectiveBindings("selectTool"),
    blade: useEffectiveBindings("toggleBladeMode"),
    text: useEffectiveBindings("selectTextTool"),
  };

  const options: SegmentedControlOption<TransportTool>[] = [];
  for (const { tool: id, command, icon } of TOOLS) {
    const def = getCommand(command);
    if (!def) continue;
    const binding = bindings[id];
    const key = binding ? resolveAccelerator(binding) : "";
    const label = t(def.labelKey);
    const title = key ? t("shell.shortcut_hint", { action: label, key }) : label;
    const keyShortcuts = binding ? ariaKeyShortcut(binding) : undefined;
    options.push({
      value: id,
      label: <AppIcon icon={icon} size="title" aria-hidden />,
      ariaLabel: label,
      title,
      keyShortcuts,
      disabled: def.enabled?.() === false,
      testId: `editing-tool-${id}`,
      dataAttributes: { "data-tool-command": command },
    });
  }

  const handleToolChange = (next: TransportTool) => {
    const entry = TOOLS.find((item) => item.tool === next);
    if (!entry) return;
    const def = getCommand(entry.command);
    if (!def || def.enabled?.() === false) return;
    void def.run();
  };

  return (
    <div className="editing-tools">
      {options.length > 0 && (
        <SegmentedControl<TransportTool>
          value={active}
          onValueChange={handleToolChange}
          options={options}
          size="compact"
          ariaLabel={t("shell.tools.label")}
          className="editing-tool-segment"
          data-testid="editing-tool-segment"
        />
      )}
      <PaletteButton onOpen={onOpenPalette} />
    </div>
  );
}

function PaletteButton({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  const binding = useEffectiveBindings("openSearchPalette");
  const key = binding ? resolveAccelerator(binding) : "";
  const keyShortcuts = binding ? ariaKeyShortcut(binding) : undefined;
  const label = t("actions.open_search");
  const title = key ? t("shell.shortcut_hint", { action: label, key }) : label;
  return (
    <button
      type="button"
      className="editing-palette"
      aria-label={label}
      title={title}
      {...(keyShortcuts ? { "aria-keyshortcuts": keyShortcuts } : {})}
      onClick={onOpen}
    >
      <AppIcon icon={SearchIcon} size="caption" aria-hidden />
      {key && (
        <kbd className="editing-palette-key" aria-hidden="true">
          {key}
        </kbd>
      )}
    </button>
  );
}
