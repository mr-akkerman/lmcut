// Shader sources for the two passes of glow and halation that are not a blur:
// the bright pass (keep what lies above a luminance threshold) and the
// composite (add the blurred brights, tinted, back over the source). The blur
// between them is Pixi's own BlurFilter. GLSL and WGSL side by side.
//
// Plain JavaScript: the f16 parity gate loads this file as text.

export const BLOOM_BRIGHT_GL = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform float uThreshold;
void main() {
  vec4 src = textureLod(uTexture, vTextureCoord, 0.0);
  if (src.a < 0.0001) { finalColor = vec4(0.0); return; }
  float y = dot(src.rgb / src.a, vec3(0.2126, 0.7152, 0.0722));
  float t = clamp(uThreshold, 0.0, 1.0);
  float w = smoothstep(t, min(t + 0.1, 1.0001), y);
  finalColor = src * w;
}
`;

export const BLOOM_COMPOSITE_GL = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform sampler2D uBloomTexture;
uniform float uStrength;
uniform vec3 uTint;
void main() {
  vec4 src = textureLod(uTexture, vTextureCoord, 0.0);
  vec4 glow = textureLod(uBloomTexture, vTextureCoord, 0.0);
  vec3 rgb = src.rgb + glow.rgb * uTint * clamp(uStrength, 0.0, 1000.0) * 0.01;
  float a = clamp(max(src.a, max(rgb.r, max(rgb.g, rgb.b))), 0.0, 1.0);
  finalColor = vec4(clamp(rgb, vec3(0.0), vec3(a)), a);
}
`;

/** Pixi's filter globals and vertex stage, shared by this file's shells. */
export const FILTER_GLOBALS_WGSL = `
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

export const BLOOM_BRIGHT_WGSL = `${FILTER_GLOBALS_WGSL}
struct BloomBrightUniforms { uThreshold: f32, };
@group(1) @binding(0) var<uniform> bloomBrightUniforms: BloomBrightUniforms;
@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let src = textureSampleLevel(uTexture, uSampler, uv, 0.0);
  if (src.a < 0.0001) { return vec4<f32>(0.0); }
  let y = dot(src.rgb / src.a, vec3<f32>(0.2126, 0.7152, 0.0722));
  let t = clamp(bloomBrightUniforms.uThreshold, 0.0, 1.0);
  let w = smoothstep(t, min(t + 0.1, 1.0001), y);
  return src * w;
}
`;

export const BLOOM_COMPOSITE_WGSL = `${FILTER_GLOBALS_WGSL}
struct BloomCompositeUniforms { uStrength: f32, uTint: vec3<f32>, };
@group(1) @binding(0) var<uniform> bloomCompositeUniforms: BloomCompositeUniforms;
@group(1) @binding(1) var uBloomTexture: texture_2d<f32>;
@group(1) @binding(2) var uBloomSampler: sampler;
@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let src = textureSampleLevel(uTexture, uSampler, uv, 0.0);
  let glow = textureSampleLevel(uBloomTexture, uBloomSampler, uv, 0.0);
  let rgb = src.rgb + glow.rgb * bloomCompositeUniforms.uTint * clamp(bloomCompositeUniforms.uStrength, 0.0, 1000.0) * 0.01;
  let a = clamp(max(src.a, max(rgb.r, max(rgb.g, rgb.b))), 0.0, 1.0);
  return vec4<f32>(clamp(rgb, vec3<f32>(0.0), vec3<f32>(a)), a);
}
`;
