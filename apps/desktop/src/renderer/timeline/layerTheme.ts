import type { LayerParamsView } from "../ipc";

export interface TimelineLayerTheme {
  surface: string;
  accent: string;
}

const THEMES: Record<
  Exclude<LayerParamsView["kind"], "Color">,
  TimelineLayerTheme
> = {
  VideoClip: { surface: "#1b1e23", accent: "#8792a3" },
  Audio: { surface: "#11262a", accent: "#3fb6c6" },
  ImageOverlay: { surface: "#24212e", accent: "#9786bc" },
  Text: { surface: "#2a2019", accent: "#e0782f" },
  Motif: { surface: "#28202e", accent: "#b17bc1" },
  // A Group (a placed composition): neutral slate, the one kind with no media
  // hue of its own — it holds every other kind, so borrowing any one of their
  // hues would claim it is that kind. The Group glyph on the block is what
  // names it; the surface only has to read as "not one of the five".
  CompositionRef: { surface: "#22262b", accent: "#8a94a0" },
  // An Adjustment layer (ADR 0176) draws nothing of its own; a muted green
  // reads as "a grade over what is below", apart from every media hue.
  Adjustment: { surface: "#1d2723", accent: "#6fb08f" },
};

/**
 * Timeline chrome is semantic by media kind. Color layers are the deliberate
 * exception: their real fill is the useful preview, so they keep the
 * project-provided color hint.
 */
export function timelineLayerTheme(
  kind: LayerParamsView["kind"],
  colorHint: string,
): TimelineLayerTheme {
  if (kind === "Color") {
    return { surface: colorHint, accent: "transparent" };
  }
  return THEMES[kind];
}
