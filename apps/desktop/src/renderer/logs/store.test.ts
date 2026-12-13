// @vitest-environment jsdom
// Log store (`logs/store.ts`): chronological `seed()` replay for `runningOps` /
// `runningOpEntries`, sticky-error reset on seed, and full workspace-boundary
// reset via `reset()` / `resetEditorSession()`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LogEntry } from "../ipc";

vi.mock("@/bridge/ipc", () => ({
  invoke: vi.fn().mockResolvedValue(undefined),
}));

import { resetEditorSession } from "../state/editorSessionReset";
import { useLogStore } from "./store";

function makeEntry(patch: Partial<LogEntry> = {}): LogEntry {
  return {
    id: `log-${Math.random().toString(36).slice(2)}`,
    ts: "2026-12-13T12:00:00.000Z",
    level: "info",
    category: { kind: "Job" },
    source: { kind: "User" },
    message: "Background op",
    ...patch,
  };
}

beforeEach(() => {
  useLogStore.getState().reset();
});

afterEach(() => {
  useLogStore.getState().reset();
});

describe("useLogStore", () => {
  it("replays runningOps chronologically in seed() so completed ops do not resurrect", () => {
    const doneStart = makeEntry({
      id: "e1",
      ts: "2026-12-13T12:00:00.000Z",
      op_id: "op-done",
      op_state: { state: "Started" },
      message: "Downloading whisper-base",
    });
    const doneProg = makeEntry({
      id: "e2",
      ts: "2026-12-13T12:00:01.000Z",
      op_id: "op-done",
      op_state: { state: "Progress", progress: 0.5 },
      message: "Downloading whisper-base 50%",
    });
    const doneOk = makeEntry({
      id: "e3",
      ts: "2026-12-13T12:00:02.000Z",
      op_id: "op-done",
      op_state: { state: "Ok" },
      message: "Downloaded whisper-base",
    });
    const liveStart = makeEntry({
      id: "e4",
      ts: "2026-12-13T12:00:03.000Z",
      op_id: "op-live",
      op_state: { state: "Started" },
      message: "Downloading qwen3vl",
    });
    const liveProg = makeEntry({
      id: "e5",
      ts: "2026-12-13T12:00:04.000Z",
      op_id: "op-live",
      op_state: { state: "Progress", progress: 0.42 },
      message: "Downloading qwen3vl 42%",
    });

    // Backend returns oldest-first order.
    useLogStore.getState().seed([doneStart, doneProg, doneOk, liveStart, liveProg]);

    const state = useLogStore.getState();
    expect(state.ready).toBe(true);
    expect(state.entries[0]?.id).toBe("e5");
    expect(state.runningOps).toEqual({ "op-live": "Progress" });
    expect(state.runningOpEntries["op-live"]?.message).toBe("Downloading qwen3vl 42%");
    expect(state.runningOps["op-done"]).toBeUndefined();
    expect(state.runningOpEntries["op-done"]).toBeUndefined();
  });

  it("clears sticky error window on seed() and resets every field on resetEditorSession()", () => {
    useLogStore.getState().append(
      makeEntry({
        id: "err-a",
        level: "error",
        category: { kind: "Project" },
        message: "Project A failed",
      }),
    );
    useLogStore.getState().append(
      makeEntry({
        id: "warn-a",
        level: "warn",
        category: { kind: "Project" },
        message: "Project A warning",
      }),
    );
    useLogStore.getState().append(
      makeEntry({
        id: "op-a",
        op_id: "download-a",
        op_state: { state: "Started" },
        message: "Downloading model",
      }),
    );
    useLogStore.getState().setConsoleOpen(true);

    expect(useLogStore.getState().errorCount).toBe(1);
    expect(useLogStore.getState().warnCount).toBe(1);
    expect(Object.keys(useLogStore.getState().runningOps)).toEqual(["download-a"]);

    // Switching projects via resetEditorSession clears all project-scoped log state.
    resetEditorSession();
    const afterReset = useLogStore.getState();
    expect(afterReset.entries).toEqual([]);
    expect(afterReset.errorCount).toBe(0);
    expect(afterReset.warnCount).toBe(0);
    expect(afterReset.runningOps).toEqual({});
    expect(afterReset.runningOpEntries).toEqual({});
    expect(afterReset.latest).toBeNull();
    expect(afterReset.latestStickyUntil).toBe(0);
    expect(afterReset.ready).toBe(false);
    expect(afterReset.consoleOpen).toBe(false);

    // Seeding a fresh workspace also clears any active sticky window.
    useLogStore.getState().append(makeEntry({ id: "err-b", level: "error", message: "Sticky" }));
    expect(useLogStore.getState().latestStickyUntil).toBeGreaterThan(0);
    useLogStore.getState().seed([makeEntry({ id: "info-c", level: "info", message: "Fresh" })]);
    expect(useLogStore.getState().latestStickyUntil).toBe(0);
    expect(useLogStore.getState().latest?.id).toBe("info-c");
  });
});
