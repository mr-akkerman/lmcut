// apps/desktop/src/renderer/render/captionBurn.ts
//
// The project an export draws when `burnCaptions` is off: the same summary
// with every caption-role track left out, in the root and in each Group, so
// no compositing path ever meets a caption (docs/export.md § Captions).
import type { ProjectSummary } from "../ipc";

export function withoutCaptionTracks(summary: ProjectSummary): ProjectSummary {
  return {
    ...summary,
    compositions: Object.fromEntries(Object.entries(summary.compositions).map(([id, comp]) =>
      [id, { ...comp, tracks: comp.tracks.filter((t) => t.role !== "caption") }])),
  };
}
