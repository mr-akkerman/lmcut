// Sidebar Library section and Editing's resizable drawer column (ADR 0169,
// ADR 0170): `DrawerRail` renders the labeled Library rows inside the floating
// sidebar; in Editing it controls the open `DrawerPanel` column beside the
// sidebar (tab, open state and width persist in shell.json via
// `drawerModel.ts`), and in Directing (Screening) choosing any Library item
// switches to Editing on that panel.
//
// The panel root is the focus region of its kind (ADR 0041), so a shortcut
// scoped to the Media Pool works while it holds the keyboard.
import {
  useLayoutEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Blend,
  Bookmark,
  Captions,
  Clapperboard,
  Film,
  ListOrdered,
  WandSparkles,
  PanelLeftClose,
  PanelLeftOpen,
  SlidersVertical,
  Undo2,
  type LucideIcon,
} from "lucide-react";

import { AppIcon } from "@/components/AppIcon";
import { SidebarRow } from "@/components/SidebarRow";
import { blurAfterMouseActivation } from "@/components/blurAfterMouseActivation";
import { cn } from "@/lib/utils";
import { FOCUS_REGION_ATTR, regionRootOf } from "../focus/focusRegion";
import {
  CaptionPanelBody,
  HistoryPanelBody,
  MarkerPanelBody,
  MediaPanelBody,
  PlayheadPanelBody,
  RoleMixerPanelBody,
  ShotsPanelBody,
  TransitionsPanelBody,
  FiltersPanelBody,
  type PanelBodyProps,
  type PanelContracts,
} from "../panels/PanelBodies";
import { panelTitleKey } from "./panelKinds";
import { DRAWER_TABS, type DrawerTab } from "./drawerModel";
import { restoreMaximizedZone, useMaximizedZone } from "./editingZones";
import { openDrawerInEditing, setDrawer, useDrawer, useShellMode } from "./shellStore";

interface DrawerTabDef {
  icon: LucideIcon;
  Body: (props: PanelBodyProps) => ReactElement;
  /** False for a body that owns its scroller. */
  scrolls: boolean;
}

const TAB_DEFS: Readonly<Record<DrawerTab, DrawerTabDef>> = {
  media: { icon: Film, Body: MediaPanelBody, scrolls: false },
  transitions: { icon: Blend, Body: TransitionsPanelBody, scrolls: true },
  filters: { icon: WandSparkles, Body: FiltersPanelBody, scrolls: false },
  caption: { icon: Captions, Body: CaptionPanelBody, scrolls: true },
  marker: { icon: Bookmark, Body: MarkerPanelBody, scrolls: true },
  "role-mixer": { icon: SlidersVertical, Body: RoleMixerPanelBody, scrolls: true },
  shots: { icon: Clapperboard, Body: ShotsPanelBody, scrolls: true },
  playhead: { icon: ListOrdered, Body: PlayheadPanelBody, scrolls: true },
  history: { icon: Undo2, Body: HistoryPanelBody, scrolls: false },
};

const tabId = (tab: DrawerTab) => `editing-drawer-tab-${tab}`;
const PANEL_ID = "editing-drawer-panel";

export interface DrawerRailProps {
  /** Icon-rail mode: collapses the Library rows to centered icons while
   *  keeping tooltips and accessible names intact. */
  collapsed?: boolean | undefined;
}

/** The sidebar's Library section: labeled rows for Editing's drawer panels.
 *  In Editing, rows act as a vertical tablist controlling `DrawerPanel` (a
 *  press on the open tab collapses the column; on any other tab, opens it
 *  there). In Directing (Screening), choosing any row switches to Editing on
 *  that panel. */
export function DrawerRail({ collapsed = false }: DrawerRailProps = {}) {
  const { t } = useTranslation();
  const mode = useShellMode();
  const { tab, open } = useDrawer();
  const maximized = useMaximizedZone((s) => s.region);
  const inEditing = mode === "editing";
  const panelShown = inEditing && open && (maximized === null || maximized === tab);
  const sectionLabel = t("shell.sidebar.library");

  // Arrow keys walk the tabs in Editing (WAI-ARIA tabs pattern, automatic
  // activation). Stopped here so the window's arrow seeks do not also fire.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) return;
    const at = DRAWER_TABS.indexOf(tab);
    const n = DRAWER_TABS.length;
    const next =
      event.key === "ArrowDown" ? DRAWER_TABS[(at + 1) % n]
      : event.key === "ArrowUp" ? DRAWER_TABS[(at - 1 + n) % n]
      : event.key === "Home" ? DRAWER_TABS[0]
      : event.key === "End" ? DRAWER_TABS[n - 1]
      : undefined;
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    if (open && maximized !== null && maximized !== next) restoreMaximizedZone();
    setDrawer({ tab: next });
    document.getElementById(tabId(next))?.focus();
  };

  const handleSelect = (id: DrawerTab) => {
    if (!inEditing) {
      openDrawerInEditing(id);
      return;
    }
    if (maximized !== null && maximized !== id) {
      restoreMaximizedZone();
      setDrawer({ tab: id, open: true });
      return;
    }
    setDrawer(open && tab === id ? { open: false } : { tab: id, open: true });
  };

  const handleToggle = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (panelShown) {
      setDrawer({ open: false });
    } else {
      if (maximized !== null) restoreMaximizedZone();
      setDrawer({ open: true });
    }
    blurAfterMouseActivation(event);
  };

  const toggleLabel = t(panelShown ? "shell.drawer.collapse" : "shell.drawer.expand");

  return (
    <nav
      className={cn(
        "shell-sidebar-library",
        // Keeps the `.editing-drawer-rail [data-drawer-tab=...]` selector live.
        "editing-drawer-rail",
        collapsed && "shell-sidebar-library--collapsed",
      )}
      aria-label={sectionLabel}
      data-testid="shell-sidebar-library"
    >
      <div className="shell-sidebar-section-header">
        <span className="shell-sidebar-section-title" aria-hidden="true">
          {sectionLabel}
        </span>
        {inEditing && !collapsed && (
          <DrawerToggleButton
            panelShown={panelShown}
            label={toggleLabel}
            onClick={handleToggle}
          />
        )}
      </div>
      <div
        role={inEditing ? "tablist" : "group"}
        {...(inEditing ? { "aria-orientation": "vertical" as const } : {})}
        aria-label={sectionLabel}
        className="shell-sidebar-library-list"
        {...(inEditing ? { onKeyDown } : {})}
      >
        {DRAWER_TABS.map((id) => {
          const label = t(panelTitleKey(id));
          const selected = inEditing && tab === id;
          const active = panelShown && tab === id;
          return (
            <SidebarRow
              key={id}
              id={tabId(id)}
              icon={<AppIcon icon={TAB_DEFS[id].icon} size="heading" aria-hidden />}
              label={label}
              ariaLabel={label}
              title={label}
              active={active}
              collapsed={collapsed}
              dataAttributes={{ "data-drawer-tab": id }}
              {...(inEditing
                ? {
                    role: "tab",
                    "aria-selected": selected,
                    ...(active ? { "aria-controls": PANEL_ID } : {}),
                    tabIndex: selected ? 0 : -1,
                  }
                : {})}
              onClick={() => handleSelect(id)}
            />
          );
        })}
      </div>
    </nav>
  );
}

/** Library-column collapse toggle inside the sidebar section header. Hands the
 *  keyboard back to its enclosing focus region (`.shell-sidebar`) when it
 *  unmounts while focused — for example on sidebar collapse or mode switch
 *  (ADR 0041). */
function DrawerToggleButton({
  panelShown,
  label,
  onClick,
}: {
  panelShown: boolean;
  label: string;
  onClick: (event: ReactMouseEvent<HTMLButtonElement>) => void;
}) {
  const ref = useRef<HTMLButtonElement | null>(null);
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

  return (
    <button
      ref={ref}
      type="button"
      className="shell-sidebar-section-action"
      aria-label={label}
      title={label}
      aria-expanded={panelShown}
      {...(panelShown ? { "aria-controls": PANEL_ID } : {})}
      onClick={onClick}
    >
      <AppIcon icon={panelShown ? PanelLeftClose : PanelLeftOpen} size="caption" aria-hidden />
    </button>
  );
}

/** The open tab's panel. Only the open tab is mounted, so a body that polls
 *  or subscribes costs nothing while another tab shows. */
export function DrawerPanel({ contracts }: { contracts: PanelContracts }) {
  const { t } = useTranslation();
  const { tab } = useDrawer();
  const { Body, scrolls } = TAB_DEFS[tab];
  const body = <Body contracts={contracts} visible />;
  return (
    <section
      id={PANEL_ID}
      role="tabpanel"
      aria-labelledby={tabId(tab)}
      className="editing-zone editing-drawer-panel"
      data-testid="editing-drawer-panel"
      tabIndex={-1}
      {...{ [FOCUS_REGION_ATTR]: tab }}
    >
      <header className="editing-drawer-header">
        <h2 className="editing-drawer-title">{t(panelTitleKey(tab))}</h2>
      </header>
      <div className={scrolls ? "editing-drawer-body editing-zone-scroll" : "editing-drawer-body"}>{body}</div>
    </section>
  );
}
