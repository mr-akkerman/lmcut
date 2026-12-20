// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { AlphaFilter, BlurFilter } from "pixi.js";
import type { EffectView } from "../../ipc";
import { EffectChain } from "./EffectChain";
import { HEAVY_EFFECTS_PER_LAYER } from "../../../shared/effects/params";
import { getDescriptor } from "./effectRegistry";
import {
  resetEffectOverrides,
  setEffectDisabled,
  setTransientOverrides,
} from "./effectOverrides";

afterEach(resetEffectOverrides);

const blur = (id: string, strength: number): EffectView => ({
  id, kind: "blur", enabled: true, params: { strength: { mode: "Static", value: strength } },
});

// Uniform layout per ChromaKeyFilter's chromaUniforms UniformGroup.
function uKey(filter: unknown): Float32Array {
  return (filter as { resources: { chromaUniforms: { uniforms: { uKey: Float32Array } } } })
    .resources.chromaUniforms.uniforms.uKey;
}

const chromaView = (id: string): EffectView => ({
  id,
  kind: "chromakey",
  enabled: true,
  params: { keyR: { mode: "Static", value: 0.1 } },
});

describe("EffectChain", () => {
  it.each([true, false])('taps before the target at its stored position (enabled=%s), then restores the cached chain', enabled => {
    const chain = new EffectChain();
    const views = [blur('before', 2), { ...chromaView('key'), enabled }, blur('after', 3)];
    const normal = chain.sync(views, 0);
    const tap = new AlphaFilter();
    const captured = chain.sync(views, 0, { effectId: 'key', tap });
    expect(captured).toEqual([normal[0], tap, ...normal.slice(1)]);
    expect(chain.sync(views, 0)).toEqual(normal);
    tap.destroy(); chain.dispose();
  });

  it("hands each enabled effect its frame context on every sync, not only when built", () => {
    const frame = vi.spyOn(getDescriptor("lut")!, "frame").mockImplementation(() => {});
    try {
      const chain = new EffectChain();
      const asset = { media_id: "lut-1" };
      const views: EffectView[] = [
        { id: "l1", kind: "lut", enabled: true, params: {}, asset } as EffectView,
        { id: "l2", kind: "lut", enabled: false, params: {} } as EffectView,
      ];
      const clock = { tUs: 1_500_000, fpsNum: 30, fpsDen: 1 };
      const [f] = chain.sync(views, 250_000, undefined, clock);
      chain.sync(views, 500_000);
      expect(frame).toHaveBeenCalledTimes(2);
      expect(frame).toHaveBeenNthCalledWith(1, f, { effectId: "l1", tInLayerUs: 250_000, asset, clock });
      expect(frame).toHaveBeenNthCalledWith(2, f, { effectId: "l1", tInLayerUs: 500_000, asset });
      chain.dispose();
    } finally {
      frame.mockRestore();
    }
  });

  it("builds one BlurFilter and applies the resolved strength", () => {
    const chain = new EffectChain();
    const filters = chain.sync([blur("a", 5)], 0);
    expect(filters).toHaveLength(1);
    expect((filters[0] as BlurFilter).strength).toBe(5);
  });
  it("reuses the same instance across syncs (no rebuild on param-only change)", () => {
    const chain = new EffectChain();
    const f1 = chain.sync([blur("a", 5)], 0)[0];
    const f2 = chain.sync([blur("a", 9)], 0)[0];
    expect(f2).toBe(f1);
    expect((f2 as BlurFilter).strength).toBe(9);
  });
  it("disabled effects are excluded; unknown kinds skipped", () => {
    const chain = new EffectChain();
    const disabled: EffectView = { ...blur("a", 5), enabled: false };
    const unknown: EffectView = { id: "u", kind: "nope", enabled: true, params: {} };
    expect(chain.sync([disabled, unknown], 0)).toHaveLength(0);
  });
  it("draws only the first heavy effects of a chain past the cap, light ones all", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const chain = new EffectChain();
    const views = [
      ...Array.from({ length: HEAVY_EFFECTS_PER_LAYER + 2 }, (_, i) => blur(`b${i}`, i + 1)),
      chromaView("light"),
    ];
    const filters = chain.sync(views, 0);
    expect(filters).toHaveLength(HEAVY_EFFECTS_PER_LAYER + 1);
    expect(filters.filter((f) => f instanceof BlurFilter).map((f) => (f as BlurFilter).strength))
      .toEqual(Array.from({ length: HEAVY_EFFECTS_PER_LAYER }, (_, i) => i + 1));
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe("EffectChain × effectOverrides", () => {
  it("transient override wins over the resolved param value", () => {
    const chain = new EffectChain();
    const filters = chain.sync([chromaView("E1")], 0);
    expect(filters).toHaveLength(1);
    expect(uKey(filters[0]!)[0]).toBeCloseTo(0.1);
    setTransientOverrides("E1", { keyR: 0.9 });
    const again = chain.sync([chromaView("E1")], 0);
    expect(uKey(again[0]!)[0]).toBeCloseTo(0.9);
    chain.dispose();
  });
  it("disabled effect is excluded from the returned filter list without a rebuild", () => {
    const chain = new EffectChain();
    const before = chain.sync([chromaView("E1")], 0);
    setEffectDisabled("E1", true);
    expect(chain.sync([chromaView("E1")], 0)).toHaveLength(0);
    setEffectDisabled("E1", false);
    const after = chain.sync([chromaView("E1")], 0);
    // Same instance — exclusion is a return-filter, not a structural rebuild.
    expect(after[0]).toBe(before[0]);
    chain.dispose();
  });
  it("a literal-0 override wins (?? not ||): pure-green hover sets keyR=0", () => {
    const chain = new EffectChain();
    chain.sync([chromaView("E1")], 0); // chromaView's keyR Static is 0.1
    setTransientOverrides("E1", { keyR: 0 });
    const filters = chain.sync([chromaView("E1")], 0);
    expect(uKey(filters[0]!)[0]).toBe(0);
    chain.dispose();
  });
});
