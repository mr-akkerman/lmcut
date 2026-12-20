import {
  AlphaFilter, type Container, defaultFilterVert, Filter, type FilterSystem, GlProgram, GpuProgram, Matrix,
  type Rectangle, type RenderSurface, type Sprite, Texture, TexturePool, UniformGroup,
} from "pixi.js";
import { MASK_DEFAULTS, MASK_RANGES, type MaskField, type MaskShape } from "../../../../shared/effects/mask";
import { FILTER_GLOBALS_WGSL } from "./bloomSources";
import { pinUniformBuffer, releaseUniformBuffer } from "./uniformBufferResidency";

// The mask's coverage at one pixel, in the layer frame's own units so a
// feather and a rotation keep their shape on a non-square frame. `p` is the
// pixel in 0..1 of the frame; the box is centred, rotated, and its edge
// softened by the feather (a fraction of its shorter side) or, at least, by
// one output pixel so a hard edge is still antialiased. A box of no width
// or height (under a millionth of a frame unit, where the ellipse's
// squared half extents would underflow) covers nothing (everything, inverted). The ellipse distance is
// divided by its gradient, so its edge is as soft at the ends of a long axis
// as along the short one.
const COVERAGE_GL = `
float maskCoverage(vec2 p, vec2 aaUv) {
  vec2 size = uFrameSize.xy;
  vec2 q = p * size;
  vec2 halfBox = 0.5 * uBox.zw * size;
  if (min(halfBox.x, halfBox.y) <= 1e-6) return clamp(uShape.z, 0.0, 1.0);
  vec2 d = q - (uBox.xy * size + halfBox);
  float c = cos(uShape.x), s = sin(uShape.x);
  vec2 r = vec2(c * d.x + s * d.y, -s * d.x + c * d.y);
  float sd;
  if (uShape.w > 0.5) {
    float k0 = length(r / halfBox);
    float k1 = length(r / (halfBox * halfBox));
    sd = k1 > 0.0 ? k0 * (k0 - 1.0) / k1 : -min(halfBox.x, halfBox.y);
  } else {
    vec2 e = abs(r) - halfBox;
    sd = length(max(e, vec2(0.0))) + min(max(e.x, e.y), 0.0);
  }
  float aa = max(max(aaUv.x * size.x, aaUv.y * size.y), 1e-6);
  float w = max(uShape.y * 2.0 * min(halfBox.x, halfBox.y), aa);
  float m = 1.0 - smoothstep(-0.5 * w, 0.5 * w, sd);
  return mix(m, 1.0 - m, clamp(uShape.z, 0.0, 1.0));
}`;

const MASK_GL = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform sampler2D uEffectedTexture;
uniform vec4 uInputPixel;
uniform mat3 uMaskMatrix;
uniform vec4 uBox;
uniform vec4 uShape;
uniform vec4 uFrameSize;
${COVERAGE_GL}
void main() {
  vec2 p = (uMaskMatrix * vec3(vTextureCoord, 1.0)).xy;
  vec2 aaUv = abs(uMaskMatrix[0].xy) * uInputPixel.z + abs(uMaskMatrix[1].xy) * uInputPixel.w;
  vec4 src = textureLod(uTexture, vTextureCoord, 0.0);
  vec4 effected = textureLod(uEffectedTexture, vTextureCoord, 0.0);
  finalColor = mix(src, effected, maskCoverage(p, aaUv));
}
`;

const MASK_WGSL = `${FILTER_GLOBALS_WGSL}
struct MaskUniforms { uMaskMatrix: mat3x3<f32>, uBox: vec4<f32>, uShape: vec4<f32>, uFrameSize: vec4<f32>, };
@group(1) @binding(0) var<uniform> maskUniforms: MaskUniforms;
@group(1) @binding(1) var uEffectedTexture: texture_2d<f32>;
@group(1) @binding(2) var uEffectedSampler: sampler;
fn maskCoverage(p: vec2<f32>, aaUv: vec2<f32>) -> f32 {
  let size = maskUniforms.uFrameSize.xy;
  let box = maskUniforms.uBox;
  let shape = maskUniforms.uShape;
  let q = p * size;
  let halfBox = 0.5 * box.zw * size;
  if (min(halfBox.x, halfBox.y) <= 1e-6) { return clamp(shape.z, 0.0, 1.0); }
  let d = q - (box.xy * size + halfBox);
  let c = cos(shape.x);
  let s = sin(shape.x);
  let r = vec2<f32>(c * d.x + s * d.y, -s * d.x + c * d.y);
  var sd: f32;
  if (shape.w > 0.5) {
    let k0 = length(r / halfBox);
    let k1 = length(r / (halfBox * halfBox));
    sd = select(-min(halfBox.x, halfBox.y), k0 * (k0 - 1.0) / k1, k1 > 0.0);
  } else {
    let e = abs(r) - halfBox;
    sd = length(max(e, vec2<f32>(0.0))) + min(max(e.x, e.y), 0.0);
  }
  let aa = max(max(aaUv.x * size.x, aaUv.y * size.y), 1e-6);
  let w = max(shape.y * 2.0 * min(halfBox.x, halfBox.y), aa);
  let m = 1.0 - smoothstep(-0.5 * w, 0.5 * w, sd);
  return mix(m, 1.0 - m, clamp(shape.z, 0.0, 1.0));
}
@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let mm = maskUniforms.uMaskMatrix;
  let p = (mm * vec3<f32>(uv, 1.0)).xy;
  let aaUv = abs(mm[0].xy) * gfu.uInputPixel.z + abs(mm[1].xy) * gfu.uInputPixel.w;
  let src = textureSampleLevel(uTexture, uSampler, uv, 0.0);
  let effected = textureSampleLevel(uEffectedTexture, uEffectedSampler, uv, 0.0);
  return mix(src, effected, maskCoverage(p, aaUv));
}
`;

/** What a mask is measured against: the display object an effect draws on,
 *  and its frame in that object's local units (a sprite's texture frame, a
 *  Group's composition rect, an Adjustment layer's composition). */
export interface MaskTarget { object: Container; frame: Rectangle }

export type MaskValues = { shape: MaskShape } & Record<MaskField, number>;

/// One effect under a mask (ADR 0176): the effect runs on a copy of its input
/// into a pooled texture, and the result is mixed back with the untouched
/// input by the mask's coverage, measured in the layer's own frame through
/// the same sprite matrix the crop uses, so it follows the layer's motion.
/// With no target, or a frame of no size, the effect applies unmasked.
export class MaskFilter extends Filter {
  private readonly uniforms: UniformGroup;
  private target: MaskTarget | null = null;
  private readonly matrix = new Matrix();
  // landmine: some effects (Pixi's BlurFilter) draw into their input, so the
  // mix would read a blurred source; the effect gets a copy. An AlphaFilter
  // at 1 because Pixi's PassthroughFilter throws in the export Worker's WebGL2.
  private readonly copy = new AlphaFilter({ alpha: 1 });

  constructor(readonly inner: Filter) {
    const uniforms = new UniformGroup({
      uMaskMatrix: { value: new Matrix(), type: "mat3x3<f32>" },
      uBox: { value: new Float32Array([0.25, 0.25, 0.5, 0.5]), type: "vec4<f32>" },
      uShape: { value: new Float32Array(4), type: "vec4<f32>" },
      uFrameSize: { value: new Float32Array([1, 1, 0, 0]), type: "vec4<f32>" },
    });
    super({
      gpuProgram: GpuProgram.from({
        vertex: { source: MASK_WGSL, entryPoint: "mainVertex" },
        fragment: { source: MASK_WGSL, entryPoint: "mainFragment" },
      }),
      glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: MASK_GL, name: "effect-mask" }),
      resources: { maskUniforms: uniforms, uEffectedTexture: Texture.EMPTY.source, uEffectedSampler: Texture.EMPTY.source.style },
    });
    this.uniforms = uniforms;
  }

  /// This frame's mask. Values come from tracks that keyframes may
  /// extrapolate, so each is clamped to its range here.
  sync(values: MaskValues): this {
    const v = (f: MaskField) => {
      const raw = values[f];
      const [lo, hi] = MASK_RANGES[f];
      return Math.min(hi, Math.max(lo, Number.isFinite(raw) ? raw : MASK_DEFAULTS[f]));
    };
    const u = this.uniforms.uniforms as { uBox: Float32Array; uShape: Float32Array };
    u.uBox.set([v("x"), v("y"), v("w"), v("h")]);
    u.uShape.set([(v("rotation") * Math.PI) / 180, v("feather"), v("invert"), values.shape === "ellipse" ? 1 : 0]);
    this.uniforms.update();
    this.padding = this.inner.padding;
    return this;
  }

  setTarget(target: MaskTarget | null): void { this.target = target; }

  override apply(filterManager: FilterSystem, input: Texture, output: RenderSurface, clearMode: boolean): void {
    const t = this.target;
    if (!t || !(t.frame.width > 0) || !(t.frame.height > 0) || !Number.isFinite(t.frame.width) || !Number.isFinite(t.frame.height)) {
      this.inner.apply(filterManager, input, output, clearMode);
      return;
    }
    const resources = this.resources as Record<string, unknown>;
    const copied = TexturePool.getSameSizeTexture(input);
    let effected: Texture | null = null;
    try {
      this.copy.apply(filterManager, input, copied, true);
      effected = TexturePool.getSameSizeTexture(input);
      this.inner.apply(filterManager, copied, effected, true);
      filterManager.calculateSpriteMatrix(this.matrix, frameSprite(t));
      const u = this.uniforms.uniforms as { uMaskMatrix: Matrix; uFrameSize: Float32Array };
      u.uMaskMatrix.copyFrom(this.matrix);
      u.uFrameSize.set([t.frame.width, t.frame.height]);
      this.uniforms.update();
      resources.uEffectedTexture = effected.source;
      resources.uEffectedSampler = effected.source.style;
      super.apply(filterManager, input, output, clearMode);
    } finally {
      // Hold no pooled texture between frames.
      resources.uEffectedTexture = Texture.EMPTY.source;
      resources.uEffectedSampler = Texture.EMPTY.source.style;
      TexturePool.returnTexture(copied);
      if (effected) TexturePool.returnTexture(effected);
      pinUniformBuffer(this.uniforms);
      pinUniformBuffer(copyUniforms(this.copy));
    }
  }

  override destroy(destroyPrograms = false): void {
    releaseUniformBuffer(this.uniforms);
    releaseUniformBuffer(copyUniforms(this.copy));
    this.copy.destroy(destroyPrograms);
    // The inner effect belongs to the chain, which destroys it.
    super.destroy(destroyPrograms);
  }
}

const copyUniforms = (f: AlphaFilter): UniformGroup => (f.resources as { alphaUniforms: UniformGroup }).alphaUniforms;

/// `calculateSpriteMatrix` maps a filter uv to 0..1 of a sprite's texture
/// frame. A stand-in whose "texture" is the target's frame, anchored at its
/// top-left, makes it map to 0..1 of that frame for any display object.
function frameSprite(t: MaskTarget): Sprite {
  const o = t.object, f = t.frame;
  return {
    worldTransform: o.worldTransform,
    renderGroup: o.renderGroup,
    parentRenderGroup: o.parentRenderGroup,
    texture: { orig: { width: f.width, height: f.height } },
    anchor: { x: -f.x / f.width, y: -f.y / f.height },
  } as unknown as Sprite;
}
