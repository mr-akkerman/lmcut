// Shader sources for the colour-grading kinds (exposure, white balance,
// lift/gamma/gain, curves, HSL, vibrance, fade, split toning, black & white).
//
// Each operation is written ONCE as a body in a small GLSL subset and the WGSL
// twin is derived from it by `toWgsl`, so the two backends cannot drift. The
// subset: declarations are `float x = …;` or `vec3 x = …;`, uniforms are read
// as `u_<param>`, every call takes arguments of one type (WGSL has no
// scalar-to-vector promotion in clamp/pow/mix), float literals carry a point,
// and there are no ternaries, loops or reserved WGSL words. Bodies work on
// straight (not premultiplied) display-gamma `rgb` in [0, 1]; the shell
// unpremultiplies, clamps the result and premultiplies again.
//
// Stored params are not range-checked (ADR 0027) and keyframe extrapolation
// can leave the catalog range, so every body stays finite for any finite
// uniform: exponents, divisors and gamma are clamped where they could
// overflow or reach zero. ColorOpFilter keeps non-finite values out.
//
// No imports: the f16 parity gate transpiles and evaluates this file as is.

export interface ColorOpSource {
  /// Param keys in uniform order; each is the uniform `u_<key>`.
  params: readonly string[];
  /// The values at which the op changes nothing; a param absent here never
  /// blocks identity. null: the op always changes the picture (black & white).
  neutral: Readonly<Record<string, number>> | null;
  body: string;
}

const HSL_BANDS = ["red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta"] as const;
/// Band centres in degrees; each band's weight falls to zero at its
/// neighbours' centres, so the weights partition the hue circle.
export const HSL_BAND_CENTERS = [0, 30, 60, 120, 180, 240, 270, 300] as const;

const CURVE_CHANNELS = ["master", "red", "green", "blue"] as const;
const CURVE_ZONES = ["shadows", "darks", "lights", "highlights"] as const;

const curveArgs = (channel: string) => CURVE_ZONES.map((z) => `u_${channel}_${z}`).join(", ");

function hslBody(): string {
  const lines = [
    "vec3 hsl = rgb2hsl(rgb);",
    "float h = hsl.x * 360.0;",
    "float dh = 0.0;",
    "float ds = 0.0;",
    "float dl = 0.0;",
  ];
  HSL_BANDS.forEach((band, i) => {
    const n = HSL_BAND_CENTERS.length;
    const c = HSL_BAND_CENTERS[i]!;
    let p = HSL_BAND_CENTERS[(i + n - 1) % n]!;
    let q = HSL_BAND_CENTERS[(i + 1) % n]!;
    if (p > c) p -= 360;
    if (q < c) q += 360;
    lines.push(`float w_${band} = hueWeight(h, ${p.toFixed(1)}, ${c.toFixed(1)}, ${q.toFixed(1)});`);
    lines.push(`dh = dh + w_${band} * u_${band}_hue;`);
    lines.push(`ds = ds + w_${band} * u_${band}_sat;`);
    lines.push(`dl = dl + w_${band} * u_${band}_lum;`);
  });
  lines.push(
    "float nh = fract((h + dh * 0.3) / 360.0 + 1.0);",
    "float ns = clamp(hsl.y * (1.0 + ds * 0.01), 0.0, 1.0);",
    "float nl = clamp(hsl.z + dl * 0.003 * (1.0 - abs(2.0 * hsl.z - 1.0)) * hsl.y, 0.0, 1.0);",
    "rgb = hsl2rgb(vec3(nh, ns, nl));",
  );
  return lines.join("\n");
}

export const COLOR_OPS: Readonly<Record<string, ColorOpSource>> = {
  exposure: {
    params: ["stops"],
    neutral: { stops: 0 },
    body: `
vec3 lin = pow(rgb, vec3(2.2)) * exp2(clamp(u_stops, -20.0, 20.0));
rgb = pow(clamp(lin, vec3(0.0), vec3(1.0)), vec3(1.0 / 2.2));`,
  },
  white_balance: {
    params: ["temperature", "tint"],
    neutral: { temperature: 0, tint: 0 },
    body: `
float t = u_temperature * 0.01;
float g = u_tint * 0.01;
vec3 gains = max(vec3(1.0 + 0.3 * t, 1.0 - 0.25 * g, 1.0 - 0.3 * t), vec3(0.01));
gains = gains / dot(gains, LUMA);
vec3 lin = pow(rgb, vec3(2.2)) * gains;
rgb = pow(clamp(lin, vec3(0.0), vec3(1.0)), vec3(1.0 / 2.2));`,
  },
  lift_gamma_gain: {
    params: [
      "lift_r", "lift_g", "lift_b",
      "gamma_r", "gamma_g", "gamma_b",
      "gain_r", "gain_g", "gain_b",
      "offset_r", "offset_g", "offset_b",
    ],
    neutral: { lift_r: 0, lift_g: 0, lift_b: 0, gamma_r: 1, gamma_g: 1, gamma_b: 1, gain_r: 1, gain_g: 1, gain_b: 1, offset_r: 0, offset_g: 0, offset_b: 0 },
    body: `
vec3 lift = vec3(u_lift_r, u_lift_g, u_lift_b);
vec3 gam = clamp(vec3(u_gamma_r, u_gamma_g, u_gamma_b), vec3(0.01), vec3(100.0));
vec3 gn = vec3(u_gain_r, u_gain_g, u_gain_b);
vec3 ofs = vec3(u_offset_r, u_offset_g, u_offset_b);
vec3 v = gn * (rgb + lift * (vec3(1.0) - rgb)) + ofs;
rgb = pow(clamp(v, vec3(0.0), vec3(1.0)), vec3(1.0) / gam);`,
  },
  curves: {
    params: CURVE_CHANNELS.flatMap((c) => CURVE_ZONES.map((z) => `${c}_${z}`)),
    neutral: Object.fromEntries(CURVE_CHANNELS.flatMap((c) => CURVE_ZONES.map((z) => [`${c}_${z}`, 0]))),
    body: `
rgb = vec3(curve4(rgb.r, ${curveArgs("master")}), curve4(rgb.g, ${curveArgs("master")}), curve4(rgb.b, ${curveArgs("master")}));
rgb = vec3(curve4(rgb.r, ${curveArgs("red")}), curve4(rgb.g, ${curveArgs("green")}), curve4(rgb.b, ${curveArgs("blue")}));`,
  },
  hsl: {
    params: HSL_BANDS.flatMap((b) => [`${b}_hue`, `${b}_sat`, `${b}_lum`]),
    neutral: Object.fromEntries(HSL_BANDS.flatMap((b) => [[`${b}_hue`, 0], [`${b}_sat`, 0], [`${b}_lum`, 0]])),
    body: hslBody(),
  },
  vibrance: {
    params: ["amount"],
    neutral: { amount: 0 },
    body: `
float y = dot(rgb, LUMA);
float sat = max(rgb.r, max(rgb.g, rgb.b)) - min(rgb.r, min(rgb.g, rgb.b));
float a = u_amount * 0.01;
float k = mix(a, a * (1.0 - sat), step(0.0, a));
rgb = vec3(y) + (rgb - vec3(y)) * (1.0 + k);`,
  },
  fade: {
    params: ["amount"],
    neutral: { amount: 0 },
    body: `
float f = u_amount * 0.01;
rgb = vec3(0.25 * f) + rgb * (1.0 - 0.3 * f);`,
  },
  split_toning: {
    params: ["shadows_hue", "shadows_strength", "highlights_hue", "highlights_strength", "balance"],
    neutral: { shadows_strength: 0, highlights_strength: 0 },
    body: `
float y = dot(rgb, LUMA);
float pivot = clamp(0.5 + u_balance * 0.004, 0.1, 0.9);
float ws = 1.0 - smoothstep(0.0, pivot, y);
float wh = smoothstep(pivot, 1.0, y);
rgb = rgb + hueChroma(u_shadows_hue) * (u_shadows_strength * 0.003 * ws) + hueChroma(u_highlights_hue) * (u_highlights_strength * 0.003 * wh);`,
  },
  black_white: {
    params: ["red", "green", "blue"],
    neutral: null,
    body: `
float m = dot(rgb, vec3(u_red, u_green, u_blue) * 0.01);
rgb = vec3(m);`,
  },
};

const GL_HELPERS = `
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
float zoneBump(float x, float c) {
  float t = clamp((x - c + 0.2) / 0.4, 0.0, 1.0);
  float s = sin(3.14159265 * t);
  return s * s;
}
float curve4(float x, float a, float b, float c, float d) {
  float v = x;
  v = v + a * 0.0012 * zoneBump(v, 0.2);
  v = v + b * 0.0012 * zoneBump(v, 0.4);
  v = v + c * 0.0012 * zoneBump(v, 0.6);
  v = v + d * 0.0012 * zoneBump(v, 0.8);
  return clamp(v, 0.0, 1.0);
}
float tri(float x, float p, float c, float q) {
  float up = clamp((x - p) / (c - p), 0.0, 1.0);
  float down = clamp((q - x) / (q - c), 0.0, 1.0);
  float w = mix(up, down, step(c, x));
  return w * w * (3.0 - 2.0 * w);
}
float hueWeight(float h, float p, float c, float q) {
  return max(tri(h, p, c, q), max(tri(h - 360.0, p, c, q), tri(h + 360.0, p, c, q)));
}
vec3 rgb2hsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float l = (mx + mn) * 0.5;
  float d = mx - mn;
  if (d < 1e-6) { return vec3(0.0, 0.0, l); }
  float s = d / (1.0 - abs(2.0 * l - 1.0));
  float h;
  if (mx == c.r) { h = (c.g - c.b) / d; }
  else if (mx == c.g) { h = (c.b - c.r) / d + 2.0; }
  else { h = (c.r - c.g) / d + 4.0; }
  return vec3(fract(h / 6.0 + 1.0), clamp(s, 0.0, 1.0), l);
}
vec3 hueRgb(float h) {
  return clamp(abs(fract(vec3(h) + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - vec3(3.0)) - vec3(1.0), vec3(0.0), vec3(1.0));
}
vec3 hsl2rgb(vec3 c) {
  float chroma = (1.0 - abs(2.0 * c.z - 1.0)) * c.y;
  return (hueRgb(c.x) - vec3(0.5)) * chroma + vec3(c.z);
}
vec3 hueChroma(float deg) {
  vec3 t = hueRgb(fract(deg / 360.0 + 1.0));
  return t - vec3(dot(t, LUMA));
}
`;

const WGSL_HELPERS = `
const LUMA = vec3<f32>(0.2126, 0.7152, 0.0722);
fn zoneBump(x: f32, c: f32) -> f32 {
  let t = clamp((x - c + 0.2) / 0.4, 0.0, 1.0);
  let s = sin(3.14159265 * t);
  return s * s;
}
fn curve4(x: f32, a: f32, b: f32, c: f32, d: f32) -> f32 {
  var v = x;
  v = v + a * 0.0012 * zoneBump(v, 0.2);
  v = v + b * 0.0012 * zoneBump(v, 0.4);
  v = v + c * 0.0012 * zoneBump(v, 0.6);
  v = v + d * 0.0012 * zoneBump(v, 0.8);
  return clamp(v, 0.0, 1.0);
}
fn tri(x: f32, p: f32, c: f32, q: f32) -> f32 {
  let up = clamp((x - p) / (c - p), 0.0, 1.0);
  let down = clamp((q - x) / (q - c), 0.0, 1.0);
  let w = mix(up, down, step(c, x));
  return w * w * (3.0 - 2.0 * w);
}
fn hueWeight(h: f32, p: f32, c: f32, q: f32) -> f32 {
  return max(tri(h, p, c, q), max(tri(h - 360.0, p, c, q), tri(h + 360.0, p, c, q)));
}
fn rgb2hsl(c: vec3<f32>) -> vec3<f32> {
  let mx = max(c.r, max(c.g, c.b));
  let mn = min(c.r, min(c.g, c.b));
  let l = (mx + mn) * 0.5;
  let d = mx - mn;
  if (d < 1e-6) { return vec3<f32>(0.0, 0.0, l); }
  let s = d / (1.0 - abs(2.0 * l - 1.0));
  var h: f32;
  if (mx == c.r) { h = (c.g - c.b) / d; }
  else if (mx == c.g) { h = (c.b - c.r) / d + 2.0; }
  else { h = (c.r - c.g) / d + 4.0; }
  return vec3<f32>(fract(h / 6.0 + 1.0), clamp(s, 0.0, 1.0), l);
}
fn hueRgb(h: f32) -> vec3<f32> {
  return clamp(abs(fract(vec3<f32>(h) + vec3<f32>(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - vec3<f32>(3.0)) - vec3<f32>(1.0), vec3<f32>(0.0), vec3<f32>(1.0));
}
fn hsl2rgb(c: vec3<f32>) -> vec3<f32> {
  let chroma = (1.0 - abs(2.0 * c.z - 1.0)) * c.y;
  return (hueRgb(c.x) - vec3<f32>(0.5)) * chroma + vec3<f32>(c.z);
}
fn hueChroma(deg: f32) -> vec3<f32> {
  let t = hueRgb(fract(deg / 360.0 + 1.0));
  return t - vec3<f32>(dot(t, LUMA));
}
`;

/// The uniform names a kind's filter declares, `u_identity` first: 1 when
/// every param sits at its neutral value, so the shell passes the source
/// through bit for bit instead of round-tripping it through the maths.
export function colorOpUniformNames(kind: string): string[] {
  return ["u_identity", ...COLOR_OPS[kind]!.params.map((p) => `u_${p}`)];
}

/// Whether `values` leave the picture untouched (see `ColorOpSource.neutral`).
export function colorOpIsIdentity(kind: string, values: Readonly<Record<string, number>>): boolean {
  const neutral = COLOR_OPS[kind]!.neutral;
  if (!neutral) return false;
  return Object.entries(neutral).every(([k, v]) => values[k] === v);
}

/// The subset-to-WGSL rewrite. Only the forms the subset allows are handled;
/// colorOpSources.test.ts checks that no GLSL-only form survives.
export function toWgsl(body: string): string {
  return body
    .replace(/\bvec3\(/g, "vec3<f32>(")
    .replace(/\bfloat (\w+) =/g, "var $1: f32 =")
    .replace(/\bvec3 (\w+) =/g, "var $1: vec3<f32> =")
    .replace(/\bu_(\w+)/g, "colorOpUniforms.u_$1");
}

export function colorOpFragGl(kind: string): string {
  const uniforms = colorOpUniformNames(kind).map((u) => `uniform float ${u};`).join("\n");
  return `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
${uniforms}
${GL_HELPERS}
void main() {
  vec4 src = textureLod(uTexture, vTextureCoord, 0.0);
  if (u_identity > 0.5 || src.a < 0.0001) { finalColor = src; return; }
  vec3 rgb = clamp(src.rgb / src.a, vec3(0.0), vec3(1.0));
${COLOR_OPS[kind]!.body}
  finalColor = vec4(clamp(rgb, vec3(0.0), vec3(1.0)) * src.a, src.a);
}
`;
}

export function colorOpWgsl(kind: string): string {
  const fields = colorOpUniformNames(kind).map((u) => `  ${u}: f32,`).join("\n");
  return `
struct GlobalFilterUniforms {
  uInputSize: vec4<f32>,
  uInputPixel: vec4<f32>,
  uInputClamp: vec4<f32>,
  uOutputFrame: vec4<f32>,
  uGlobalFrame: vec4<f32>,
  uOutputTexture: vec4<f32>,
};
struct ColorOpUniforms {
${fields}
};
@group(0) @binding(0) var<uniform> gfu: GlobalFilterUniforms;
@group(0) @binding(1) var uTexture: texture_2d<f32>;
@group(0) @binding(2) var uSampler: sampler;
@group(1) @binding(0) var<uniform> colorOpUniforms: ColorOpUniforms;
${WGSL_HELPERS}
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
@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let src = textureSampleLevel(uTexture, uSampler, uv, 0.0);
  if (colorOpUniforms.u_identity > 0.5 || src.a < 0.0001) { return src; }
  var rgb = clamp(src.rgb / src.a, vec3<f32>(0.0), vec3<f32>(1.0));
${toWgsl(COLOR_OPS[kind]!.body)}
  return vec4<f32>(clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0)) * src.a, src.a);
}
`;
}
