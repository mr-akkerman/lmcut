import {
  defaultFilterVert, Filter, type FilterSystem, GlProgram, GpuProgram, type RenderSurface, Texture, TexturePool, UniformGroup,
} from "pixi.js";
import { FILTER_GLOBALS_WGSL } from "./bloomSources";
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

  constructor() {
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

  override apply(filterManager: FilterSystem, input: Texture, output: RenderSurface, clearMode: boolean): void {
    const resources = this.resources as Record<string, unknown>;
    const held: Texture[] = [];
    try {
      let current = input;
      for (const f of this.chain) {
        if (!f.enabled) continue;
        const next = TexturePool.getSameSizeTexture(input);
        held.push(next);
        f.apply(filterManager, current, next, true);
        current = next;
      }
      // With no effect to run the input mixes with itself: a pass-through.
      resources.uGradedTexture = current.source;
      resources.uGradedSampler = current.source.style;
      filterManager.applyFilter(this, input, output, clearMode);
    } finally {
      for (const t of held) TexturePool.returnTexture(t);
      // Hold no pooled texture between frames.
      resources.uGradedTexture = Texture.EMPTY.source;
      resources.uGradedSampler = Texture.EMPTY.source.style;
    }
    pinUniformBuffer(this.uniforms);
  }

  override destroy(destroyPrograms = false): void {
    releaseUniformBuffer(this.uniforms);
    this.chain = [];
    super.destroy(destroyPrograms);
  }
}
