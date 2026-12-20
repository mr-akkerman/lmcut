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

/// `render_frames { compare }`'s "before": the same project with the named
/// effects switched off, as the effect's own enabled toggle would, so the pair
/// differs in those effects only. Nothing is written to the project.
export function withEffectsDisabled(summary: ProjectSummary, ids: ReadonlySet<string>): ProjectSummary {
  if (!ids.size) return summary;
  return {
    ...summary,
    compositions: Object.fromEntries(Object.entries(summary.compositions).map(([id, comp]) =>
      [id, { ...comp, tracks: comp.tracks.map((t) => ({ ...t, layers: t.layers.map((l) =>
        (l.effects.some((e) => ids.has(e.id)) ? { ...l, effects: l.effects.map((e) => (ids.has(e.id) ? { ...e, enabled: false } : e)) } : l)) })) }])),
  };
}
