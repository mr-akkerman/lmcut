import { describe, expect, it } from "vitest";
import type { ProjectSummary } from "../ipc";
import { withoutCaptionTracks } from "./captionBurn";

describe("withoutCaptionTracks", () => {
  it("leaves out caption-role tracks in every composition and keeps the rest", () => {
    const track = (id: string, role: string | null) => ({ id, role, layers: [] });
    const summary = {
      root_id: "r",
      compositions: {
        r: { id: "r", tracks: [track("v", "a-roll"), track("c", "caption"), track("x", null)] },
        g: { id: "g", tracks: [track("gc", "caption"), track("gv", "b-roll")] },
      },
    } as unknown as ProjectSummary;
    const out = withoutCaptionTracks(summary);
    expect(out.compositions.r!.tracks.map((t) => t.id)).toEqual(["v", "x"]);
    expect(out.compositions.g!.tracks.map((t) => t.id)).toEqual(["gv"]);
    expect(summary.compositions.r!.tracks).toHaveLength(3);
  });
});
