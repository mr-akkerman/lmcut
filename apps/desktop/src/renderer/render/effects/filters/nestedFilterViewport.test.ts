import { Bounds, FilterSystem, Rectangle } from "pixi.js";
import { describe, expect, it } from "vitest";
import { installNestedFilterViewportFix } from "./nestedFilterViewport";

installNestedFilterViewportFix();

// A preview canvas showing a 2160×3840 composition at 1/3 resolution.
const ROOT_RESOLUTION = 1 / 3;
const rootViewPort = new Rectangle(0, 0, 720, 1280);

function clippedBounds(currentTargetResolution: number, viewPort: Rectangle = rootViewPort): Bounds {
  const system = {
    renderer: {
      type: 1,
      renderTarget: { rootViewPort, rootRenderTarget: { colorTexture: { source: { resolution: ROOT_RESOLUTION } } } },
    },
  };
  const filter = { enabled: true, resolution: 1, padding: 0, antialias: "inherit", clipToViewport: true, compatibleRenderers: 0b11, blendRequired: false };
  const filterData = { bounds: new Bounds(0, 0, 2160, 3840), filters: [filter], skip: false };
  const calculate = (FilterSystem.prototype as unknown as { _calculateFilterBounds: (...a: unknown[]) => void })._calculateFilterBounds;
  calculate.call(system, filterData, viewPort, true, currentTargetResolution, 1);
  return filterData.bounds;
}

describe("installNestedFilterViewportFix", () => {
  it("clips a filter nested in a full-resolution intermediate to the whole frame", () => {
    const b = clippedBounds(1);
    expect([b.minX, b.minY, b.maxX, b.maxY]).toEqual([0, 0, 2160, 3840]);
  });

  it("leaves a filter drawn straight to the canvas clipped to the canvas", () => {
    const b = clippedBounds(ROOT_RESOLUTION);
    expect([b.minX, b.minY, b.maxX, b.maxY]).toEqual([0, 0, 2160, 3840]);
  });

  it("still clips what lies outside the canvas", () => {
    const system = {
      renderer: {
        type: 1,
        renderTarget: { rootViewPort, rootRenderTarget: { colorTexture: { source: { resolution: ROOT_RESOLUTION } } } },
      },
    };
    const filter = { enabled: true, resolution: 1, padding: 0, antialias: "inherit", clipToViewport: true, compatibleRenderers: 0b11, blendRequired: false };
    const filterData = { bounds: new Bounds(-500, -500, 4000, 6000), filters: [filter], skip: false };
    const calculate = (FilterSystem.prototype as unknown as { _calculateFilterBounds: (...a: unknown[]) => void })._calculateFilterBounds;
    calculate.call(system, filterData, rootViewPort, true, 1, 1);
    const b = filterData.bounds;
    expect([b.minX, b.minY, b.maxX, b.maxY]).toEqual([0, 0, 2160, 3840]);
  });
});
