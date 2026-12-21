// Owns the cached, ordered list of live Pixi Filter instances for one layer's
// effect chain.

import type { Filter } from "pixi.js";
import type { EffectView } from "../../ipc";
import { resolveAnimated } from "../animated";
import { isEffectDisabled, overrideFor } from "./effectOverrides";
import { getDescriptor, type EffectDescriptor, type EffectFrameContext } from "./effectRegistry";
import { customDescriptor } from "./filters/customFilters";
import { customFilterId } from "../../../shared/filters/contract";
import { MASK_DEFAULTS, MASK_FIELDS } from "../../../shared/effects/mask";
import { HEAVY_EFFECT_KINDS, HEAVY_EFFECTS_PER_LAYER } from "../../../shared/effects/params";
import { MaskFilter, type MaskTarget, type MaskValues } from "./filters/MaskFilter";
import { FUSED_MEMBER_LIMIT, FUSED_UNIFORM_LIMIT, FusedPointFilter, fusedMemberCost, fusedMemberOf } from "./filters/shaderOps/FusedPointFilter";

interface Instance { id: string; kind: string; descriptor: EffectDescriptor; filter: Filter; }

/** A catalog kind's descriptor, or a project filter's once its programs are
 *  here (`customFilters.ts`). */
const describe = (kind: string): EffectDescriptor | null => getDescriptor(kind) ?? customDescriptor(kind);

export class EffectChain {
  private instances: Instance[] = [];
  private warned = new Set<string>();
  /// An effect with a mask draws through its MaskFilter (ADR 0176), kept by
  /// effect id while the effect keeps a mask.
  private masks = new Map<string, MaskFilter>();
  /// One pass per run of adjacent per-pixel effects, keyed by the run's
  /// positions in `instances` (emptied with every structural rebuild, so a
  /// position names one filter; effect ids from a project need not be unique);
  /// a run that no longer draws is destroyed.
  private fused = new Map<string, FusedPointFilter>();

  /** Returns the ordered, param-updated filter list for the current frame. */
  sync(views: EffectView[], tInLayerUs: number, input?: { effectId: string; tap: Filter }, clock?: EffectFrameContext["clock"]): Filter[] {
    // A chain past the heavy cap (a project written elsewhere; the command
    // layer refuses a ninth) draws only its first heavy effects, so one layer
    // cannot stall the GPU on every frame.
    let heavy = 0;
    const wanted = views.filter((v) => v.enabled && describe(v.kind) !== null && (!HEAVY_EFFECT_KINDS.has(v.kind) || ++heavy <= HEAVY_EFFECTS_PER_LAYER));
    if (heavy > HEAVY_EFFECTS_PER_LAYER && !this.warned.has("heavy-cap")) {
      this.warned.add("heavy-cap");
      console.warn(`[effects] ${heavy} heavy effects on one layer — only the first ${HEAVY_EFFECTS_PER_LAYER} draw`);
    }

    // Rebuild instance list only on a structural change: the id+kind
    // sequence, or a project filter's new version (a new descriptor).
    const sameStructure =
      wanted.length === this.instances.length &&
      wanted.every((v, i) => this.instances[i]!.id === v.id && this.instances[i]!.kind === v.kind && this.instances[i]!.descriptor === describe(v.kind));
    if (!sameStructure) {
      this.disposeFused();
      this.disposeMasks();
      for (const inst of this.instances) inst.filter.destroy();
      this.instances = wanted.map((v) => {
        const descriptor = describe(v.kind)!;
        return { id: v.id, kind: v.kind, descriptor, filter: descriptor.create() };
      });
    }

    // Warn once per unknown kind so authors learn the kind isn't in the
    // catalog. A project filter still loading (or failing) is not unknown.
    for (const v of views) {
      if (v.enabled && describe(v.kind) === null && customFilterId(v.kind) === null && !this.warned.has(v.kind)) {
        this.warned.add(v.kind);
        console.warn(`[effects] unknown effect kind "${v.kind}" — skipped`);
      }
    }

    for (let i = 0; i < this.instances.length; i++) {
      const inst = this.instances[i]!;
      const view = wanted[i]!;
      const descriptor = inst.descriptor;
      const spec = descriptor.params;
      for (const [key, paramSpec] of Object.entries(spec)) {
        const v = resolveAnimated(view.params[key], tInLayerUs, paramSpec.default);
        // Color-pick hover live-apply: a transient override (never recorded)
        // wins over the resolved track value for this frame only.
        paramSpec.apply(inst.filter, overrideFor(inst.id, key) ?? v);
      }
      descriptor.frame?.(inst.filter, { effectId: inst.id, tInLayerUs, asset: view.asset ?? null, ...(clock ? { clock } : {}) });
      const mask = view.mask;
      let masked = this.masks.get(inst.id);
      if (mask) {
        if (!masked) { masked = new MaskFilter(inst.filter); this.masks.set(inst.id, masked); }
        const values = { shape: mask.shape } as MaskValues;
        // A canvas drag previews through the transient overrides (`mask.<field>`).
        for (const f of MASK_FIELDS) values[f] = overrideFor(inst.id, `mask.${f}`) ?? resolveAnimated(mask[f], tInLayerUs, MASK_DEFAULTS[f]);
        masked.sync(values);
      } else if (masked) {
        masked.destroy();
        this.masks.delete(inst.id);
      }
    }
    const out = (i: Instance): Filter => this.masks.get(i.id) ?? i.filter;
    // Color-pick freeze: an override-disabled effect is excluded from THIS
    // frame's filter list but keeps its instance (no destroy/recompile churn).
    if (!input) return this.fuse(this.instances.flatMap((i, at) => isEffectDisabled(i.id) ? [] : [{ at, filter: out(i) }]));
    const filters = new Map(this.instances.map(i => [i.id, out(i)]));
    return views.flatMap(view => {
      const filter = filters.get(view.id);
      const out = filter && !isEffectDisabled(view.id) ? [filter] : [];
      // A disabled target still has an input: insert at its stored position,
      // after enabled upstream effects. The cached instances stay untouched.
      if (input?.effectId === view.id && describe(view.kind)) out.unshift(input.tap);
      return out;
    });
  }

  /// Draw each run of two or more adjacent per-pixel effects in one pass. A
  /// captured input (`sync`'s `input`) is drawn unfused: it reads the picture
  /// between two effects, which a fused pass never writes.
  private fuse(list: Array<{ at: number; filter: Filter }>): Filter[] {
    const out: Filter[] = [];
    const used = new Set<string>();
    let run: Array<{ at: number; filter: Filter }> = [];
    let cost = 0;
    const flush = () => {
      if (run.length === 1) out.push(run[0]!.filter);
      if (run.length > 1) {
        const key = run.map((r) => r.at).join(",");
        let pass = this.fused.get(key);
        if (!pass) { pass = new FusedPointFilter(run.map((r) => r.filter)); this.fused.set(key, pass); }
        used.add(key);
        out.push(pass);
      }
      run = [];
      cost = 0;
    };
    for (const entry of list) {
      const member = fusedMemberOf(entry.filter);
      if (member === null) { flush(); out.push(entry.filter); continue; }
      const c = fusedMemberCost(member);
      if (cost + c > FUSED_UNIFORM_LIMIT || run.length === FUSED_MEMBER_LIMIT) flush();
      run.push(entry);
      cost += c;
    }
    flush();
    for (const [key, pass] of this.fused) if (!used.has(key)) { pass.destroy(); this.fused.delete(key); }
    return out;
  }

  private disposeFused(): void {
    for (const pass of this.fused.values()) pass.destroy();
    this.fused.clear();
  }

  /// What this frame's masks measure against; set after `sync`, before the
  /// filters draw.
  setMaskTarget(target: MaskTarget | null): void {
    for (const m of this.masks.values()) m.setTarget(target);
  }

  get hasMask(): boolean { return this.masks.size > 0; }

  private disposeMasks(): void {
    for (const m of this.masks.values()) m.destroy();
    this.masks.clear();
  }

  dispose(): void {
    this.disposeFused();
    this.disposeMasks();
    for (const inst of this.instances) inst.filter.destroy();
    this.instances = [];
  }
}
