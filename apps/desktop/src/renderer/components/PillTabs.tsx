import {
  Children,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type AriaAttributes,
  type CSSProperties,
  type FocusEvent,
  type HTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from "react";
import { cn } from "@/lib/utils";
import { blurAfterMouseActivation } from "./blurAfterMouseActivation";

export type PillTabsSize = "default" | "compact";
export type PillTabsOrientation = "horizontal" | "vertical";
export type PillTabsActivationMode = "automatic" | "manual";

type ReservedPillTabDataAttribute =
  | "data-value"
  | "data-testid"
  | "data-active"
  | "data-disabled";

export type PillTabDataAttributes = Readonly<
  Record<`data-${string}`, string | undefined> & {
    [K in ReservedPillTabDataAttribute]?: never;
  }
>;

export interface PillTabTrailingAction {
  /// Decorative icon rendered inside the trailing action button (e.g. a close glyph).
  icon: ReactNode;
  /// Accessible button name (`aria-label`).
  ariaLabel: string;
  /// Optional native tooltip; defaults to `ariaLabel` unless `""`.
  title?: string | undefined;
  /// Disables the trailing action independently of the tab.
  disabled?: boolean | undefined;
  /// Called when the trailing action button is activated.
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  /// Optional extra class on the action button.
  className?: string | undefined;
  /// Optional test hook (`data-testid`) on the action button.
  testId?: string | undefined;
}

export interface PillTabItem<T extends string = string> {
  /// Stable tab value passed to `value` and `onValueChange`.
  value: T;
  /// Visible tab label (text or phrasing content).
  label: ReactNode;
  /// Optional decorative leading icon (pass an `AppIcon` with `aria-hidden`).
  icon?: ReactNode | undefined;
  /// Optional trailing count or status badge rendered inside the pill.
  badge?: ReactNode | undefined;
  /// Optional trailing action button (e.g. close) rendered beside the tab inside
  /// one shared pill capsule so interactive buttons are never nested.
  trailingAction?: PillTabTrailingAction | undefined;
  /// Accessible name override when `label` is icon-only or symbolic.
  ariaLabel?: string | undefined;
  /// Native tooltip text.
  title?: string | undefined;
  /// Explicit DOM `id` for the tab element (used by a panel's `aria-labelledby`).
  /// When omitted, derived from `idPrefix` or a generated unique prefix.
  id?: string | undefined;
  /// Explicit `aria-controls` target id for this tab's panel (overrides `panelId`).
  controlsId?: string | undefined;
  /// Optional popup hint for tabs with a context menu (`aria-haspopup`).
  ariaHasPopup?: AriaAttributes["aria-haspopup"];
  /// Optional keyboard shortcut hint announced to assistive tech (`aria-keyshortcuts`).
  keyShortcuts?: string | undefined;
  /// Disables this tab; disabled tabs ignore clicks and are skipped by arrow navigation.
  disabled?: boolean | undefined;
  /// Optional context-menu handler on the tab button (e.g. composition tab menu).
  onContextMenu?: ((event: MouseEvent<HTMLButtonElement>) => void) | undefined;
  /// Optional keydown hook run on the tab button before tablist navigation;
  /// call `event.preventDefault()` to handle a tab-specific shortcut such as `Shift+F10`.
  onKeyDown?: ((event: KeyboardEvent<HTMLButtonElement>) => void) | undefined;
  /// Optional extra class placed on the outer pill element (the tab button, or
  /// the shared capsule when `trailingAction` is present).
  className?: string | undefined;
  /// Additional `data-*` attributes placed on the outer pill element. State and
  /// identity attributes owned by `PillTabs` are ignored here.
  dataAttributes?: PillTabDataAttributes | undefined;
  /// Optional test hook (`data-testid`) placed on the tab element.
  testId?: string | undefined;
}

export interface PillTabsProps<T extends string = string> {
  /// Optional ref forwarded to the `role="tablist"` root element.
  ref?: Ref<HTMLDivElement> | undefined;
  /// Active tab value, or `null` when no tab is currently selected.
  value: T | null;
  /// Called when the user selects a different enabled tab.
  onValueChange: (value: T) => void;
  /// Ordered tabs rendered inside the tablist.
  tabs: readonly PillTabItem<T>[];
  /// `"compact"` trims padding and font size for dense strips.
  size?: PillTabsSize | undefined;
  /// Layout and arrow-key axis. Defaults to `"horizontal"` (ArrowLeft/ArrowRight).
  orientation?: PillTabsOrientation | undefined;
  /// `"automatic"` (default) activates a tab when arrow/Home/End moves focus to it;
  /// `"manual"` moves focus only and activates on Enter or Space.
  activationMode?: PillTabsActivationMode | undefined;
  /// Wraps Arrow navigation between the last and first enabled tab. Defaults to `true`.
  loop?: boolean | undefined;
  /// Prefix for deterministic tab ids (`pillTabId(idPrefix, tab.value)`), so an
  /// external `role="tabpanel"` can wire `aria-labelledby` without duplicating formats.
  idPrefix?: string | undefined;
  /// Shared `aria-controls` panel id applied to tabs that do not define `controlsId`.
  panelId?: string | undefined;
  /// Disables the entire tablist.
  disabled?: boolean | undefined;
  id?: string | undefined;
  /// Accessible name for the tablist (shorthand for `aria-label`).
  ariaLabel?: string | undefined;
  "aria-label"?: string | undefined;
  "aria-labelledby"?: string | undefined;
  "aria-describedby"?: string | undefined;
  hidden?: boolean | undefined;
  style?: CSSProperties | undefined;
  className?: string | undefined;
  "data-testid"?: string | undefined;
}

export interface PillTabPanelProps extends HTMLAttributes<HTMLDivElement> {
  /// DOM `id` referenced by the controlling tab's `aria-controls`.
  id: string;
  /// Controlling tab's DOM `id` (sets `aria-labelledby`).
  labelledBy?: string | undefined;
  /// Whether this panel is currently active.
  active: boolean;
  /// Keep inactive panel mounted in the DOM (hidden via `hidden`) to preserve
  /// internal state or scroll position. Defaults to `false`.
  keepMounted?: boolean | undefined;
  "data-testid"?: string | undefined;
  children?: ReactNode;
}

const RESERVED_TAB_DATA_ATTRIBUTES: ReadonlySet<string> = new Set([
  "data-value",
  "data-testid",
  "data-active",
  "data-disabled",
]);

function sanitizeTabDataAttributes(
  attrs: PillTabDataAttributes | undefined,
): Record<string, string> | undefined {
  if (!attrs) return undefined;
  let out: Record<string, string> | undefined;
  for (const [key, value] of Object.entries(attrs)) {
    if (
      typeof value !== "string" ||
      !key.startsWith("data-") ||
      RESERVED_TAB_DATA_ATTRIBUTES.has(key)
    ) {
      continue;
    }
    out ??= {};
    out[key] = value;
  }
  return out;
}

function trimmedOrUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function hasRenderableNode(node: ReactNode): boolean {
  return Children.toArray(node).some((child) => child !== "");
}

function isRtlElement(element: HTMLElement): boolean {
  const computed = getComputedStyle(element).direction;
  if (computed === "rtl") return true;
  if (computed === "ltr") return false;
  return element.closest<HTMLElement>("[dir]")?.dir.toLowerCase() === "rtl";
}

function renderTabLabel(label: ReactNode): ReactNode {
  if (typeof label === "string" || typeof label === "number") {
    return <span className="app-pill-tab-label">{label}</span>;
  }
  return label;
}

/// Deterministic tab DOM id when `PillTabs` is given an `idPrefix`, matching the
/// `aria-labelledby` value an external `role="tabpanel"` can reference.
export function pillTabId(idPrefix: string, value: string): string {
  return `${idPrefix}-tab-${value}`;
}

/// Shared pill-shaped tablist implementing WAI-ARIA Tabs keyboard interaction:
/// roving tabindex on the active (or focused) enabled tab, orientation-aware
/// Arrow keys plus Home/End skipping disabled tabs, automatic or manual
/// activation, and focus release back to the focus region on mouse click
/// (ADR 0041) so editor shortcuts stay live.
export function PillTabs<T extends string = string>({
  ref,
  value,
  onValueChange,
  tabs,
  size = "default",
  orientation = "horizontal",
  activationMode = "automatic",
  loop = true,
  idPrefix,
  panelId,
  disabled = false,
  id,
  ariaLabel,
  "aria-label": nativeAriaLabel,
  "aria-labelledby": nativeAriaLabelledBy,
  "aria-describedby": nativeAriaDescribedBy,
  hidden,
  style,
  className,
  "data-testid": testId,
}: PillTabsProps<T>) {
  const generatedPrefix = useId();
  const listRef = useRef<HTMLDivElement | null>(null);
  const setListRef = useCallback(
    (node: HTMLDivElement | null) => {
      listRef.current = node;
      if (typeof ref === "function") {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
    },
    [ref],
  );
  const tabRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const [focusedValue, setFocusedValue] = useState<T | null>(null);

  const resolvedAriaLabel =
    trimmedOrUndefined(ariaLabel) ?? trimmedOrUndefined(nativeAriaLabel);
  const resolvedAriaLabelledBy = trimmedOrUndefined(nativeAriaLabelledBy);
  const resolvedAriaDescribedBy = trimmedOrUndefined(nativeAriaDescribedBy);
  const resolvedIdPrefix = trimmedOrUndefined(idPrefix);
  const resolvedPanelId = trimmedOrUndefined(panelId);

  const entryValue = disabled
    ? null
    : (tabs.find((tab) => tab.value === value && !tab.disabled)?.value ??
      tabs.find((tab) => !tab.disabled)?.value ??
      null);

  const focusedIsValid =
    focusedValue !== null &&
    !disabled &&
    !hidden &&
    tabs.some((tab) => tab.value === focusedValue && !tab.disabled);

  const effectiveTabStop = focusedIsValid ? focusedValue : entryValue;

  // Hiding, disabling, or removing the focused tab can drop DOM focus without
  // firing `onBlur`, so resync roving state back to the active tab.
  useEffect(() => {
    if (focusedValue === null) return;
    if (!focusedIsValid || !listRef.current?.contains(document.activeElement)) {
      setFocusedValue(null);
    }
  }, [focusedIsValid, focusedValue, hidden, tabs, value]);

  const handleListBlur = (event: FocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget;
    if (!(nextTarget instanceof Node && event.currentTarget.contains(nextTarget))) {
      setFocusedValue(null);
    }
  };

  const handleListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || disabled) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    // Ignore key events bubbling through React from portals (e.g. a tab context menu).
    if (!(event.target instanceof Node && event.currentTarget.contains(event.target))) {
      return;
    }
    // Ignore key events from non-tab controls inside the tablist (e.g. a sibling
    // trailing close button) so they keep standard button semantics, while still
    // handling events dispatched on the tablist itself.
    if (event.target !== event.currentTarget) {
      const tabTarget =
        event.target instanceof Element
          ? event.target.closest('[role="tab"]')
          : null;
      if (!tabTarget || !event.currentTarget.contains(tabTarget)) {
        return;
      }
    } else if (
      document.activeElement instanceof Element &&
      event.currentTarget.contains(document.activeElement)
    ) {
      const activeTab = document.activeElement.closest('[role="tab"]');
      if (!activeTab || !event.currentTarget.contains(activeTab)) {
        return;
      }
    }

    const isHorizontal = orientation === "horizontal";
    const isRtl = isHorizontal && isRtlElement(event.currentTarget);
    const forwardKey = isHorizontal
      ? isRtl
        ? "ArrowLeft"
        : "ArrowRight"
      : "ArrowDown";
    const backwardKey = isHorizontal
      ? isRtl
        ? "ArrowRight"
        : "ArrowLeft"
      : "ArrowUp";

    const isForward = event.key === forwardKey;
    const isBackward = event.key === backwardKey;
    const isHome = event.key === "Home";
    const isEnd = event.key === "End";
    if (!isForward && !isBackward && !isHome && !isEnd) return;

    // Always consume navigation keys on the active axis — even at bounds or
    // with one enabled tab — so timeline frame-seek / Home / End shortcuts
    // never fire while navigating tabs.
    event.preventDefault();
    event.stopPropagation();

    const enabled = tabs.filter((tab) => !tab.disabled);
    if (enabled.length === 0) return;

    const activeEl = document.activeElement;
    let currentPos = enabled.findIndex(
      (tab) => tabRefs.current.get(tab.value) === activeEl,
    );
    if (currentPos === -1 && focusedValue !== null) {
      currentPos = enabled.findIndex((tab) => tab.value === focusedValue);
    }
    if (currentPos === -1 && value !== null) {
      currentPos = enabled.findIndex((tab) => tab.value === value);
    }

    let nextPos: number;
    if (isHome) {
      nextPos = 0;
    } else if (isEnd) {
      nextPos = enabled.length - 1;
    } else if (isForward) {
      if (currentPos === -1) {
        nextPos = 0;
      } else if (loop) {
        nextPos = (currentPos + 1) % enabled.length;
      } else {
        nextPos = Math.min(currentPos + 1, enabled.length - 1);
      }
    } else {
      if (currentPos === -1) {
        nextPos = enabled.length - 1;
      } else if (loop) {
        nextPos = (currentPos - 1 + enabled.length) % enabled.length;
      } else {
        nextPos = Math.max(currentPos - 1, 0);
      }
    }

    const target = enabled[nextPos];
    if (!target) return;

    setFocusedValue(target.value);
    tabRefs.current.get(target.value)?.focus();

    if (activationMode === "automatic" && target.value !== value) {
      onValueChange(target.value);
    }
  };

  return (
    <div
      ref={setListRef}
      role="tablist"
      aria-orientation={orientation}
      data-size={size}
      data-orientation={orientation}
      className={cn(
        "app-pill-tabs",
        size === "compact" && "app-pill-tabs--compact",
        orientation === "vertical" && "app-pill-tabs--vertical",
        className,
      )}
      onBlur={handleListBlur}
      onKeyDown={handleListKeyDown}
      {...(id !== undefined ? { id } : {})}
      {...(testId !== undefined ? { "data-testid": testId } : {})}
      {...(disabled ? { "aria-disabled": true, "data-disabled": "" } : {})}
      {...(resolvedAriaLabel ? { "aria-label": resolvedAriaLabel } : {})}
      {...(resolvedAriaLabelledBy
        ? { "aria-labelledby": resolvedAriaLabelledBy }
        : {})}
      {...(resolvedAriaDescribedBy
        ? { "aria-describedby": resolvedAriaDescribedBy }
        : {})}
      {...(hidden !== undefined ? { hidden } : {})}
      {...(style !== undefined ? { style } : {})}
    >
      {tabs.map((tab, index) => {
        const isSelected = tab.value === value;
        const isTabDisabled = disabled || Boolean(tab.disabled);
        const tabId =
          trimmedOrUndefined(tab.id) ??
          (resolvedIdPrefix
            ? pillTabId(resolvedIdPrefix, tab.value)
            : `${generatedPrefix}-tab-${index}`);
        const controlsId =
          trimmedOrUndefined(tab.controlsId) ?? resolvedPanelId;
        const tabAriaLabel = trimmedOrUndefined(tab.ariaLabel);
        const tabTitle = trimmedOrUndefined(tab.title);
        const tabKeyShortcuts = trimmedOrUndefined(tab.keyShortcuts);
        const hasIcon = hasRenderableNode(tab.icon);
        const hasBadge = hasRenderableNode(tab.badge);
        const safeDataAttributes = sanitizeTabDataAttributes(tab.dataAttributes);
        const trailingAction = tab.trailingAction;

        const tabButton = (
          <button
            key={trailingAction ? "tab" : tab.value}
            ref={(el) => {
              if (el) {
                tabRefs.current.set(tab.value, el);
              } else {
                tabRefs.current.delete(tab.value);
              }
            }}
            id={tabId}
            type="button"
            role="tab"
            className={cn("app-pill-tab", !trailingAction && tab.className)}
            aria-selected={isSelected}
            disabled={isTabDisabled}
            tabIndex={isTabDisabled ? -1 : tab.value === effectiveTabStop ? 0 : -1}
            data-value={tab.value}
            onFocus={() => {
              if (!isTabDisabled) {
                setFocusedValue(tab.value);
              }
            }}
            onClick={(event) => {
              if (isTabDisabled) return;
              // Release mouse focus BEFORE notifying the owner: moving focus to
              // the enclosing focus region fires `focusin` synchronously, and
              // `useFocusRegions` reads `data-focus-region-instance` off the DOM
              // (still the outgoing tab until React commits), which would revert
              // a composition switch if focus moved afterwards.
              blurAfterMouseActivation(event);
              if (tab.value !== value) {
                onValueChange(tab.value);
              }
            }}
            {...(!trailingAction && safeDataAttributes
              ? (safeDataAttributes as unknown as HTMLAttributes<HTMLButtonElement>)
              : {})}
            {...(tab.testId !== undefined ? { "data-testid": tab.testId } : {})}
            {...(controlsId ? { "aria-controls": controlsId } : {})}
            {...(tabAriaLabel ? { "aria-label": tabAriaLabel } : {})}
            {...(tab.ariaHasPopup !== undefined
              ? { "aria-haspopup": tab.ariaHasPopup }
              : {})}
            {...(tabKeyShortcuts
              ? { "aria-keyshortcuts": tabKeyShortcuts }
              : {})}
            {...(tabTitle ? { title: tabTitle } : {})}
            {...(isSelected ? { "data-active": "" } : {})}
            {...(isTabDisabled ? { "data-disabled": "" } : {})}
            {...(!isTabDisabled && tab.onContextMenu
              ? { onContextMenu: tab.onContextMenu }
              : {})}
            {...(!isTabDisabled && tab.onKeyDown
              ? { onKeyDown: tab.onKeyDown }
              : {})}
          >
            {hasIcon ? (
              <span className="app-pill-tab-icon" aria-hidden="true">
                {tab.icon}
              </span>
            ) : null}
            {renderTabLabel(tab.label)}
            {hasBadge ? (
              <span className="app-pill-tab-badge">{tab.badge}</span>
            ) : null}
          </button>
        );

        if (!trailingAction) {
          return tabButton;
        }

        const actionLabel = trimmedOrUndefined(trailingAction.ariaLabel);
        const actionTitle =
          trailingAction.title === ""
            ? undefined
            : (trimmedOrUndefined(trailingAction.title) ?? actionLabel);
        const isActionDisabled =
          isTabDisabled || Boolean(trailingAction.disabled);

        return (
          <span
            key={tab.value}
            role="presentation"
            className={cn("app-pill-tab-item", tab.className)}
            data-value={tab.value}
            {...(isSelected ? { "data-active": "" } : {})}
            {...(isTabDisabled ? { "data-disabled": "" } : {})}
            {...(safeDataAttributes
              ? (safeDataAttributes as unknown as HTMLAttributes<HTMLSpanElement>)
              : {})}
          >
            {tabButton}
            <button
              type="button"
              className={cn("app-pill-tab-action", trailingAction.className)}
              disabled={isActionDisabled}
              tabIndex={isActionDisabled ? -1 : tab.value === effectiveTabStop ? 0 : -1}
              {...(actionLabel ? { "aria-label": actionLabel } : {})}
              {...(actionTitle ? { title: actionTitle } : {})}
              {...(trailingAction.testId !== undefined
                ? { "data-testid": trailingAction.testId }
                : {})}
              onClick={(event) => {
                if (isActionDisabled) return;
                trailingAction.onClick(event);
              }}
            >
              {trailingAction.icon}
            </button>
          </span>
        );
      })}
    </div>
  );
}

/// Companion WAI-ARIA `tabpanel` for `PillTabs`: holds its own Tab stop while
/// active (`tabIndex={0}`) so panels without leading focusable controls remain
/// reachable from the tablist, and hides cleanly when inactive.
export function PillTabPanel({
  id,
  labelledBy,
  "aria-labelledby": nativeAriaLabelledBy,
  active,
  keepMounted = false,
  tabIndex,
  className,
  "data-testid": testId,
  children,
  ...rest
}: PillTabPanelProps) {
  if (!active && !keepMounted) {
    return null;
  }

  const resolvedLabelledBy =
    trimmedOrUndefined(labelledBy) ?? trimmedOrUndefined(nativeAriaLabelledBy);

  return (
    <div
      {...rest}
      id={id}
      role="tabpanel"
      className={cn("app-pill-panel", className)}
      tabIndex={tabIndex ?? (active ? 0 : -1)}
      hidden={!active}
      {...(testId !== undefined ? { "data-testid": testId } : {})}
      {...(active ? { "data-active": "" } : {})}
      {...(resolvedLabelledBy ? { "aria-labelledby": resolvedLabelledBy } : {})}
    >
      {children}
    </div>
  );
}
