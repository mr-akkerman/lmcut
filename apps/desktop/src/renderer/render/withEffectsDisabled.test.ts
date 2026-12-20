// @vitest-environment node
import { describe, expect, it } from "vitest";
import { withEffectsDisabled } from "./captionBurn";
import { stillLabel } from "../app/stillsSheet";
import type { ProjectSummary } from "../ipc";

const summary = {
  root_id: "r",
  compositions: {
    r: { tracks: [{ layers: [
      { id: "a", effects: [{ id: "e1", kind: "vignette", enabled: true, params: {} }, { id: "e2", kind: "glow", enabled: true, params: {} }] },
      { id: "b", effects: [] },
    ] }] },
    g: { tracks: [{ layers: [{ id: "c", effects: [{ id: "e3", kind: "blur", enabled: true, params: {} }] }] }] },
  },
} as unknown as ProjectSummary;
const effectsOf = (s: ProjectSummary, comp: string, layer: number) =>
  (s.compositions[comp]!.tracks[0]!.layers[layer]!.effects).map((e) => [e.id, e.enabled]);

describe("withEffectsDisabled", () => {
  it("switches off exactly the named effects, in any composition, without touching the input", () => {
    const out = withEffectsDisabled(summary, new Set(["e2", "e3"]));
    expect(effectsOf(out, "r", 0)).toEqual([["e1", true], ["e2", false]]);
    expect(effectsOf(out, "g", 0)).toEqual([["e3", false]]);
    expect(out.compositions.r!.tracks[0]!.layers[1]).toBe(summary.compositions.r!.tracks[0]!.layers[1]);
    expect(effectsOf(summary, "r", 0)).toEqual([["e1", true], ["e2", true]]);
    expect(withEffectsDisabled(summary, new Set())).toBe(summary);
  });

  it("labels compare sides and skipped effects", () => {
    expect(stillLabel(1_500_000)).toBe("1.50 s");
    expect(stillLabel(1_500_000, undefined, "before")).toBe("1.50 s · before");
    expect(stillLabel(0, ["effects"], "after")).toBe("0.00 s · after · effects off");
  });
});
