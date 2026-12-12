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
import { MEDIA_JOB_EVENTS, type MediaJobEvent } from "../ipc";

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

/** Clear all tracked derivative jobs (used on project switch/close and tests). */
export function resetDerivativeJobs(): void {
  useDerivativeJobsStore.setState((state) =>
    state.jobs.size === 0 ? state : { jobs: EMPTY_JOBS },
  );
}

let consumers = 0;
let teardown: (() => void) | null = null;

function wire(): () => void {
  let disposed = false;
  const unlisteners: UnlistenFn[] = [];

  void Promise.allSettled([
    listen<MediaJobEvent>(MEDIA_JOB_EVENTS.started, (e) => {
      if (!disposed) applyDerivativeJobEvent(e.payload, true);
    }),
    listen<MediaJobEvent>(MEDIA_JOB_EVENTS.complete, (e) => {
      if (!disposed) applyDerivativeJobEvent(e.payload, false);
    }),
    listen<MediaJobEvent>(MEDIA_JOB_EVENTS.error, (e) => {
      if (!disposed) applyDerivativeJobEvent(e.payload, false);
    }),
  ]).then((results) => {
    for (const res of results) {
      if (res.status !== "fulfilled") continue;
      if (disposed) res.value();
      else unlisteners.push(res.value);
    }
  });

  return () => {
    disposed = true;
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
