// The renderer's project filters: programs load by id and are drawn only at
// the version the summary names; new defaults on the same programs rebuild
// the descriptor without a reload; a lost device disables the drawn versions,
// and a new version draws again.
import { afterEach, describe, expect, it } from "vitest";
import {
  beginCustomFilterFrame, clearCustomFilters, holdCustomFilterFrame, customDescriptor, customFilterProblem, disableDrawnCustomFilters,
  ensureCustomFilters, onCustomFilterChange, setCustomFilterLoader, syncCustomFilters, type CompiledFilterAnswer,
} from "./customFilters";
import type { FilterView } from "../../../../shared/filters/contract";

const ID = "00000000-0000-4000-8000-00000000000a";
const KIND = `custom.${ID}`;
const view = (key: string, dflt = 0.5, name = "Warm"): FilterView => ({ name, revision: 1, key, params: { amount: { kind: "number", default: dflt, range: [0, 1] } } });
const programs = (key: string): CompiledFilterAnswer => ({ key, wgsl: "w", glsl: "g" });
// The loader's answer settles over a few microtasks; no timer is involved.
const tick = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

afterEach(() => { setCustomFilterLoader(null); clearCustomFilters(); });

describe("customFilters", () => {
  it("draws a filter once its programs at the summary's version land, and notifies", async () => {
    const asked: string[] = [];
    setCustomFilterLoader(async (id) => { asked.push(id); return programs("k1"); });
    const changed: string[] = [];
    const stop = onCustomFilterChange((id) => changed.push(id));
    syncCustomFilters({ [ID]: view("k1") });
    expect(customDescriptor(KIND)).toBeNull();
    await tick();
    expect(customDescriptor(KIND)?.params.amount?.default).toBe(0.5);
    expect(changed).toEqual([ID]);
    syncCustomFilters({ [ID]: view("k1") });
    expect(asked).toEqual([ID]);
    stop();
  });

  it("refuses programs of another version and a filter that does not compile, with why", async () => {
    setCustomFilterLoader(async () => programs("old"));
    expect(await ensureCustomFilters({ [ID]: view("k1") }, [ID])).toEqual([{ id: ID, reason: expect.stringMatching(/changed/) }]);
    setCustomFilterLoader(async () => ({ key: "k1", errors: [{ message: "line 1:2: bad" }] }));
    expect(await ensureCustomFilters({ [ID]: view("k1") }, [ID])).toEqual([{ id: ID, reason: "line 1:2: bad" }]);
    expect(customDescriptor(KIND)).toBeNull();
    expect(customFilterProblem(KIND)).toBe("line 1:2: bad");
  });

  it("rebuilds the descriptor for new defaults on the same programs without a reload", async () => {
    let loads = 0;
    setCustomFilterLoader(async () => { loads++; return programs("k1"); });
    syncCustomFilters({ [ID]: view("k1", 0.5) });
    await tick();
    syncCustomFilters({ [ID]: view("k1", 0.9) });
    expect(customDescriptor(KIND)?.params.amount?.default).toBe(0.9);
    expect(loads).toBe(1);
  });

  it("forgets a filter two drawn frames without it later, and one the project no longer holds", async () => {
    setCustomFilterLoader(async () => programs("k1"));
    syncCustomFilters({ [ID]: view("k1") });
    await tick();
    const d = customDescriptor(KIND)!;
    beginCustomFilterFrame();
    d.frame!({ setUniforms: () => {} } as never, { effectId: "fx", tInLayerUs: 0 } as never);
    beginCustomFilterFrame();
    beginCustomFilterFrame();
    expect(disableDrawnCustomFilters()).toEqual([]);
    beginCustomFilterFrame();
    d.frame!({ setUniforms: () => {} } as never, { effectId: "fx", tInLayerUs: 0 } as never);
    syncCustomFilters({});
    expect(disableDrawnCustomFilters()).toEqual([]);
  });

  it("disables the versions the last frames drew after a lost device; a held frame keeps them; a new version draws again", async () => {
    setCustomFilterLoader(async (id) => programs(id === ID ? "k1" : "k2"));
    syncCustomFilters({ [ID]: view("k1") });
    await tick();
    const d = customDescriptor(KIND)!;
    beginCustomFilterFrame();
    // A frame drawing the filter, then two frames that keep that scene.
    d.frame!({ setUniforms: () => {} } as never, { effectId: "fx", tInLayerUs: 0 } as never);
    beginCustomFilterFrame(); holdCustomFilterFrame();
    beginCustomFilterFrame(); holdCustomFilterFrame();
    expect(disableDrawnCustomFilters()).toEqual([{ id: ID, name: "Warm" }]);
    expect(customDescriptor(KIND)).toBeNull();
    expect(customFilterProblem(KIND)).toMatch(/GPU device was lost/);
    setCustomFilterLoader(async () => programs("k3"));
    syncCustomFilters({ [ID]: view("k3") });
    await tick();
    expect(customDescriptor(KIND)).not.toBeNull();
  });
});
