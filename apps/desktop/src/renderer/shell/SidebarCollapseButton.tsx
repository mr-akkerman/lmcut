// Sidebar collapse/expand icon button in the floating sidebar top bar
// (ADR 0170): flips the sidebar between labeled navigation and the compact
// icon rail, persists in shell.json via `shellStore`, reflects live keybinding
// overrides for `toggleSidebar`, and releases focus after mouse clicks
// (ADR 0041).
import type { MouseEvent as ReactMouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { PanelLeftIcon } from "lucide-react";

import { AppIcon } from "@/components/AppIcon";
import { blurAfterMouseActivation } from "@/components/blurAfterMouseActivation";
import { useEffectiveBindings } from "../shortcuts/bindings-context";
import { ariaKeyShortcut, resolveAccelerator } from "../shortcuts/match";
import { SHELL_SIDEBAR_ID } from "./ShellFrame";
import { toggleSidebarCollapsed, useSidebarCollapsed } from "./shellStore";

export interface SidebarCollapseButtonProps {
  /// Element id of the controlled `<aside>` (defaults to `SHELL_SIDEBAR_ID`).
  controlsId?: string | undefined;
}

export function SidebarCollapseButton({
  controlsId = SHELL_SIDEBAR_ID,
}: SidebarCollapseButtonProps = {}) {
  const { t } = useTranslation();
  const collapsed = useSidebarCollapsed();
  const binding = useEffectiveBindings("toggleSidebar");
  const accelerator = binding ? resolveAccelerator(binding) : "";
  const keyShortcuts = binding ? ariaKeyShortcut(binding) : undefined;
  const label = t(collapsed ? "shell.sidebar.expand" : "shell.sidebar.collapse");
  const title = accelerator
    ? t("shell.sidebar.toggle_hint", { action: label, key: accelerator })
    : label;
  const trimmedControls = controlsId?.trim() || undefined;

  const handleClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    toggleSidebarCollapsed();
    blurAfterMouseActivation(event);
  };

  return (
    <button
      type="button"
      className="shell-sidebar-topbar-button"
      data-testid="shell-sidebar-toggle"
      aria-label={label}
      aria-expanded={!collapsed}
      {...(trimmedControls ? { "aria-controls": trimmedControls } : {})}
      {...(keyShortcuts ? { "aria-keyshortcuts": keyShortcuts } : {})}
      title={title}
      onClick={handleClick}
    >
      <AppIcon icon={PanelLeftIcon} size="heading" aria-hidden />
    </button>
  );
}
