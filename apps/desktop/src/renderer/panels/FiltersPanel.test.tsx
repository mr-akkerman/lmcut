// @vitest-environment jsdom
// The Filters panel: what each tab lists, that a click applies to the
// selected clip through the same calls the inspector and the agent use, and
// what a drag carries onto the timeline (`filterDrag.ts`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../i18n";
import type { LayerSummary, ProjectSummary } from "../ipc";
import { useProjectStore } from "../state/projectStore";
import { summaryFixture } from "../testing/summaryFixture";
import { FiltersPanel } from "./FiltersPanel";
import { FILTER_DRAG_TYPE, parseFilterDrag } from "./filterDrag";

const ipc = vi.hoisted(() => ({
  addEffect: vi.fn().mockResolvedValue("e1"),
  filtersUi: vi.fn(),
}));
vi.mock("../ipc", async (importOriginal) => ({ ...(await importOriginal<typeof import("../ipc")>()), addEffect: ipc.addEffect, filtersUi: ipc.filtersUi }));

const FILTER_ID = "00000000-0000-4000-8000-00000000f001";

function layer(id: string, kind: "Color" | "Audio"): LayerSummary {
  return {
    id, label: id, t_start_us: 0, t_end_us: 1_000_000, kind, color_hint: "#4488cc", enabled: true, locked: false,
    params: kind === "Color" ? { kind: "Color", color: { mode: "Static", value: { r: 0, g: 0, b: 0, a: 255 } }, width: 64, height: 64 } : { kind: "Audio" },
    effects: [],
  } as unknown as LayerSummary;
}

function seed(): void {
  const base = summaryFixture({
    root: { tracks: [{ id: "t1", kind: "Video", label: "t1", enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers: [layer("pic", "Color"), layer("snd", "Audio")] }] as never },
  });
  const summary = { ...base, filters: { [FILTER_ID]: { name: "Scanlines", revision: 1, key: "k", params: {}, category: "stylize", summary: "CRT lines." } } } as ProjectSummary;
  useProjectStore.getState().apply(summary);
}

beforeEach(() => {
  ipc.addEffect.mockClear();
  ipc.filtersUi.mockReset();
  ipc.filtersUi.mockImplementation(async (tool: string) => {
    if (tool === "list_looks") return { looks: [{ look_id: "builtin.noir", name: "Noir", written_by: "app", meta: { summary: "Black and white.", use_for: ["night"] }, effects: [] }] };
    if (tool === "list_library") return { entries: [{ entry_id: "lib1", type: "filter", name: "Grain", meta: { summary: "Film grain.", use_for: ["film"], tags: ["film"] }, saved_at: "2026-01-01T00:00:00.000Z", filters: [], effects: [], luts: [] }] };
    return {};
  });
  seed();
});
afterEach(() => {
  cleanup();
  useProjectStore.getState().apply(null);
});

const tab = (name: RegExp) => fireEvent.click(screen.getByRole("tab", { name }));

describe("FiltersPanel", () => {
  it("applies a built-in kind to the selected clip on click", async () => {
    render(<FiltersPanel selectedLayerId="pic" visible />);
    fireEvent.click(screen.getByTestId("filters-row-contrast").querySelector("button")!);
    await waitFor(() => expect(ipc.addEffect).toHaveBeenCalledWith("pic", "contrast"));
  });

  it("says why nothing was applied with no clip or an audio clip selected", () => {
    const { rerender } = render(<FiltersPanel selectedLayerId={null} visible />);
    fireEvent.click(screen.getByTestId("filters-row-contrast").querySelector("button")!);
    expect(screen.getByTestId("filters-status").textContent).toMatch(/select a clip/i);
    rerender(<FiltersPanel selectedLayerId="snd" visible />);
    fireEvent.click(screen.getByTestId("filters-row-contrast").querySelector("button")!);
    expect(screen.getByTestId("filters-status").textContent).toMatch(/audio/i);
    expect(ipc.addEffect).not.toHaveBeenCalled();
  });

  it("lists the project's filters and applies one as its custom kind", async () => {
    render(<FiltersPanel selectedLayerId="pic" visible />);
    tab(/project/i);
    expect(screen.getByText("CRT lines.")).toBeTruthy();
    fireEvent.click(screen.getByTestId(`filters-row-${FILTER_ID}`).querySelector("button")!);
    await waitFor(() => expect(ipc.addEffect).toHaveBeenCalledWith("pic", `custom.${FILTER_ID}`));
  });

  it("applies a look through apply_look and names a built-in by its translation", async () => {
    render(<FiltersPanel selectedLayerId="pic" visible />);
    tab(/looks/i);
    await screen.findByText("Noir");
    fireEvent.click(screen.getByTestId("filters-row-builtin.noir").querySelector("button")!);
    await waitFor(() => expect(ipc.filtersUi).toHaveBeenCalledWith("apply_look", { look_id: "builtin.noir", layer_ids: ["pic"] }));
  });

  it("shows a library entry's meta and adds it to the project", async () => {
    render(<FiltersPanel selectedLayerId={null} visible />);
    tab(/library/i);
    await screen.findByText("Film grain.");
    expect(screen.getByText(/film$/i, { selector: ".filters-row-line" })).toBeTruthy();
    fireEvent.click(screen.getByTestId("filters-use-lib1"));
    await waitFor(() => expect(ipc.filtersUi).toHaveBeenCalledWith("use_from_library", { entry_id: "lib1" }));
  });

  it("filters the rows by the search text", () => {
    render(<FiltersPanel selectedLayerId={null} visible />);
    fireEvent.change(screen.getByTestId("filters-search"), { target: { value: "contrast" } });
    expect(screen.getByTestId("filters-row-contrast")).toBeTruthy();
    expect(screen.queryByTestId("filters-row-blur")).toBeNull();
  });

  it("carries what a row applies in its drag", () => {
    render(<FiltersPanel selectedLayerId={null} visible />);
    const data = new Map<string, string>();
    const dataTransfer = { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? "", types: [] as string[], effectAllowed: "" };
    fireEvent.dragStart(screen.getByTestId("filters-row-contrast").querySelector("button")!, { dataTransfer });
    expect(data.has(FILTER_DRAG_TYPE)).toBe(true);
    expect(parseFilterDrag(dataTransfer as unknown as DataTransfer)).toMatchObject({ type: "effect", kind: "contrast" });
  });
});

describe("parseFilterDrag", () => {
  const dt = (raw: string) => ({ getData: () => raw }) as unknown as DataTransfer;
  it("refuses a payload that is not one of the three", () => {
    expect(parseFilterDrag(dt(""))).toBeNull();
    expect(parseFilterDrag(dt("{"))).toBeNull();
    expect(parseFilterDrag(dt(JSON.stringify({ type: "effect", name: "x" })))).toBeNull();
    expect(parseFilterDrag(dt(JSON.stringify({ type: "shell", name: "x", kind: "y" })))).toBeNull();
    expect(parseFilterDrag(dt(JSON.stringify({ type: "lut", name: "x", mediaId: "m" })))).toEqual({ type: "lut", name: "x", mediaId: "m" });
  });
});
