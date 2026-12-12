// The selection bar: the actions on the selected clips, as a segmented icon
// strip in a fixed slot at the right of the Editing timeline's header strip,
// the row above the ruler that also holds the composition pill tabs
// (`EditingMode.tsx`, ADR 0169, ADR 0170).
// Fixed rather than at the clips, so it never stands over a lane: the drop
// strip, the Marker and Review lanes, the Briefs row, the ruler and the
// tracks stay pressable. Which actions, in what order, with which names and
// icons, is the command registry's (`CommandDef.selectionBar`); this file
// only draws them and their state. Enabled state, the run and the logging
// are the commands' own, as in the clip's context menu.
//
// Shown while something is selected. When the header is too narrow for every
// button, the ones that do not fit go into a "…" menu at the end
// (`selectionBarModel.ts`), measured by a ResizeObserver on the header.
//
// Rendered inside the timeline zone's focus region (ADR 0041), so pressing a
// button keeps the timeline the active region and its scoped keys live. One
// Tab stop (a toolbar); the arrow keys move between its buttons. A button
// that unmounts while it holds the keyboard (Ripple delete empties the
// selection, and the bar goes with it) hands the keyboard to the zone root,
// never to `<body>`.
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { Ellipsis } from "lucide-react";

import { AppIcon } from "@/components/AppIcon";
import { blurAfterMouseActivation } from "../components/blurAfterMouseActivation";
import { AppMenuPositioner } from "../components/PopupPositioner";
import {
  commandRegistryVersion,
  selectionBarCommands,
  subscribeCommandRegistry,
  type CommandDef,
} from "../commands/registry";
import { FOCUS_REGION_ATTR } from "../focus/focusRegion";
import { MenuItem } from "../menu/Menu";
import { useUiScale } from "../settings/layoutTheme";
import { useEffectiveBindings } from "../shortcuts/bindings-context";
import { ariaKeyShortcut, resolveAccelerator } from "../shortcuts/match";
import { useCompositionAnchorStore } from "../state/compositionAnchorStore";
import { usePlayheadTimeUsThrottled } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { useSelectedLayerIds } from "../state/selectionStore";
import { inlineActionCount, selectionBarRoom } from "./selectionBarModel";

export function SelectionBar() {
  const selected = useSelectedLayerIds();
  if (selected.size === 0) return null;
  return <Bar />;
}

function Bar() {
  const { t } = useTranslation();
  const scale = useUiScale();
  const barRef = useRef<HTMLDivElement | null>(null);
  // Commands come and go with their providers; `enabled` reads the selection,
  // the project and the playhead, so a change of any re-reads it.
  useSyncExternalStore(subscribeCommandRegistry, commandRegistryVersion);
  const summary = useProjectStore((s) => s.summary);
  usePlayheadTimeUsThrottled();
  // The tabs beside the bar take room as they open and close.
  const tabCount = useCompositionAnchorStore((s) => s.anchors.size);
  const commands = selectionBarCommands();
  const [inline, setInline] = useState(Number.POSITIVE_INFINITY);

  const measure = useCallback(() => {
    const bar = barRef.current;
    const header = bar?.parentElement;
    const button = bar?.firstElementChild;
    if (!bar || !header || !(button instanceof HTMLElement)) return;
    if (button.offsetWidth <= 0) return;
    const hs = getComputedStyle(header);
    const inner =
      header.clientWidth -
      (parseFloat(hs.paddingLeft) || 0) -
      (parseFloat(hs.paddingRight) || 0);
    const tabs = header.querySelector('[role="tablist"]');
    const tabsWant = tabs ? tabs.scrollWidth + (parseFloat(hs.columnGap) || 0) : 0;
    const bs = getComputedStyle(bar);
    const barChrome =
      (parseFloat(bs.paddingLeft) || 0) +
      (parseFloat(bs.paddingRight) || 0) +
      (parseFloat(bs.borderLeftWidth) || 0) +
      (parseFloat(bs.borderRightWidth) || 0);
    const room = Math.max(0, selectionBarRoom(inner, tabsWant) - barChrome);
    const next = inlineActionCount(
      commands.length,
      room,
      button.offsetWidth,
      parseFloat(bs.columnGap) || 0,
    );
    setInline((p) => (p === next ? p : next));
  }, [commands.length]);

  // Re-read on what changes the room: the header resizing (the zone, the
  // window), layout-theme scaling, and the tabs or their names.
  useLayoutEffect(() => {
    measure();
  }, [measure, tabCount, summary, scale]);
  useLayoutEffect(() => {
    const header = barRef.current?.parentElement;
    if (!header) return;
    const resize = new ResizeObserver(() => measure());
    resize.observe(header);
    return () => resize.disconnect();
  }, [measure]);

  if (commands.length === 0) return null;
  const shown = Math.min(inline, commands.length);
  const rest = commands.slice(shown);
  const tabStop = commands.slice(0, shown).findIndex((c) => !c.enabled || c.enabled());
  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label={t("selection_bar.label")}
      data-testid="selection-bar"
      className="selection-bar"
      onKeyDown={moveFocus}
    >
      {commands.slice(0, shown).map((command, i) => (
        <BarButton key={command.id} command={command} tabStop={i === tabStop} />
      ))}
      {rest.length > 0 && <MoreMenu commands={rest} tabStop={tabStop === -1} />}
    </div>
  );
}

/** Hand the keyboard to the zone root when `ref`'s element unmounts while it
 *  holds it (ADR 0041): the bar's buttons go when the selection empties. */
function useKeyboardToZoneOnUnmount(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (!el || !el.contains(document.activeElement)) return;
      el.closest<HTMLElement>(`[${FOCUS_REGION_ATTR}]`)?.focus({ preventScroll: true });
    };
  }, [ref]);
}

function BarButton({ command, tabStop }: { command: CommandDef; tabStop: boolean }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLButtonElement | null>(null);
  useKeyboardToZoneOnUnmount(ref);
  const binding = useEffectiveBindings(command.actionId);
  const key = binding ? resolveAccelerator(binding) : "";
  const keyShortcuts = binding ? ariaKeyShortcut(binding) : undefined;
  const bar = command.selectionBar!;
  const name = t(typeof bar.labelKey === "function" ? bar.labelKey() : bar.labelKey);
  const full = t(command.labelKey);
  return (
    <button
      ref={ref}
      type="button"
      className="selection-bar-button"
      data-command={command.id}
      aria-label={name}
      // The toolbar's one Tab stop is its first enabled button; the arrows
      // reach the rest.
      tabIndex={tabStop ? 0 : -1}
      title={key ? `${full} (${key})` : full}
      {...(keyShortcuts ? { "aria-keyshortcuts": keyShortcuts } : {})}
      disabled={command.enabled ? !command.enabled() : false}
      onClick={(event) => {
        const target = event.currentTarget;
        void command.run();
        if (document.activeElement === target) {
          blurAfterMouseActivation(event);
        }
      }}
    >
      <AppIcon icon={bar.icon()} size="body" aria-hidden />
    </button>
  );
}

/** The "…" button: the actions the header has no room for, as menu rows
 *  named by the commands' own labels, greyed by the commands' own gates. */
function MoreMenu({ commands, tabStop }: { commands: CommandDef[]; tabStop: boolean }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLButtonElement | null>(null);
  useKeyboardToZoneOnUnmount(ref);
  const label = t("selection_bar.more");
  return (
    <MenuPrimitive.Root>
      <MenuPrimitive.Trigger
        ref={ref}
        className="selection-bar-button"
        data-testid="selection-bar-more"
        aria-label={label}
        title={label}
        tabIndex={tabStop ? 0 : -1}
      >
        <AppIcon icon={Ellipsis} size="body" aria-hidden />
      </MenuPrimitive.Trigger>
      <MenuPrimitive.Portal>
        <AppMenuPositioner align="end" sideOffset={4} className="app-popup-positioner">
          <MenuPrimitive.Popup className="app-menu-list">
            {commands.map((command) => (
              <MenuItem
                key={command.id}
                label={t(command.labelKey)}
                {...(command.actionId ? { actionId: command.actionId } : {})}
                disabled={command.enabled ? !command.enabled() : false}
                onSelect={() => command.run()}
              />
            ))}
          </MenuPrimitive.Popup>
        </AppMenuPositioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}

/** Arrow keys, Home and End walk the enabled buttons; stopped here so the
 *  timeline's arrow seeks do not also fire. */
function moveFocus(e: ReactKeyboardEvent<HTMLDivElement>) {
  const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  if (step === 0 && e.key !== "Home" && e.key !== "End") return;
  if (e.altKey || e.shiftKey || e.metaKey || e.ctrlKey) return;
  // Ignore key events bubbling through React from the overflow menu portal.
  if (!(e.target instanceof Node && e.currentTarget.contains(e.target))) return;
  const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  if (buttons.length === 0) return;
  e.preventDefault();
  e.stopPropagation();
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    e.key === "Home" ? 0
    : e.key === "End" ? buttons.length - 1
    : (at + step + buttons.length) % buttons.length;
  buttons[next]?.focus();
}
