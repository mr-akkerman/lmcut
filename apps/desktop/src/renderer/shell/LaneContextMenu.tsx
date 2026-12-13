// Right-click on Screening's lane strip: write a brief at the place pressed,
// or copy that place for the agent. Inside the dragged range the place is the
// range; elsewhere the press seeks there and the place is that frame. The
// brief rows focus Directing's inline brief bar (`ScreeningBriefBar.tsx`) on
// the anchor asked for, after the menu finishes handing focus back.
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { useTranslation } from "react-i18next";

import { AppMenuPositioner } from "../components/PopupPositioner";
import { canCopyPointer, copyPointerLine, framePointerTarget, rangePointerTarget } from "../commands/pointerCommands";
import { MenuItem, contextMenuFinalFocus } from "../menu/Menu";
import { openBriefComposer } from "../state/briefComposerStore";
import { useCursorAnchor } from "../timeline/contextMenuAnchor";

export interface LaneMenuAt {
  x: number;
  y: number;
  /** The press fell inside the dragged range. */
  inRange: boolean;
}

export function LaneContextMenu({ at, onClose }: { at: LaneMenuAt; onClose: () => void }) {
  const { t } = useTranslation();
  const anchor = useCursorAnchor(at.x, at.y);
  const target = at.inRange ? rangePointerTarget() : framePointerTarget();
  return (
    <MenuPrimitive.Root
      open
      modal={false}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <MenuPrimitive.Portal>
        <AppMenuPositioner anchor={anchor} side="bottom" align="start" sideOffset={0} className="app-popup-positioner">
          <MenuPrimitive.Popup className="app-menu-list" data-testid="lane-context-menu" finalFocus={contextMenuFinalFocus}>
            <MenuItem
              label={t(at.inRange ? "shell.lanes.menu.brief_range" : "shell.lanes.menu.brief_frame")}
              actionId="newBrief"
              onSelect={() => {
                onClose();
                // Wait until the closing menu finishes handing focus back so
                // it does not pull focus off the inline brief bar's input.
                requestAnimationFrame(() => openBriefComposer({ anchor: at.inRange ? "range" : "frame" }));
              }}
            />
            <MenuItem
              label={t(at.inRange ? "shell.lanes.menu.copy_range" : "shell.lanes.menu.copy_frame")}
              disabled={!canCopyPointer(target)}
              onSelect={() => {
                onClose();
                return copyPointerLine(target).catch((e: unknown) => console.warn("copy for the agent:", e));
              }}
            />
          </MenuPrimitive.Popup>
        </AppMenuPositioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}
