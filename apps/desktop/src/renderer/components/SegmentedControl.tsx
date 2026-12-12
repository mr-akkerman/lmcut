import {
  useEffect,
  useRef,
  useState,
  type AriaAttributes,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { cn } from "@/lib/utils";
import { blurAfterMouseActivation } from "./blurAfterMouseActivation";

export type SegmentedControlSize = "default" | "compact";

type ReservedSegmentedItemDataAttribute =
  | "data-value"
  | "data-testid"
  | "data-checked"
  | "data-unchecked"
  | "data-disabled"
  | "data-readonly"
  | "data-required"
  | "data-valid"
  | "data-invalid"
  | "data-touched"
  | "data-dirty"
  | "data-filled"
  | "data-focused";

export type SegmentedControlItemDataAttributes = Readonly<
  Record<`data-${string}`, string | undefined> & {
    [K in ReservedSegmentedItemDataAttribute]?: never;
  }
>;

export interface SegmentedControlOption<T extends string = string> {
  /// Stable option value passed to `value` and `onValueChange`.
  value: T;
  /// Visible segment content (text label, icon, or icon + label).
  label: ReactNode;
  /// Accessible name for icon-only or symbolic segments (sets `aria-label` on
  /// the radio). Omit when `label` already provides a clear accessible name.
  ariaLabel?: string | undefined;
  /// Native tooltip text (e.g. `"Blade (C)"`).
  title?: string | undefined;
  /// Keyboard shortcut hint announced to assistive tech (`aria-keyshortcuts`).
  keyShortcuts?: string | undefined;
  /// Disables this option while keeping sibling options selectable.
  disabled?: boolean | undefined;
  /// Optional test hook (`data-testid`) placed on the segment element.
  testId?: string | undefined;
  /// Additional `data-*` attributes placed on the segment element. State and
  /// identity attributes owned by `SegmentedControl` / Base UI are ignored here.
  dataAttributes?: SegmentedControlItemDataAttributes | undefined;
}

export interface SegmentedControlProps<T extends string = string> {
  /// Active option value, or `null` when no option is currently selected
  /// (for example while a canvas overlay suspends the active tool).
  value: T | null;
  /// Called when the user selects a different enabled option.
  onValueChange: (value: T) => void;
  /// Ordered mutually exclusive options.
  options: readonly SegmentedControlOption<T>[];
  /// `"compact"` trims padding for narrow side panels and transport toolbars.
  size?: SegmentedControlSize | undefined;
  /// Stretches the control to fill its container with equal-width segments.
  fullWidth?: boolean | undefined;
  /// Disables the entire control.
  disabled?: boolean | undefined;
  /// Prevents changing the selection while keeping options readable and focusable.
  readOnly?: boolean | undefined;
  /// Optional form field name forwarded to Base UI's hidden radio inputs.
  name?: string | undefined;
  id?: string | undefined;
  /// Accessible name for the radiogroup (shorthand for `aria-label`).
  ariaLabel?: string | undefined;
  "aria-label"?: string | undefined;
  "aria-labelledby"?: string | undefined;
  "aria-describedby"?: string | undefined;
  "aria-invalid"?: AriaAttributes["aria-invalid"];
  hidden?: boolean | undefined;
  style?: CSSProperties | undefined;
  className?: string | undefined;
  "data-testid"?: string | undefined;
}

const ARROW_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

const RESERVED_ITEM_DATA_ATTRIBUTES: ReadonlySet<string> = new Set([
  "data-value",
  "data-testid",
  "data-checked",
  "data-unchecked",
  "data-disabled",
  "data-readonly",
  "data-required",
  "data-valid",
  "data-invalid",
  "data-touched",
  "data-dirty",
  "data-filled",
  "data-focused",
]);

function sanitizeItemDataAttributes(
  attrs: SegmentedControlItemDataAttributes | undefined,
): Record<string, string> | undefined {
  if (!attrs) return undefined;
  let out: Record<string, string> | undefined;
  for (const [key, value] of Object.entries(attrs)) {
    if (
      typeof value !== "string" ||
      !key.startsWith("data-") ||
      RESERVED_ITEM_DATA_ATTRIBUTES.has(key)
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

function renderSegmentLabel(label: ReactNode): ReactNode {
  if (typeof label === "string" || typeof label === "number") {
    return <span className="app-segmented-item-label">{label}</span>;
  }
  return label;
}

/// Shared single-select segmented control built on Base UI `RadioGroup` + `Radio`.
/// Renders a `radiogroup` track where at most one option is checked at a time;
/// clicking the active segment is a no-op, arrow keys move and select with
/// roving tabindex, and mouse clicks release focus back to the focus region
/// (ADR 0041) so editor shortcuts stay live.
export function SegmentedControl<T extends string = string>({
  value,
  onValueChange,
  options,
  size = "default",
  fullWidth = false,
  disabled = false,
  readOnly = false,
  name,
  id,
  ariaLabel,
  "aria-label": nativeAriaLabel,
  "aria-labelledby": nativeAriaLabelledBy,
  "aria-describedby": nativeAriaDescribedBy,
  "aria-invalid": ariaInvalid,
  hidden,
  style,
  className,
  "data-testid": testId,
}: SegmentedControlProps<T>) {
  const resolvedAriaLabel =
    trimmedOrUndefined(ariaLabel) ?? trimmedOrUndefined(nativeAriaLabel);
  const resolvedAriaLabelledBy = trimmedOrUndefined(nativeAriaLabelledBy);
  const resolvedAriaDescribedBy = trimmedOrUndefined(nativeAriaDescribedBy);

  // Base UI's CompositeRoot only reads `data-active` on initial mount, and
  // Radio.Root merges composite `tabIndex={0}` over useButton's disabled `-1`.
  // Pin the entry tab stop to the active enabled option while unfocused, force
  // `-1` on disabled options, and omit `tabIndex` (never pass `undefined`,
  // which Base UI's mergeProps writes over compositeProps) while focused so
  // Base UI drives roving arrow navigation.
  const groupRef = useRef<HTMLDivElement>(null);
  const [focusWithin, setFocusWithin] = useState(false);

  // Hiding, disabling, or removing the focused option can drop DOM focus
  // without firing `onBlur`, so resync roving state back to the active option.
  useEffect(() => {
    if (!focusWithin) return;
    if (disabled || hidden || !groupRef.current?.contains(document.activeElement)) {
      setFocusWithin(false);
    }
  }, [disabled, focusWithin, hidden, options, value]);

  const entryValue = disabled
    ? null
    : (options.find((opt) => opt.value === value && !opt.disabled)?.value ??
      options.find((opt) => !opt.disabled)?.value ??
      null);

  const handleGroupFocus = (event: FocusEvent<HTMLDivElement>) => {
    if (disabled || hidden) return;
    if (
      event.target instanceof HTMLElement &&
      event.target.getAttribute("aria-disabled") === "true"
    ) {
      return;
    }
    setFocusWithin(true);
  };

  const handleGroupBlur = (event: FocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget;
    if (!(nextTarget instanceof Node && event.currentTarget.contains(nextTarget))) {
      setFocusWithin(false);
    }
  };

  const handleGroupKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    // Ignore key events bubbling through React from portals.
    if (!(event.target instanceof Node && event.currentTarget.contains(event.target))) {
      return;
    }
    if (!ARROW_KEYS.has(event.key)) return;
    // Base UI's useCompositeRoot only swallows arrows when focus actually moves
    // (`nextIndex !== highlightedIndex`), so with a single enabled segment an
    // arrow key would otherwise leak to global shortcuts.
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <RadioGroup<T | null>
      ref={groupRef}
      value={value}
      disabled={disabled}
      readOnly={readOnly}
      data-size={size}
      data-testid={testId}
      className={cn(
        "app-segmented",
        size === "compact" && "app-segmented--compact",
        fullWidth && "app-segmented--full-width",
        className,
      )}
      onFocus={handleGroupFocus}
      onBlur={handleGroupBlur}
      onKeyDown={handleGroupKeyDown}
      onValueChange={(next) => {
        if (disabled || readOnly) return;
        const match = options.find((opt) => opt.value === next);
        if (match && !match.disabled) {
          onValueChange(match.value);
        }
      }}
      {...(id !== undefined ? { id } : {})}
      {...(name !== undefined ? { name } : {})}
      {...(resolvedAriaLabel ? { "aria-label": resolvedAriaLabel } : {})}
      {...(resolvedAriaLabelledBy
        ? { "aria-labelledby": resolvedAriaLabelledBy }
        : {})}
      {...(resolvedAriaDescribedBy
        ? { "aria-describedby": resolvedAriaDescribedBy }
        : {})}
      {...(ariaInvalid !== undefined ? { "aria-invalid": ariaInvalid } : {})}
      {...(hidden !== undefined ? { hidden } : {})}
      {...(style !== undefined ? { style } : {})}
    >
      {options.map((option) => {
        const optionAriaLabel = trimmedOrUndefined(option.ariaLabel);
        const optionTitle = trimmedOrUndefined(option.title);
        const optionShortcuts = trimmedOrUndefined(option.keyShortcuts);
        const safeDataAttributes = sanitizeItemDataAttributes(option.dataAttributes);
        const isOptionDisabled = disabled || Boolean(option.disabled);
        const explicitTabIndex = isOptionDisabled
          ? -1
          : focusWithin && !hidden
            ? undefined
            : option.value === entryValue
              ? 0
              : -1;
        return (
          <Radio.Root
            key={option.value}
            {...(safeDataAttributes
              ? (safeDataAttributes as Record<never, never>)
              : {})}
            value={option.value}
            disabled={option.disabled ?? false}
            data-value={option.value}
            data-testid={option.testId}
            className="app-segmented-item"
            onClick={blurAfterMouseActivation}
            {...(explicitTabIndex !== undefined ? { tabIndex: explicitTabIndex } : {})}
            {...(optionAriaLabel ? { "aria-label": optionAriaLabel } : {})}
            {...(optionTitle ? { title: optionTitle } : {})}
            {...(optionShortcuts ? { "aria-keyshortcuts": optionShortcuts } : {})}
          >
            {renderSegmentLabel(option.label)}
          </Radio.Root>
        );
      })}
    </RadioGroup>
  );
}
