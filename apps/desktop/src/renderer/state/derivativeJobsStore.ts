// Shared renderer mirror of active background media derivative jobs (proxy,
// thumbnail, waveform, conform). Keyed by `${media_id}:${kind}` so adopting a
// cached file — which emits completion without a prior start — never decrements
// another media item's running job, and duplicate starts collapse cleanly.
//
// Ref-counted like `briefsStore.ts`: the first consumer subscribes to
// `MEDIA_JOB_EVENTS.*`, and the last consumer to leave tears down the IPC
// listeners and clears the active set.
import { useEffect } from "react";
import { create } from "zustand";
import { listen, type UnlistenFn } from "@/bridge/events";
import {
  derivativeJobsSnapshot,
  MEDIA_JOB_EVENTS,
  type MediaJobEvent,
} from "../ipc";

export interface DerivativeJobsState {
  /// Active `${media_id}:${kind}` keys currently running in the background.
  jobs: ReadonlySet<string>;
}

const EMPTY_JOBS: ReadonlySet<string> = new Set();

export const useDerivativeJobsStore = create<DerivativeJobsState>(() => ({
  jobs: EMPTY_JOBS,
}));

export function derivativeJobKey(job: MediaJobEvent): string {
  return `${job.media_id}:${job.kind}`;
}

/** Fold one `media:job_*` event into the active derivative set. */
export function applyDerivativeJobEvent(
  job: MediaJobEvent,
  started: boolean,
): void {
  const key = derivativeJobKey(job);
  useDerivativeJobsStore.setState((state) => {
    if (state.jobs.has(key) === started) return state;
    const next = new Set(state.jobs);
    if (started) next.add(key);
    else next.delete(key);
    return { jobs: next };
  });
}

let resetGeneration = 0;

/** Clear all tracked derivative jobs (used on project switch/close and tests). */
export function resetDerivativeJobs(): void {
  resetGeneration += 1;
  useDerivativeJobsStore.setState((state) =>
    state.jobs.size === 0 ? state : { jobs: EMPTY_JOBS },
  );
}

let consumers = 0;
let teardown: (() => void) | null = null;

function wire(): () => void {
  let disposed = false;
  const generation = resetGeneration;
  const unlisteners: UnlistenFn[] = [];
  // Keys that finished while the initial snapshot request is in flight must not
  // be resurrected when the older snapshot resolves.
  const settledDuringSnapshot = new Set<string>();
  let snapshotPending = true;

  const listenReady = Promise.allSettled([
    listen<MediaJobEvent>(MEDIA_JOB_EVENTS.started, (e) => {
      if (disposed) return;
      if (snapshotPending) settledDuringSnapshot.delete(derivativeJobKey(e.payload));
      applyDerivativeJobEvent(e.payload, true);
    }),
    listen<MediaJobEvent>(MEDIA_JOB_EVENTS.complete, (e) => {
      if (disposed) return;
      if (snapshotPending) settledDuringSnapshot.add(derivativeJobKey(e.payload));
      applyDerivativeJobEvent(e.payload, false);
    }),
    listen<MediaJobEvent>(MEDIA_JOB_EVENTS.error, (e) => {
      if (disposed) return;
      if (snapshotPending) settledDuringSnapshot.add(derivativeJobKey(e.payload));
      applyDerivativeJobEvent(e.payload, false);
    }),
  ]).then((results) => {
    for (const res of results) {
      if (res.status !== "fulfilled") continue;
      if (disposed) res.value();
      else unlisteners.push(res.value);
    }
  });

  // Subscribe before requesting the snapshot so no event falls in the gap,
  // matching `computeJobsStore.ts`.
  void listenReady.then(async () => {
    if (disposed || generation !== resetGeneration) {
      snapshotPending = false;
      return;
    }
    try {
      const snapshot = await derivativeJobsSnapshot();
      if (disposed || generation !== resetGeneration || !Array.isArray(snapshot)) {
        return;
      }
      const missing: string[] = [];
      for (const job of snapshot) {
        const key = derivativeJobKey(job);
        if (!settledDuringSnapshot.has(key)) missing.push(key);
      }
      if (missing.length > 0) {
        useDerivativeJobsStore.setState((state) => {
          let next: Set<string> | null = null;
          for (const key of missing) {
            if (!state.jobs.has(key)) {
              next ??= new Set(state.jobs);
              next.add(key);
            }
          }
          return next ? { jobs: next } : state;
        });
      }
    } catch {
      /* live events still keep the mirror current */
    } finally {
      snapshotPending = false;
      settledDuringSnapshot.clear();
    }
  });

  return () => {
    disposed = true;
    snapshotPending = false;
    settledDuringSnapshot.clear();
    for (const u of unlisteners) u();
    unlisteners.length = 0;
  };
}

/** Register a consumer of background derivative job liveness; call the returned
 *  function on teardown. */
export function acquireDerivativeJobs(): () => void {
  consumers += 1;
  if (consumers === 1) teardown = wire();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    consumers -= 1;
    if (consumers === 0) {
      teardown?.();
      teardown = null;
      resetDerivativeJobs();
    }
  };
}

/** Keep the derivative job mirror live while the calling component is mounted. */
export function useDerivativeJobsConsumer(enabled = true): void {
  useEffect(() => (enabled ? acquireDerivativeJobs() : undefined), [enabled]);
}

/** Count of background media derivative jobs currently running. */
export function usePendingDerivativesCount(): number {
  return useDerivativeJobsStore((s) => s.jobs.size);
}
