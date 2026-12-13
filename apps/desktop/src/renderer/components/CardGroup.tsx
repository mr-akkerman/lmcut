import { Children, useId, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export type CardGroupDensity = "default" | "compact";
export type CardGroupTitleTag = "h2" | "h3" | "h4" | "p";

export interface CardGroupProps
  extends Omit<HTMLAttributes<HTMLElement>, "title" | "children"> {
  /// Optional section heading placed above the card and wired via `aria-labelledby`.
  title?: ReactNode;
  /// Heading element for `title` so callers preserve the local heading hierarchy.
  titleAs?: CardGroupTitleTag;
  /// `"compact"` tightens horizontal padding and row height for narrow side panels.
  density?: CardGroupDensity;
  /// Accessible name when no visible `title` is rendered (sets `role="group"`).
  ariaLabel?: string;
  "data-testid"?: string;
  children: ReactNode;
}

/// Shared card container for settings, forms and inspector sections: rounded
/// `--card` surface holding `CardGroupRow` children separated by inset hairlines.
export function CardGroup({
  title,
  titleAs: TitleTag = "h3",
  density = "default",
  ariaLabel,
  "aria-label": nativeAriaLabel,
  "aria-labelledby": nativeAriaLabelledBy,
  "data-testid": testId,
  className,
  children,
  ...rest
}: CardGroupProps) {
  const titleId = useId();
  const hasTitle =
    title !== undefined && title !== null && title !== false && title !== "";
  const trimmedAriaLabel = (ariaLabel ?? nativeAriaLabel)?.trim() || undefined;
  const trimmedAriaLabelledBy = nativeAriaLabelledBy?.trim() || undefined;
  const hasAccessibleName = Boolean(trimmedAriaLabel || trimmedAriaLabelledBy);
  const cardClassName = cn(
    "app-card-group",
    density === "compact" && "app-card-group--compact",
  );

  if (hasTitle) {
    return (
      <section
        className={cn("app-card-group-section", className)}
        data-density={density}
        {...(testId !== undefined ? { "data-testid": testId } : {})}
        {...(trimmedAriaLabel
          ? { "aria-label": trimmedAriaLabel }
          : { "aria-labelledby": trimmedAriaLabelledBy ?? titleId })}
        {...rest}
      >
        <TitleTag id={titleId} className="app-card-group-title">
          {title}
        </TitleTag>
        <div className={cardClassName}>{children}</div>
      </section>
    );
  }

  return (
    <div
      className={cn(cardClassName, className)}
      data-density={density}
      {...(testId !== undefined ? { "data-testid": testId } : {})}
      {...(hasAccessibleName && !rest.role ? { role: "group" as const } : {})}
      {...(trimmedAriaLabel ? { "aria-label": trimmedAriaLabel } : {})}
      {...(trimmedAriaLabelledBy ? { "aria-labelledby": trimmedAriaLabelledBy } : {})}
      {...rest}
    >
      {children}
    </div>
  );
}

export interface CardGroupRowProps
  extends Omit<HTMLAttributes<HTMLElement>, "children"> {
  /// Primary caption on the left (or top when `stacked`).
  label: ReactNode;
  /// Optional secondary muted line beneath `label`.
  hint?: ReactNode;
  /// Monospace styling for `hint` (paths, technical values).
  hintMono?: boolean;
  /// Optional `id` on the label element for `aria-labelledby` wiring.
  labelId?: string;
  /// Optional `id` on the hint element for `aria-describedby` wiring.
  hintId?: string;
  /// Associates the label with a control by `id`.
  htmlFor?: string;
  /// Row container element. Use `"label"` for single-control toggle rows
  /// (`AppSwitch`, `AppCheckbox`) so clicking anywhere on the row activates the
  /// control; keep `"div"` for multi-control rows, block content, or controls
  /// wired by `htmlFor`.
  as?: "div" | "label";
  /// Places the control full-width below the label instead of on the right.
  stacked?: boolean;
  /// Vertical alignment of label and control in horizontal rows.
  align?: "center" | "start";
  /// Dims the row copy and sets `data-disabled` on the row.
  disabled?: boolean;
  /// Extra classes on the control container.
  controlClassName?: string;
  "data-testid"?: string;
  /// Right-side control(s), or stacked body content.
  children?: ReactNode;
}

/// One row inside `CardGroup`: label (+ optional hint) on the left, control(s)
/// on the right, or stacked vertically when `stacked` is set.
export function CardGroupRow({
  label,
  hint,
  hintMono = false,
  labelId,
  hintId,
  htmlFor,
  as = "div",
  stacked = false,
  align = "center",
  disabled = false,
  controlClassName,
  "data-testid": testId,
  className,
  children,
  ...rest
}: CardGroupRowProps) {
  const isLabelRow = as === "label";
  const hasHint =
    hint !== undefined && hint !== null && hint !== false && hint !== "";
  const hasControl = Children.toArray(children).some((child) => child !== "");

  const rowClassName = cn(
    "app-card-row",
    stacked && "app-card-row--stacked",
    !stacked && align === "start" && "app-card-row--align-start",
    isLabelRow && !disabled && "app-card-row--interactive",
    disabled && "app-card-row--disabled",
    className,
  );

  // Never nest a `<label>` inside a `<label>`: when the row itself is the
  // `<label>`, keep the inner label text a `<span>` and place `htmlFor` on the
  // outer element.
  const labelNode =
    !isLabelRow && htmlFor ? (
      <label
        className="app-card-row-label"
        htmlFor={htmlFor}
        {...(labelId ? { id: labelId } : {})}
      >
        {label}
      </label>
    ) : (
      <span
        className="app-card-row-label"
        {...(labelId ? { id: labelId } : {})}
      >
        {label}
      </span>
    );

  // Use phrasing (`<span>`) wrappers inside `<label>` rows so HTML5 content
  // rules stay valid when wrapping `AppSwitch` or `AppCheckbox`.
  const copyNode = (
    <span className="app-card-row-copy">
      {labelNode}
      {hasHint ? (
        <span
          className={cn("app-card-row-hint", hintMono && "app-card-row-hint--mono")}
          {...(hintId ? { id: hintId } : {})}
        >
          {hint}
        </span>
      ) : null}
    </span>
  );

  const controlNode = hasControl ? (
    isLabelRow ? (
      <span className={cn("app-card-row-control", controlClassName)}>
        {children}
      </span>
    ) : (
      <div className={cn("app-card-row-control", controlClassName)}>
        {children}
      </div>
    )
  ) : null;

  if (isLabelRow) {
    return (
      <label
        className={rowClassName}
        {...(testId !== undefined ? { "data-testid": testId } : {})}
        {...(htmlFor ? { htmlFor } : {})}
        {...(disabled ? { "data-disabled": "" } : {})}
        {...rest}
      >
        {copyNode}
        {controlNode}
      </label>
    );
  }

  return (
    <div
      className={rowClassName}
      {...(testId !== undefined ? { "data-testid": testId } : {})}
      {...(disabled ? { "data-disabled": "" } : {})}
      {...rest}
    >
      {copyNode}
      {controlNode}
    </div>
  );
}
