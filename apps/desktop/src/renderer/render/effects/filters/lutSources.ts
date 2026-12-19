// Shader sources for the `lut` effect (ADR 0175): a colour lookup through a
// float texture holding a 3D table as a tile atlas (blue picks the tile, red
// runs across it, green down it) or a 1D table as one row. Trilinear (3D) or
// linear per channel (1D), the `.cube` domain applied first, mixed with the
// source by intensity. No 3D textures, so the same code runs on WebGPU and
// WebGL2. GLSL and WGSL side by side; `shared/look/cube.ts` `applyCube` is
// the CPU reference.
//

export const LUT_GL = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform sampler2D uLutTexture;
uniform float uLutSize;
uniform float uLutCols;
uniform float uLutDims;
uniform vec2 uAtlasSize;
uniform vec3 uDomainMin;
uniform vec3 uDomainMax;
uniform float uIntensity;

vec3 tileSample(float b, vec2 rg) {
  float tx = mod(b, uLutCols);
  float ty = floor(b / uLutCols);
  vec2 px = vec2(tx, ty) * uLutSize + rg + 0.5;
  return textureLod(uLutTexture, px / uAtlasSize, 0.0).rgb;
}

void main() {
  vec4 src = textureLod(uTexture, vTextureCoord, 0.0);
  // No table bound or intensity 0: the source, untouched.
  if (src.a < 0.0001 || uIntensity <= 0.0) { finalColor = src; return; }
  vec3 c = src.rgb / src.a;
  vec3 u = clamp((c - uDomainMin) / max(uDomainMax - uDomainMin, vec3(1e-6)), 0.0, 1.0) * (uLutSize - 1.0);
  vec3 graded;
  if (uLutDims < 2.0) {
    float y = 0.5 / uAtlasSize.y;
    graded = vec3(
      textureLod(uLutTexture, vec2((u.r + 0.5) / uAtlasSize.x, y), 0.0).r,
      textureLod(uLutTexture, vec2((u.g + 0.5) / uAtlasSize.x, y), 0.0).g,
      textureLod(uLutTexture, vec2((u.b + 0.5) / uAtlasSize.x, y), 0.0).b);
  } else {
    float b0 = floor(u.b);
    float b1 = min(b0 + 1.0, uLutSize - 1.0);
    graded = mix(tileSample(b0, u.rg), tileSample(b1, u.rg), u.b - b0);
  }
  vec3 rgb = mix(c, graded, clamp(uIntensity, 0.0, 100.0) * 0.01);
  finalColor = vec4(clamp(rgb, 0.0, 1.0) * src.a, src.a);
}
`;

const GLOBALS = `
struct GlobalFilterUniforms {
  uInputSize: vec4<f32>,
  uInputPixel: vec4<f32>,
  uInputClamp: vec4<f32>,
  uOutputFrame: vec4<f32>,
  uGlobalFrame: vec4<f32>,
  uOutputTexture: vec4<f32>,
};
@group(0) @binding(0) var<uniform> gfu: GlobalFilterUniforms;
@group(0) @binding(1) var uTexture: texture_2d<f32>;
@group(0) @binding(2) var uSampler: sampler;
struct VSOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};
@vertex
fn mainVertex(@location(0) aPosition: vec2<f32>) -> VSOutput {
  var position = aPosition * gfu.uOutputFrame.zw + gfu.uOutputFrame.xy;
  position.x = position.x * (2.0 / gfu.uOutputTexture.x) - 1.0;
  position.y = position.y * (2.0 * gfu.uOutputTexture.z / gfu.uOutputTexture.y) - gfu.uOutputTexture.z;
  let uv = aPosition * (gfu.uOutputFrame.zw * gfu.uInputSize.zw);
  return VSOutput(vec4<f32>(position, 0.0, 1.0), uv);
}
`;

export const LUT_WGSL = `${GLOBALS}
struct LutUniforms {
  uLutSize: f32,
  uLutCols: f32,
  uLutDims: f32,
  uIntensity: f32,
  uAtlasSize: vec2<f32>,
  uDomainMin: vec3<f32>,
  uDomainMax: vec3<f32>,
};
@group(1) @binding(0) var<uniform> lutUniforms: LutUniforms;
@group(1) @binding(1) var uLutTexture: texture_2d<f32>;
@group(1) @binding(2) var uLutSampler: sampler;

fn tileSample(b: f32, rg: vec2<f32>) -> vec3<f32> {
  let cols = lutUniforms.uLutCols;
  let t = vec2<f32>(b - floor(b / cols) * cols, floor(b / cols));
  let px = t * lutUniforms.uLutSize + rg + 0.5;
  return textureSampleLevel(uLutTexture, uLutSampler, px / lutUniforms.uAtlasSize, 0.0).rgb;
}

@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let src = textureSampleLevel(uTexture, uSampler, uv, 0.0);
  // No table bound or intensity 0: the source, untouched.
  if (src.a < 0.0001 || lutUniforms.uIntensity <= 0.0) { return src; }
  let c = src.rgb / src.a;
  let span = max(lutUniforms.uDomainMax - lutUniforms.uDomainMin, vec3<f32>(1e-6));
  let u = clamp((c - lutUniforms.uDomainMin) / span, vec3<f32>(0.0), vec3<f32>(1.0)) * (lutUniforms.uLutSize - 1.0);
  var graded: vec3<f32>;
  let atlas = lutUniforms.uAtlasSize;
  if (lutUniforms.uLutDims < 2.0) {
    let y = 0.5 / atlas.y;
    graded = vec3<f32>(
      textureSampleLevel(uLutTexture, uLutSampler, vec2<f32>((u.r + 0.5) / atlas.x, y), 0.0).r,
      textureSampleLevel(uLutTexture, uLutSampler, vec2<f32>((u.g + 0.5) / atlas.x, y), 0.0).g,
      textureSampleLevel(uLutTexture, uLutSampler, vec2<f32>((u.b + 0.5) / atlas.x, y), 0.0).b);
  } else {
    let b0 = floor(u.b);
    let b1 = min(b0 + 1.0, lutUniforms.uLutSize - 1.0);
    graded = mix(tileSample(b0, u.rg), tileSample(b1, u.rg), u.b - b0);
  }
  let rgb = mix(c, graded, clamp(lutUniforms.uIntensity, 0.0, 100.0) * 0.01);
  return vec4<f32>(clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0)) * src.a, src.a);
}
`;
