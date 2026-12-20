// The renderer's half of the macOS native application menu (ADR 0031, ADR 0170).
//
// Two directions, one hook:
//   • up   — project what THIS surface can run into the main process: File and
//            Settings from the handler map, plus (when `commandMenus` is
//            provided by the editor) the full Edit, View, Insert, Help and
//            dev-only Dev menus from the command registry with live
//            enabled/checked states and native-safe effective bindings.
//            Subscribes imperatively to the registry and editor stores so live
//            menu updates cause zero App re-renders and only cross IPC when
//            the serialised projection changes.
//   • down — run an item the user chose, through the command registry (or the
//            surface's HandlerMap on Startup), honouring `appActionsSuspended`
//            and `commandAvailable` so a click racing a sync cannot bypass
//            Screening's no-edit rule or a disabled gate.
//
// Inert off macOS, which has no application menu at all (src/main/appMenu.ts).
// The contract and the direction of the handoff: src/shared/menu.ts.
import type { TFunction } from "i18next";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { isMac } from "@/platform";
import { chordModifier } from "../../shared/chords";
import {
  MENU_ACTION_IDS,
  type MenuActionId,
  type MenuProjection,
  type ProjectedMenuEntry,
  type ProjectedMenus,
  type ProjectedSubmenu,
} from "../../shared/menu";
import { listen, type UnlistenFn } from "../bridge/events";
import { syncNativeMenu } from "../bridge/menu";
import {
  commandAvailable,
  getCommand,
  listCommands,
  subscribeCommandRegistry,
  type CommandDef,
} from "../commands/registry";
import { resolveEffectiveBindings } from "../shortcuts/bindings-context";
import { ACTION_DEFS, liveInScreening, type ActionId } from "../shortcuts/defs";
import {
  appActionsSuspended,
  runWithLogging,
  type HandlerMap,
  type OverrideMap,
} from "../shortcuts/useShortcuts";
import {
  EDIT_MENU,
  HELP_MENU_ENTRIES,
  INSERT_MENU,
  VIEW_MENU_ENTRIES,
  type MenuSection,
} from "./menuSpec";

export const DEV_PERFORMANCE_MONITOR_ID = "dev:performanceMonitor";
export const DEV_MOTIF_COLD_START_ID = "dev:motifColdStart";

export interface NativeMenuDevHandlers {
  openPerformanceMonitor: () => void;
  motifColdStart?: () => void;
}

/// Live store snapshot for View-menu rows whose check/label state is owned by
/// app settings or shell stores rather than a `CommandDef.checked` closure.
export interface ViewMenuLiveState {
  abRoll: boolean;
  allTracks: boolean;
  followPlayhead: boolean;
  markersVisible: boolean;
  safeAreaGuides: boolean;
  reviewOverlay: boolean;
  sidebarCollapsed: boolean;
}

/// Editor-surface command menu projection options. Kept injected so Startup and
/// lightweight callers do not pull in the editor's store graph.
export interface NativeCommandMenusOptions {
  /// Read live View-menu checkmark/label state imperatively.
  readViewState: () => ViewMenuLiveState;
  /// Subscribe to external stores whose changes can affect any menu item's
  /// enabled, checked or label state. Returns an unsubscribe function.
  subscribe?: (onChange: () => void) => () => void;
  /// Development diagnostics (passed only when `import.meta.env.DEV`).
  devHandlers?: NativeMenuDevHandlers;
}

interface UseNativeMenuOptions {
  /// The surface's action handlers — the same map passed to `useShortcuts`.
  /// An id missing from it is omitted from the File/App projection rather than
  /// shown dead (the startup screen has no project to save).
  handlers: HandlerMap;
  /// Per-user rebinds, as loaded from `keybindings.json`. Missing entries fall
  /// back to the catalogue defaults — the same resolution `useShortcuts` and
  /// in-app menus use.
  overrides: OverrideMap;
  /// Screening (Directing) is the shown mode: edits are greyed in the native
  /// menus and refused at dispatch if a click races the sync.
  screening?: boolean;
  /// When set, project the full command-registry menus (Edit, View, Insert,
  /// Help, and optional Dev) alongside File/Settings (ADR 0170).
  commandMenus?: NativeCommandMenusOptions;
}

type MenuActionPayload = {
  actionId?: MenuActionId;
  commandId?: string;
};

/// True when `chord` is a modifier chord (ctrl/meta/alt) that does not collide
/// with macOS's standard native Edit role shortcuts (`Cmd+Z/Shift+Z/X/C/V/A`).
function isEligibleNativeChord(chord: string): boolean {
  const parts = chord.split("+").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return false;
  let ctrl = false;
  let meta = false;
  let shift = false;
  let alt = false;
  for (const raw of parts.slice(0, -1)) {
    const modifier = chordModifier(raw);
    if (!modifier) return false;
    // Native menus exist on macOS only, so `Mod` resolves to Command (`meta`).
    if (modifier === "mod" || modifier === "meta") meta = true;
    else if (modifier === "ctrl") ctrl = true;
    else if (modifier === "shift") shift = true;
    else if (modifier === "alt") alt = true;
  }
  if (!ctrl && !meta && !alt) return false;
  const key = parts[parts.length - 1]!.toLowerCase();
  if (meta && !ctrl && !alt) {
    if (shift && key === "z") return false;
    if (!shift && (key === "z" || key === "x" || key === "c" || key === "v" || key === "a")) {
      return false;
    }
  }
  return true;
}

/// Filter `keys` for native macOS menu attachment (ADR 0170). An item attaches
/// an Electron accelerator only when its effective binding is a non-Shift
/// modifier chord, the command is globally safe (`fireWhenEditing !== false`,
/// `!suppressInTransientWidget`, no `ActionDef.scope`), and the chord does not
/// collide with a native Edit role. Ineligible items remain clickable with live
/// enabled/checked state while `useShortcuts` remains the sole keyboard owner.
export function eligibleNativeKeys(
  actionId: ActionId,
  keys: readonly string[],
): string[] {
  const def = ACTION_DEFS[actionId];
  if (
    def.fireWhenEditing === false ||
    def.suppressInTransientWidget ||
    def.scope !== undefined
  ) {
    return [];
  }
  const first = keys[0];
  if (!first) return [];
  return isEligibleNativeChord(first) ? [...keys] : [];
}

function projectCommandSection(
  section: MenuSection,
  commandsById: ReadonlyMap<string, CommandDef>,
  effective: Record<ActionId, string[]>,
  screening: boolean,
  t: TFunction,
): ProjectedSubmenu | undefined {
  const entries: ProjectedMenuEntry[] = [];
  for (const entry of section.entries) {
    if (entry === "---") {
      entries.push({ kind: "separator" });
      continue;
    }
    const id = typeof entry === "string" ? entry : entry.id;
    const cmd = commandsById.get(id);
    if (!cmd) continue;
    const keys = cmd.actionId
      ? eligibleNativeKeys(cmd.actionId, effective[cmd.actionId])
      : [];
    entries.push({
      kind: "command",
      id: cmd.id,
      label: t(cmd.labelKey),
      keys,
      enabled: commandAvailable(cmd, screening),
      ...(cmd.checked ? { checked: cmd.checked() } : {}),
    });
  }
  return entries.some((e) => e.kind !== "separator")
    ? { label: t(section.titleKey), entries }
    : undefined;
}

function projectViewMenu(
  commandsById: ReadonlyMap<string, CommandDef>,
  effective: Record<ActionId, string[]>,
  screening: boolean,
  viewState: ViewMenuLiveState,
  t: TFunction,
): ProjectedSubmenu {
  const entries: ProjectedMenuEntry[] = [];
  for (const entry of VIEW_MENU_ENTRIES) {
    if (entry.kind === "separator") {
      entries.push({ kind: "separator" });
      continue;
    }
    if (entry.kind === "heading") {
      entries.push({
        kind: "heading",
        label: entry.defaultLabel
          ? t(entry.labelKey, { defaultValue: entry.defaultLabel })
          : t(entry.labelKey),
      });
      continue;
    }
    const cmd = commandsById.get(entry.id);
    if (!cmd && !entry.keepWhenUnregistered) continue;
    const labelKey =
      viewState.sidebarCollapsed && entry.collapsedLabelKey
        ? entry.collapsedLabelKey
        : entry.labelKey;
    const label = entry.defaultLabel
      ? t(labelKey, { defaultValue: entry.defaultLabel })
      : t(labelKey);
    // Attach a native accelerator only from the command's own `actionId`:
    // `entry.actionId` may be a visual hint for a sibling toggle (such as
    // `showAbRollTracks` hinting `toggleDisplayMode`), whereas an Electron
    // accelerator invokes this item's `click` directly.
    const actionId = cmd?.actionId;
    const keys = actionId ? eligibleNativeKeys(actionId, effective[actionId]) : [];
    const enabled = cmd !== undefined && commandAvailable(cmd, screening);

    let checked: boolean | undefined;
    switch (entry.checkedFrom) {
      case "abRoll":
        checked = viewState.abRoll;
        break;
      case "allTracks":
        checked = viewState.allTracks;
        break;
      case "followPlayhead":
        checked = viewState.followPlayhead;
        break;
      case "markersVisible":
        checked = viewState.markersVisible;
        break;
      case "safeAreaGuides":
        checked = viewState.safeAreaGuides;
        break;
      case "reviewOverlay":
        checked = viewState.reviewOverlay;
        break;
      case "command":
        checked = cmd?.checked?.() ?? false;
        break;
      case undefined:
        break;
    }

    entries.push({
      kind: "command",
      id: entry.id,
      label,
      keys,
      enabled,
      ...(checked !== undefined ? { checked } : {}),
    });
  }
  return { label: t("menu.view", { defaultValue: "View" }), entries };
}

function projectHelpMenu(
  commandsById: ReadonlyMap<string, CommandDef>,
  screening: boolean,
  t: TFunction,
  effective: Record<ActionId, string[]>,
): ProjectedSubmenu | undefined {
  const entries: ProjectedMenuEntry[] = [];
  for (const entry of HELP_MENU_ENTRIES) {
    if (entry.kind === "separator") {
      entries.push({ kind: "separator" });
      continue;
    }
    const cmd = commandsById.get(entry.id);
    if (!cmd) continue;
    entries.push({
      kind: "command",
      id: cmd.id,
      label: t(entry.labelKey),
      // A bare F1 gets no native accelerator (ADR 0170); a modifier chord the
      // user bound to the guide does.
      keys: cmd.actionId ? eligibleNativeKeys(cmd.actionId, effective[cmd.actionId]) : [],
      enabled: commandAvailable(cmd, screening),
    });
  }
  return entries.some((e) => e.kind !== "separator")
    ? { label: t("menu.help"), entries }
    : undefined;
}

function projectDevMenu(
  devHandlers: NativeMenuDevHandlers | undefined,
  t: TFunction,
): ProjectedSubmenu | undefined {
  if (!devHandlers) return undefined;
  return {
    label: t("dev.menu"),
    entries: [
      {
        kind: "command",
        id: DEV_PERFORMANCE_MONITOR_ID,
        label: t("dev.performance_monitor"),
        keys: [],
        enabled: true,
      },
      {
        kind: "command",
        id: DEV_MOTIF_COLD_START_ID,
        label: t("dev.motif_cold_start"),
        keys: [],
        enabled: Boolean(devHandlers.motifColdStart),
      },
    ],
  };
}

function buildProjection(params: {
  handlers: HandlerMap;
  overrides: OverrideMap;
  screening: boolean;
  commandMenus: NativeCommandMenusOptions | undefined;
  t: TFunction;
}): MenuProjection {
  const { handlers, overrides, screening, commandMenus, t } = params;
  const effective = resolveEffectiveBindings(overrides);
  const commandsById = commandMenus
    ? new Map(listCommands().map((cmd) => [cmd.id, cmd]))
    : null;

  const actions: MenuProjection["actions"] = {};
  for (const id of MENU_ACTION_IDS) {
    // Indexing the catalogue with a MenuActionId is also the compile-time proof
    // that every core projectable id is a real action — src/shared/menu.ts names
    // the subset, and this line is where a drifting name fails to build.
    const def = ACTION_DEFS[id];
    if (!handlers[id]) continue;
    if (!commandMenus) {
      if (screening && !liveInScreening(id)) continue;
      actions[id] = {
        label: t(def.labelKey),
        keys: eligibleNativeKeys(id, effective[id]),
      };
      continue;
    }
    const cmd = commandsById?.get(id);
    const enabled = cmd
      ? commandAvailable(cmd, screening)
      : !screening || liveInScreening(id);
    actions[id] = {
      label: t(def.labelKey),
      keys: eligibleNativeKeys(id, effective[id]),
      ...(enabled ? {} : { enabled: false }),
    };
  }

  const labels = {
    "menu.file": t("menu.file"),
    "menu.view": t("menu.view"),
  };

  if (!commandMenus || !commandsById) {
    return { actions, labels };
  }

  const edit = projectCommandSection(EDIT_MENU, commandsById, effective, screening, t);
  const view = projectViewMenu(
    commandsById,
    effective,
    screening,
    commandMenus.readViewState(),
    t,
  );
  const insert = projectCommandSection(INSERT_MENU, commandsById, effective, screening, t);
  const help = projectHelpMenu(commandsById, screening, t, effective);
  const dev = projectDevMenu(commandMenus.devHandlers, t);

  const menus: ProjectedMenus = {
    ...(edit ? { edit } : {}),
    ...(view.entries.length > 0 ? { view } : {}),
    ...(insert ? { insert } : {}),
    ...(help ? { help } : {}),
    ...(dev ? { dev } : {}),
    undoTypingLabel: t("menu.undo_typing"),
    redoTypingLabel: t("menu.redo_typing"),
  };

  return { actions, labels, menus };
}

export function useNativeMenu({
  handlers,
  overrides,
  screening = false,
  commandMenus,
}: UseNativeMenuOptions): void {
  const { t } = useTranslation();
  const handlersRef = useRef<HandlerMap>(handlers);
  const overridesRef = useRef<OverrideMap>(overrides);
  const screeningRef = useRef(screening);
  const commandMenusRef = useRef<NativeCommandMenusOptions | undefined>(commandMenus);
  const tRef = useRef(t);
  const lastSerializedRef = useRef<string | null>(null);
  const registryPushPendingRef = useRef(false);

  useLayoutEffect(() => {
    handlersRef.current = handlers;
    overridesRef.current = overrides;
    screeningRef.current = screening;
    commandMenusRef.current = commandMenus;
    tRef.current = t;
  }, [handlers, overrides, screening, commandMenus, t]);

  // Content-addressed sync: compares the serialised projection against the last
  // one sent to main, so handler identity churn or unrelated store updates never
  // trigger redundant IPC or menu rebuilds.
  const pushProjection = useCallback(() => {
    registryPushPendingRef.current = false;
    if (!isMac) return;
    const projection = buildProjection({
      handlers: handlersRef.current,
      overrides: overridesRef.current,
      screening: screeningRef.current,
      commandMenus: commandMenusRef.current,
      t: tRef.current,
    });
    const serialized = JSON.stringify(projection);
    if (serialized === lastSerializedRef.current) return;
    lastSerializedRef.current = serialized;
    void syncNativeMenu(projection);
  }, []);

  // Re-evaluate after every render (after `useLayoutEffect` has updated both
  // our refs and `useCommandProvider`'s flags closure). `pushProjection` is a
  // no-op when the serialised payload did not change.
  useEffect(() => {
    pushProjection();
  });

  // Reset the diff cache on unmount so a remount (or StrictMode re-invocation)
  // always publishes its fresh surface projection.
  useEffect(() => {
    return () => {
      lastSerializedRef.current = null;
    };
  }, []);

  const hasCommandMenus = commandMenus !== undefined;
  const subscribeExternal = commandMenus?.subscribe;

  // Subscribe imperatively to the command registry and any caller-supplied
  // stores so live menu updates cause zero App re-renders. Registry churn
  // (multiple providers mounting or unmounting in one commit) coalesces into a
  // single microtask; the render effect above already handles the initial sync.
  useEffect(() => {
    if (!isMac || !hasCommandMenus) return;
    let disposed = false;
    const scheduleRegistryPush = () => {
      if (disposed || registryPushPendingRef.current) return;
      registryPushPendingRef.current = true;
      queueMicrotask(() => {
        if (disposed || !registryPushPendingRef.current) return;
        pushProjection();
      });
    };
    const unsubRegistry = subscribeCommandRegistry(scheduleRegistryPush);
    const unsubExternal = subscribeExternal?.(pushProjection);
    return () => {
      disposed = true;
      registryPushPendingRef.current = false;
      unsubRegistry();
      unsubExternal?.();
    };
  }, [hasCommandMenus, subscribeExternal, pushProjection]);

  useEffect(() => {
    if (!isMac) return;
    let dispose: UnlistenFn | null = null;
    let cancelled = false;
    void listen<MenuActionPayload>("menu:action", ({ payload }) => {
      // The dispatcher stands down by NOT calling preventDefault, which is
      // exactly what lets the chord fall through to this menu — so the same
      // guard has to hold here or a suspended action runs anyway.
      if (appActionsSuspended()) return;

      if (payload.commandId) {
        const dev = commandMenusRef.current?.devHandlers;
        if (payload.commandId === DEV_PERFORMANCE_MONITOR_ID) {
          dev?.openPerformanceMonitor();
          return;
        }
        if (payload.commandId === DEV_MOTIF_COLD_START_ID) {
          dev?.motifColdStart?.();
          return;
        }
        const cmd = getCommand(payload.commandId);
        if (!cmd || !commandAvailable(cmd, screeningRef.current)) return;
        void cmd.run();
        return;
      }

      if (!payload.actionId) return;
      if (commandMenusRef.current) {
        const cmd = getCommand(payload.actionId);
        if (cmd) {
          if (!commandAvailable(cmd, screeningRef.current)) return;
          void cmd.run();
          return;
        }
      }
      if (screeningRef.current && !liveInScreening(payload.actionId)) return;
      const fn = handlersRef.current[payload.actionId];
      // Absent when the surface changed between the sync and the click — a
      // no-op is the right answer, not a throw.
      if (fn) runWithLogging(payload.actionId, fn);
    }).then((un) => {
      if (cancelled) un();
      else dispose = un;
    });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, []);
}
