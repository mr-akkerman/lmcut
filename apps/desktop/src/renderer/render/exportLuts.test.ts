// The LUTs an export draws include a Group layer's own chain, and an item
// that is gone, not a LUT, or unavailable stops the export by name.
import { describe, expect, it } from "vitest";
import type { ProjectSummary } from "../ipc";
import { collectLutMediaIds, unavailableExportLut } from "./exportLuts";

const lut = (media_id: string, enabled = true) => ({ id: `fx-${media_id}`, kind: "lut", enabled, params: {}, asset: { media_id } });
const layer = (id: string, params: Record<string, unknown>, effects: unknown[] = []) => ({ id, label: null, t_start_us: 0, t_end_us: 1_000_000, enabled: true, locked: false, params, effects });
const comp = (id: string, layers: unknown[]) => ({ id, label: null, width: 64, height: 64, fps_num: 30, fps_den: 1, duration_us: 1_000_000, tracks: [{ id: `t-${id}`, label: null, enabled: true, locked: false, role: "Free", layers }], markers: [], transitions: [], links: [] });

function project(media: Array<{ id: string; kind: string; available?: boolean; label: string }>): ProjectSummary {
  const inner = comp("inner", [layer("clip", { kind: "Color", color: { r: 0, g: 0, b: 0, a: 255 } }, [lut("in-group")])]);
  const root = comp("root", [
    layer("group", { kind: "CompositionRef", composition_id: "inner", src_in_us: 0 }, [lut("on-group")]),
    layer("off", { kind: "Color", color: { r: 0, g: 0, b: 0, a: 255 } }, [lut("disabled", false)]),
  ]);
  return { project_id: "p", root_id: "root", compositions: { root, inner }, media } as unknown as ProjectSummary;
}

describe("exportLuts", () => {
  it("collects the enabled lut effects of leaves and of Group layers", () => {
    expect(collectLutMediaIds(project([])).sort()).toEqual(["in-group", "on-group"]);
  });

  it("names the first LUT whose item is gone, not a LUT or unavailable", () => {
    const ok = [{ id: "in-group", kind: "Lut", label: "A" }, { id: "on-group", kind: "Lut", label: "B" }];
    expect(unavailableExportLut(project(ok))).toBeNull();
    expect(unavailableExportLut(project([ok[0]!, { ...ok[1]!, available: false }]))).toBe("B");
    expect(unavailableExportLut(project([ok[0]!, { ...ok[1]!, kind: "Image" }]))).toBe("B");
    expect(unavailableExportLut(project([ok[0]!]))).toBe("on-group");
  });
});
