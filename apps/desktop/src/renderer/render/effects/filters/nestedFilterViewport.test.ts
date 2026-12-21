import { Bounds, FilterSystem, Rectangle } from "pixi.js";
import { describe, expect, it } from "vitest";
import { installNestedFilterViewportFix } from "./nestedFilterViewport";

installNestedFilterViewportFix();

// A preview canvas showing a 2160×3840 composition at 1/3 resolution.
const ROOT_RESOLUTION = 1 / 3;
const rootViewPort = new Rectangle(0, 0, 720, 1280);
// A clip reaching past every edge of the frame.
const OVERSIZED = (): Bounds => new Bounds(-500, -500, 4000, 6000);

function clippedBounds(currentTargetResolution: number, viewPort: Rectangle = rootViewPort, bounds: Bounds = OVERSIZED()): number[] {
  const system = {
    renderer: {
      type: 1,
      renderTarget: { rootViewPort, rootRenderTarget: { colorTexture: { source: { resolution: ROOT_RESOLUTION } } } },
    },
  };
  const filter = { enabled: true, resolution: 1, padding: 0, antialias: "inherit", clipToViewport: true, compatibleRenderers: 0b11, blendRequired: false };
  const filterData = { bounds, filters: [filter], skip: false };
  const calculate = (FilterSystem.prototype as unknown as { _calculateFilterBounds: (...a: unknown[]) => void })._calculateFilterBounds;
  calculate.call(system, filterData, viewPort, true, currentTargetResolution, 1);
  const b = filterData.bounds;
  return [b.minX, b.minY, b.maxX, b.maxY];
}

describe("installNestedFilterViewportFix", () => {
  it("clips a filter nested in a full-resolution intermediate to the whole frame", () => {
    expect(clippedBounds(1, rootViewPort, new Bounds(0, 0, 2160, 3840))).toEqual([0, 0, 2160, 3840]);
  });

  it("clips a nested filter reaching past the frame to the frame, not to a corner", () => {
    expect(clippedBounds(1)).toEqual([0, 0, 2160, 3840]);
  });

  it("clips a filter drawn straight to the canvas to the canvas", () => {
    expect(clippedBounds(ROOT_RESOLUTION)).toEqual([0, 0, 2160, 3840]);
  });

  it("leaves a viewport other than the root's as Pixi gives it", () => {
    expect(clippedBounds(1, new Rectangle(0, 0, 400, 600))).toEqual([0, 0, 400, 600]);
  });
});
