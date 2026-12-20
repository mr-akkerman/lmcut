import {
  BlurFilter, defaultFilterVert, Filter, type FilterSystem, GlProgram, GpuProgram, type RenderSurface,
  Texture, TexturePool, UniformGroup,
} from "pixi.js";
import { BLOOM_BRIGHT_GL, BLOOM_BRIGHT_WGSL, BLOOM_COMPOSITE_GL, BLOOM_COMPOSITE_WGSL } from "./bloomSources";
import { pinUniformBuffer, releaseUniformBuffer } from "./uniformBufferResidency";

/// The catalog's maximum radius (VISUAL_EFFECT_PARAMS glow/halation).
export const BLOOM_MAX_RADIUS = 100;

const program = (wgsl: string, gl: string, name: string) => ({
  gpuProgram: GpuProgram.from({
    vertex: { source: wgsl, entryPoint: "mainVertex" },
    fragment: { source: wgsl, entryPoint: "mainFragment" },
  }),
  glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: gl, name }),
});

/// Glow and halation: a bright pass, Pixi's BlurFilter, and a composite that
/// adds the blurred brights back, tinted. At strength 0 only the composite
/// runs, with the source as its own bloom and a zero weight, so the layer
/// passes through unchanged. Padding follows the blur, so the glow can reach
/// past the layer's edge.
export class BloomFilter extends Filter {
  private readonly bright: Filter;
  private readonly blur: BlurFilter;
  private readonly composite: Filter;
  private readonly brightUniforms: UniformGroup;
  private readonly compositeUniforms: UniformGroup;

  private readonly defaults: Readonly<Record<"threshold" | "strength" | "radius", number>>;

  constructor(tint: readonly [number, number, number], defaults: Readonly<Record<"threshold" | "strength" | "radius", number>>) {
    super({ ...program(BLOOM_COMPOSITE_WGSL, BLOOM_COMPOSITE_GL, "bloom-shell"), resources: {} });
    this.defaults = defaults;
    this.brightUniforms = new UniformGroup({ uThreshold: { value: defaults.threshold, type: "f32" } });
    this.bright = new Filter({ ...program(BLOOM_BRIGHT_WGSL, BLOOM_BRIGHT_GL, "bloom-bright"), resources: { bloomBrightUniforms: this.brightUniforms } });
    this.blur = new BlurFilter({ strength: defaults.radius, quality: 4 });
    this.compositeUniforms = new UniformGroup({
      uStrength: { value: defaults.strength, type: "f32" },
      uTint: { value: new Float32Array(tint), type: "vec3<f32>" },
    });
    this.composite = new Filter({
      ...program(BLOOM_COMPOSITE_WGSL, BLOOM_COMPOSITE_GL, "bloom-composite"),
      resources: { bloomCompositeUniforms: this.compositeUniforms, uBloomTexture: Texture.EMPTY.source, uBloomSampler: Texture.EMPTY.source.style },
    });
    this.padding = defaults.strength > 0 ? this.blur.padding : 0;
  }

  private get strength(): number {
    return (this.compositeUniforms.uniforms as { uStrength: number }).uStrength;
  }

  override apply(filterManager: FilterSystem, input: Texture, output: RenderSurface, clearMode: boolean): void {
    const resources = this.composite.resources as Record<string, unknown>;
    try {
      if (!(this.strength > 0)) {
        resources.uBloomTexture = input.source;
        resources.uBloomSampler = input.source.style;
        this.composite.apply(filterManager, input, output, clearMode);
      } else {
        const blurred = TexturePool.getSameSizeTexture(input);
        try {
          const brights = TexturePool.getSameSizeTexture(input);
          try {
            this.bright.apply(filterManager, input, brights, true);
            this.blur.apply(filterManager, brights, blurred, true);
          } finally {
            TexturePool.returnTexture(brights);
          }
          resources.uBloomTexture = blurred.source;
          resources.uBloomSampler = blurred.source.style;
          this.composite.apply(filterManager, input, output, clearMode);
        } finally {
          TexturePool.returnTexture(blurred);
        }
      }
    } finally {
      // Hold no pooled texture between frames.
      resources.uBloomTexture = Texture.EMPTY.source;
      resources.uBloomSampler = Texture.EMPTY.source.style;
    }
    pinUniformBuffer(this.brightUniforms);
    pinUniformBuffer(this.compositeUniforms);
  }

  override destroy(destroyPrograms = false): void {
    releaseUniformBuffer(this.brightUniforms);
    releaseUniformBuffer(this.compositeUniforms);
    this.bright.destroy(destroyPrograms);
    // BlurFilter does not destroy its two passes itself.
    this.blur.blurXFilter.destroy(destroyPrograms);
    this.blur.blurYFilter.destroy(destroyPrograms);
    this.blur.destroy(destroyPrograms);
    this.composite.destroy(destroyPrograms);
    super.destroy(destroyPrograms);
  }

  /// Stored params are not range-checked (ADR 0027) and keyframes can
  /// extrapolate, so each is clamped here: the radius to the catalog's
  /// maximum, because the padding (and with it every pooled texture this
  /// filter and the ones after it allocate) grows with it.
  applyParam(param: "threshold" | "strength" | "radius", raw: number): void {
    const value = Number.isFinite(raw) ? raw : this.defaults[param];
    if (param === "threshold") (this.brightUniforms.uniforms as { uThreshold: number }).uThreshold = Math.min(1, Math.max(0, value));
    else if (param === "strength") (this.compositeUniforms.uniforms as { uStrength: number }).uStrength = Math.min(1000, Math.max(0, value));
    else this.blur.strength = Math.min(BLOOM_MAX_RADIUS, Math.max(0, value));
    // No glow, no spread: an idle filter asks for no extra pixels.
    this.padding = this.strength > 0 ? this.blur.padding : 0;
  }
}
