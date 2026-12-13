// @vitest-environment jsdom
// Shared media derivative jobs mirror (`state/derivativeJobsStore.ts`):
// identity-keyed event folding, ref-counted IPC listener lifecycle, async
// teardown safety, and project-switch reset via `resetEditorSession()`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MEDIA_JOB_EVENTS, type MediaJobEvent } from "../ipc";

type Handler = (event: { payload: MediaJobEvent }) => void;

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, Set<Handler>>(),
  listen: vi.fn<(name: string, handler: Handler) => Promise<() => void>>(),
  invoke: vi.fn<() => Promise<unknown>>(),
  unlistenCount: 0,
}));

vi.mock("@/bridge/events", () => ({
  listen: (name: string, handler: Handler) => mocks.listen(name, handler),
}));

vi.mock("@/bridge/ipc", () => ({
  invoke: (...args: unknown[]) => mocks.invoke(...(args as [])),
}));

import {
  acquireDerivativeJobs,
  applyDerivativeJobEvent,
  resetDerivativeJobs,
  useDerivativeJobsStore,
} from "./derivativeJobsStore";
import { resetEditorSession } from "./editorSessionReset";

function emit(name: string, payload: MediaJobEvent): void {
  const set = mocks.handlers.get(name);
  if (!set) return;
  for (const handler of [...set]) handler({ payload });
}

beforeEach(() => {
  mocks.handlers.clear();
  mocks.unlistenCount = 0;
  mocks.invoke.mockReset().mockResolvedValue([]);
  mocks.listen.mockReset().mockImplementation(async (name: string, handler: Handler) => {
    let set = mocks.handlers.get(name);
    if (!set) {
      set = new Set();
      mocks.handlers.set(name, set);
    }
    set.add(handler);
    return () => {
      mocks.unlistenCount += 1;
      mocks.handlers.get(name)?.delete(handler);
    };
  });
  resetDerivativeJobs();
});

afterEach(() => {
  resetDerivativeJobs();
});

describe("derivativeJobsStore", () => {
  it("tracks jobs by media_id:kind so cached completions and duplicate starts stay accurate", () => {
    applyDerivativeJobEvent({ media_id: "m1", kind: "waveform" }, true);
    applyDerivativeJobEvent({ media_id: "m1", kind: "waveform" }, true);
    applyDerivativeJobEvent({ media_id: "m2", kind: "conform" }, false);
    expect(useDerivativeJobsStore.getState().jobs.size).toBe(1);

    applyDerivativeJobEvent({ media_id: "m1", kind: "proxy" }, true);
    expect(useDerivativeJobsStore.getState().jobs.size).toBe(2);

    applyDerivativeJobEvent({ media_id: "m1", kind: "waveform" }, false);
    expect(useDerivativeJobsStore.getState().jobs.size).toBe(1);

    applyDerivativeJobEvent({ media_id: "m1", kind: "proxy" }, false);
    expect(useDerivativeJobsStore.getState().jobs.size).toBe(0);
  });

  it("shares one subscription across concurrent consumers and tears down on last release", async () => {
    const releaseA = acquireDerivativeJobs();
    const releaseB = acquireDerivativeJobs();
    await Promise.resolve();
    await Promise.resolve();

    // Only the first consumer subscribes (started, complete, error).
    expect(mocks.listen).toHaveBeenCalledTimes(3);

    emit(MEDIA_JOB_EVENTS.started, { media_id: "clip-a", kind: "proxy" });
    expect(useDerivativeJobsStore.getState().jobs.size).toBe(1);

    // Releasing the first consumer keeps the shared subscription and state alive.
    releaseA();
    releaseA(); // idempotent
    expect(mocks.unlistenCount).toBe(0);
    expect(useDerivativeJobsStore.getState().jobs.size).toBe(1);

    // Releasing the final consumer tears down all listeners and clears jobs.
    releaseB();
    expect(mocks.unlistenCount).toBe(3);
    expect(useDerivativeJobsStore.getState().jobs.size).toBe(0);
  });

  it("cleans up listeners that resolve after the consumer has already released", async () => {
    const resolvers: Array<() => void> = [];
    mocks.listen.mockImplementation(
      () =>
        new Promise<() => void>((resolve) => {
          resolvers.push(() => {
            resolve(() => {
              mocks.unlistenCount += 1;
            });
          });
        }),
    );

    const release = acquireDerivativeJobs();
    expect(mocks.listen).toHaveBeenCalledTimes(3);

    // Release before any `listen` promise resolves.
    release();
    for (const resolve of resolvers) resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(mocks.unlistenCount).toBe(3);
  });

  it("clears pending derivative jobs on resetEditorSession without detaching active listeners", async () => {
    const release = acquireDerivativeJobs();
    await Promise.resolve();
    await Promise.resolve();

    emit(MEDIA_JOB_EVENTS.started, { media_id: "old-proj", kind: "thumbnails" });
    expect(useDerivativeJobsStore.getState().jobs.size).toBe(1);

    resetEditorSession();
    expect(useDerivativeJobsStore.getState().jobs.size).toBe(0);

    // Subsequent events from the incoming workspace are still received.
    emit(MEDIA_JOB_EVENTS.started, { media_id: "new-proj", kind: "waveform" });
    expect(useDerivativeJobsStore.getState().jobs.size).toBe(1);

    release();
  });

  it("hydrates open-time running jobs from derivative_jobs_snapshot without resurrecting jobs that completed in flight", async () => {
    let resolveSnapshot!: (jobs: MediaJobEvent[]) => void;
    let markSnapshotRequested!: () => void;
    const snapshotRequested = new Promise<void>((resolve) => {
      markSnapshotRequested = resolve;
    });
    mocks.invoke.mockImplementationOnce(
      () =>
        new Promise<MediaJobEvent[]>((resolve) => {
          resolveSnapshot = resolve;
          markSnapshotRequested();
        }),
    );

    const release = acquireDerivativeJobs();
    await snapshotRequested;

    // Job `m1:waveform` completes while the initial snapshot is still in flight.
    emit(MEDIA_JOB_EVENTS.complete, { media_id: "m1", kind: "waveform" });

    resolveSnapshot([
      { media_id: "m1", kind: "proxy" },
      { media_id: "m1", kind: "waveform" },
    ]);

    await vi.waitFor(() => {
      expect([...useDerivativeJobsStore.getState().jobs]).toEqual(["m1:proxy"]);
    });
    release();
  });
});
