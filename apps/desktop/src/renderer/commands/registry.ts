import { useEffect, useLayoutEffect, useRef } from "react";
import type { LucideIcon } from "lucide-react";
import { liveInScreening, type ActionId } from "../shortcuts/defs";
import { runCommandWithLogging } from "../shortcuts/useShortcuts";

/// The unified user-invocable command surface: providers registered here are
/// the one catalog the search palette reads. Module-level, playbackStore-style:
/// readers don't thread props; components register providers on mount.
export interface CommandDef {
  /// Unique id. Shortcut-backed commands reuse their ActionId string so
  /// ids stay one namespace.
  id: string;
  labelKey: string;
  /// Set for shortcut-backed commands — the palette shows the effective
  /// binding via useEffectiveBindings(actionId).
  actionId?: ActionId;
  /// Evaluated at palette render time; absent = always enabled.
  enabled?: () => boolean;
  /// Current state of a checkable command (armed tool, active mode).
  /// Evaluated at render time, like `enabled`; absent = not checkable.
  checked?: () => boolean;
  /// Puts the command on the selection bar, the selection's actions at the
  /// right of the Editing timeline's header strip (`shell/SelectionBar.tsx`):
  /// the bar lists exactly the commands that carry this, in ascending `rank`,
  /// so the set is declared here and nowhere in the UI. `labelKey` is the
  /// button's accessible short name, a function when it follows state the
  /// way `enabled` does (Link / Unlink); `icon` is its face, read at render
  /// for the same reason. The tooltip and the overflow menu's row keep the
  /// command's own `labelKey`.
  selectionBar?: {
    rank: number;
    labelKey: string | (() => string);
    icon: () => LucideIcon;
  };
  /// Whether the command runs while Screening is shown (ADR 0169 § Keyboard),
  /// for a command with no `actionId` to answer it: `false` for what Screening
  /// does not do, which is edit the project, use an Editing tool or change edit
  /// behaviour (and set how Editing's timeline shows). A shortcut-backed
  /// command answers through its catalogue entry instead (`liveInScreening`).
  /// Read through `commandLiveInScreening`.
  screening?: boolean;
  run: () => void | Promise<void>;
}

/// Whether `cmd` may run while Screening is shown: the keyboard's rule
/// (`liveInScreening`) for a shortcut-backed command, the command's own
/// `screening` flag otherwise. Surfaces read it through `commandAvailable`.
export function commandLiveInScreening(cmd: CommandDef): boolean {
  if (cmd.actionId) return liveInScreening(cmd.actionId);
  return cmd.screening ?? true;
}

/// Whether `cmd` can run right now: its own `enabled` gate and, while
/// Screening is shown, `commandLiveInScreening`. The menu bar and the search
/// palette grey a command this answers `false` for and do not run it, so no
/// pointer path edits the project from Screening (ADR 0169 § Keyboard).
export function commandAvailable(cmd: CommandDef, screening: boolean): boolean {
  if (screening && !commandLiveInScreening(cmd)) return false;
  return cmd.enabled?.() !== false;
}

type Provider = () => CommandDef[];

const providers = new Set<Provider>();
const listeners = new Set<() => void>();
let version = 0;

/// Ids already reported as colliding. A duplicate is a wiring mistake worth
/// saying out loud once — but `listCommands()` runs per LOOKUP, and a surface
/// that resolves a row of ids per render (the selection bar) would turn one
/// mistake into a console line per id per render. Keyed by id, so a
/// second, different collision still gets its line.
const warnedDuplicateIds = new Set<string>();

/// Bump the registry version and wake its subscribers.
function notifyCommandRegistry(): void {
  version++;
  for (const l of listeners) l();
}

/// Monotonic registry version — `useSyncExternalStore` snapshot for consumers
/// that must re-render when providers mount/unmount (the command menus).
/// `listCommands()` itself can't be the snapshot: it builds a fresh array per
/// call, which useSyncExternalStore would read as "changed every render".
export function commandRegistryVersion(): number {
  return version;
}

export function registerCommandProvider(p: Provider): () => void {
  providers.add(p);
  notifyCommandRegistry();
  return () => {
    if (providers.delete(p)) notifyCommandRegistry();
  };
}

/// Registry-change signal — the search index re-snapshots command labels
/// when providers mount/unmount (App mount lands after wireSearchIndex).
export function subscribeCommandRegistry(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function listCommands(): CommandDef[] {
  const out: CommandDef[] = [];
  const seen = new Set<string>();
  for (const p of providers) {
    for (const d of p()) {
      if (seen.has(d.id)) {
        if (!warnedDuplicateIds.has(d.id)) {
          warnedDuplicateIds.add(d.id);
          console.warn(`commands: duplicate id "${d.id}" ignored`);
        }
        continue;
      }
      seen.add(d.id);
      // Every registry dispatch logs one `Shortcut` row — the same row the
      // keyboard and native-menu dispatchers emit — so a palette-chosen Save
      // reads like the Ctrl+S that would have run it. Wrapped here, not in the
      // surfaces (palette / in-app menu bar / selection bar), so a new surface
      // or provider is covered with nothing to remember. No double-log:
      // providers hand in raw handlers, and the keyboard path dispatches from
      // its own HandlerMap without consulting the registry.
      out.push({ ...d, run: () => runCommandWithLogging(d.id, d.labelKey, d.run) });
    }
  }
  return out;
}

/// The selection bar's commands, in bar order (`CommandDef.selectionBar`).
export function selectionBarCommands(): CommandDef[] {
  return listCommands()
    .filter((c) => c.selectionBar !== undefined)
    .sort((a, b) => a.selectionBar!.rank - b.selectionBar!.rank);
}

export function getCommand(id: string): CommandDef | undefined {
  return listCommands().find((c) => c.id === id);
}

/// React binding: register a provider for this component's lifetime.
/// `getDefs` is read through a ref so handler identities may churn per
/// render without re-registering (same pattern as useShortcuts).
///
/// Pass `notifyDeps` for render-captured state (such as App's `busy` or
/// `exportLocked` flags) read by `enabled`/`checked` closures: because
/// `ref.current` updates in a layout effect — after children render in the
/// same commit — consumers subscribed via `useSyncExternalStore` would stay
/// on the previous commit's flags until an unrelated re-render. Changing a
/// dependency bumps the registry version inside the layout effect so those
/// consumers re-render before paint.
export function useCommandProvider(
  getDefs: () => CommandDef[],
  notifyDeps?: readonly unknown[],
): void {
  const ref = useRef(getDefs);
  const mountedRef = useRef(false);
  const prevDepsRef = useRef<readonly unknown[] | undefined>(undefined);
  useLayoutEffect(() => {
    ref.current = getDefs;
    const prev = prevDepsRef.current;
    prevDepsRef.current = notifyDeps;
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    if (
      notifyDeps !== undefined &&
      (prev === undefined ||
        prev.length !== notifyDeps.length ||
        notifyDeps.some((value, index) => !Object.is(value, prev[index])))
    ) {
      notifyCommandRegistry();
    }
  });
  useEffect(() => registerCommandProvider(() => ref.current()), []);
}
