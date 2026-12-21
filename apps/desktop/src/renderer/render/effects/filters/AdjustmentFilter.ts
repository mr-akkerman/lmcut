import {
  AlphaFilter, defaultFilterVert, Filter, type FilterSystem, GlProgram, GpuProgram, type RenderSurface, Texture, TexturePool, UniformGroup,
} from "pixi.js";
import { FILTER_GLOBALS_WGSL } from "./bloomSources";
import { installNestedFilterViewportFix } from "./nestedFilterViewport";
import { pinUniformBuffer, releaseUniformBuffer } from "./uniformBufferResidency";

const MIX_GL = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform sampler2D uGradedTexture;
uniform float uOpacity;
void main() {
  vec4 src = textureLod(uTexture, vTextureCoord, 0.0);
  vec4 graded = textureLod(uGradedTexture, vTextureCoord, 0.0);
  finalColor = mix(src, graded, clamp(uOpacity, 0.0, 1.0));
}
`;

const MIX_WGSL = `${FILTER_GLOBALS_WGSL}
struct AdjustmentMixUniforms { uOpacity: f32, };
@group(1) @binding(0) var<uniform> adjustmentMixUniforms: AdjustmentMixUniforms;
@group(1) @binding(1) var uGradedTexture: texture_2d<f32>;
@group(1) @binding(2) var uGradedSampler: sampler;
@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let src = textureSampleLevel(uTexture, uSampler, uv, 0.0);
  let graded = textureSampleLevel(uGradedTexture, uGradedSampler, uv, 0.0);
  return mix(src, graded, clamp(adjustmentMixUniforms.uOpacity, 0.0, 1.0));
}
`;

/// An Adjustment layer's pass (ADR 0176): the picture beneath it, already
/// drawn into this filter's input, runs through the layer's effect chain in
/// pooled textures (the composite's format: rgba16float in the 10-bit
/// export), and the result is mixed with the untouched input by the layer's
/// opacity. Both are premultiplied, so the mix is one per channel.
export class AdjustmentFilter extends Filter {
  private chain: readonly Filter[] = [];
  private readonly uniforms: UniformGroup;
  /// Copies the input aside when it must survive the chain (see `apply`).
  // landmine: Pixi's PassthroughFilter throws in the export Worker's WebGL2
  // renderer (RenderFailed "reading '2'"), so the copy is an AlphaFilter at 1,
  // whose uniforms follow the residency contract like this filter's own.
  private readonly copy = new AlphaFilter({ alpha: 1 });

  constructor() {
    // The only container-level filter, so the only one clips' filters nest in.
    installNestedFilterViewportFix();
    const uniforms = new UniformGroup({ uOpacity: { value: 1, type: "f32" } });
    super({
      gpuProgram: GpuProgram.from({
        vertex: { source: MIX_WGSL, entryPoint: "mainVertex" },
        fragment: { source: MIX_WGSL, entryPoint: "mainFragment" },
      }),
      glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: MIX_GL, name: "adjustment-mix" }),
      resources: { adjustmentMixUniforms: uniforms, uGradedTexture: Texture.EMPTY.source, uGradedSampler: Texture.EMPTY.source.style },
    });
    this.uniforms = uniforms;
  }

  /// This frame's chain (the layer's enabled effects, in order) and opacity.
  /// The chain's filters belong to the layer's `EffectChain`, not to this.
  set(chain: readonly Filter[], opacity: number): void {
    this.chain = chain;
    (this.uniforms.uniforms as { uOpacity: number }).uOpacity = Number.isFinite(opacity) ? Math.min(1, Math.max(0, opacity)) : 1;
  }

  /// Whether this frame's pass changes anything: an enabled effect, and an
  /// opacity above zero. The compositor skips the pass when it does not.
  get active(): boolean {
    return (this.uniforms.uniforms as { uOpacity: number }).uOpacity > 0 && this.chain.some((f) => f.enabled);
  }

  override apply(filterManager: FilterSystem, input: Texture, output: RenderSurface, clearMode: boolean): void {
    const resources = this.resources as Record<string, unknown>;
    const opacity = (this.uniforms.uniforms as { uOpacity: number }).uOpacity;
    // The chain runs ping-pong, holding at most two pooled textures, however
    // long it is. Some filters write into their own input (Pixi's BlurFilter
    // ping-pongs through it), so below full opacity, where the mix still
    // needs the untouched input, the chain starts from a copy.
    let current = input;
    // A texture taken but not yet `current` (its filter threw): returned too.
    let pending: Texture | null = null;
    try {
      if (opacity > 0) {
        for (const f of this.chain) {
          if (!f.enabled) continue;
          if (current === input && opacity < 1) {
            pending = TexturePool.getSameSizeTexture(input);
            this.copy.apply(filterManager, input, pending, true);
            current = pending;
            pending = null;
          }
          pending = TexturePool.getSameSizeTexture(input);
          f.apply(filterManager, current, pending, true);
          if (current !== input) TexturePool.returnTexture(current);
          current = pending;
          pending = null;
        }
      }
      // With nothing run the input mixes with itself: a pass-through.
      resources.uGradedTexture = current.source;
      resources.uGradedSampler = current.source.style;
      filterManager.applyFilter(this, input, output, clearMode);
    } finally {
      if (pending) TexturePool.returnTexture(pending);
      if (current !== input) TexturePool.returnTexture(current);
      // Hold no pooled texture between frames.
      resources.uGradedTexture = Texture.EMPTY.source;
      resources.uGradedSampler = Texture.EMPTY.source.style;
    }
    pinUniformBuffer(this.uniforms);
    pinUniformBuffer(this.copyUniforms);
  }

  private get copyUniforms(): UniformGroup {
    return (this.copy.resources as { alphaUniforms: UniformGroup }).alphaUniforms;
  }

  override destroy(destroyPrograms = false): void {
    releaseUniformBuffer(this.uniforms);
    releaseUniformBuffer(this.copyUniforms);
    this.chain = [];
    this.copy.destroy(destroyPrograms);
    super.destroy(destroyPrograms);
  }
}
