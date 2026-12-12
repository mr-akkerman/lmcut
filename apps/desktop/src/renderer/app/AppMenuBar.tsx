import { useRef, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from "react";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { useTranslation } from "react-i18next";
import { ChevronDownIcon, UploadIcon } from "lucide-react";

import { AppIcon } from "@/components/AppIcon";
import { blurAfterMouseActivation } from "@/components/blurAfterMouseActivation";
import { WindowControls } from "../components/WindowControls";
import { AppMenuPositioner } from "../components/PopupPositioner";
import { Menu, MenuItem, useMenuPointerFocusRelease } from "../menu/Menu";
import { CommandMenuItems } from "../menu/CommandMenu";
import { PROJECT_MENU } from "../menu/menuSpec";
import {
  commandAvailable,
  commandRegistryVersion,
  getCommand,
  subscribeCommandRegistry,
} from "../commands/registry";
import { ariaKeyShortcut, resolveAccelerator } from "../shortcuts/match";
import { useEffectiveBindings } from "../shortcuts/bindings-context";
import { useShellMode } from "../shell/shellStore";
import { openPerformanceMonitor } from "../render/performanceMonitorWindow";
import { AgentPill } from "../agent/AgentPill";
import { AgentLinkButton } from "../shell/AgentLinkButton";
import { useHeaderSqueeze } from "./useHeaderSqueeze";

interface AppMenuBarProps {
  pong: string;
  /// The open project's name in the content header (trigger for the project menu).
  projectName?: string | null | undefined;
  /// What pressing the agent pill does (ADR 0169: it leads to Screening).
  onOpenAgent?: (() => void) | undefined;
  /// Opens Directing's Activity → Changes list from the agent pill popover.
  onOpenChanges?: (() => void) | undefined;
  /// Opens Settings → Agent from the agent pill's popover (ADR 0169, ADR 0170).
  /// When provided, the agent pill stays visible without an active work
  /// session and opens its status popover on press.
  onOpenAgentSettings?: (() => void) | undefined;
  /// Fallback export handler when the command registry has not mounted yet.
  /// When the `"export"` command is registered, the Export button dispatches
  /// through it so Shortcut logging stays unified.
  onExport?: (() => void) | undefined;
  /// Synchronous export-lock mirror from App (`!summary || busy || activeExport`)
  /// so the Export button disables in the same commit without waiting for a
  /// command-provider effect.
  exportDisabled?: boolean | undefined;
}

interface DevMenuProps {
  enabled?: boolean;
  onOpenPerformanceMonitor?: (() => void) | undefined;
  onMotifColdStart?: (() => void) | undefined;
}

export function openDefaultPerformanceMonitor(): void {
  void openPerformanceMonitor().catch((error) => {
    console.error("[lmcut/performance-monitor] failed to open:", error);
  });
}

/// Development diagnostic rows shared by `DevMenu` and the Windows/Linux
/// sidebar menu's Dev submenu (`shell/SidebarMenuButton.tsx`).
export function DevMenuItems({
  onOpenPerformanceMonitor = openDefaultPerformanceMonitor,
  onMotifColdStart,
}: Omit<DevMenuProps, "enabled">) {
  const { t } = useTranslation();
  return (
    <>
      <MenuItem
        label={t("dev.performance_monitor")}
        onSelect={onOpenPerformanceMonitor}
      />
      <MenuItem
        label={t("dev.motif_cold_start")}
        onSelect={onMotifColdStart ?? (() => {})}
        disabled={!onMotifColdStart}
      />
    </>
  );
}

/// Development diagnostics live behind their own dropdown so normal editor
/// chrome stays free of diagnostic controls. `import.meta.env.DEV` is static at
/// build time, so the entire trigger and entry are absent from release builds.
export function DevMenu({
  enabled = import.meta.env.DEV,
  onOpenPerformanceMonitor = openDefaultPerformanceMonitor,
  onMotifColdStart,
}: DevMenuProps) {
  const { t } = useTranslation();
  if (!enabled) return null;
  return (
    <Menu label={t("dev.menu")}>
      <DevMenuItems
        onOpenPerformanceMonitor={onOpenPerformanceMonitor}
        onMotifColdStart={onMotifColdStart}
      />
    </Menu>
  );
}

/// Content-header project name dropdown (ADR 0170): Save, Save As, Export and
/// Close project, backed by `PROJECT_MENU` and the shared command registry.
function ProjectHeaderMenu({ projectName }: { projectName: string }) {
  const { t } = useTranslation();
  const { triggerRef, onOpenChange, finalFocus } = useMenuPointerFocusRelease();
  return (
    <MenuPrimitive.Root onOpenChange={onOpenChange}>
      <MenuPrimitive.Trigger
        ref={triggerRef}
        className="header-project-trigger"
        data-testid="header-project-menu"
        title={`${t("shell.project_label")}: ${projectName}`}
      >
        <span className="shell-project-name">{projectName}</span>
        <span className="header-project-chevron" aria-hidden="true">
          <AppIcon icon={ChevronDownIcon} size="caption" />
        </span>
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
            data-testid="header-project-menu-popup"
            finalFocus={finalFocus}
          >
            <CommandMenuItems section={PROJECT_MENU} />
          </MenuPrimitive.Popup>
        </AppMenuPositioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}

/// Content-header Export action button (ADR 0170): dispatches through the
/// registered `"export"` command (falling back to `onExport` when unmounted),
/// shows live keybinding hints, and releases focus on mouse activation.
function HeaderExportButton({
  onExport,
  disabled,
}: {
  onExport?: (() => void) | undefined;
  disabled?: boolean | undefined;
}) {
  const { t } = useTranslation();
  useSyncExternalStore(subscribeCommandRegistry, commandRegistryVersion);
  const screening = useShellMode() === "screening";
  const exportCmd = getCommand("export");
  const binding = useEffectiveBindings("export");
  const accelerator = binding ? resolveAccelerator(binding) : "";
  const keyShortcuts = binding ? ariaKeyShortcut(binding) : undefined;

  const cmdAvailable =
    exportCmd !== undefined && commandAvailable(exportCmd, screening);
  const isDisabled =
    disabled === true ||
    (exportCmd !== undefined ? !cmdAvailable : onExport === undefined);

  const shortLabel = t("shell.header.export");
  const actionLabel = t("actions.export");
  const title = accelerator
    ? t("shell.shortcut_hint", { action: actionLabel, key: accelerator })
    : actionLabel;

  const handleClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    blurAfterMouseActivation(event);
    if (isDisabled) return;
    const live = getCommand("export");
    if (live) {
      if (commandAvailable(live, screening)) void live.run();
      return;
    }
    onExport?.();
  };

  return (
    <button
      type="button"
      className="header-export-button"
      data-testid="header-export-button"
      disabled={isDisabled}
      aria-label={shortLabel}
      {...(keyShortcuts ? { "aria-keyshortcuts": keyShortcuts } : {})}
      title={title}
      onClick={handleClick}
    >
      <AppIcon icon={UploadIcon} size="body" aria-hidden />
      <span className="header-export-label" aria-hidden="true">
        {shortLabel}
      </span>
    </button>
  );
}

/// The quiet content header in both shell modes (ADR 0170): project name
/// dropdown (Save, Save As, Export, Close project) on the left; optional core
/// error notice, agent pill, "Link for agent", Export and (off macOS) top-right
/// caption buttons (`WindowControls`) on the right. Application menus live in
/// the macOS system menu bar (`nativeMenu.ts`) or the Windows/Linux sidebar
/// `≡` button (`SidebarMenuButton`); search lives in the sidebar top bar
/// (`SidebarSearchButton`); language lives in Settings → General.
export function AppMenuBar({
  pong,
  projectName,
  onOpenAgent,
  onOpenChanges,
  onOpenAgentSettings,
  onExport,
  exportDisabled,
}: AppMenuBarProps) {
  const { t } = useTranslation();

  const headerRef = useRef<HTMLElement>(null);
  useHeaderSqueeze(headerRef);

  return (
    /* Frameless window: the header doubles as the title bar. The
       drag-region attribute only fires when the mousedown target IS
       the carrying element, so it sits on the header AND its
       non-interactive children — buttons and menus stay clickable. */
    <header ref={headerRef} className="app-header" data-drag-region>
      <div className="header-left" data-drag-region>
        {projectName ? <ProjectHeaderMenu projectName={projectName} /> : null}
      </div>
      <div className="header-right" data-drag-region>
        {/* Only a failed health check earns header room: a healthy core
            answers "pong", which is no news to the user. */}
        {pong.startsWith("error:") && (
          <span
            className="ping"
            title={t("app.core_status", { status: pong })}
            data-drag-region
          >
            {t("app.core_status", { status: pong })}
          </span>
        )}
        <AgentPill
          {...(onOpenAgent ? { onOpen: onOpenAgent } : {})}
          {...(onOpenChanges ? { onOpenChanges } : {})}
          {...(onOpenAgentSettings ? { onOpenSettings: onOpenAgentSettings } : {})}
        />
        <AgentLinkButton />
        <HeaderExportButton
          {...(onExport ? { onExport } : {})}
          {...(exportDisabled !== undefined ? { disabled: exportDisabled } : {})}
        />
        <WindowControls />
      </div>
    </header>
  );
}
