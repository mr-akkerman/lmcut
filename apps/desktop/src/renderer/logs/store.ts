import { create } from "zustand";
import { listen, type UnlistenFn } from "@/bridge/events";
import { LOG_EVENTS, logList, type LogEntry } from "../ipc";

/// Frontend mirror of the backend log ring. Capped at 1000 entries to
/// match the Rust ring. Seeded on mount via `log_list`; live-updated via
/// the `log:entry` backend event.
///
/// Consumers: `SidebarErrorsRow` and `LogErrorAnnouncer` read `errorCount` /
/// `latest`; `LogConsole` filters `entries` itself; `App`, `ViewMenu`, and the
/// macOS native View menu observe `consoleOpen`.
///
/// Pre-workspace: backend bus is `None`, so `log_list` returns `[]` and
/// no `log:entry` events fire. The store sits idle until the user opens
/// a workspace.

const RING_CAP = 1000;

/// Latest-error sticky window: once an Error lands, `latest` resists overwrite
/// by lower-severity entries for this many ms. Acknowledged when the log
/// console opens.
export const ERROR_STICKY_MS = 10_000;

export interface LogStoreState {
  entries: LogEntry[];
  errorCount: number;
  warnCount: number;
  /// op_id → latest OpState. A non-terminal entry (`Started`/`Progress`)
  /// adds; `Ok`/`Err` removes.
  runningOps: Record<string, "Started" | "Progress">;
  /// op_id → latest non-terminal LogEntry, so background-job surfaces can
  /// render the live label/progress (e.g. model downloads) without scanning
  /// the whole ring.
  runningOpEntries: Record<string, LogEntry>;
  /// Most recent user-visible (`Info+`) entry. May lag `entries[0]` while an
  /// error is sticky.
  latest: LogEntry | null;
  /// Wall-clock ms at which the sticky-on-error window for `latest`
  /// expires. `0` when not sticky.
  latestStickyUntil: number;
  /// True after the initial `log_list` seed + subscription is wired.
  ready: boolean;
  /// Whether the collapsible `LogConsole` overlay is currently open.
  consoleOpen: boolean;
}

interface LogStoreActions {
  append: (e: LogEntry) => void;
  seed: (initial: LogEntry[]) => void;
  clear: () => void;
  reset: () => void;
  acknowledgeErrorSticky: () => void;
  setConsoleOpen: (open: boolean) => void;
  toggleConsole: () => void;
}

export const useLogStore = create<LogStoreState & LogStoreActions>(
  (set, get) => ({
    entries: [],
    errorCount: 0,
    warnCount: 0,
    runningOps: {},
    runningOpEntries: {},
    latest: null,
    latestStickyUntil: 0,
    ready: false,
    consoleOpen: false,

    append: (e) =>
      set((s) => {
        const next = [e, ...s.entries];
        if (next.length > RING_CAP) next.length = RING_CAP;

        const runningOps = { ...s.runningOps };
        const runningOpEntries = { ...s.runningOpEntries };
        if (e.op_id && e.op_state) {
          const key = e.op_id;
          if (e.op_state.state === "Started" || e.op_state.state === "Progress") {
            runningOps[key] = e.op_state.state;
            runningOpEntries[key] = e;
          } else if (e.op_state.state === "Ok" || e.op_state.state === "Err") {
            delete runningOps[key];
            delete runningOpEntries[key];
          }
        }

        const now = Date.now();
        const errorIncoming = e.level === "error";
        const errorCount = s.errorCount + (errorIncoming ? 1 : 0);
        const warnCount = s.warnCount + (e.level === "warn" ? 1 : 0);

        // Latest-slot policy: errors always win; otherwise yield only when
        // the prior sticky window has expired. Trace/debug never replace a
        // visible entry — they go straight into entries[] for the console.
        let latest = s.latest;
        let latestStickyUntil = s.latestStickyUntil;
        const wouldShow = e.level !== "trace" && e.level !== "debug";
        if (errorIncoming) {
          latest = e;
          latestStickyUntil = now + ERROR_STICKY_MS;
        } else if (wouldShow && now >= s.latestStickyUntil) {
          latest = e;
        }

        return {
          entries: next,
          errorCount,
          warnCount,
          runningOps,
          runningOpEntries,
          latest,
          latestStickyUntil,
        };
      }),

    seed: (initial) => {
      // `initial` arrives in backend chronological order (oldest first). Replay
      // runningOps in that chronological order so terminal Ok/Err rows close
      // their earlier Started/Progress rows rather than resurrecting them, then
      // reverse for `entries` so entries[0] is newest (matching `append`).
      const runningOps: Record<string, "Started" | "Progress"> = {};
      const runningOpEntries: Record<string, LogEntry> = {};
      for (const e of initial) {
        if (!e.op_id || !e.op_state) continue;
        const opState = e.op_state.state;
        if (opState === "Started" || opState === "Progress") {
          runningOps[e.op_id] = opState;
          runningOpEntries[e.op_id] = e;
        } else {
          delete runningOps[e.op_id];
          delete runningOpEntries[e.op_id];
        }
      }
      const reversed = [...initial].reverse();
      const errorCount = reversed.filter((e) => e.level === "error").length;
      const warnCount = reversed.filter((e) => e.level === "warn").length;
      const latest = reversed.find(
        (e) => e.level !== "trace" && e.level !== "debug",
      ) ?? null;
      set({
        entries: reversed,
        errorCount,
        warnCount,
        runningOps,
        runningOpEntries,
        latest,
        latestStickyUntil: 0,
        ready: true,
      });
    },

    clear: () =>
      set({
        entries: [],
        errorCount: 0,
        warnCount: 0,
        runningOps: {},
        runningOpEntries: {},
        latest: null,
        latestStickyUntil: 0,
      }),

    reset: () =>
      set({
        entries: [],
        errorCount: 0,
        warnCount: 0,
        runningOps: {},
        runningOpEntries: {},
        latest: null,
        latestStickyUntil: 0,
        ready: false,
        consoleOpen: false,
      }),

    acknowledgeErrorSticky: () => {
      const s = get();
      if (s.latestStickyUntil > 0) {
        set({ latestStickyUntil: 0 });
      }
    },

    setConsoleOpen: (open) => {
      const s = get();
      if (open && s.latestStickyUntil > 0) {
        set({ consoleOpen: true, latestStickyUntil: 0 });
      } else if (s.consoleOpen !== open) {
        set({ consoleOpen: open });
      }
    },

    toggleConsole: () => {
      const s = get();
      set({
        consoleOpen: !s.consoleOpen,
        ...(s.latestStickyUntil > 0 ? { latestStickyUntil: 0 } : {}),
      });
    },
  }),
);

/// One-shot mount wiring: seed from `log_list`, then subscribe to
/// `log:entry`. Returns a teardown function.
///
/// NOT idempotent: `listen` registers an ADDITIONAL `log:entry` handler per
/// call, so calling twice without running the first teardown double-appends
/// every entry. The App calls it once from a top-level `useEffect`.
export async function wireLogStream(): Promise<UnlistenFn> {
  try {
    const initial = await logList();
    useLogStore.getState().seed(initial);
  } catch (e) {
    // Pre-workspace `log_list` returns []; only unexpected failures
    // land here. Don't trigger an error entry because the log isn't
    // wired yet.
    console.warn("logList seed failed:", e);
  }
  return await listen<LogEntry>(LOG_EVENTS.entry, (event) => {
    useLogStore.getState().append(event.payload);
  });
}
