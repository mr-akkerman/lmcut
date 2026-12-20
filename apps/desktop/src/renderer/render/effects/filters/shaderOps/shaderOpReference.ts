// CPU reference for the single-pass built-in kinds, written independently of
// the shader text in shaderOpSources.ts: behaviour tests run against it, and
// the f16 parity gate compares real GPU pixels with it. Input and output are
// premultiplied RGBA in [0, 1], as the filter sees them. `shaderOpReference`
// grades one pixel (colour kinds); `shaderOpReferenceAt` renders one pixel of
// an image, sampling neighbours bilinearly and clamped to the image, as the
// GPU's linear filter and input clamp do.
//
// No imports beyond shaderOpSources: the gate transpiles and evaluates both.

import { DISC_MAX_RADIUS, DISC_TAPS, SHADER_OPS, HSL_BAND_CENTERS, shaderOpIsIdentity } from "./shaderOpSources";

type Rgb = [number, number, number];
type Params = Readonly<Record<string, number>>;

const LUMA: Rgb = [0.2126, 0.7152, 0.0722];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const dot = (a: Rgb, b: Rgb) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const map = (c: Rgb, f: (v: number, i: number) => number): Rgb => [f(c[0], 0), f(c[1], 1), f(c[2], 2)];
const fract = (v: number) => v - Math.floor(v);
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const toLinear = (c: Rgb) => map(c, (v) => Math.pow(v, 2.2));
const toDisplay = (c: Rgb) => map(c, (v) => Math.pow(clamp01(v), 1 / 2.2));

function zoneBump(x: number, c: number): number {
  const s = Math.sin(Math.PI * clamp01((x - c + 0.2) / 0.4));
  return s * s;
}

function curve4(x: number, zones: readonly number[]): number {
  let v = x;
  [0.2, 0.4, 0.6, 0.8].forEach((c, i) => { v += zones[i]! * 0.0012 * zoneBump(v, c); });
  return clamp01(v);
}

function hueWeight(h: number, p: number, c: number, q: number): number {
  const tri = (x: number) => {
    const w = x < c ? clamp01((x - p) / (c - p)) : clamp01((q - x) / (q - c));
    return w * w * (3 - 2 * w);
  };
  return Math.max(tri(h), tri(h - 360), tri(h + 360));
}

function rgb2hsl([r, g, b]: Rgb): Rgb {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2, d = mx - mn;
  if (d < 1e-6) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? (g - b) / d : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [fract(h / 6 + 1), clamp01(s), l];
}

function hueRgb(h: number): Rgb {
  return map([0, 2 / 3, 1 / 3], (o) => clamp01(Math.abs(fract(h + o) * 6 - 3) - 1));
}

function hsl2rgb([h, s, l]: Rgb): Rgb {
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  return map(hueRgb(h), (v) => (v - 0.5) * chroma + l);
}

function hueChroma(deg: number): Rgb {
  const t = hueRgb(fract(deg / 360 + 1));
  const y = dot(t, LUMA);
  return map(t, (v) => v - y);
}

/// Where a fragment sits, and its time inputs.
export interface FragmentContext {
  px: [number, number];
  res: [number, number];
  seed: number;
  tick: number;
}

export interface RefImage {
  width: number;
  height: number;
  /// Premultiplied RGBA, row-major, top row first.
  data: ArrayLike<number>;
}

/// The shaders' integer hash: inputs truncated to i32 and read as u32, every
/// product and sum wrapping at 2^32, 24 bits out.
function hash4(p: readonly [number, number, number, number]): number {
  const u = (v: number) => (Math.trunc(v) | 0) >>> 0;
  let h = (Math.imul(u(p[0]), 1664525) + Math.imul(u(p[1]), 22695477) + Math.imul(u(p[2]), 2891336453 | 0) + Math.imul(u(p[3]), 3812015801 | 0)) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h, 2246822519 | 0) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 3266489917 | 0) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return (h >>> 8) / 16777216;
}

function bayer4(x: number, y: number): number {
  const b2 = (a: number, b: number) => a * 2 + b * 3 - 4 * a * b;
  const qx = x - 4 * Math.floor(x / 4), qy = y - 4 * Math.floor(y / 4);
  return (4 * b2(qx % 2, qy % 2) + b2(Math.floor(qx / 2), Math.floor(qy / 2)) + 0.5) / 16;
}

const smooth = smoothstep;
const NO_CONTEXT: FragmentContext = { px: [0.5, 0.5], res: [1, 1], seed: 0, tick: 0 };

const OPS: Record<string, (rgb: Rgb, p: Params, ctx: FragmentContext) => Rgb> = {
  exposure: (rgb, p) => toDisplay(map(toLinear(rgb), (v) => v * Math.pow(2, Math.min(20, Math.max(-20, p.stops!))))),
  white_balance: (rgb, p) => {
    const t = p.temperature! / 100, g = p.tint! / 100;
    const gains = map([1 + 0.3 * t, 1 - 0.25 * g, 1 - 0.3 * t], (v) => Math.max(0.01, v));
    const norm = dot(gains, LUMA);
    return toDisplay(map(toLinear(rgb), (v, i) => (v * gains[i]!) / norm));
  },
  lift_gamma_gain: (rgb, p) => {
    const ch = ["r", "g", "b"];
    return map(rgb, (v, i) => {
      const c = ch[i]!;
      const out = p[`gain_${c}`]! * (v + p[`lift_${c}`]! * (1 - v)) + p[`offset_${c}`]!;
      return Math.pow(clamp01(out), 1 / Math.min(100, Math.max(p[`gamma_${c}`]!, 0.01)));
    });
  },
  curves: (rgb, p) => {
    const zones = (c: string) => ["shadows", "darks", "lights", "highlights"].map((z) => p[`${c}_${z}`]!);
    const m = map(rgb, (v) => curve4(v, zones("master")));
    return map(m, (v, i) => curve4(v, zones(["red", "green", "blue"][i]!)));
  },
  hsl: (rgb, p) => {
    const [h01, s, l] = rgb2hsl(rgb);
    const h = h01 * 360;
    const bands = ["red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta"];
    const n = HSL_BAND_CENTERS.length;
    let dh = 0, ds = 0, dl = 0;
    bands.forEach((band, i) => {
      const c = HSL_BAND_CENTERS[i]!;
      let pc: number = HSL_BAND_CENTERS[(i + n - 1) % n]!;
      let qc: number = HSL_BAND_CENTERS[(i + 1) % n]!;
      if (pc > c) pc -= 360;
      if (qc < c) qc += 360;
      const w = hueWeight(h, pc, c, qc);
      dh += w * p[`${band}_hue`]!;
      ds += w * p[`${band}_sat`]!;
      dl += w * p[`${band}_lum`]!;
    });
    return hsl2rgb([fract((h + dh * 0.3) / 360 + 1), clamp01(s * (1 + ds * 0.01)), clamp01(l + dl * 0.003 * (1 - Math.abs(2 * l - 1)) * s)]);
  },
  vibrance: (rgb, p) => {
    const y = dot(rgb, LUMA);
    const sat = Math.max(...rgb) - Math.min(...rgb);
    const a = p.amount! / 100;
    const k = a >= 0 ? a * (1 - sat) : a;
    return map(rgb, (v) => y + (v - y) * (1 + k));
  },
  fade: (rgb, p) => {
    const f = p.amount! / 100;
    return map(rgb, (v) => 0.25 * f + v * (1 - 0.3 * f));
  },
  split_toning: (rgb, p) => {
    const y = dot(rgb, LUMA);
    const pivot = Math.min(0.9, Math.max(0.1, 0.5 + p.balance! * 0.004));
    const ws = 1 - smoothstep(0, pivot, y);
    const wh = smoothstep(pivot, 1, y);
    const ts = hueChroma(p.shadows_hue!), th = hueChroma(p.highlights_hue!);
    return map(rgb, (v, i) => v + ts[i]! * p.shadows_strength! * 0.003 * ws + th[i]! * p.highlights_strength! * 0.003 * wh);
  },
  black_white: (rgb, p) => {
    const m = dot(rgb, [p.red! / 100, p.green! / 100, p.blue! / 100]);
    return [m, m, m];
  },
  vignette: (rgb, p, { px, res }) => {
    const d = [Math.abs(px[0] / res[0] - 0.5) * 2, Math.abs(px[1] / res[1] - 0.5) * 2];
    const rnd = Math.min(1, Math.max(-1, p.roundness! / 100));
    // Round means round on the frame: both axes scaled to the short side.
    const short = Math.max(Math.min(res[0], res[1]), 1);
    const q = [0, 1].map((i) => d[i]! * (1 + (res[i]! / short - 1) * Math.max(rnd, 0)));
    const n = 2 + 4 * Math.max(-rnd, 0);
    const dist = Math.pow(Math.pow(q[0]!, n) + Math.pow(q[1]!, n), 1 / n);
    const mid = 0.2 + Math.min(100, Math.max(0, p.midpoint!)) * 0.012;
    const fea = Math.min(100, Math.max(1, p.feather!)) * 0.01;
    const w = smooth(mid - fea / 2, mid + fea / 2, dist);
    const a = Math.min(1, Math.max(-1, p.amount! / 100));
    return map(rgb, (v) => {
      const target = a >= 0 ? v + (1 - v) * a : v * (1 + a);
      return v + (target - v) * w;
    });
  },
  film_grain: (rgb, p, { px, seed, tick }) => {
    const size = Math.min(64, Math.max(0.5, p.size!));
    const cell: [number, number] = [Math.floor(Math.floor(px[0]) / size), Math.floor(Math.floor(px[1]) / size)];
    const fine = hash4([cell[0], cell[1], tick, seed]) - 0.5;
    const coarse = hash4([Math.floor(cell[0] * 0.5), Math.floor(cell[1] * 0.5), tick, seed + 100003]) - 0.5;
    const g = coarse + (fine - coarse) * Math.min(1, Math.max(0, p.roughness! / 100));
    const y = dot(rgb, LUMA);
    const k = g * Math.min(100, Math.max(0, p.amount!)) * 0.004 * (0.3 + 4 * y * (1 - y));
    return map(rgb, (v) => v + k);
  },
  posterize: (rgb, p) => {
    const l = Math.min(256, Math.max(2, Math.floor(p.levels!))) - 1;
    return map(rgb, (v) => Math.floor(v * l + 0.5) / l);
  },
  dither: (rgb, p, { px }) => {
    const l = Math.min(256, Math.max(2, Math.floor(p.levels!))) - 1;
    const th = bayer4(Math.floor(px[0]), Math.floor(px[1])) - 0.5;
    const t = Math.min(1, Math.max(0, p.amount! / 100));
    return map(rgb, (v) => v + (Math.floor(v * l + 0.5 + th) / l - v) * t);
  },
};

/// Bilinear sample at a pixel position (centres at .5), clamped to the image.
function sampleAt(img: RefImage, x: number, y: number): number[] {
  const cx = Math.min(img.width - 0.5, Math.max(0.5, x)) - 0.5;
  const cy = Math.min(img.height - 0.5, Math.max(0.5, y)) - 0.5;
  const x0 = Math.floor(cx), y0 = Math.floor(cy);
  const x1 = Math.min(img.width - 1, x0 + 1), y1 = Math.min(img.height - 1, y0 + 1);
  const fx = cx - x0, fy = cy - y0;
  const at = (xx: number, yy: number, c: number) => img.data[(yy * img.width + xx) * 4 + c]!;
  return [0, 1, 2, 3].map((c) =>
    (at(x0, y0, c) * (1 - fx) + at(x1, y0, c) * fx) * (1 - fy) + (at(x0, y1, c) * (1 - fx) + at(x1, y1, c) * fx) * fy);
}

function disc(img: RefImage, px: [number, number], radius: number): number[] {
  if (!(radius > 0.01)) return sampleAt(img, px[0], px[1]);
  const acc = [0, 0, 0, 0];
  for (const [dx, dy] of DISC_TAPS) {
    const s = sampleAt(img, px[0] + dx * radius, px[1] + dy * radius);
    for (let c = 0; c < 4; c++) acc[c]! += s[c]!;
  }
  return acc.map((v) => v / DISC_TAPS.length);
}

const PREMULTIPLIED: Record<string, (img: RefImage, src: number[], p: Params, px: [number, number], res: [number, number]) => number[]> = {
  chromatic_aberration: (img, src, p, px, res) => {
    const k = 2 * Math.min(200, Math.max(-200, p.amount!));
    const off = [(px[0] / res[0] - 0.5) * k, (px[1] / res[1] - 0.5) * k];
    const r = sampleAt(img, px[0] + off[0]!, px[1] + off[1]!);
    const b = sampleAt(img, px[0] - off[0]!, px[1] - off[1]!);
    return [r[0]!, src[1]!, b[2]!, Math.max(src[3]!, r[3]!, b[3]!)];
  },
  pixelate: (img, _src, p, px) => {
    const s = Math.min(1000, Math.max(1, p.size!));
    return sampleAt(img, (Math.floor(px[0] / s) + 0.5) * s, (Math.floor(px[1] / s) + 0.5) * s);
  },
  lens_blur: (img, _src, p, px) => disc(img, px, Math.min(DISC_MAX_RADIUS, Math.max(0, p.radius!))),
  tilt_shift: (img, _src, p, px, res) => {
    const ang = (p.angle! * Math.PI) / 180;
    const dist = Math.abs((px[0] / res[0] - 0.5) * -Math.sin(ang) + (px[1] / res[1] - p.center!) * Math.cos(ang));
    const hw = Math.min(1, Math.max(0, p.width!)) / 2;
    const rr = Math.min(DISC_MAX_RADIUS, Math.max(0, p.radius!)) * smooth(hw, hw + Math.min(1, Math.max(0.001, p.feather!)), dist);
    return disc(img, px, rr);
  },
};

/// Render pixel (x, y) of `img` through `kind`.
export function shaderOpReferenceAt(kind: string, params: Params, img: RefImage, x: number, y: number, time = { seed: 0, tick: 0 }): number[] {
  if (!SHADER_OPS[kind]) throw new Error(`unknown shader op ${kind}`);
  const i = (y * img.width + x) * 4;
  const src = [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!, img.data[i + 3]!];
  if (shaderOpIsIdentity(kind, params)) return src;
  const px: [number, number] = [x + 0.5, y + 0.5];
  const res: [number, number] = [img.width, img.height];
  const pre = PREMULTIPLIED[kind];
  if (pre) {
    const out = pre(img, src, params, px, res);
    const a = clamp01(out[3]!);
    return [...out.slice(0, 3).map((v) => Math.min(a, Math.max(0, v))), a];
  }
  return straight(kind, params, src, { px, res, ...time });
}

function straight(kind: string, params: Params, src: readonly number[], ctx: FragmentContext): number[] {
  const a = src[3]!;
  if (a < 0.0001) return [...src];
  const rgb = map([src[0]!, src[1]!, src[2]!], (v) => clamp01(v / a));
  const out = OPS[kind]!(rgb, params, ctx);
  return [...out.map((v) => clamp01(v) * a), a];
}

/// One pixel through a kind that reads nothing but its own colour (the colour
/// grades, posterize). `params` must carry every param of the kind.
export function shaderOpReference(kind: string, params: Params, src: readonly number[]): number[] {
  if (!SHADER_OPS[kind] || !OPS[kind]) throw new Error(`not a per-pixel shader op: ${kind}`);
  if (shaderOpIsIdentity(kind, params)) return [...src];
  return straight(kind, params, src, NO_CONTEXT);
}
