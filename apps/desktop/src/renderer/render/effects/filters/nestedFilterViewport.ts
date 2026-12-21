import { FilterSystem, Rectangle } from "pixi.js";

type CalculateFilterBounds = (
  filterData: unknown,
  viewPort: Rectangle,
  rootAntialias: boolean,
  rootResolution: number,
  paddingMultiplier: number,
) => void;

interface PatchableFilterSystem {
  renderer: { renderTarget: { rootViewPort: Rectangle; rootRenderTarget?: { colorTexture?: { source?: { resolution?: number } } } } };
  _calculateFilterBounds: CalculateFilterBounds;
}

let installed = false;

/// Clips a nested filter to the canvas, not to a corner of it.
// landmine: Pixi 8 (`FilterSystem.push`) clips a filter's bounds to the ROOT
// viewport (physical pixels) divided by the resolution of the CURRENT target.
// Inside an Adjustment layer's pass the current target is its intermediate at
// resolution 1, so a clip's crop or effect filter in a preview drawn at 1/3
// resolution was clipped to the top-left third of the frame. Scaling the
// viewport by current / root resolution makes that division come out in root
// units again; nothing else in the bounds calculation changes.
export function installNestedFilterViewportFix(): void {
  if (installed) return;
  installed = true;
  const proto = FilterSystem.prototype as unknown as PatchableFilterSystem;
  const original = proto._calculateFilterBounds;
  if (typeof original !== "function") return;
  const scaled = new Rectangle();
  proto._calculateFilterBounds = function (this: PatchableFilterSystem, filterData, viewPort, rootAntialias, rootResolution, paddingMultiplier) {
    const targets = this.renderer.renderTarget;
    const rootTargetResolution = targets.rootRenderTarget?.colorTexture?.source?.resolution;
    const usable = (r: number | undefined): r is number => r !== undefined && Number.isFinite(r) && r > 0;
    if (viewPort !== targets.rootViewPort || !usable(rootTargetResolution) || !usable(rootResolution) || rootTargetResolution === rootResolution) {
      original.call(this, filterData, viewPort, rootAntialias, rootResolution, paddingMultiplier);
      return;
    }
    // Divide first, as Pixi does at the root, so the canvas edge lands on the
    // same float and `ceil` adds no pixel.
    scaled.x = viewPort.x;
    scaled.y = viewPort.y;
    scaled.width = (viewPort.width / rootTargetResolution) * rootResolution;
    scaled.height = (viewPort.height / rootTargetResolution) * rootResolution;
    original.call(this, filterData, scaled, rootAntialias, rootResolution, paddingMultiplier);
  };
}
