// The project's own filters as effect descriptors (ADR 0174). The summary
// names each filter's version (`FilterView.key`); a loader fetches its
// compiled programs (main's compile over IPC in the app, the programs an
// export read up front in the Worker), and preview repaints when one lands.
// Until a filter's programs are here, or when they do not compile, its
// effects pass through; an export waits for all of them before drawing.
import type { Filter } from "pixi.js";
import {
  CUSTOM_KIND_PREFIX, customFilterId, filterParamDecls, filterSeed, filterStoredSpecs, packFilterUniforms,
  type CompiledFilterView, type FilterParamDecl, type FilterView,
} from "../../../../shared/filters/contract";
import type { EffectDescriptor, EffectFrameContext } from "../effectRegistry";
import { CustomFilter } from "./CustomFilter";
import { frameIndexRound } from "../../../frames";

/** A loader's answer: the programs, or why there are none. */
export type CompiledFilterAnswer = CompiledFilterView | { key: string; errors: Array<{ message: string }> } | null;

type Entry =
  | { key: string; view: FilterView; state: "loading" }
  | { key: string; view: FilterView; state: "ready"; descriptor: EffectDescriptor; compiled: CompiledFilterView }
  | { key: string; view: FilterView; state: "failed"; reason: string };

const entries = new Map<string, Entry>();
const listeners = new Set<(filterId: string) => void>();
let loader: ((filterId: string) => Promise<CompiledFilterAnswer>) | null = defaultLoader();
/** Filters the preview stopped drawing after a lost device, by the version
 *  key they were drawn at: a new version of the filter draws again. */
const lost = new Map<string, string>();
const isLost = (id: string) => { const k = lost.get(id); return k !== undefined && entries.get(id)?.key === k; };
/** Filters drawn by the frame being composited and the one before it. */
let drawnNow = new Set<string>();
let drawnBefore = new Set<string>();

function defaultLoader(): ((filterId: string) => Promise<CompiledFilterAnswer>) | null {
  const api = (globalThis as { window?: { api?: { filters?: { compiled?: (id: string) => Promise<CompiledFilterAnswer> } } } }).window?.api?.filters;
  return api?.compiled ? (id) => api.compiled!(id) : null;
}

/** Installs how a filter's programs are fetched (the IPC read in the app,
 *  the export's prepared set in the Worker, a stub in tests). */
export function setCustomFilterLoader(load: ((filterId: string) => Promise<CompiledFilterAnswer>) | null): void {
  loader = load;
  entries.clear();
}

/** Called with a filter id when its programs land or fail. */
export function onCustomFilterChange(fn: (filterId: string) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const notify = (id: string) => { for (const fn of listeners) fn(id); };

function load(id: string, view: FilterView): Promise<void> {
  const entry: Entry = { key: view.key, view, state: "loading" };
  entries.set(id, entry);
  const settle = (next: Entry) => {
    // A newer version took the slot while this one loaded: drop this one.
    if (entries.get(id) !== entry) return;
    entries.set(id, next);
    notify(id);
  };
  if (!loader) {
    settle({ key: view.key, view, state: "failed", reason: "no filter loader" });
    return Promise.resolve();
  }
  return loader(id).then((answer) => {
    if (!answer) settle({ key: view.key, view, state: "failed", reason: "the project holds no such filter" });
    else if (answer.key !== view.key) settle({ key: view.key, view, state: "failed", reason: "the filter changed while it compiled" });
    else if ("errors" in answer) settle({ key: view.key, view, state: "failed", reason: answer.errors[0]?.message ?? "it does not compile" });
    else settle({ key: view.key, view: entry.view, state: "ready", descriptor: describe(id, entry.view, answer), compiled: answer });
  }, (e: unknown) => settle({ key: view.key, view, state: "failed", reason: e instanceof Error ? e.message : String(e) }));
}

/** Follows the project's filters: a new version loads, a removed filter is
 *  forgotten. A version whose load failed only for a lost race loads again. */
export function syncCustomFilters(filters: Readonly<Record<string, FilterView>> | undefined): void {
  const next = filters ?? {};
  for (const id of [...entries.keys()]) if (!Object.hasOwn(next, id)) entries.delete(id);
  for (const set of [drawnNow, drawnBefore, savedNow, savedBefore]) for (const id of [...set]) if (!Object.hasOwn(next, id)) set.delete(id);
  for (const [id, view] of Object.entries(next)) {
    const cur = entries.get(id);
    // The same programs with other params or name (a new default, a range):
    // the descriptor is rebuilt from the programs already here.
    if (cur?.state === "ready" && cur.key === view.key) {
      if (JSON.stringify([cur.view.name, cur.view.params]) !== JSON.stringify([view.name, view.params])) {
        entries.set(id, { ...cur, view, descriptor: describe(id, view, cur.compiled) });
        notify(id);
      }
      continue;
    }
    if (cur?.state === "loading" && cur.key === view.key) { cur.view = view; continue; }
    if (cur && cur.key === view.key && !(cur.state === "failed" && cur.reason === "the filter changed while it compiled")) continue;
    void load(id, view);
  }
}

/** Loads the listed filters and waits for them; answers the ids that are
 *  not drawable, with why (the export refuses on any). */
export async function ensureCustomFilters(filters: Readonly<Record<string, FilterView>>, ids: readonly string[]): Promise<Array<{ id: string; reason: string }>> {
  const pending: Promise<void>[] = [];
  for (const id of ids) {
    const view = Object.hasOwn(filters, id) ? filters[id] : undefined;
    if (!view) continue;
    const cur = entries.get(id);
    if (!cur || cur.key !== view.key) pending.push(load(id, view));
  }
  await Promise.all(pending);
  const out: Array<{ id: string; reason: string }> = [];
  for (const id of ids) {
    const e = entries.get(id);
    if (!Object.hasOwn(filters, id)) out.push({ id, reason: "the project holds no such filter" });
    else if (!e || e.state === "loading") out.push({ id, reason: "it did not load" });
    else if (e.state === "failed") out.push({ id, reason: e.reason });
  }
  return out;
}

/** The descriptor a `custom.<id>` kind draws with, or null while its
 *  programs load, when they failed, or after a lost device disabled it. */
export function customDescriptor(kind: string): EffectDescriptor | null {
  const id = customFilterId(kind);
  if (id === null || isLost(id)) return null;
  const e = entries.get(id);
  return e?.state === "ready" ? e.descriptor : null;
}

/** Why a `custom.<id>` kind is not drawn now, or null when it is (or is
 *  not a custom kind, or is still loading). */
export function customFilterProblem(kind: string): string | null {
  const id = customFilterId(kind);
  if (id === null) return null;
  if (isLost(id)) return "disabled after the GPU device was lost";
  const e = entries.get(id);
  return e?.state === "failed" ? e.reason : null;
}

let savedNow = new Set<string>();
let savedBefore = new Set<string>();

/** Marks the start of a composited frame (`Compositor.compositeFrame`). */
export function beginCustomFilterFrame(): void {
  savedNow = drawnNow;
  savedBefore = drawnBefore;
  drawnBefore = drawnNow;
  drawnNow = new Set();
}

/** The frame kept the scene it had (hidden preview, a held scene): the
 *  filters that scene draws are still the ones on screen. */
export function holdCustomFilterFrame(): void {
  drawnBefore = savedBefore;
  drawnNow = new Set([...savedNow, ...drawnNow]);
}

/** After a lost device: stops drawing every filter the last frames drew,
 *  for the rest of the session, and answers them with their names. */
export function disableDrawnCustomFilters(): Array<{ id: string; name: string }> {
  // Only filters the project still holds: a removed one cannot be the cause.
  const ids = [...new Set([...drawnBefore, ...drawnNow])].filter((id) => entries.has(id));
  for (const id of ids) { const k = entries.get(id)?.key; if (k !== undefined) lost.set(id, k); }
  drawnNow = new Set();
  drawnBefore = new Set();
  for (const id of ids) notify(id);
  return ids.map((id) => ({ id, name: entries.get(id)?.view.name ?? id }));
}

/** Forgets every filter and every lost-device disable (tests, a new loader). */
export function clearCustomFilters(): void {
  entries.clear();
  lost.clear();
  drawnNow = new Set();
  drawnBefore = new Set();
}

/** Values the effect chain applied this frame, by stored key. */
const values = new WeakMap<Filter, Map<string, number>>();

function describe(id: string, view: FilterView, compiled: CompiledFilterView): EffectDescriptor {
  const decls: FilterParamDecl[] = filterParamDecls(view.params);
  const specs = filterStoredSpecs(view.params);
  const packed = new Float32Array(packFilterUniforms(decls, () => 0, { time_s: 0, frame: 0, width: 0, height: 0, seed: 0 }).length);
  return {
    kind: CUSTOM_KIND_PREFIX + id,
    nameI18nKey: "effects.custom.name",
    category: "stylize",
    create: () => {
      const f = new CustomFilter(compiled);
      values.set(f, new Map());
      return f;
    },
    params: Object.fromEntries(Object.entries(specs).map(([key, s]) => [key, {
      default: s.default, range: s.range, ...(s.step !== undefined ? { step: s.step } : {}),
      apply: (f: Filter, v: number) => { values.get(f)?.set(key, v); },
    }])),
    frame: (f: Filter, ctx: EffectFrameContext) => {
      drawnNow.add(id);
      const own = values.get(f);
      const clock = ctx.clock;
      const tUs = clock ? clock.tUs : ctx.tInLayerUs;
      // The composition clock, so preview and export draw the same frame.
      const frame = clock ? frameIndexRound(clock.tUs, clock.fpsNum, clock.fpsDen) : 0;
      packFilterUniforms(decls, (k) => own?.get(k) ?? specs[k]?.default ?? 0, {
        time_s: tUs / 1_000_000, frame, seed: filterSeed(ctx.effectId), width: 0, height: 0,
      }, packed);
      (f as CustomFilter).setUniforms(packed);
    },
    fidelity: "precision-reduced",
    colorspace: "display-gamma",
  };
}
