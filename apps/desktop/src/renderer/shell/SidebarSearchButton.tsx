// Search-palette icon button in the floating sidebar top bar (ADR 0170):
// opens the global Search Palette (`Mod+K`), reflects live keybinding
// overrides for `openSearchPalette`, stays reachable in collapsed icon-rail
// mode, and releases focus after mouse activation (ADR 0041).
import type { MouseEvent as ReactMouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { SearchIcon } from "lucide-react";

import { AppIcon } from "@/components/AppIcon";
import { blurAfterMouseActivation } from "@/components/blurAfterMouseActivation";
import { useEffectiveBindings } from "../shortcuts/bindings-context";
import { ariaKeyShortcut, resolveAccelerator } from "../shortcuts/match";

export interface SidebarSearchButtonProps {
  /// Opens the global Search Palette (`SearchPalette` in `App.tsx`).
  onOpenSearch: () => void;
}

export function SidebarSearchButton({ onOpenSearch }: SidebarSearchButtonProps) {
  const { t } = useTranslation();
  const binding = useEffectiveBindings("openSearchPalette");
  const accelerator = binding ? resolveAccelerator(binding) : "";
  const keyShortcuts = binding ? ariaKeyShortcut(binding) : undefined;
  const label = t("actions.open_search");
  const title = accelerator
    ? t("shell.shortcut_hint", { action: label, key: accelerator })
    : label;

  const handleClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    blurAfterMouseActivation(event);
    onOpenSearch();
  };

  return (
    <button
      type="button"
      className="shell-sidebar-topbar-button"
      data-testid="shell-sidebar-search"
      aria-label={label}
      {...(keyShortcuts ? { "aria-keyshortcuts": keyShortcuts } : {})}
      title={title}
      onClick={handleClick}
    >
      <AppIcon icon={SearchIcon} size="heading" aria-hidden />
    </button>
  );
}
