// Top two rows of the floating sidebar (ADR 0170): Directing (Screening) and
// Editing, built on the shared SidebarRow with live shortcut hints and active
// accent icons.
import { useTranslation } from "react-i18next";
import { EyeIcon, ScissorsIcon } from "lucide-react";

import { AppIcon } from "@/components/AppIcon";
import { SidebarRow } from "@/components/SidebarRow";
import { useEffectiveBindings } from "../shortcuts/bindings-context";
import { ariaKeyShortcut, resolveAccelerator } from "../shortcuts/match";
import { SHELL_MODES, type ShellMode } from "../../shared/shell";
import { setShellMode, useShellMode } from "./shellStore";

const ICONS = { screening: EyeIcon, editing: ScissorsIcon } as const;

export interface ModeSwitchProps {
  /// Icon-rail mode: collapses the mode rows to centered icons while keeping
  /// tooltips and accessible names intact.
  collapsed?: boolean | undefined;
}

export function ModeSwitch({ collapsed = false }: ModeSwitchProps) {
  const { t } = useTranslation();
  const mode = useShellMode();
  // Each row displays the effective binding that opens its own mode.
  const bindings: Record<ShellMode, string | null> = {
    screening: useEffectiveBindings("goToScreening"),
    editing: useEffectiveBindings("goToEditing"),
  };

  return (
    <div
      className="shell-sidebar-modes"
      role="group"
      aria-label={t("shell.switch_label")}
      data-testid="shell-mode-switch"
    >
      {SHELL_MODES.map((m) => {
        const active = mode === m;
        const label = t(`shell.mode.${m}`);
        const binding = bindings[m];
        const accelerator = binding ? resolveAccelerator(binding) : "";
        const shortcut = accelerator || undefined;
        const keyShortcuts = binding ? ariaKeyShortcut(binding) : undefined;
        const title = shortcut
          ? t("shell.switch_hint", { mode: label, key: shortcut })
          : label;

        return (
          <SidebarRow
            key={m}
            icon={<AppIcon icon={ICONS[m]} size="heading" aria-hidden />}
            iconTone={active ? "accent" : "default"}
            label={label}
            shortcut={shortcut}
            keyShortcuts={keyShortcuts}
            active={active}
            collapsed={collapsed}
            aria-pressed={active}
            title={title}
            data-testid={`shell-mode-${m}`}
            onClick={() => setShellMode(m)}
          />
        );
      })}
    </div>
  );
}
