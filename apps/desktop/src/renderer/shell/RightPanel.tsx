// Unified collapsible right panel frame shared by Directing (Tasks / Versions /
// Activity) and Editing (Clip Inspector) (ADR 0170): a top bar with title,
// trailing icon actions and collapse toggle, optional WAI-ARIA pill tabs
// (`PillTabs`), a scrollable or child-scrolled body, and an optional pinned
// footer. Collapsing shrinks the panel to a narrow right rail keeping the
// expand toggle in the same top-right corner so keyboard focus and pointer
// muscle memory survive toggling.
//
// Collapsed state is controlled by callers and persisted per mode in
// `<userData>/shell.json` via `shell/shellStore.ts`.

import {
  Children,
  Fragment,
  isValidElement,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type AriaAttributes,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { PanelRightIcon, type LucideIcon } from "lucide-react";

import { AppIcon } from "@/components/AppIcon";
import {
  PillTabs,
  pillTabId,
  type PillTabItem,
  type PillTabsActivationMode,
  type PillTabsSize,
} from "@/components/PillTabs";
import { blurAfterMouseActivation } from "@/components/blurAfterMouseActivation";
import { cn } from "@/lib/utils";
import { FOCUS_REGION_ATTR } from "../focus/focusRegion";
import type { FocusRegion } from "../focus/focusRegionStore";

export type RightPanelTitleTag = "h2" | "h3" | "div";
export type RightPanelBodyRole = "tabpanel" | "none";

export interface RightPanelIconButtonProps {
  /// Lucide icon rendered through `AppIcon` at `"heading"` role size.
  icon: LucideIcon;
  /// Accessible button name (`aria-label`) and default native tooltip.
  label: string;
  /// Optional tooltip override; pass `""` to suppress the native `title`.
  title?: string | undefined;
  /// Optional shortcut hint announced to assistive tech (`aria-keyshortcuts`).
  keyShortcuts?: string | undefined;
  /// Highlights a toggleable action (e.g. an open panel search/filter bar).
  active?: boolean | undefined;
  disabled?: boolean | undefined;
  ariaPressed?: AriaAttributes["aria-pressed"];
  ariaExpanded?: AriaAttributes["aria-expanded"];
  ariaControls?: string | undefined;
  ariaHasPopup?: AriaAttributes["aria-haspopup"];
  /// Release focus after pointer activation (ADR 0041) when `onClick` leaves
  /// focus on this button. Defaults to `true`.
  releaseFocusOnMouseClick?: boolean | undefined;
  onClick?: ((event: ReactMouseEvent<HTMLButtonElement>) => void) | undefined;
  className?: string | undefined;
  "data-testid"?: string | undefined;
}

export interface RightPanelProps<T extends string = string> {
  /// Panel heading text or phrasing content (e.g. "Briefs" or a clip name).
  title: ReactNode;
  /// Semantic tag for the title (defaults to `"h2"`).
  titleAs?: RightPanelTitleTag | undefined;
  /// Native tooltip on the title; defaults to `title` when it is a string so
  /// truncated names stay readable. Pass `""` to omit `title`.
  titleTooltip?: string | undefined;
  /// Optional trailing action icons placed left of the collapse toggle.
  actions?: ReactNode | undefined;
  /// Optional pill tabs rendered below the header via `PillTabs`.
  tabs?: readonly PillTabItem<T>[] | undefined;
  /// Selected tab value when `tabs` is provided.
  activeTab?: T | null | undefined;
  /// Called when the user selects another enabled tab.
  onTabChange?: ((tab: T) => void) | undefined;
  /// Accessible name for the pill `tablist`.
  tabsLabel?: string | undefined;
  /// Deterministic prefix for tab DOM ids (`pillTabId(prefix, tab.value)`).
  tabsIdPrefix?: string | undefined;
  /// Explicit DOM id for the body `role="tabpanel"` (wired to tabs' `aria-controls`).
  tabPanelId?: string | undefined;
  /// Pill tab density (`"default"` or `"compact"`).
  tabsSize?: PillTabsSize | undefined;
  /// Disables the entire tablist.
  tabsDisabled?: boolean | undefined;
  /// Wraps Arrow navigation across tabs (defaults to `true`).
  tabsLoop?: boolean | undefined;
  /// `"automatic"` (default) or `"manual"` activation mode for `PillTabs`.
  tabsActivationMode?: PillTabsActivationMode | undefined;
  /// Optional trailing content on the pill-tabs row.
  tabsTrailing?: ReactNode | undefined;
  /// Whether the body carries `role="tabpanel"` when `tabs` is non-empty.
  /// Defaults to `"tabpanel"`; pass `"none"` when rendering custom `PillTabPanel`s.
  bodyRole?: RightPanelBodyRole | undefined;
  /// Whether `.right-panel-body` scrolls vertically (`true` by default; pass
  /// `false` when child content owns its own scroll container).
  bodyScrolls?: boolean | undefined;
  bodyClassName?: string | undefined;
  bodyTestId?: string | undefined;
  /// Main panel content below the header and optional tabs.
  children?: ReactNode;
  /// Optional pinned footer below the body (omitted when empty or collapsed).
  footer?: ReactNode | undefined;
  footerClassName?: string | undefined;
  /// Collapsed right-rail state; controlled by the caller.
  collapsed?: boolean | undefined;
  /// Enables the header collapse/expand toggle button.
  onCollapsedChange?: ((collapsed: boolean) => void) | undefined;
  /// Override accessible label for collapsing the panel.
  collapseLabel?: string | undefined;
  /// Override accessible label for expanding the panel.
  expandLabel?: string | undefined;
  /// Optional display accelerator appended to the toggle button's tooltip.
  toggleShortcut?: string | undefined;
  /// Optional `aria-keyshortcuts` value on the toggle button.
  toggleKeyShortcuts?: string | undefined;
  /// Focus region name (ADR 0041) applied while expanded and omitted while
  /// collapsed so collapsed rails stay out of zone cycling and maximise.
  focusRegion?: FocusRegion | undefined;
  /// DOM id on the `<aside>` landmark (also wired to the toggle's `aria-controls`).
  id?: string | undefined;
  /// Accessible landmark name for `<aside>` (retained while collapsed).
  ariaLabel?: string | undefined;
  className?: string | undefined;
  style?: CSSProperties | undefined;
  "data-testid"?: string | undefined;
}

const noop = () => {};

function trimmedOrUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function hasRenderableNode(node: ReactNode): boolean {
  return Children.toArray(node).some((child) => {
    if (typeof child === "string") return child.trim() !== "";
    if (isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment) {
      return hasRenderableNode(child.props.children);
    }
    return true;
  });
}

/// Shared icon button chrome for `RightPanel`'s header actions (e.g. search or
/// filter toggles): scales via `--ui-px`, renders through `AppIcon`, and
/// releases focus on mouse activation without stealing focus from a dialog or
/// input that `onClick` opened (ADR 0041).
export function RightPanelIconButton({
  icon,
  label,
  title,
  keyShortcuts,
  active = false,
  disabled = false,
  ariaPressed,
  ariaExpanded,
  ariaControls,
  ariaHasPopup,
  releaseFocusOnMouseClick = true,
  onClick,
  className,
  "data-testid": testId,
}: RightPanelIconButtonProps) {
  const resolvedLabel = trimmedOrUndefined(label);
  const resolvedTitle =
    title === "" ? undefined : (trimmedOrUndefined(title) ?? resolvedLabel);
  const resolvedKeyShortcuts = trimmedOrUndefined(keyShortcuts);
  const resolvedControls = trimmedOrUndefined(ariaControls);

  const handleClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const target = event.currentTarget;
    onClick?.(event);
    if (releaseFocusOnMouseClick && document.activeElement === target) {
      blurAfterMouseActivation(event);
    }
  };

  return (
    <button
      type="button"
      className={cn("right-panel-icon-button", className)}
      disabled={disabled}
      onClick={handleClick}
      {...(resolvedLabel ? { "aria-label": resolvedLabel } : {})}
      {...(resolvedTitle ? { title: resolvedTitle } : {})}
      {...(resolvedKeyShortcuts ? { "aria-keyshortcuts": resolvedKeyShortcuts } : {})}
      {...(ariaPressed !== undefined ? { "aria-pressed": ariaPressed } : {})}
      {...(ariaExpanded !== undefined ? { "aria-expanded": ariaExpanded } : {})}
      {...(resolvedControls ? { "aria-controls": resolvedControls } : {})}
      {...(ariaHasPopup !== undefined ? { "aria-haspopup": ariaHasPopup } : {})}
      {...(active ? { "data-active": "" } : {})}
      {...(testId !== undefined ? { "data-testid": testId } : {})}
    >
      <AppIcon icon={icon} size="heading" aria-hidden />
    </button>
  );
}

/// Mounted only while the panel is expanded, ahead of `<aside>`'s own DOM
/// update so its layout-effect cleanup runs before `<aside>` loses `tabIndex`
/// on collapse. Records whether focus sat on the panel root itself (which
/// Chromium may blur when `tabIndex` is removed); inner controls stay mounted
/// through this commit so `RightPanel`'s layout effect can blur them after
/// React re-enables synthetic DOM events, letting open editors commit via
/// `onBlur` before unmount (ADR 0041). Full panel unmounts leave focus alone
/// (`collapsedRef` stays false).
function RightPanelRootFocusProbe({
  collapsedRef,
  panelRef,
  panelWasFocusedRef,
}: {
  collapsedRef: RefObject<boolean>;
  panelRef: RefObject<HTMLElement | null>;
  panelWasFocusedRef: RefObject<boolean>;
}) {
  useLayoutEffect(() => {
    return () => {
      if (!collapsedRef.current) return;
      panelWasFocusedRef.current = document.activeElement === panelRef.current;
    };
  }, [collapsedRef, panelRef, panelWasFocusedRef]);

  return null;
}

export function RightPanel<T extends string = string>({
  title,
  titleAs = "h2",
  titleTooltip,
  actions,
  tabs,
  activeTab = null,
  onTabChange,
  tabsLabel,
  tabsIdPrefix,
  tabPanelId,
  tabsSize = "default",
  tabsDisabled = false,
  tabsLoop = true,
  tabsActivationMode = "automatic",
  tabsTrailing,
  bodyRole,
  bodyScrolls = true,
  bodyClassName,
  bodyTestId,
  children,
  footer,
  footerClassName,
  collapsed = false,
  onCollapsedChange,
  collapseLabel,
  expandLabel,
  toggleShortcut,
  toggleKeyShortcuts,
  focusRegion,
  id,
  ariaLabel,
  className,
  style,
  "data-testid": testId,
}: RightPanelProps<T>) {
  const { t } = useTranslation();
  const generatedId = useId();
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;
  const panelRef = useRef<HTMLElement | null>(null);
  const actionsRef = useRef<HTMLSpanElement | null>(null);
  const expandedRef = useRef<HTMLDivElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const panelWasFocusedRef = useRef(false);
  const pendingExpandFocusRef = useRef(false);

  // LANDMINE: keep expanded content mounted across the first collapse commit so
  // `useLayoutEffect` can blur focused inner controls while connected and with
  // React's synthetic event dispatch enabled (React disables DOM events during
  // mutation cleanup, swallowing `onBlur`). Unmounts synchronously before paint.
  const [mountedExpanded, setMountedExpanded] = useState(!collapsed);
  if (!collapsed && !mountedExpanded) {
    setMountedExpanded(true);
  }
  const renderExpanded = !collapsed || mountedExpanded;

  const TitleTag = titleAs;
  const resolvedPanelId = trimmedOrUndefined(id) ?? `${generatedId}-panel`;
  const titleId = `${resolvedPanelId}-title`;
  const stringTitle =
    typeof title === "string" ? trimmedOrUndefined(title) : undefined;
  const resolvedTitleTooltip =
    titleTooltip === ""
      ? undefined
      : (trimmedOrUndefined(titleTooltip) ?? stringTitle);

  const resolvedAriaLabel = trimmedOrUndefined(ariaLabel) ?? stringTitle;
  const landmarkLabelProps = resolvedAriaLabel
    ? { "aria-label": resolvedAriaLabel }
    : collapsed
      ? { "aria-label": t("shell.right_panel.label") }
      : { "aria-labelledby": titleId };

  const hasActions = hasRenderableNode(actions);
  const canCollapse = onCollapsedChange !== undefined;
  const showHeaderControls = (renderExpanded && hasActions) || canCollapse;

  const hasTabs = Boolean(tabs && tabs.length > 0);
  const resolvedBodyRole: RightPanelBodyRole =
    bodyRole ?? (hasTabs ? "tabpanel" : "none");
  const resolvedTabsIdPrefix =
    trimmedOrUndefined(tabsIdPrefix) ?? `${resolvedPanelId}-tabs`;
  const resolvedTabPanelId =
    trimmedOrUndefined(tabPanelId) ?? `${resolvedPanelId}-tabpanel`;
  const resolvedTabsLabel =
    trimmedOrUndefined(tabsLabel) ??
    resolvedAriaLabel ??
    t("shell.right_panel.label");
  const hasTabsTrailing = hasRenderableNode(tabsTrailing);
  const activeTabItem =
    hasTabs && activeTab !== null
      ? tabs!.find((tab) => tab.value === activeTab)
      : undefined;
  const activeTabDomId = activeTabItem
    ? (trimmedOrUndefined(activeTabItem.id) ??
      pillTabId(resolvedTabsIdPrefix, activeTabItem.value))
    : undefined;

  const showFooter = renderExpanded && hasRenderableNode(footer);

  const toggleBaseLabel = collapsed
    ? (trimmedOrUndefined(expandLabel) ?? t("shell.right_panel.expand"))
    : (trimmedOrUndefined(collapseLabel) ?? t("shell.right_panel.collapse"));
  const resolvedToggleShortcut = trimmedOrUndefined(toggleShortcut);
  const toggleTitle = resolvedToggleShortcut
    ? t("shell.shortcut_hint", {
        action: toggleBaseLabel,
        key: resolvedToggleShortcut,
      })
    : toggleBaseLabel;
  const resolvedToggleKeyShortcuts = trimmedOrUndefined(toggleKeyShortcuts);

  const applyFocusRegion = focusRegion !== undefined && !collapsed;

  // Commit focused inner controls while still connected and hand focus to the
  // expand toggle after React removes `data-focus-region` and `tabIndex` from
  // `<aside>` (so `focusin` records `null` instead of a stale collapsed
  // region), then unmount expanded content synchronously before paint
  // (ADR 0041).
  useLayoutEffect(() => {
    if (!collapsed || !mountedExpanded) {
      panelWasFocusedRef.current = false;
      return;
    }
    try {
      const active = document.activeElement;
      const onPanel =
        panelWasFocusedRef.current || active === panelRef.current;
      panelWasFocusedRef.current = false;
      const insideActions =
        active instanceof Node && (actionsRef.current?.contains(active) ?? false);
      const insideExpanded =
        active instanceof Node && (expandedRef.current?.contains(active) ?? false);
      if (!onPanel && !insideActions && !insideExpanded) return;

      if (
        (insideActions || insideExpanded) &&
        (active instanceof HTMLElement || active instanceof SVGElement)
      ) {
        active.blur();
      }

      const afterBlur = document.activeElement;
      const stillInsideClosing =
        afterBlur instanceof Node &&
        ((actionsRef.current?.contains(afterBlur) ?? false) ||
          (expandedRef.current?.contains(afterBlur) ?? false));
      const focusAvailable =
        afterBlur === null ||
        afterBlur === document.body ||
        afterBlur === panelRef.current ||
        stillInsideClosing;
      if (!focusAvailable) return;

      const toggle = toggleRef.current;
      if (toggle?.isConnected) {
        toggle.focus({ preventScroll: true });
      } else if (
        (afterBlur instanceof HTMLElement || afterBlur instanceof SVGElement) &&
        (afterBlur === panelRef.current || stillInsideClosing)
      ) {
        afterBlur.blur();
      }
    } finally {
      setMountedExpanded(false);
    }
  }, [collapsed, mountedExpanded]);

  // Complete mouse-expand focus transfer after React attaches
  // `data-focus-region` and `tabIndex={-1}` to `<aside>` (ADR 0041).
  useLayoutEffect(() => {
    if (!applyFocusRegion) {
      pendingExpandFocusRef.current = false;
      return;
    }
    if (!pendingExpandFocusRef.current) return;
    pendingExpandFocusRef.current = false;
    const panel = panelRef.current;
    if (!panel?.isConnected) return;
    const active = document.activeElement;
    const childClaimedFocus =
      active instanceof Node &&
      panel.contains(active) &&
      active !== panel &&
      active !== toggleRef.current;
    if (!childClaimedFocus) {
      panel.focus({ preventScroll: true });
    }
  }, [applyFocusRegion]);

  const handleToggleClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (!onCollapsedChange) return;
    const nextCollapsed = !collapsed;
    if ((event.nativeEvent as UIEvent).detail === 0) {
      pendingExpandFocusRef.current = false;
      onCollapsedChange(nextCollapsed);
      return;
    }
    if (nextCollapsed) {
      pendingExpandFocusRef.current = false;
      onCollapsedChange(true);
      // Collapsing removes the panel's focus region, so blur directly rather
      // than handing focus to an `<aside>` losing `data-focus-region`.
      event.currentTarget.blur();
      const active = document.activeElement;
      if (
        (active instanceof HTMLElement || active instanceof SVGElement) &&
        panelRef.current?.contains(active)
      ) {
        active.blur();
      }
      return;
    }
    if (focusRegion !== undefined) {
      pendingExpandFocusRef.current = true;
      onCollapsedChange(false);
      // Clear if the parent ignored the expand so a later unrelated expand
      // does not steal focus; synchronous React commits consume the flag first.
      queueMicrotask(() => {
        pendingExpandFocusRef.current = false;
      });
      event.currentTarget.blur();
    } else {
      pendingExpandFocusRef.current = false;
      onCollapsedChange(false);
      blurAfterMouseActivation(event);
    }
  };

  return (
    <aside
      ref={panelRef}
      id={resolvedPanelId}
      className={cn(
        "right-panel",
        collapsed && "right-panel--collapsed",
        className,
      )}
      {...landmarkLabelProps}
      {...(applyFocusRegion
        ? { tabIndex: -1, [FOCUS_REGION_ATTR]: focusRegion }
        : {})}
      {...(collapsed ? { "data-collapsed": "" } : {})}
      {...(style !== undefined ? { style } : {})}
      {...(testId !== undefined ? { "data-testid": testId } : {})}
    >
      {!collapsed ? (
        <RightPanelRootFocusProbe
          collapsedRef={collapsedRef}
          panelRef={panelRef}
          panelWasFocusedRef={panelWasFocusedRef}
        />
      ) : null}

      <div className="right-panel-header" data-testid="right-panel-header">
        {renderExpanded ? (
          <TitleTag
            id={titleId}
            className="right-panel-title"
            {...(resolvedTitleTooltip ? { title: resolvedTitleTooltip } : {})}
          >
            {title}
          </TitleTag>
        ) : null}
        {showHeaderControls ? (
          <div className="right-panel-actions">
            {renderExpanded && hasActions ? (
              <span ref={actionsRef} className="right-panel-actions-slot">
                {actions}
              </span>
            ) : null}
            {canCollapse ? (
              <button
                ref={toggleRef}
                type="button"
                className="right-panel-icon-button"
                data-testid="right-panel-toggle"
                aria-label={toggleBaseLabel}
                aria-expanded={!collapsed}
                aria-controls={resolvedPanelId}
                {...(resolvedToggleKeyShortcuts
                  ? { "aria-keyshortcuts": resolvedToggleKeyShortcuts }
                  : {})}
                title={toggleTitle}
                onClick={handleToggleClick}
              >
                <AppIcon icon={PanelRightIcon} size="heading" aria-hidden />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {renderExpanded ? (
        <div ref={expandedRef} className="right-panel-content">
          {hasTabs ? (
            <div className="right-panel-tabs" data-testid="right-panel-tabs">
              <PillTabs
                value={activeTab}
                onValueChange={onTabChange ?? noop}
                tabs={tabs!}
                size={tabsSize}
                disabled={tabsDisabled}
                loop={tabsLoop}
                activationMode={tabsActivationMode}
                idPrefix={resolvedTabsIdPrefix}
                {...(resolvedBodyRole === "tabpanel"
                  ? { panelId: resolvedTabPanelId }
                  : {})}
                ariaLabel={resolvedTabsLabel}
              />
              {hasTabsTrailing ? (
                <div className="right-panel-tabs-trailing">{tabsTrailing}</div>
              ) : null}
            </div>
          ) : null}

          <div
            className={cn(
              "right-panel-body",
              bodyScrolls && "right-panel-body--scroll",
              bodyClassName,
            )}
            {...(hasTabs && resolvedBodyRole === "tabpanel"
              ? {
                  id: resolvedTabPanelId,
                  role: "tabpanel",
                  // LANDMINE: omit `tabIndex` when the panel itself is a focus
                  // region — `[tabindex]` inside `[data-focus-region]` makes
                  // `pressMovesFocus` treat every body press as focus-moving,
                  // stopping `useFocusRegions` from committing active inputs
                  // on canceled pointer gestures (ADR 0041).
                  ...(focusRegion === undefined ? { tabIndex: 0 } : {}),
                  ...(activeTabDomId ? { "aria-labelledby": activeTabDomId } : {}),
                }
              : {})}
            {...(bodyTestId !== undefined ? { "data-testid": bodyTestId } : {})}
          >
            {children}
          </div>

          {showFooter ? (
            <div
              className={cn("right-panel-footer", footerClassName)}
              data-testid="right-panel-footer"
            >
              {footer}
            </div>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}
