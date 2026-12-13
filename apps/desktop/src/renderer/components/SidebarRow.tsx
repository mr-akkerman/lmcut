import {
  Children,
  useId,
  type HTMLAttributes,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefCallback,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";
import { blurAfterMouseActivation } from "./blurAfterMouseActivation";

export type SidebarRowIconTone =
  | "default"
  | "accent"
  | "agent"
  | "muted"
  | "warning"
  | "error";
export type SidebarRowSubtitleTone =
  | "muted"
  | "agent"
  | "accent"
  | "success"
  | "warning"
  | "error";
export type SidebarRowDotTone =
  | "agent"
  | "accent"
  | "success"
  | "warning"
  | "error"
  | "muted";

export type SidebarRowRef<T extends HTMLElement> = Ref<T>;

type ReservedSidebarRowDataAttribute =
  | "data-testid"
  | "data-active"
  | "data-muted"
  | "data-collapsed"
  | "data-disabled";

export type SidebarRowDataAttributes = Readonly<
  Record<`data-${string}`, string | undefined> & {
    [K in ReservedSidebarRowDataAttribute]?: never;
  }
>;

interface SidebarRowCommonProps {
  /// Primary single-line caption (truncated with ellipsis when narrow).
  label: ReactNode;
  /// Optional leading icon (pass an `AppIcon` with `aria-hidden`).
  icon?: ReactNode | undefined;
  /// Color role for the leading icon (`"accent"` tints with `--ring` for active
  /// mode rows; `"default"` inherits the row's text color).
  iconTone?: SidebarRowIconTone | undefined;
  /// Optional second line below `label` (relative time, agent status, job detail).
  subtitle?: ReactNode | undefined;
  /// Color role for `subtitle`. Defaults to `"muted"`.
  subtitleTone?: SidebarRowSubtitleTone | undefined;
  /// Optional right-aligned shortcut hint (e.g. `"⌘1"`, `"⌘N"`). Purely visual
  /// (`aria-hidden`); pair with `keyShortcuts` to announce to assistive tech.
  shortcut?: string | undefined;
  /// Keyboard shortcut string forwarded to `aria-keyshortcuts`.
  keyShortcuts?: string | undefined;
  /// Optional right-aligned status dot (`true` uses the `"agent"` violet role,
  /// or pass an explicit tone). Stays visible as a corner indicator when `collapsed`.
  dot?: boolean | SidebarRowDotTone | undefined;
  /// Pulses the status dot (suppressed under `prefers-reduced-motion`).
  dotPulse?: boolean | undefined;
  /// Screen-reader description for `dot`, wired via `aria-describedby` on
  /// interactive/roled rows so it never alters the row's accessible name.
  /// Ignored when `dot` is falsy.
  dotLabel?: string | undefined;
  /// Optional non-interactive trailing content on the right (e.g. a small badge).
  trailing?: ReactNode | undefined;
  /// Visual active highlight (`data-active` fill and bold label). Callers own
  /// the semantic ARIA state (`aria-current`, `aria-selected`, or `aria-pressed`).
  active?: boolean | undefined;
  /// Renders label and default icon in `--muted-foreground` (e.g. "Show all",
  /// version footer). Brightens to `--foreground` on hover when interactive.
  muted?: boolean | undefined;
  /// Indents an icon-less row so its label aligns with sibling rows that carry
  /// a leading icon. Ignored when `icon` is present or `collapsed` is set.
  indent?: boolean | undefined;
  /// Icon-rail mode: centers the icon, keeps text visually hidden for assistive
  /// tech, hides shortcut/trailing, pins any status dot to the corner, and falls
  /// back to a tooltip derived from `label` (or `ariaLabel`) plus `shortcut`.
  collapsed?: boolean | undefined;
  /// Disables interaction and dims the row.
  disabled?: boolean | undefined;
  /// Releases keyboard focus back to the enclosing focus region after mouse
  /// clicks (ADR 0041) when focus stays on this row. Defaults to `true`.
  releaseFocusOnMouseClick?: boolean | undefined;
  /// Native tooltip text. When `collapsed` and omitted, derived from `label`
  /// (or `ariaLabel`) plus `shortcut`. Pass `""` to suppress the fallback tooltip.
  title?: string | undefined;
  /// Accessible name shorthand for `aria-label`.
  ariaLabel?: string | undefined;
  /// Additional `data-*` attributes placed on the root element. Reserved state
  /// attributes (`data-testid`, `data-active`, `data-muted`, `data-collapsed`,
  /// `data-disabled`) are owned by their dedicated props and ignored here.
  dataAttributes?: SidebarRowDataAttributes | undefined;
  "data-testid"?: string | undefined;
}

export interface SidebarRowButtonProps
  extends SidebarRowCommonProps,
    Omit<HTMLAttributes<HTMLButtonElement>, "children" | "title"> {
  /// Renders a native `<button>` (default).
  as?: "button" | undefined;
  /// Button `type`. Defaults to `"button"`.
  type?: "button" | "submit" | "reset" | undefined;
  /// Ref forwarded to the underlying `<button>`.
  ref?: SidebarRowRef<HTMLButtonElement> | undefined;
}

export interface SidebarRowDivProps
  extends SidebarRowCommonProps,
    Omit<HTMLAttributes<HTMLDivElement>, "children" | "title"> {
  /// Renders a non-interactive `<div>` for static status rows.
  as: "div";
  type?: never;
  /// Ref forwarded to the underlying `<div>`.
  ref?: SidebarRowRef<HTMLDivElement> | undefined;
}

export type SidebarRowProps = SidebarRowButtonProps | SidebarRowDivProps;

type SidebarRowImplProps =
  | (Omit<SidebarRowButtonProps, "ref"> & {
      ref?:
        | RefCallback<HTMLButtonElement>
        | { current: unknown }
        | null
        | undefined;
    })
  | (Omit<SidebarRowDivProps, "ref"> & {
      ref?:
        | RefCallback<HTMLDivElement>
        | { current: unknown }
        | null
        | undefined;
    });

function trimmedOrUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function hasRenderableNode(node: ReactNode): boolean {
  return Children.toArray(node).some((child) =>
    typeof child === "string" ? child.trim() !== "" : true,
  );
}

// WAI-ARIA 1.2 roles that permit `aria-disabled` (non-global widget/composite
// roles). Explicit live/structural roles such as `status` or `listitem` receive
// only `data-disabled`; unroled `<div>` rows keep `aria-disabled="true"` so
// disabled state remains inspectable alongside `data-disabled`.
const ARIA_DISABLED_ROLES = new Set([
  "application",
  "button",
  "checkbox",
  "columnheader",
  "combobox",
  "grid",
  "gridcell",
  "group",
  "link",
  "listbox",
  "menu",
  "menubar",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "radio",
  "radiogroup",
  "row",
  "rowheader",
  "scrollbar",
  "searchbox",
  "separator",
  "slider",
  "spinbutton",
  "switch",
  "tab",
  "tablist",
  "textbox",
  "toolbar",
  "tree",
  "treegrid",
  "treeitem",
]);

const RESERVED_DATA_ATTRIBUTES: ReadonlySet<string> = new Set([
  "data-testid",
  "data-active",
  "data-muted",
  "data-collapsed",
  "data-disabled",
]);

function sanitizeDataAttributes(
  attrs: SidebarRowDataAttributes | undefined,
): Record<string, string> | undefined {
  if (!attrs) return undefined;
  let out: Record<string, string> | undefined;
  for (const [key, value] of Object.entries(attrs)) {
    if (
      typeof value !== "string" ||
      !key.startsWith("data-") ||
      RESERVED_DATA_ATTRIBUTES.has(key)
    ) {
      continue;
    }
    out ??= {};
    out[key] = value;
  }
  return out;
}

function resolveDotTone(
  dot: boolean | SidebarRowDotTone | undefined,
): SidebarRowDotTone | null {
  if (!dot) return null;
  return dot === true ? "agent" : dot;
}

/// Shared navigation and action row for the floating sidebar, Startup recents
/// and Settings categories: optional icon, primary label, optional second line,
/// and a right-aligned shortcut hint or status dot, with collapsed icon-rail
/// support and ADR 0041 focus release on mouse activation.
// Exact-element overloads stay first so untyped callback refs infer the element
// type; generic overloads enforce `[T] extends [E]` so supertype ref objects
// (e.g. `RefObject<HTMLElement | null>`) pass without admitting sibling element
// refs (TypeScript checks `RefObject.current` covariantly).
export function SidebarRow(props: SidebarRowButtonProps): ReactElement;
export function SidebarRow<E = never>(
  props: Omit<SidebarRowButtonProps, "ref"> & {
    ref: RefCallback<HTMLButtonElement> | RefObject<E | null> | null | undefined;
  } & ([HTMLButtonElement] extends [E] ? unknown : { readonly ref: never }),
): ReactElement;
export function SidebarRow(props: SidebarRowDivProps): ReactElement;
export function SidebarRow<E = never>(
  props: Omit<SidebarRowDivProps, "ref"> & {
    ref: RefCallback<HTMLDivElement> | RefObject<E | null> | null | undefined;
  } & ([HTMLDivElement] extends [E] ? unknown : { readonly ref: never }),
): ReactElement;
export function SidebarRow(props: SidebarRowProps): ReactElement;
export function SidebarRow(props: SidebarRowImplProps): ReactElement {
  const {
    label,
    icon,
    iconTone = "default",
    subtitle,
    subtitleTone = "muted",
    shortcut,
    keyShortcuts,
    dot,
    dotPulse = false,
    dotLabel,
    trailing,
    active = false,
    muted = false,
    indent = false,
    collapsed = false,
    disabled = false,
    releaseFocusOnMouseClick = true,
    title,
    ariaLabel,
    "aria-label": nativeAriaLabel,
    "aria-labelledby": nativeAriaLabelledBy,
    "aria-describedby": nativeAriaDescribedBy,
    "aria-keyshortcuts": nativeAriaKeyShortcuts,
    role,
    className,
    dataAttributes,
    "data-testid": testId,
  } = props;

  const labelId = useId();
  const subtitleId = useId();
  const trailingId = useId();
  const dotDescId = useId();

  const safeDataAttributes = sanitizeDataAttributes(dataAttributes);

  const hasIcon = hasRenderableNode(icon);
  const hasSubtitle = hasRenderableNode(subtitle);
  const hasTrailing = hasRenderableNode(trailing);
  const resolvedShortcut = trimmedOrUndefined(shortcut);
  const resolvedKeyShortcuts =
    trimmedOrUndefined(keyShortcuts) ?? trimmedOrUndefined(nativeAriaKeyShortcuts);
  const dotTone = resolveDotTone(dot);
  const resolvedDotLabel =
    dotTone !== null ? trimmedOrUndefined(dotLabel) : undefined;
  const resolvedAriaLabel =
    trimmedOrUndefined(ariaLabel) ?? trimmedOrUndefined(nativeAriaLabel);
  const resolvedAriaLabelledBy = trimmedOrUndefined(nativeAriaLabelledBy);
  const resolvedAriaDescribedBy = trimmedOrUndefined(nativeAriaDescribedBy);
  const resolvedRole = trimmedOrUndefined(role);

  const plainLabel =
    typeof label === "string" || typeof label === "number"
      ? String(label).trim() || undefined
      : undefined;
  const collapsedTooltipBase = resolvedAriaLabel ?? plainLabel;
  const resolvedTitle =
    title !== undefined
      ? trimmedOrUndefined(title)
      : collapsed && collapsedTooltipBase
        ? resolvedShortcut
          ? `${collapsedTooltipBase} (${resolvedShortcut})`
          : collapsedTooltipBase
        : undefined;

  const isButton = props.as !== "div";
  const supportsAriaNaming = isButton || Boolean(resolvedRole);
  const primaryRole = resolvedRole?.split(/\s+/)[0]?.toLowerCase();
  const supportsAriaDisabled =
    !primaryRole || ARIA_DISABLED_ROLES.has(primaryRole);

  // Name two-line interactive/roled rows from the primary label and link the
  // second line through aria-describedby so dynamic subtitles (relative times,
  // progress, agent status) stay in the description without mutating the name.
  const autoLabelledBy =
    supportsAriaNaming &&
    hasSubtitle &&
    !resolvedAriaLabel &&
    !resolvedAriaLabelledBy
      ? labelId
      : undefined;
  const effectiveAriaLabelledBy = resolvedAriaLabelledBy ?? autoLabelledBy;

  // When autoLabelledBy narrows the accessible name to the primary label,
  // visible trailing content (badges, counts) drops out of the name; attach it
  // via aria-describedby so assistive tech still announces it.
  const describeTrailing = Boolean(autoLabelledBy && hasTrailing && !collapsed);

  const describedByParts: string[] = [];
  if (resolvedAriaDescribedBy) describedByParts.push(resolvedAriaDescribedBy);
  if (supportsAriaNaming && hasSubtitle) describedByParts.push(subtitleId);
  if (describeTrailing) describedByParts.push(trailingId);
  if (supportsAriaNaming && resolvedDotLabel) describedByParts.push(dotDescId);
  const effectiveAriaDescribedBy =
    describedByParts.length > 0 ? describedByParts.join(" ") : undefined;

  const rowClassName = cn(
    "app-sidebar-row",
    muted && "app-sidebar-row--muted",
    indent && !hasIcon && !collapsed && "app-sidebar-row--indent",
    collapsed && "app-sidebar-row--collapsed",
    className,
  );

  const content = (
    <>
      {hasIcon ? (
        <span
          className={cn(
            "app-sidebar-row-icon",
            iconTone !== "default" && `app-sidebar-row-icon--${iconTone}`,
          )}
          aria-hidden="true"
        >
          {icon}
        </span>
      ) : null}
      <span className="app-sidebar-row-copy">
        <span
          className="app-sidebar-row-label"
          {...(autoLabelledBy ? { id: labelId } : {})}
        >
          {label}
        </span>
        {hasSubtitle ? (
          <span
            className={cn(
              "app-sidebar-row-subtitle",
              subtitleTone !== "muted" &&
                `app-sidebar-row-subtitle--${subtitleTone}`,
            )}
            {...(supportsAriaNaming ? { id: subtitleId } : {})}
          >
            {subtitle}
          </span>
        ) : null}
      </span>
      {hasTrailing ? (
        <span
          className="app-sidebar-row-trailing"
          {...(describeTrailing ? { id: trailingId } : {})}
        >
          {trailing}
        </span>
      ) : null}
      {resolvedShortcut ? (
        <kbd className="app-sidebar-row-shortcut" aria-hidden="true">
          {resolvedShortcut}
        </kbd>
      ) : null}
      {dotTone !== null ? (
        <span
          className={cn(
            "app-sidebar-row-dot",
            dotTone !== "agent" && `app-sidebar-row-dot--${dotTone}`,
            dotPulse && "app-sidebar-row-dot--pulse",
          )}
          data-dot-tone={dotTone}
          aria-hidden="true"
        />
      ) : null}
      {resolvedDotLabel ? (
        supportsAriaNaming ? (
          <span id={dotDescId} className="app-sidebar-row-sr-desc" hidden>
            {resolvedDotLabel}
          </span>
        ) : (
          <span className="sr-only">{resolvedDotLabel}</span>
        )
      ) : null}
    </>
  );

  if (props.as !== "div") {
    const {
      label: _label,
      icon: _icon,
      iconTone: _iconTone,
      subtitle: _subtitle,
      subtitleTone: _subtitleTone,
      shortcut: _shortcut,
      keyShortcuts: _keyShortcuts,
      dot: _dot,
      dotPulse: _dotPulse,
      dotLabel: _dotLabel,
      trailing: _trailing,
      active: _active,
      muted: _muted,
      indent: _indent,
      collapsed: _collapsed,
      disabled: _disabled,
      releaseFocusOnMouseClick: _releaseFocusOnMouseClick,
      title: _title,
      ariaLabel: _ariaLabel,
      "aria-label": _nativeAriaLabel,
      "aria-labelledby": _nativeAriaLabelledBy,
      "aria-describedby": _nativeAriaDescribedBy,
      "aria-keyshortcuts": _nativeAriaKeyShortcuts,
      role: _role,
      className: _className,
      dataAttributes: _dataAttributes,
      "data-testid": _testId,
      as: _as,
      ref: _ref,
      type = "button",
      onClick,
      onContextMenu,
      ...rest
    } = props;

    const handleButtonClick = (event: MouseEvent<HTMLButtonElement>) => {
      if (disabled) return;
      onClick?.(event);
      // Only release focus when `onClick` did not already move focus elsewhere
      // (for example into a newly opened dialog or search input).
      if (
        releaseFocusOnMouseClick &&
        document.activeElement === event.currentTarget
      ) {
        blurAfterMouseActivation(event);
      }
    };

    return (
      <button
        {...rest}
        {...(safeDataAttributes
          ? (safeDataAttributes as unknown as HTMLAttributes<HTMLButtonElement>)
          : {})}
        {...(props.ref ? { ref: props.ref as Ref<HTMLButtonElement> } : {})}
        type={type}
        className={rowClassName}
        disabled={disabled}
        onClick={handleButtonClick}
        {...(!disabled && onContextMenu ? { onContextMenu } : {})}
        {...(resolvedRole ? { role: resolvedRole } : {})}
        {...(testId !== undefined ? { "data-testid": testId } : {})}
        {...(active ? { "data-active": "" } : {})}
        {...(muted ? { "data-muted": "" } : {})}
        {...(collapsed ? { "data-collapsed": "" } : {})}
        {...(disabled ? { "data-disabled": "" } : {})}
        {...(resolvedTitle ? { title: resolvedTitle } : {})}
        {...(resolvedAriaLabel ? { "aria-label": resolvedAriaLabel } : {})}
        {...(effectiveAriaLabelledBy
          ? { "aria-labelledby": effectiveAriaLabelledBy }
          : {})}
        {...(effectiveAriaDescribedBy
          ? { "aria-describedby": effectiveAriaDescribedBy }
          : {})}
        {...(resolvedKeyShortcuts
          ? { "aria-keyshortcuts": resolvedKeyShortcuts }
          : {})}
      >
        {content}
      </button>
    );
  }

  const {
    label: _label,
    icon: _icon,
    iconTone: _iconTone,
    subtitle: _subtitle,
    subtitleTone: _subtitleTone,
    shortcut: _shortcut,
    keyShortcuts: _keyShortcuts,
    dot: _dot,
    dotPulse: _dotPulse,
    dotLabel: _dotLabel,
    trailing: _trailing,
    active: _active,
    muted: _muted,
    indent: _indent,
    collapsed: _collapsed,
    disabled: _disabled,
    releaseFocusOnMouseClick: _releaseFocusOnMouseClick,
    title: _title,
    ariaLabel: _ariaLabel,
    "aria-label": _nativeAriaLabel,
    "aria-labelledby": _nativeAriaLabelledBy,
    "aria-describedby": _nativeAriaDescribedBy,
    "aria-keyshortcuts": _nativeAriaKeyShortcuts,
    role: _role,
    className: _className,
    dataAttributes: _dataAttributes,
    "data-testid": _testId,
    as: _as,
    type: _type,
    ref: _ref,
    onClick,
    onContextMenu,
    ...rest
  } = props;

  return (
    <div
      {...rest}
      {...(safeDataAttributes
        ? (safeDataAttributes as unknown as HTMLAttributes<HTMLDivElement>)
        : {})}
      {...(props.ref ? { ref: props.ref as Ref<HTMLDivElement> } : {})}
      className={rowClassName}
      {...(!disabled && onClick ? { onClick } : {})}
      {...(!disabled && onContextMenu ? { onContextMenu } : {})}
      {...(resolvedRole ? { role: resolvedRole } : {})}
      {...(testId !== undefined ? { "data-testid": testId } : {})}
      {...(active ? { "data-active": "" } : {})}
      {...(muted ? { "data-muted": "" } : {})}
      {...(collapsed ? { "data-collapsed": "" } : {})}
      {...(disabled ? { "data-disabled": "" } : {})}
      {...(disabled && supportsAriaDisabled ? { "aria-disabled": true } : {})}
      {...(resolvedTitle ? { title: resolvedTitle } : {})}
      {...(resolvedAriaLabel ? { "aria-label": resolvedAriaLabel } : {})}
      {...(effectiveAriaLabelledBy
        ? { "aria-labelledby": effectiveAriaLabelledBy }
        : {})}
      {...(effectiveAriaDescribedBy
        ? { "aria-describedby": effectiveAriaDescribedBy }
        : {})}
      {...(resolvedKeyShortcuts
        ? { "aria-keyshortcuts": resolvedKeyShortcuts }
        : {})}
    >
      {content}
    </div>
  );
}
