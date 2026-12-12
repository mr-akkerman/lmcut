// Shared window frame (ADR 0170): a floating rounded sidebar card on the left
// of the content column. On macOS native traffic lights sit inside the
// sidebar's top bar (`MAIN_TRAFFIC_LIGHT_POSITION` in `main/windowConfig.ts`),
// with `env(titlebar-area-*)` keeping trailing controls and the collapsed icon
// rail clear across windowed and native-fullscreen states. `ShellFrame` marks
// `.shell-sidebar-topbar` with `data-drag-region`; callers must set
// `data-drag-region` on their `header` root to keep the content header
// draggable.
//
// The sidebar `<aside>` is a focus region (`SIDEBAR_FOCUS_REGION`, ADR 0041,
// ADR 0170) sitting first in DOM Tab order and `Ctrl+Shift+.` / `Ctrl+Shift+,`
// cycling; `tabIndex={-1}` keeps the container itself out of Tab stops while
// allowing programmatic focus transfer on pointer release and region cycling.

import { Children, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { FOCUS_REGION_ATTR, SIDEBAR_FOCUS_REGION } from "../focus/focusRegion";

/// Default DOM id on the floating sidebar `<aside>`, wired to the collapse
/// button's `aria-controls`.
export const SHELL_SIDEBAR_ID = "shell-sidebar";

interface ShellFrameCommonProps {
  /// Element id placed on the sidebar `<aside>` (defaults to `SHELL_SIDEBAR_ID`;
  /// omitted when `decorative` is true).
  sidebarId?: string | undefined;
  /// Controls placed in the sidebar's top bar beside the macOS traffic lights
  /// (collapse toggle, search button, or Win/Linux menu button).
  sidebarTopBar?: ReactNode | undefined;
  /// Whether `.shell-sidebar-topbar` carries `data-drag-region` (default true).
  /// Decorative exit overlays set this false so the workspace underneath
  /// regains pointer and drag ownership during the fade-out.
  sidebarTopBarDrag?: boolean | undefined;
  /// Scrollable navigation and sections inside the sidebar body.
  sidebarBody?: ReactNode | undefined;
  /// Optional pinned footer at the bottom of the sidebar.
  sidebarFooter?: ReactNode | undefined;
  /// Icon-rail mode: narrows the sidebar while keeping macOS traffic lights
  /// enclosed outside native fullscreen via `env(titlebar-area-*)`.
  sidebarCollapsed?: boolean | undefined;
  /// Content header bar at the top of the right-hand content column. Callers
  /// must set `data-drag-region` on its root element to enable window drag.
  header?: ReactNode | undefined;
  /// Main content filling the content column below `header`.
  children: ReactNode;
  /// Optional footer pinned to the bottom of the content column.
  footer?: ReactNode | undefined;
  /// Out-of-flow overlays (dialogs, palette, notices) mounted
  /// inside the frame root without disturbing its flex columns.
  overlays?: ReactNode | undefined;
  className?: string | undefined;
  sidebarClassName?: string | undefined;
  contentClassName?: string | undefined;
  "data-testid"?: string | undefined;
}

export type ShellFrameProps = ShellFrameCommonProps &
  (
    | {
        /// Decorative mode for overlays (SplashScreen) that share the floating
        /// sidebar geometry while another interactive `ShellFrame` may be
        /// mounted underneath: omits the landmark, focus-region, id and
        /// interactive `shell-*` testids so neither accessibility trees nor
        /// focus cycling see a duplicate sidebar.
        decorative?: false | undefined;
        /// Accessible name for the floating sidebar landmark (`<aside>`).
        sidebarLabel: string;
      }
    | {
        decorative: true;
        sidebarLabel?: string | undefined;
      }
  );

function trimmedOrUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function hasRenderableNode(node: ReactNode): boolean {
  return Children.toArray(node).some((child) =>
    typeof child === "string" ? child.trim() !== "" : true,
  );
}

export function ShellFrame({
  decorative = false,
  sidebarLabel,
  sidebarId = SHELL_SIDEBAR_ID,
  sidebarTopBar,
  sidebarTopBarDrag = true,
  sidebarBody,
  sidebarFooter,
  sidebarCollapsed = false,
  header,
  children,
  footer,
  overlays,
  className,
  sidebarClassName,
  contentClassName,
  "data-testid": testId,
}: ShellFrameProps) {
  const resolvedSidebarLabel = trimmedOrUndefined(sidebarLabel);
  const resolvedSidebarId = trimmedOrUndefined(sidebarId);
  const showFooter = hasRenderableNode(sidebarFooter);
  const sidebarClasses = cn(
    "shell-sidebar",
    sidebarCollapsed && "shell-sidebar--collapsed",
    sidebarClassName,
  );
  const sidebarInner = (
    <>
      <div
        className="shell-sidebar-topbar"
        {...(!decorative ? { "data-testid": "shell-sidebar-topbar" } : {})}
        {...(sidebarTopBarDrag ? { "data-drag-region": "" } : {})}
      >
        {sidebarTopBar}
      </div>
      <div className="shell-sidebar-body">{sidebarBody}</div>
      {showFooter ? (
        <div className="shell-sidebar-footer">{sidebarFooter}</div>
      ) : null}
    </>
  );

  return (
    <div
      className={cn("shell-frame", className)}
      {...(testId !== undefined ? { "data-testid": testId } : {})}
    >
      {decorative ? (
        <div
          className={sidebarClasses}
          aria-hidden="true"
          {...(sidebarCollapsed ? { "data-collapsed": "" } : {})}
        >
          {sidebarInner}
        </div>
      ) : (
        <aside
          {...(resolvedSidebarId ? { id: resolvedSidebarId } : {})}
          className={sidebarClasses}
          data-testid="shell-sidebar"
          tabIndex={-1}
          {...{ [FOCUS_REGION_ATTR]: SIDEBAR_FOCUS_REGION }}
          {...(resolvedSidebarLabel ? { "aria-label": resolvedSidebarLabel } : {})}
          {...(sidebarCollapsed ? { "data-collapsed": "" } : {})}
        >
          {sidebarInner}
        </aside>
      )}
      <div
        className={cn("shell-content", contentClassName)}
        {...(!decorative ? { "data-testid": "shell-content" } : {})}
      >
        {header}
        {children}
        {footer}
      </div>
      {overlays}
    </div>
  );
}
