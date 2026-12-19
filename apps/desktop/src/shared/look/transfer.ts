// apps/desktop/src/shared/look/transfer.ts
//
// `match_look`: a colour transfer from a reference picture to a target one,
// baked into a 3D LUT (ADR 0175). Pure functions over the same 8-bit display
// RGBA `analyze_look` reads, so the whole transfer is tested without a GPU.
//
// The transfer works per channel in CIELAB. Lightness follows the reference's
// distribution (quantile matching, with the curve's slope bounded and the top
// of the range eased back to identity so highlights are not pushed to clip).
// Chroma axes a and b follow the reference's mean and spread, with the shift
// bounded and softened on skin-like hues. `strength` blends the result back
// toward the target.

import { rectBox, toLab, type NormRect, type RgbaImage } from "./analyze";
import { applyCube, parseCube, writeCube } from "./cube";

/** The edge of the baked table: 33³, the common grading size. */
export const MATCH_LUT_SIZE = 33;
/** Pixels read from each picture, spread evenly over its region. */
const MAX_SAMPLES = 40_000;
/** Fewer opaque pixels than this describe no look. */
export const MIN_SAMPLES = 64;
/** The lightness quantiles the curve is fitted through. */
const QUANTILES = [0.005, 0.02, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 0.98, 0.995];
/** Bounds on the lightness curve's slope: no crushed or flattened band. */
const SLOPE_MIN = 0.4, SLOPE_MAX = 2.5;
/** Lightness from which the curve runs straight to white (highlights). */
const HIGHLIGHT_KNEE = 88;
/** The most the curve may lift anything below the knee: headroom that keeps
 *  the top of the range from being pushed into clip. */
const HIGHLIGHT_CEILING = 95;
/** Bounds on the chroma spread ratio and on the chroma shift, Lab units. */
const SPREAD_MIN = 0.6, SPREAD_MAX = 1.6, SHIFT_MAX = 25;
/** How much of the chroma change a fully skin-like pixel keeps. */
const SKIN_KEEP = 0.4;

/** Pixels of one picture: display RGB 0..1 and CIELAB, three per sample. */
export interface LookSamples { rgb: Float32Array; lab: Float32Array; count: number }

/** The fitted transfer, enough to apply it to any colour. */
export interface TransferModel {
  /** Lightness curve: increasing inputs and their outputs, 0..100. */
  lIn: number[];
  lOut: number[];
  a: { from: number; to: number; k: number };
  b: { from: number; to: number; k: number };
  strength: number;
}

/** A picture's colour, summarised in Lab units. */
export interface LabSummary {
  l_mean: number; l_p5: number; l_p50: number; l_p95: number;
  /** Standard deviation of lightness: contrast. */
  l_std: number;
  /** Mean a (green − / red +) and b (blue − / yellow +): the cast. */
  a_mean: number; b_mean: number;
  /** Mean chroma: colourfulness. */
  chroma: number;
}

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const smoothstep = (e0: number, e1: number, x: number) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

/** The opaque pixels of `img` over `rect`, at most `MAX_SAMPLES`, read on a
 *  regular grid so one picture always gives one sample. */
export function lookSamples(img: RgbaImage, rect?: NormRect): LookSamples {
  if (!(img.width > 0 && img.height > 0) || img.data.length < img.width * img.height * 4) return { rgb: new Float32Array(0), lab: new Float32Array(0), count: 0 };
  const { x0, y0, x1, y1 } = rectBox(img.width, img.height, rect);
  const area = (x1 - x0) * (y1 - y0);
  const step = Math.max(1, Math.ceil(Math.sqrt(area / MAX_SAMPLES)));
  const cap = Math.ceil((x1 - x0) / step) * Math.ceil((y1 - y0) / step);
  const rgb = new Float32Array(cap * 3), lab = new Float32Array(cap * 3);
  let n = 0;
  for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) {
    const i = (y * img.width + x) * 4;
    if (img.data[i + 3]! < 128) continue;
    const r = img.data[i]! / 255, g = img.data[i + 1]! / 255, b = img.data[i + 2]! / 255;
    const [L, A, B] = toLab(r, g, b);
    rgb[n * 3] = r; rgb[n * 3 + 1] = g; rgb[n * 3 + 2] = b;
    lab[n * 3] = L; lab[n * 3 + 1] = A; lab[n * 3 + 2] = B;
    n++;
  }
  return { rgb, lab, count: n };
}

/** Several pictures' samples as one. */
export function mergeSamples(parts: readonly LookSamples[]): LookSamples {
  const count = parts.reduce((s, p) => s + p.count, 0);
  const rgb = new Float32Array(count * 3), lab = new Float32Array(count * 3);
  let at = 0;
  for (const p of parts) { rgb.set(p.rgb.subarray(0, p.count * 3), at); lab.set(p.lab.subarray(0, p.count * 3), at); at += p.count * 3; }
  return { rgb, lab, count };
}

function channel(s: LookSamples, c: number): Float64Array {
  const out = new Float64Array(s.count);
  for (let i = 0; i < s.count; i++) out[i] = s.lab[i * 3 + c]!;
  return out;
}
const quantile = (sorted: Float64Array, q: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]! : 0);
function meanStd(v: Float64Array): [number, number] {
  if (!v.length) return [0, 0];
  let m = 0; for (const x of v) m += x; m /= v.length;
  let s = 0; for (const x of v) s += (x - m) ** 2;
  return [m, Math.sqrt(s / v.length)];
}

/** The lightness curve through the two distributions' quantiles, increasing,
 *  its slope bounded, grown outward from the median so the midtones land
 *  where the reference's are. */
function lightnessCurve(target: Float64Array, ref: Float64Array): { lIn: number[]; lOut: number[] } {
  const ts = target.slice().sort(), rs = ref.slice().sort();
  // [input, sum of outputs, count]: equal inputs (a flat band of the
  // target) keep the plain mean of their outputs.
  const groups: Array<[number, number, number]> = [];
  for (const q of QUANTILES) {
    const x = quantile(ts, q), y = quantile(rs, q);
    const last = groups[groups.length - 1];
    if (last && x - last[0] < 1e-6) { last[1] += y; last[2]++; continue; }
    groups.push([x, y, 1]);
  }
  const pts = groups.map(([x, sum, n]) => [x, sum / n] as [number, number]);
  const mid = Math.floor(pts.length / 2);
  const out = pts.map((p) => p[1]);
  for (let i = mid + 1; i < pts.length; i++) {
    const dx = pts[i]![0] - pts[i - 1]![0];
    out[i] = out[i - 1]! + clamp(pts[i]![1] - out[i - 1]!, SLOPE_MIN * dx, SLOPE_MAX * dx);
  }
  for (let i = mid - 1; i >= 0; i--) {
    const dx = pts[i + 1]![0] - pts[i]![0];
    out[i] = out[i + 1]! - clamp(out[i + 1]! - pts[i]![1], SLOPE_MIN * dx, SLOPE_MAX * dx);
  }
  return { lIn: pts.map((p) => p[0]), lOut: out.map((y) => clamp(y, 0, 100)) };
}

function chromaAxis(target: Float64Array, ref: Float64Array): { from: number; to: number; k: number } {
  const [mt, st] = meanStd(target), [mr, sr] = meanStd(ref);
  // A flat target (one colour) has no spread to scale.
  const k = st < 1e-3 ? 1 : clamp(sr / st, SPREAD_MIN, SPREAD_MAX);
  return { from: mt, to: mr, k };
}

/** Fit the transfer that moves `target` toward `reference`. Throws when
 *  either has too few opaque pixels to describe a look. */
export function fitTransfer(target: LookSamples, reference: LookSamples, strength: number): TransferModel {
  if (target.count < MIN_SAMPLES) throw new Error(`the target has ${target.count} opaque pixels in its region; at least ${MIN_SAMPLES} are needed`);
  if (reference.count < MIN_SAMPLES) throw new Error(`the reference has ${reference.count} opaque pixels in its region; at least ${MIN_SAMPLES} are needed`);
  const { lIn, lOut } = lightnessCurve(channel(target, 0), channel(reference, 0));
  return { lIn, lOut, a: chromaAxis(channel(target, 1), channel(reference, 1)), b: chromaAxis(channel(target, 2), channel(reference, 2)), strength: clamp(strength, 0, 1) };
}

function rawCurve(m: TransferModel, L: number): number {
  const { lIn, lOut } = m;
  // Past the measured range the curve runs straight to black at 0 and to
  // white at 100 (its ends are inside 0..100, so both tails rise).
  const x0 = lIn[0]!, y0 = lOut[0]!, x1 = lIn[lIn.length - 1]!, y1 = lOut[lOut.length - 1]!;
  if (L <= x0) return x0 > 1e-6 ? (y0 * L) / x0 : y0;
  if (L >= x1) return x1 < 100 - 1e-6 ? y1 + ((L - x1) * (100 - y1)) / (100 - x1) : y1;
  let i = 1; while (lIn[i]! < L) i++;
  const f = (L - lIn[i - 1]!) / (lIn[i]! - lIn[i - 1]!);
  return lOut[i - 1]! + f * (lOut[i]! - lOut[i - 1]!);
}

/** The lightness curve, increasing over 0..100: the fitted curve below the
 *  knee, held under a ceiling, then a straight run from there to white, so
 *  highlights keep their order and detail instead of being pushed into clip.
 *  (The minimum of two increasing functions is increasing.) */
function curveAt(m: TransferModel, L: number): number {
  if (L < HIGHLIGHT_KNEE) return clamp(Math.min(rawCurve(m, L), HIGHLIGHT_CEILING), 0, 100);
  const yk = clamp(Math.min(rawCurve(m, HIGHLIGHT_KNEE), HIGHLIGHT_CEILING), 0, 100);
  return yk + ((L - HIGHLIGHT_KNEE) * (100 - yk)) / (100 - HIGHLIGHT_KNEE);
}

/** How skin-like a colour is, 0..1: warm hues of moderate chroma in the
 *  lightness band faces sit in. */
function skinWeight(L: number, a: number, b: number): number {
  const c = Math.hypot(a, b);
  if (c < 1e-6) return 0;
  const h = (Math.atan2(b, a) * 180) / Math.PI;
  const hue = smoothstep(10, 25, h) * (1 - smoothstep(65, 80, h));
  const chroma = smoothstep(5, 12, c) * (1 - smoothstep(40, 55, c));
  const light = smoothstep(20, 35, L) * (1 - smoothstep(85, 95, L));
  return hue * chroma * light;
}

/** One Lab colour through the transfer. */
export function transferLab(m: TransferModel, L: number, a: number, b: number): [number, number, number] {
  const s = m.strength;
  const keep = 1 - (1 - SKIN_KEEP) * skinWeight(L, a, b);
  const da = clamp(m.a.to + m.a.k * (a - m.a.from) - a, -SHIFT_MAX, SHIFT_MAX) * keep;
  const db = clamp(m.b.to + m.b.k * (b - m.b.from) - b, -SHIFT_MAX, SHIFT_MAX) * keep;
  return [L + s * (curveAt(m, L) - L), a + s * da, b + s * db];
}

const fromLinear = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
/** CIELAB (D65) back to display RGB 0..1, clamped into the gamut. */
export function fromLab(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const inv = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
  const X = inv(fx) * 0.95047, Y = inv(fy), Z = inv(fz) * 1.08883;
  const R = 3.2406 * X - 1.5372 * Y - 0.4986 * Z;
  const G = -0.9689 * X + 1.8758 * Y + 0.0415 * Z;
  const B = 0.0557 * X - 0.204 * Y + 1.057 * Z;
  return [R, G, B].map((v) => clamp(fromLinear(clamp(v, 0, 1)), 0, 1)) as [number, number, number];
}

/** The transfer baked as `.cube` text, 33³, display RGB in and out. */
export function transferCube(m: TransferModel, title: string): string {
  return writeCube(MATCH_LUT_SIZE, (r, g, b) => {
    const [L, A, B] = toLab(r, g, b);
    return fromLab(...transferLab(m, L, A, B));
  }, title);
}

/** The Lab summary of samples. */
export function labSummary(s: LookSamples): LabSummary {
  const L = channel(s, 0).sort(), A = channel(s, 1), B = channel(s, 2);
  const [lm, ls] = meanStd(L), [am] = meanStd(A), [bm] = meanStd(B);
  let c = 0; for (let i = 0; i < s.count; i++) c += Math.hypot(A[i]!, B[i]!);
  return {
    l_mean: round(lm), l_p5: round(quantile(L, 0.05)), l_p50: round(quantile(L, 0.5)), l_p95: round(quantile(L, 0.95)),
    l_std: round(ls), a_mean: round(am), b_mean: round(bm), chroma: round(c / Math.max(1, s.count)),
  };
}

/** Samples as they come out of the baked table: what the target looks like
 *  once the `lut` effect is on it (the table the GPU reads, on the CPU). */
export function samplesThroughCube(s: LookSamples, cubeText: string, intensity = 1): LookSamples {
  const parsed = parseCube(cubeText);
  if (!parsed.ok) throw new Error(`the baked table does not parse: ${parsed.message}`);
  const rgb = new Float32Array(s.count * 3), lab = new Float32Array(s.count * 3);
  for (let i = 0; i < s.count; i++) {
    const src = [s.rgb[i * 3]!, s.rgb[i * 3 + 1]!, s.rgb[i * 3 + 2]!] as const;
    // The lut effect mixes the graded colour with the source by its intensity.
    const g = applyCube(parsed.lut, src);
    const o = [0, 1, 2].map((c) => src[c]! + (g[c]! - src[c]!) * intensity) as [number, number, number];
    rgb.set(o, i * 3);
    lab.set(toLab(o[0], o[1], o[2]), i * 3);
  }
  return { rgb, lab, count: s.count };
}

/** How far one summary is from another, in Lab units: mean lightness, cast,
 *  contrast and colourfulness together. 0 is the same look. */
export function lookDistance(x: LabSummary, y: LabSummary): number {
  return round(Math.hypot(x.l_mean - y.l_mean, x.a_mean - y.a_mean, x.b_mean - y.b_mean, x.l_std - y.l_std, x.chroma - y.chroma));
}
