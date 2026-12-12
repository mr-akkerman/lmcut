import { describe, expect, it } from "vitest";
import type { LayerSummary } from "../ipc";
import {
  defaultInspectorTabFor,
  INSPECTOR_TABS,
  inspectorTabAvailability,
  resolveInspectorTab,
  sectionIdToInspectorTab,
} from "./inspectorTabs";

function stubLayer(kind: LayerSummary["params"]["kind"]): LayerSummary {
  return {
    id: `layer-${kind}`,
    kind,
    label: null,
    t_start_us: 0,
    t_end_us: 2_000_000,
    enabled: true,
    locked: false,
    color_hint: "#333333",
    effects: [],
    params: { kind } as LayerSummary["params"],
  };
}

describe("inspectorTabs", () => {
  it("keeps the canonical four-pill order", () => {
    expect(INSPECTOR_TABS).toEqual(["frame", "time", "audio", "effects"]);
  });

  it("computes tab availability per clip kind and pause-subject linkage", () => {
    expect(inspectorTabAvailability(stubLayer("VideoClip"), false)).toEqual({
      frame: true,
      time: true,
      audio: false,
      effects: true,
    });
    expect(inspectorTabAvailability(stubLayer("VideoClip"), true)).toEqual({
      frame: true,
      time: true,
      audio: true,
      effects: true,
    });
    expect(inspectorTabAvailability(stubLayer("ImageOverlay"), false)).toEqual({
      frame: true,
      time: true,
      audio: false,
      effects: true,
    });
    expect(inspectorTabAvailability(stubLayer("Text"), false)).toEqual({
      frame: true,
      time: true,
      audio: false,
      effects: true,
    });
    expect(inspectorTabAvailability(stubLayer("Color"), false)).toEqual({
      frame: true,
      time: true,
      audio: false,
      effects: true,
    });
    expect(inspectorTabAvailability(stubLayer("Motif"), false)).toEqual({
      frame: true,
      time: true,
      audio: false,
      effects: true,
    });
    expect(inspectorTabAvailability(stubLayer("CompositionRef"), false)).toEqual({
      frame: true,
      time: true,
      audio: false,
      effects: true,
    });
    expect(inspectorTabAvailability(stubLayer("Audio"), true)).toEqual({
      frame: false,
      time: true,
      audio: true,
      effects: true,
    });
  });

  it("picks Audio as the primary tab for audio clips and Frame for visual clips", () => {
    expect(defaultInspectorTabFor(stubLayer("Audio"))).toBe("audio");
    expect(defaultInspectorTabFor(stubLayer("VideoClip"))).toBe("frame");
    expect(defaultInspectorTabFor(stubLayer("Color"))).toBe("frame");
    expect(defaultInspectorTabFor(stubLayer("Text"))).toBe("frame");
  });

  it("keeps valid tabs and falls back to the clip's primary tab when unavailable", () => {
    const visualOnly = inspectorTabAvailability(stubLayer("ImageOverlay"), false);
    const audioOnly = inspectorTabAvailability(stubLayer("Audio"), true);

    expect(resolveInspectorTab("effects", audioOnly, "audio")).toBe("effects");
    expect(resolveInspectorTab("time", audioOnly, "audio")).toBe("time");
    expect(resolveInspectorTab("frame", audioOnly, "audio")).toBe("audio");
    expect(resolveInspectorTab("audio", visualOnly, "frame")).toBe("frame");
    expect(resolveInspectorTab("frame", visualOnly, "frame")).toBe("frame");
  });

  it("maps section expand ids to their hosting inspector tabs", () => {
    expect(sectionIdToInspectorTab("transform")).toBe("frame");
    expect(sectionIdToInspectorTab("text")).toBe("frame");
    expect(sectionIdToInspectorTab("text_layout")).toBe("frame");
    expect(sectionIdToInspectorTab("text_outline")).toBe("frame");
    expect(sectionIdToInspectorTab("color")).toBe("frame");
    expect(sectionIdToInspectorTab("props")).toBe("frame");
    expect(sectionIdToInspectorTab("motif_management")).toBe("frame");
    expect(sectionIdToInspectorTab("motif_source")).toBe("frame");
    expect(sectionIdToInspectorTab("group")).toBe("frame");
    expect(sectionIdToInspectorTab("timing")).toBe("time");
    expect(sectionIdToInspectorTab("audio")).toBe("audio");
    expect(sectionIdToInspectorTab("pauses")).toBe("audio");
    expect(sectionIdToInspectorTab("effects")).toBe("effects");
    expect(sectionIdToInspectorTab("unknown")).toBeNull();
  });
});
