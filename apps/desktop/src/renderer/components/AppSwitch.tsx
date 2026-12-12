import { Switch } from "@base-ui/react/switch";
import type { HTMLProps } from "@base-ui/react/types";
import { cn } from "@/lib/utils";
import { blurAfterMouseActivation } from "./blurAfterMouseActivation";

interface AppSwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  "data-testid"?: string;
}

// LANDMINE: Base UI's SwitchRoot attaches a fallback `aria-labelledby` to any
// enclosing `<label>` even when an explicit `aria-label` is passed. Under
// AccName 1.2 `aria-labelledby` outranks `aria-label` and traverses the
// `<label>`'s descendants (including this switch's own `aria-label` and any row
// hint), doubling or polluting the accessible name.
function renderWithoutLabelledBy(props: HTMLProps) {
  const next = { ...props };
  delete next["aria-labelledby"];
  return <span {...next} />;
}

/// The one on/off control for every LMCut form. Use for immediate-effect
/// toggles (settings, layer enabled, include audio) — a switch pill states
/// the instant-apply semantics more honestly than a form checkbox.
/// Renders a control with role="switch" — keyboard (Space) and aria come
/// from Base UI.
export function AppSwitch({
  checked,
  onCheckedChange,
  disabled,
  ariaLabel,
  className,
  "data-testid": testId,
}: AppSwitchProps) {
  const explicitAriaLabel = ariaLabel?.trim() || undefined;
  return (
    <Switch.Root
      className={cn("app-switch", className)}
      checked={checked}
      disabled={disabled ?? false}
      aria-label={explicitAriaLabel}
      data-testid={testId}
      render={explicitAriaLabel !== undefined ? renderWithoutLabelledBy : undefined}
      onCheckedChange={(next) => onCheckedChange(next)}
      onClick={blurAfterMouseActivation}
    >
      <Switch.Thumb className="app-switch-thumb" />
    </Switch.Root>
  );
}
