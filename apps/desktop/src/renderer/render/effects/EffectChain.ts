// Owns the cached, ordered list of live Pixi Filter instances for one layer's
// effect chain.

import type { Filter } from "pixi.js";
import type { EffectView } from "../../ipc";
import { resolveAnimated } from "../animated";
import { isEffectDisabled, overrideFor } from "./effectOverrides";
import { getDescriptor, type EffectDescriptor, type EffectFrameContext } from "./effectRegistry";
import { customDescriptor } from "./filters/customFilters";
import { customFilterId } from "../../../shared/filters/contract";

interface Instance { id: string; kind: string; descriptor: EffectDescriptor; filter: Filter; }

/** A catalog kind's descriptor, or a project filter's once its programs are
 *  here (`customFilters.ts`). */
const describe = (kind: string): EffectDescriptor | null => getDescriptor(kind) ?? customDescriptor(kind);

export class EffectChain {
  private instances: Instance[] = [];
  private warned = new Set<string>();

  /** Returns the ordered, param-updated filter list for the current frame. */
  sync(views: EffectView[], tInLayerUs: number, input?: { effectId: string; tap: Filter }, clock?: EffectFrameContext["clock"]): Filter[] {
    const wanted = views.filter((v) => v.enabled && describe(v.kind) !== null);

    // Rebuild instance list only on a structural change: the id+kind
    // sequence, or a project filter's new version (a new descriptor).
    const sameStructure =
      wanted.length === this.instances.length &&
      wanted.every((v, i) => this.instances[i]!.id === v.id && this.instances[i]!.kind === v.kind && this.instances[i]!.descriptor === describe(v.kind));
    if (!sameStructure) {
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
    }
    // Color-pick freeze: an override-disabled effect is excluded from THIS
    // frame's filter list but keeps its instance (no destroy/recompile churn).
    if (!input) return this.instances.flatMap(i => isEffectDisabled(i.id) ? [] : [i.filter]);
    const filters = new Map(this.instances.map(i => [i.id, i.filter]));
    return views.flatMap(view => {
      const filter = filters.get(view.id);
      const out = filter && !isEffectDisabled(view.id) ? [filter] : [];
      // A disabled target still has an input: insert at its stored position,
      // after enabled upstream effects. The cached instances stay untouched.
      if (input?.effectId === view.id && describe(view.kind)) out.unshift(input.tap);
      return out;
    });
  }

  dispose(): void {
    for (const inst of this.instances) inst.filter.destroy();
    this.instances = [];
  }
}
