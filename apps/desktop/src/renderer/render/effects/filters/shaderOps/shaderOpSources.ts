// Shader sources for the single-pass built-in kinds: the colour grades
// (exposure, white balance, lift/gamma/gain, curves, HSL, vibrance, fade,
// split toning, black & white) and the stylise and optics kinds (vignette,
// film grain, chromatic aberration, pixelate, posterize, dither, lens blur,
// tilt-shift).
//
// Each operation is written ONCE as a body in a small GLSL subset and the WGSL
// twin is derived from it by `toWgsl`, so the two backends cannot drift. The
// subset: declarations are `float|vec2|vec3|vec4 x = …;`, uniforms are read
// as `u_<param>`, every call takes arguments of one type (WGSL has no
// scalar-to-vector promotion in clamp/pow/mix), float literals carry a point,
// and there are no ternaries, loops or reserved WGSL words (repeated taps are
// unrolled in JS). A "straight" body works on unpremultiplied display-gamma
// `rgb` in [0, 1]; the shell unpremultiplies, clamps the result and
// premultiplies again. A "premultiplied" body reads `src` and writes `prem`
// (premultiplied RGBA) and may tap neighbours with `tapP(uv, offsetPx)`, which
// clamps inside the filter's input so no other pooled texture is read. Every
// body may read `uv` (texture coordinate), `px` (pixel position in the
// effect's frame), `fuv` (that position over the frame, 0..1, y down) and
// `res` (frame size in pixels); a timed op also reads `u_seed` (per effect
// instance) and `u_tick` (layer time in ms, wrapped), so its noise is the same
// in preview and export: its noise is an integer hash of whole-number inputs
// (cell, tick, seed), bit-identical on every backend.
//
// Stored params are not range-checked (ADR 0027) and keyframe extrapolation
// can leave the catalog range, so every body stays finite for any finite
// uniform: exponents, divisors and gamma are clamped where they could
// overflow or reach zero. ShaderOpFilter keeps non-finite values out.
//
// No imports: the f16 parity gate transpiles and evaluates this file as is.

export type ShaderOpCategory = "color" | "stylize" | "blur";

export interface ShaderOpSource {
  category: ShaderOpCategory;
  mode?: "straight" | "premultiplied";
  /// Reads `u_seed` and `u_tick`, fed per frame by the effect chain.
  timed?: boolean;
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

/// Twice the catalog's lens-blur maximum: room for keyframe overshoot while
/// bounding each tap's reach (and the texture cache misses it costs).
export const DISC_MAX_RADIUS = 100;

/// Taps of the lens-blur disc: a Vogel spiral, evenly covering the unit disc.
export const DISC_TAPS: ReadonlyArray<readonly [number, number]> = Array.from({ length: 48 }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / 48);
  const t = i * 2.399963229728653;
  return [Number((r * Math.cos(t)).toFixed(5)), Number((r * Math.sin(t)).toFixed(5))] as const;
});

/// Below a hundredth of a pixel the disc is the source: skip its 48 taps
/// (tilt-shift's sharp band, a radius keyed to zero).
function discBody(radius: string): string {
  const lines = [`float rad = ${radius};`, "if (rad > 0.01) {", "vec4 acc = vec4(0.0);"];
  for (const [x, y] of DISC_TAPS) lines.push(`acc = acc + tapP(uv, vec2(${x.toFixed(5)}, ${y.toFixed(5)}) * rad);`);
  lines.push(`prem = acc * ${(1 / DISC_TAPS.length).toFixed(8)};`, "}");
  return lines.join("\n");
}

export const SHADER_OPS: Readonly<Record<string, ShaderOpSource>> = {
  exposure: {
    category: "color",
    params: ["stops"],
    neutral: { stops: 0 },
    body: `
vec3 lin = pow(rgb, vec3(2.2)) * exp2(clamp(u_stops, -20.0, 20.0));
rgb = pow(clamp(lin, vec3(0.0), vec3(1.0)), vec3(1.0 / 2.2));`,
  },
  white_balance: {
    category: "color",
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
    category: "color",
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
    category: "color",
    params: CURVE_CHANNELS.flatMap((c) => CURVE_ZONES.map((z) => `${c}_${z}`)),
    neutral: Object.fromEntries(CURVE_CHANNELS.flatMap((c) => CURVE_ZONES.map((z) => [`${c}_${z}`, 0]))),
    body: `
rgb = vec3(curve4(rgb.r, ${curveArgs("master")}), curve4(rgb.g, ${curveArgs("master")}), curve4(rgb.b, ${curveArgs("master")}));
rgb = vec3(curve4(rgb.r, ${curveArgs("red")}), curve4(rgb.g, ${curveArgs("green")}), curve4(rgb.b, ${curveArgs("blue")}));`,
  },
  hsl: {
    category: "color",
    params: HSL_BANDS.flatMap((b) => [`${b}_hue`, `${b}_sat`, `${b}_lum`]),
    neutral: Object.fromEntries(HSL_BANDS.flatMap((b) => [[`${b}_hue`, 0], [`${b}_sat`, 0], [`${b}_lum`, 0]])),
    body: hslBody(),
  },
  vibrance: {
    category: "color",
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
    category: "color",
    params: ["amount"],
    neutral: { amount: 0 },
    body: `
float f = u_amount * 0.01;
rgb = vec3(0.25 * f) + rgb * (1.0 - 0.3 * f);`,
  },
  split_toning: {
    category: "color",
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
    category: "color",
    params: ["red", "green", "blue"],
    neutral: null,
    body: `
float m = dot(rgb, vec3(u_red, u_green, u_blue) * 0.01);
rgb = vec3(m);`,
  },
  vignette: {
    category: "stylize",
    params: ["amount", "midpoint", "roundness", "feather"],
    neutral: { amount: 0 },
    body: `
vec2 d = abs(fuv - vec2(0.5)) * 2.0;
float rnd = clamp(u_roundness * 0.01, -1.0, 1.0);
vec2 q = d * mix(vec2(1.0), res / max(min(res.x, res.y), 1.0), max(rnd, 0.0));
float n = 2.0 + 4.0 * max(-rnd, 0.0);
float dist = pow(pow(q.x, n) + pow(q.y, n), 1.0 / n);
float mid = 0.2 + clamp(u_midpoint, 0.0, 100.0) * 0.012;
float fea = clamp(u_feather, 1.0, 100.0) * 0.01;
float w = smoothstep(mid - fea * 0.5, mid + fea * 0.5, dist);
float a = clamp(u_amount * 0.01, -1.0, 1.0);
rgb = mix(rgb, mix(rgb * (1.0 + a), mix(rgb, vec3(1.0), a), step(0.0, a)), w);`,
  },
  film_grain: {
    category: "stylize",
    timed: true,
    params: ["amount", "size", "roughness"],
    neutral: { amount: 0 },
    body: `
vec2 cell = floor(floor(px) / clamp(u_size, 0.5, 64.0));
float fine = hash4(vec4(cell, u_tick, u_seed)) - 0.5;
float coarse = hash4(vec4(floor(cell * 0.5), u_tick, u_seed + 100003.0)) - 0.5;
float g = mix(coarse, fine, clamp(u_roughness * 0.01, 0.0, 1.0));
float y = dot(rgb, LUMA);
rgb = rgb + vec3(g * clamp(u_amount, 0.0, 100.0) * 0.004 * (0.3 + 4.0 * y * (1.0 - y)));`,
  },
  chromatic_aberration: {
    category: "stylize",
    mode: "premultiplied",
    params: ["amount"],
    neutral: { amount: 0 },
    body: `
vec2 off = (fuv - vec2(0.5)) * 2.0 * clamp(u_amount, -200.0, 200.0);
vec4 r = tapP(uv, off);
vec4 b = tapP(uv, off * -1.0);
float a = max(src.a, max(r.a, b.a));
prem = vec4(r.r, src.g, b.b, a);`,
  },
  pixelate: {
    category: "stylize",
    mode: "premultiplied",
    params: ["size"],
    neutral: { size: 1 },
    body: `
float s = clamp(u_size, 1.0, 1000.0);
vec2 c = (floor(px / s) + vec2(0.5)) * s;
prem = tapP(uv, c - px);`,
  },
  posterize: {
    category: "stylize",
    params: ["levels"],
    neutral: { levels: 256 },
    body: `
float l = clamp(floor(u_levels), 2.0, 256.0) - 1.0;
rgb = floor(rgb * l + vec3(0.5)) / l;`,
  },
  dither: {
    category: "stylize",
    params: ["levels", "amount"],
    neutral: { amount: 0 },
    body: `
float l = clamp(floor(u_levels), 2.0, 256.0) - 1.0;
float th = bayer4(floor(px)) - 0.5;
vec3 q = floor(rgb * l + vec3(0.5 + th)) / l;
rgb = mix(rgb, q, clamp(u_amount * 0.01, 0.0, 1.0));`,
  },
  lens_blur: {
    category: "blur",
    mode: "premultiplied",
    params: ["radius"],
    neutral: { radius: 0 },
    body: discBody(`clamp(u_radius, 0.0, ${DISC_MAX_RADIUS.toFixed(1)})`),
  },
  tilt_shift: {
    category: "blur",
    mode: "premultiplied",
    params: ["radius", "center", "width", "feather", "angle"],
    neutral: { radius: 0 },
    body: `
float ang = radians(u_angle);
float dist = abs(dot(fuv - vec2(0.5, u_center), vec2(0.0 - sin(ang), cos(ang))));
float hw = clamp(u_width, 0.0, 1.0) * 0.5;
float rr = clamp(u_radius, 0.0, ${DISC_MAX_RADIUS.toFixed(1)}) * smoothstep(hw, hw + clamp(u_feather, 0.001, 1.0), dist);
${discBody("rr")}`,
  },
};

const GL_HELPERS = `
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
vec4 tapP(vec2 c, vec2 offPx) {
  return textureLod(uTexture, clamp(c + offPx * uInputSize.zw, uInputClamp.xy, uInputClamp.zw), 0.0);
}
float hash4(vec4 p) {
  uvec4 q = uvec4(ivec4(p));
  uint h = q.x * 1664525u + q.y * 22695477u + q.z * 2891336453u + q.w * 3812015801u;
  h = h ^ (h >> 16u); h = h * 2246822519u; h = h ^ (h >> 13u); h = h * 3266489917u; h = h ^ (h >> 16u);
  return float(h >> 8u) * (1.0 / 16777216.0);
}
float bayer2(vec2 a) { return a.x * 2.0 + a.y * 3.0 - 4.0 * a.x * a.y; }
float bayer4(vec2 p) {
  vec2 q = p - 4.0 * floor(p * 0.25);
  vec2 lo = q - 2.0 * floor(q * 0.5);
  return (4.0 * bayer2(lo) + bayer2(floor(q * 0.5)) + 0.5) / 16.0;
}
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
fn tapP(c: vec2<f32>, offPx: vec2<f32>) -> vec4<f32> {
  return textureSampleLevel(uTexture, uSampler, clamp(c + offPx * gfu.uInputSize.zw, gfu.uInputClamp.xy, gfu.uInputClamp.zw), 0.0);
}
fn hash4(p: vec4<f32>) -> f32 {
  let q = vec4<u32>(vec4<i32>(p));
  var h = q.x * 1664525u + q.y * 22695477u + q.z * 2891336453u + q.w * 3812015801u;
  h = h ^ (h >> 16u); h = h * 2246822519u; h = h ^ (h >> 13u); h = h * 3266489917u; h = h ^ (h >> 16u);
  return f32(h >> 8u) * (1.0 / 16777216.0);
}
fn bayer2(a: vec2<f32>) -> f32 { return a.x * 2.0 + a.y * 3.0 - 4.0 * a.x * a.y; }
fn bayer4(p: vec2<f32>) -> f32 {
  let q = p - 4.0 * floor(p * 0.25);
  let lo = q - 2.0 * floor(q * 0.5);
  return (4.0 * bayer2(lo) + bayer2(floor(q * 0.5)) + 0.5) / 16.0;
}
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
export function shaderOpUniformNames(kind: string): string[] {
  const op = SHADER_OPS[kind]!;
  return ["u_identity", ...op.params.map((p) => `u_${p}`), ...(op.timed ? ["u_seed", "u_tick"] : [])];
}

/// Whether `values` leave the picture untouched (see `ShaderOpSource.neutral`).
export function shaderOpIsIdentity(kind: string, values: Readonly<Record<string, number>>): boolean {
  const neutral = SHADER_OPS[kind]!.neutral;
  if (!neutral) return false;
  return Object.entries(neutral).every(([k, v]) => values[k] === v);
}

/// The subset-to-WGSL rewrite. Only the forms the subset allows are handled;
/// shaderOpSources.test.ts checks that no GLSL-only form survives.
export function toWgsl(body: string): string {
  return body
    .replace(/\bvec([234])\(/g, "vec$1<f32>(")
    .replace(/\bfloat (\w+) =/g, "var $1: f32 =")
    .replace(/\bvec([234]) (\w+) =/g, "var $2: vec$1<f32> =")
    .replace(/\bu_(\w+)/g, "shaderOpUniforms.u_$1");
}

export function shaderOpFragGl(kind: string): string {
  const op = SHADER_OPS[kind]!;
  const uniforms = shaderOpUniformNames(kind).map((u) => `uniform float ${u};`).join("\n");
  const main = op.mode === "premultiplied"
    ? `  vec4 prem = src;
${op.body}
  float pa = clamp(prem.a, 0.0, 1.0);
  finalColor = vec4(clamp(prem.rgb, vec3(0.0), vec3(pa)), pa);`
    : `  if (src.a < 0.0001) { finalColor = src; return; }
  vec3 rgb = clamp(src.rgb / src.a, vec3(0.0), vec3(1.0));
${op.body}
  finalColor = vec4(clamp(rgb, vec3(0.0), vec3(1.0)) * src.a, src.a);`;
  // uInputSize is declared highp to match the vertex stage, which Pixi always
  // compiles highp; an ES 3.00 linker requires the same precision in both.
  return `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform highp vec4 uInputSize;
uniform vec4 uInputClamp;
uniform vec4 uOutputFrame;
${uniforms}
${GL_HELPERS}
void main() {
  vec2 uv = vTextureCoord;
  vec4 src = textureLod(uTexture, uv, 0.0);
  if (u_identity > 0.5) { finalColor = src; return; }
  vec2 px = uv * uInputSize.xy;
  vec2 res = uOutputFrame.zw;
  vec2 fuv = px / max(res, vec2(1.0));
${main}
}
`;
}

export function shaderOpWgsl(kind: string): string {
  const op = SHADER_OPS[kind]!;
  const main = op.mode === "premultiplied"
    ? `  var prem = src;
${toWgsl(op.body)}
  let pa = clamp(prem.a, 0.0, 1.0);
  return vec4<f32>(clamp(prem.rgb, vec3<f32>(0.0), vec3<f32>(pa)), pa);`
    : `  if (src.a < 0.0001) { return src; }
  var rgb = clamp(src.rgb / src.a, vec3<f32>(0.0), vec3<f32>(1.0));
${toWgsl(op.body)}
  return vec4<f32>(clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0)) * src.a, src.a);`;
  const fields = shaderOpUniformNames(kind).map((u) => `  ${u}: f32,`).join("\n");
  return `
struct GlobalFilterUniforms {
  uInputSize: vec4<f32>,
  uInputPixel: vec4<f32>,
  uInputClamp: vec4<f32>,
  uOutputFrame: vec4<f32>,
  uGlobalFrame: vec4<f32>,
  uOutputTexture: vec4<f32>,
};
struct ShaderOpUniforms {
${fields}
};
@group(0) @binding(0) var<uniform> gfu: GlobalFilterUniforms;
@group(0) @binding(1) var uTexture: texture_2d<f32>;
@group(0) @binding(2) var uSampler: sampler;
@group(1) @binding(0) var<uniform> shaderOpUniforms: ShaderOpUniforms;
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
  if (shaderOpUniforms.u_identity > 0.5) { return src; }
  let px = uv * gfu.uInputSize.xy;
  let res = gfu.uOutputFrame.zw;
  let fuv = px / max(res, vec2<f32>(1.0));
${main}
}
`;
}

/// The member of a fused run that is a 4×5 colour matrix (brightness,
/// contrast, saturation): pixi's ColorMatrixFilter maths as a straight body,
/// alpha row left out because every writer keeps it the identity.
export const COLOR_MATRIX_MEMBER = "color_matrix";

const COLOR_MATRIX_PARAMS = Array.from({ length: 15 }, (_, i) => `m${i}`);

const COLOR_MATRIX_BODY = `
vec3 cm = vec3(
  u_m0 * rgb.r + u_m1 * rgb.g + u_m2 * rgb.b + u_m3 * src.a + u_m4,
  u_m5 * rgb.r + u_m6 * rgb.g + u_m7 * rgb.b + u_m8 * src.a + u_m9,
  u_m10 * rgb.r + u_m11 * rgb.g + u_m12 * rgb.b + u_m13 * src.a + u_m14);
rgb = cm;`;

/// Whether a fused run may hold `member`: a straight shader op (it reads only
/// its own pixel, unpremultiplied) or the colour matrix.
export function fusableMember(member: string): boolean {
  if (member === COLOR_MATRIX_MEMBER) return true;
  return Object.hasOwn(SHADER_OPS, member) && SHADER_OPS[member]!.mode !== "premultiplied";
}

/// The uniforms member `index` of a fused run declares, each `u_<index>_<name>`
/// with `<name>` the member's own uniform minus its `u_`, identity first.
export function fusedMemberUniformNames(member: string, index: number): string[] {
  const own = member === COLOR_MATRIX_MEMBER
    ? ["u_identity", ...COLOR_MATRIX_PARAMS.map((p) => `u_${p}`)]
    : shaderOpUniformNames(member);
  return own.map((u) => `u_${index}_${u.slice(2)}`);
}

export function fusedUniformNames(members: readonly string[]): string[] {
  return members.flatMap((m, i) => fusedMemberUniformNames(m, i));
}

/// One pass for a run of straight ops: each member's body in its own block, in
/// order, skipped at its identity. Each block bounds `rgb` as the separate pass
/// it replaces would: a shader op clamps what it reads and what it writes, the
/// colour matrix (pixi's ColorMatrixFilter) does neither, so a float target
/// keeps its out-of-range values as it would between separate passes. Its own
/// uniforms are renamed `u_<index>_…` so two members of one kind do not share
/// them.
function fusedBody(members: readonly string[]): string {
  return members.map((member, i) => {
    const own = (body: string) => body.replace(/\bu_(\w+)/g, `u_${i}_$1`);
    if (member === COLOR_MATRIX_MEMBER) return `if (u_${i}_identity < 0.5) {
${own(COLOR_MATRIX_BODY)}
}`;
    return `if (u_${i}_identity < 0.5) {
rgb = clamp(rgb, vec3(0.0), vec3(1.0));
${own(SHADER_OPS[member]!.body)}
rgb = clamp(rgb, vec3(0.0), vec3(1.0));
}`;
  }).join("\n");
}

/// The condition under which every member is at its identity, when the pass
/// returns its input untouched as each separate pass would.
function fusedIdentity(members: readonly string[]): string {
  if (members.length === 0) throw new Error("a fused pass needs members");
  return members.map((_, i) => `u_${i}_identity > 0.5`).join(" && ");
}

export function fusedFragGl(members: readonly string[]): string {
  const uniforms = fusedUniformNames(members).map((u) => `uniform float ${u};`).join("\n");
  return `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform highp vec4 uInputSize;
uniform vec4 uInputClamp;
uniform vec4 uOutputFrame;
${uniforms}
${GL_HELPERS}
void main() {
  vec2 uv = vTextureCoord;
  vec4 src = textureLod(uTexture, uv, 0.0);
  if (src.a < 0.0001 || (${fusedIdentity(members)})) { finalColor = src; return; }
  vec2 px = uv * uInputSize.xy;
  vec2 res = uOutputFrame.zw;
  vec2 fuv = px / max(res, vec2(1.0));
  vec3 rgb = src.rgb / src.a;
${fusedBody(members)}
  finalColor = vec4(rgb * src.a, src.a);
}
`;
}

export function fusedWgsl(members: readonly string[]): string {
  const fields = fusedUniformNames(members).map((u) => `  ${u}: f32,`).join("\n");
  return `
struct GlobalFilterUniforms {
  uInputSize: vec4<f32>,
  uInputPixel: vec4<f32>,
  uInputClamp: vec4<f32>,
  uOutputFrame: vec4<f32>,
  uGlobalFrame: vec4<f32>,
  uOutputTexture: vec4<f32>,
};
struct ShaderOpUniforms {
${fields}
};
@group(0) @binding(0) var<uniform> gfu: GlobalFilterUniforms;
@group(0) @binding(1) var uTexture: texture_2d<f32>;
@group(0) @binding(2) var uSampler: sampler;
@group(1) @binding(0) var<uniform> shaderOpUniforms: ShaderOpUniforms;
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
  if (src.a < 0.0001 || (${toWgsl(fusedIdentity(members))})) { return src; }
  let px = uv * gfu.uInputSize.xy;
  let res = gfu.uOutputFrame.zw;
  let fuv = px / max(res, vec2<f32>(1.0));
  var rgb = src.rgb / src.a;
${toWgsl(fusedBody(members))}
  return vec4<f32>(rgb * src.a, src.a);
}
`;
}
