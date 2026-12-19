// CPU reference for the colour-grading kinds, written independently of the
// shader text in colorOpSources.ts: behaviour tests run against it, and the
// f16 parity gate compares real GPU pixels with it. Input and output are
// premultiplied RGBA in [0, 1], as the filter sees them.
//
// No imports beyond colorOpSources: the gate transpiles and evaluates both.

import { COLOR_OPS, HSL_BAND_CENTERS, colorOpIsIdentity } from "./colorOpSources";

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

const OPS: Record<string, (rgb: Rgb, p: Params) => Rgb> = {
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
};

/// `params` must carry every param of the kind (a filter always has a value).
export function colorOpReference(kind: string, params: Params, src: readonly number[]): number[] {
  if (!COLOR_OPS[kind]) throw new Error(`unknown colour op ${kind}`);
  const a = src[3]!;
  if (colorOpIsIdentity(kind, params) || a < 0.0001) return [...src];
  const rgb = map([src[0]!, src[1]!, src[2]!], (v) => clamp01(v / a));
  const out = OPS[kind]!(rgb, params);
  return [...out.map((v) => clamp01(v) * a), a];
}
