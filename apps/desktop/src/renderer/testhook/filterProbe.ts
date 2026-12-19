// E2E-only: draws a compiled custom filter over a small solid sprite on a
// chosen backend and reads the pixels back, so a spec can prove the compiler's
// WGSL and GLSL shell against Pixi's real WebGPU and WebGL2 filter paths.
import { autoDetectRenderer, Container, RenderTexture, Sprite, Texture } from "pixi.js";
import { CustomFilter } from "../render/effects/filters/CustomFilter";

export interface FilterProbeArgs {
  compiled: { wgsl: string; glsl: string };
  preference: "webgl" | "webgpu";
  uniforms: number[];
  /** Sprite colour, 0xRRGGBB. */
  color: number;
  /** Sprite opacity, 0..1; 1 when absent. */
  alpha?: number;
  size: number;
  /** Draw the sprite without the filter: the probe's own baseline. */
  bare?: boolean;
}

export interface FilterProbeResult {
  /** The backend Pixi actually built: `webgl` or `webgpu`. */
  backend: string;
  width: number;
  height: number;
  /** Straight RGBA, row-major from the top. */
  pixels: number[];
  /** WebGL2's error flag after the draw (0 is none); null on WebGPU. */
  glError: number | null;
}

export async function probeCustomFilter(a: FilterProbeArgs): Promise<FilterProbeResult> {
  const renderer = await autoDetectRenderer({ preference: a.preference, width: a.size, height: a.size, backgroundAlpha: 0, antialias: false });
  const filter = new CustomFilter(a.compiled);
  const root = new Container();
  const target = RenderTexture.create({ width: a.size, height: a.size });
  try {
    const sprite = new Sprite(Texture.WHITE);
    sprite.width = a.size;
    sprite.height = a.size;
    sprite.tint = a.color;
    sprite.alpha = a.alpha ?? 1;
    if (!a.bare) sprite.filters = [filter];
    root.addChild(sprite);
    filter.setUniforms(Float32Array.from(a.uniforms));
    renderer.render({ container: root, target, clear: true });
    const gl = (renderer as unknown as { gl?: WebGL2RenderingContext }).gl;
    const glError = gl ? gl.getError() : null;
    const px = renderer.extract.pixels(target);
    return { backend: renderer.name, width: px.width, height: px.height, pixels: Array.from(px.pixels), glError };
  } finally {
    root.destroy({ children: true });
    filter.destroy();
    target.destroy(true);
    renderer.destroy();
  }
}

export function installFilterTestHooks(): void {
  const w = window as unknown as { __lmcutTest?: Record<string, unknown> };
  w.__lmcutTest ??= {};
  w.__lmcutTest.probeCustomFilter = probeCustomFilter;
}
