// Windows and Linux application menu trigger (`≡`) in the floating sidebar top
// bar (ADR 0031, ADR 0170). Opens the full command-driven File, Edit, View,
// Insert, Help (and dev-only Dev) menus as submenus from the same specs and
// registry providers used by the macOS native menu bar. Renders nothing on
// macOS, where the OS system menu bar (`menu/nativeMenu.ts`) owns all menus.

import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { MenuIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AppIcon } from "@/components/AppIcon";
import { isMac } from "@/platform";
import {
  DevMenuItems,
  openDefaultPerformanceMonitor,
} from "../app/AppMenuBar";
import { HelpMenuItems, useHelpFallbackDialogs } from "../app/HelpMenu";
import { ViewMenuItems } from "../app/ViewMenu";
import { AppMenuPositioner } from "../components/PopupPositioner";
import { CommandMenuItems } from "../menu/CommandMenu";
import { SubMenu, useMenuPointerFocusRelease } from "../menu/Menu";
import { EDIT_MENU, FILE_MENU, INSERT_MENU } from "../menu/menuSpec";

export interface SidebarMenuButtonProps {
  /// Override `import.meta.env.DEV` for Dev submenu visibility.
  devEnabled?: boolean | undefined;
  /// Dev menu › Performance Monitor handler.
  onOpenPerformanceMonitor?: (() => void) | undefined;
  /// Dev menu › Motif cold start (`motifColdStart.ts`); absent, the item is disabled.
  onMotifColdStart?: (() => void) | undefined;
}

export function SidebarMenuButton({
  devEnabled = import.meta.env.DEV,
  onOpenPerformanceMonitor = openDefaultPerformanceMonitor,
  onMotifColdStart,
}: SidebarMenuButtonProps = {}) {
  const { t } = useTranslation();
  const { openLocal, dialogs } = useHelpFallbackDialogs();
  const { triggerRef, onOpenChange, finalFocus } = useMenuPointerFocusRelease();

  if (isMac) return null;

  const label = t("shell.sidebar.menu");

  return (
    <>
      <MenuPrimitive.Root
        // Submenus live in this dropdown, so pointer-driven highlight must stay
        // off — see the LANDMINE on `SubMenu` in `menu/Menu.tsx`.
        highlightItemOnHover={false}
        onOpenChange={onOpenChange}
      >
        <MenuPrimitive.Trigger
          ref={triggerRef}
          className="shell-sidebar-topbar-button shell-sidebar-menu-trigger"
          data-testid="shell-sidebar-menu"
          aria-label={label}
          title={label}
        >
          <AppIcon icon={MenuIcon} size="heading" aria-hidden />
        </MenuPrimitive.Trigger>
        <MenuPrimitive.Portal>
          <AppMenuPositioner
            sticky={false}
            align="start"
            sideOffset={4}
            className="app-popup-positioner"
          >
            <MenuPrimitive.Popup
              className="app-menu-list"
              data-testid="shell-sidebar-menu-popup"
              finalFocus={finalFocus}
            >
              <SubMenu label={t(FILE_MENU.titleKey)}>
                <CommandMenuItems section={FILE_MENU} />
              </SubMenu>
              <SubMenu label={t(EDIT_MENU.titleKey)}>
                <CommandMenuItems section={EDIT_MENU} />
              </SubMenu>
              <SubMenu label={t("menu.view", { defaultValue: "View" })}>
                <ViewMenuItems />
              </SubMenu>
              <SubMenu label={t(INSERT_MENU.titleKey)}>
                <CommandMenuItems section={INSERT_MENU} />
              </SubMenu>
              <SubMenu label={t("menu.help")}>
                <HelpMenuItems onFallbackOpen={openLocal} />
              </SubMenu>
              {devEnabled && (
                <SubMenu label={t("dev.menu")}>
                  <DevMenuItems
                    onOpenPerformanceMonitor={onOpenPerformanceMonitor}
                    onMotifColdStart={onMotifColdStart}
                  />
                </SubMenu>
              )}
            </MenuPrimitive.Popup>
          </AppMenuPositioner>
        </MenuPrimitive.Portal>
      </MenuPrimitive.Root>
      {dialogs}
    </>
  );
}
