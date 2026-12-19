// The filters an export draws include a Group layer's own chain; each one's
// programs must be there, match the summary's version and compile, or the
// export stops by the filter's name. A preview_filter draft is drawn from its
// own programs, appended to its layer once.
import { describe, expect, it } from "vitest";
import type { ProjectSummary } from "../ipc";
import { collectCustomFilterIds, compiledExportFilters, withDraftFilter, type DraftFilter } from "./exportFilters";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const fx = (filter: string, enabled = true, id = `fx-${filter}`) => ({ id, kind: `custom.${filter}`, enabled, params: {} });
const layer = (id: string, params: Record<string, unknown>, effects: unknown[] = []) => ({ id, label: null, t_start_us: 0, t_end_us: 1_000_000, enabled: true, locked: false, params, effects });
const comp = (id: string, layers: unknown[]) => ({ id, label: null, width: 64, height: 64, fps_num: 30, fps_den: 1, duration_us: 1_000_000, tracks: [{ id: `t-${id}`, label: null, enabled: true, locked: false, role: "Free", layers }], markers: [], transitions: [], links: [] });
const color = { kind: "Color", color: { r: 0, g: 0, b: 0, a: 255 } };
const view = (name: string, key: string) => ({ name, revision: 1, key, params: {} });

function project(): ProjectSummary {
  const inner = comp("inner", [layer("clip", color, [fx(A)])]);
  const root = comp("root", [
    layer("group", { kind: "CompositionRef", composition_id: "inner", src_in_us: 0 }, [fx(B)]),
    layer("off", color, [fx("00000000-0000-4000-8000-00000000000c", false)]),
  ]);
  return { project_id: "p", root_id: "root", compositions: { root, inner }, media: [], filters: { [A]: view("Warm", "ka"), [B]: view("Grain", "kb") } } as unknown as ProjectSummary;
}
const programs = (key: string) => ({ key, wgsl: "w", glsl: "g" });

describe("exportFilters", () => {
  it("collects the enabled custom effects of leaves and of Group layers", () => {
    expect(collectCustomFilterIds(project()).sort()).toEqual([A, B]);
  });

  it("answers every filter's programs when each matches its version and compiles", async () => {
    const out = await compiledExportFilters(project(), {}, async (id) => programs(id === A ? "ka" : "kb"));
    expect(Object.keys(out).sort()).toEqual([A, B]);
  });

  it("stops on a filter that is missing, changed or does not compile, by name", async () => {
    await expect(compiledExportFilters(project(), {}, async (id) => (id === A ? null : programs("kb")))).rejects.toThrow(/"Warm".*no such filter/);
    await expect(compiledExportFilters(project(), {}, async (id) => programs(id === A ? "stale" : "kb"))).rejects.toThrow(/"Warm".*changed/);
    await expect(compiledExportFilters(project(), {}, async (id) => (id === B ? { key: "kb", errors: [{ message: "line 2:1: bad" }] } : programs("ka")))).rejects.toThrow(/"Grain".*does not compile \(line 2:1: bad\)/);
    const lost = { ...project(), filters: { [A]: view("Warm", "ka") } } as ProjectSummary;
    await expect(compiledExportFilters(lost, {}, async () => programs("ka"))).rejects.toThrow(/no such filter/);
  });

  it("draws a draft from its own programs, appended to its layer once", async () => {
    const draft: DraftFilter = { filter_id: "draft", name: "draft", params: {}, compiled: programs("kd"), layer_id: "off", effect_id: "fx-draft", values: { amount: 0.5 } };
    const withDraft = withDraftFilter(project(), draft);
    const off = withDraft.compositions.root!.tracks[0]!.layers.find((l) => l.id === "off")!;
    expect(off.effects?.map((e) => e.kind)).toEqual(["custom.00000000-0000-4000-8000-00000000000c", "custom.draft"]);
    expect(withDraftFilter(withDraft, draft).compositions.root!.tracks[0]!.layers.find((l) => l.id === "off")!.effects).toHaveLength(2);
    const out = await compiledExportFilters(withDraft, { draft: draft.compiled }, async (id) => programs(id === A ? "ka" : "kb"));
    expect(out.draft).toEqual(draft.compiled);
  });

  it("switches the layer's own effect on for the try, with the values over its own", () => {
    const p = project();
    const clip = p.compositions.inner!.tracks[0]!.layers[0]!;
    (clip.effects![0] as { enabled: boolean }).enabled = false;
    const draft: DraftFilter = { filter_id: A, name: "Warm", params: {}, compiled: programs("knew"), layer_id: "clip", effect_id: `fx-${A}`, values: { amount: 0.25 } };
    const e = withDraftFilter(p, draft).compositions.inner!.tracks[0]!.layers[0]!.effects![0]!;
    expect(e.enabled).toBe(true);
    expect(e.params.amount).toEqual({ mode: "Static", value: 0.25 });
  });

  it("lets a draft stand in for a project filter on its own effect", async () => {
    const draft: DraftFilter = { filter_id: A, name: "Warm", params: {}, compiled: programs("knew"), layer_id: "clip", effect_id: `fx-${A}` };
    const withDraft = withDraftFilter(project(), draft);
    expect(withDraft.compositions.inner!.tracks[0]!.layers[0]!.effects).toHaveLength(1);
    expect(withDraft.filters?.[A]?.key).toBe("knew");
    const out = await compiledExportFilters(withDraft, { [A]: draft.compiled }, async () => programs("kb"));
    expect(out[A]?.key).toBe("knew");
  });
});
