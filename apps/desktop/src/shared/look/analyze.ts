// apps/desktop/src/shared/look/analyze.ts
//
// `analyze_look`: what a frame looks like, as numbers an agent can act on.
// Pure functions over 8-bit RGBA in display gamma (the pixels `render_frames`
// and `media://{id}/frame` hand back), so they run anywhere and are tested
// without a GPU. Units follow the effect catalog where one fits: the white
// balance answer is the `white_balance` effect setting that would neutralise
// the cast.

export interface RgbaImage {
  width: number;
  height: number;
  /// Row-major RGBA, 4 bytes a pixel, top row first.
  data: ArrayLike<number>;
}

/// A normalised region: x, y from the top left, w, h, all in 0..1.
export interface NormRect { x: number; y: number; w: number; h: number }

export interface ZoneStats {
  /// Mean display RGB, 0..255.
  rgb: [number, number, number];
  /// Fraction of the analysed pixels in the zone.
  share: number;
}

export interface LookStats {
  width: number;
  height: number;
  luma: {
    p1: number; p5: number; p50: number; p95: number; p99: number;
    /// Percent of pixels at or below 2/255, and at or above 253/255.
    clip_shadows_pct: number;
    clip_highlights_pct: number;
  };
  zones: { shadows: ZoneStats; midtones: ZoneStats; highlights: ZoneStats };
  /// The `white_balance` effect setting (temperature, tint, -100..100) that
  /// would neutralise the picture's cast, measured on its near-neutral
  /// pixels (the whole picture when it has too few); `cast` names it.
  white_balance: { temperature: number; tint: number; cast: "warm" | "cool" | "neutral"; neutral_share: number };
  /// HSV saturation, 0..1.
  saturation: { mean: number; p95: number };
  /// RMS contrast: the standard deviation of luma, 0..1.
  contrast_rms: number;
  /// Up to five dominant colours (k-means in CIELAB), largest share first.
  palette: Array<{ hex: string; share: number }>;
  /// Estimated noise sigma in 8-bit steps (Immerkaer); JPEG smooths it, so
  /// compare frames of one source rather than read it absolutely.
  noise_sigma: number;
  /// Mean luma gradient magnitude (Sobel), 0..1: higher is crisper.
  sharpness: number;
}

const LUMA_R = 0.2126, LUMA_G = 0.7152, LUMA_B = 0.0722;
const round = (v: number, d = 3) => Math.round(v * 10 ** d) / 10 ** d;
const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/// The pixel box `rect` covers, at least one pixel; the whole image without one.
export function rectBox(width: number, height: number, rect?: NormRect): { x0: number; y0: number; x1: number; y1: number } {
  if (!rect) return { x0: 0, y0: 0, x1: width, y1: height };
  const x0 = Math.min(width - 1, Math.max(0, Math.floor(rect.x * width)));
  const y0 = Math.min(height - 1, Math.max(0, Math.floor(rect.y * height)));
  const x1 = Math.max(x0 + 1, Math.min(width, Math.ceil((rect.x + rect.w) * width)));
  const y1 = Math.max(y0 + 1, Math.min(height, Math.ceil((rect.y + rect.h) * height)));
  return { x0, y0, x1, y1 };
}

/// Whether `rect` is a usable normalised region (inside 0..1, positive size).
export function isNormRect(v: unknown): v is NormRect {
  if (!v || typeof v !== "object") return false;
  const r = v as Record<string, unknown>;
  const ok = (k: string) => typeof r[k] === "number" && Number.isFinite(r[k]);
  if (!ok("x") || !ok("y") || !ok("w") || !ok("h")) return false;
  const { x, y, w, h } = r as unknown as NormRect;
  return x >= 0 && y >= 0 && x < 1 && y < 1 && w > 0 && h > 0 && x + w <= 1 + 1e-9 && y + h <= 1 + 1e-9;
}

function percentile(sorted: Float64Array, p: number): number {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
  return sorted[i]!;
}

export function toLab(r: number, g: number, b: number): [number, number, number] {
  const R = toLinear(r), G = toLinear(g), B = toLinear(b);
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
  const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(X), fy = f(Y), fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const hex = (rgb: readonly number[]) => "#" + rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");

/// k-means in Lab over a sample, seeded deterministically (farthest point
/// from the sample mean, then farthest from the chosen centres), so one frame
/// always yields one palette.
function palette(samples: Array<{ lab: [number, number, number]; rgb: [number, number, number] }>, k = 5) {
  if (!samples.length) return [];
  const d2 = (a: readonly number[], b: readonly number[]) => (a[0]! - b[0]!) ** 2 + (a[1]! - b[1]!) ** 2 + (a[2]! - b[2]!) ** 2;
  const mean = [0, 0, 0];
  for (const s of samples) for (let c = 0; c < 3; c++) mean[c]! += s.lab[c]! / samples.length;
  const centres: number[][] = [];
  let ref: number[] = mean;
  while (centres.length < Math.min(k, samples.length)) {
    let best = -1, bestD = -1;
    for (let i = 0; i < samples.length; i++) {
      const d = centres.length ? Math.min(...centres.map((c) => d2(samples[i]!.lab, c))) : d2(samples[i]!.lab, ref);
      if (d > bestD) { bestD = d; best = i; }
    }
    if (bestD <= 1e-9 && centres.length) break;
    centres.push([...samples[best]!.lab]);
    ref = centres[0]!;
  }
  const assign = new Int32Array(samples.length);
  for (let iter = 0; iter < 12; iter++) {
    for (let i = 0; i < samples.length; i++) {
      let best = 0, bestD = Infinity;
      for (let c = 0; c < centres.length; c++) { const d = d2(samples[i]!.lab, centres[c]!); if (d < bestD) { bestD = d; best = c; } }
      assign[i] = best;
    }
    const sum = centres.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < samples.length; i++) { const s = sum[assign[i]!]!; for (let c = 0; c < 3; c++) s[c]! += samples[i]!.lab[c]!; s[3]!++; }
    centres.forEach((c, j) => { const s = sum[j]!; if (s[3]) for (let q = 0; q < 3; q++) c[q] = s[q]! / s[3]!; });
  }
  const groups = centres.map(() => ({ n: 0, rgb: [0, 0, 0] }));
  for (let i = 0; i < samples.length; i++) { const g = groups[assign[i]!]!; g.n++; for (let c = 0; c < 3; c++) g.rgb[c]! += samples[i]!.rgb[c]!; }
  return groups.filter((g) => g.n > 0)
    .map((g) => ({ hex: hex(g.rgb.map((v) => v / g.n)), share: round(g.n / samples.length) }))
    .sort((a, b) => b.share - a.share);
}

/// Every statistic of one image, over `rect` when given.
export function analyzeLook(img: RgbaImage, rect?: NormRect): LookStats {
  if (!(img.width > 0 && img.height > 0) || img.data.length < img.width * img.height * 4) throw new Error("analyzeLook: an empty or truncated image");
  const { x0, y0, x1, y1 } = rectBox(img.width, img.height, rect);
  const w = x1 - x0, h = y1 - y0, n = w * h;
  const d = img.data;
  const luma = new Float64Array(n);
  const sat = new Float64Array(n);
  const zoneSum = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  let lumaSum = 0, lumaSq = 0, clipLo = 0, clipHi = 0;
  // White balance sums the effect's own linear light (rgb^2.2, as the
  // white_balance shader decodes), so its answer is the setting that cancels
  // the cast through that shader.
  const neutral = [0, 0, 0, 0], all = [0, 0, 0];
  const stride = Math.max(1, Math.floor(Math.sqrt(n / 4096)));
  const samples: Array<{ lab: [number, number, number]; rgb: [number, number, number] }> = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = ((y + y0) * img.width + (x + x0)) * 4;
      const r = d[i]!, g = d[i + 1]!, b = d[i + 2]!;
      const R = r / 255, G = g / 255, B = b / 255;
      const l = LUMA_R * R + LUMA_G * G + LUMA_B * B;
      const k = y * w + x;
      luma[k] = l;
      lumaSum += l; lumaSq += l * l;
      const max = Math.max(R, G, B), min = Math.min(R, G, B);
      const s = max > 0 ? (max - min) / max : 0;
      sat[k] = s;
      if (max <= 2 / 255) clipLo++;
      if (min >= 253 / 255) clipHi++;
      const zone = zoneSum[l < 1 / 3 ? 0 : l < 2 / 3 ? 1 : 2]!;
      zone[0]! += r; zone[1]! += g; zone[2]! += b; zone[3]!++;
      const lr = R ** 2.2, lg = G ** 2.2, lb = B ** 2.2;
      all[0]! += lr; all[1]! += lg; all[2]! += lb;
      if (s < 0.25 && l > 0.15 && l < 0.92) { neutral[0]! += lr; neutral[1]! += lg; neutral[2]! += lb; neutral[3]!++; }
      if (x % stride === 0 && y % stride === 0) samples.push({ lab: toLab(R, G, B), rgb: [r, g, b] });
    }
  }
  const sortedLuma = Float64Array.from(luma).sort();
  const sortedSat = Float64Array.from(sat).sort();
  const zone = (z: number[]): ZoneStats => ({
    rgb: z[3] ? [round(z[0]! / z[3]!, 1), round(z[1]! / z[3]!, 1), round(z[2]! / z[3]!, 1)] : [0, 0, 0],
    share: round(z[3]! / n),
  });
  // The white_balance gains are r: 1 + 0.3t, b: 1 - 0.3t, g: 1 - 0.25k
  // (t, k = setting / 100), normalised to unit luma, on rgb^2.2: equal
  // channels need r·gr = b·gb, then g·gg their mean. t is clamped to the
  // setting's range before green is solved, so the tint answers the
  // temperature the effect can actually reach.
  const ref = neutral[3]! >= n * 0.02 ? neutral : all;
  const [mr, mg, mb] = [ref[0]!, ref[1]!, ref[2]!];
  let temperature = 0, tint = 0;
  if (mr + mb > 1e-6) {
    const t = Math.min(1, Math.max(-1, (mb - mr) / (0.3 * (mb + mr))));
    temperature = Math.round(t * 100);
    if (mg > 1e-6) {
      const target = (mr * (1 + 0.3 * t) + mb * (1 - 0.3 * t)) / 2;
      tint = Math.round(Math.min(100, Math.max(-100, ((1 - target / mg) / 0.25) * 100)));
    }
  }
  const cast = temperature <= -8 ? "warm" : temperature >= 8 ? "cool" : "neutral";
  const meanL = lumaSum / n;
  // Immerkaer's noise estimate and the mean Sobel magnitude, on luma.
  let lap = 0, grad = 0;
  if (w >= 3 && h >= 3) {
    const at = (x: number, y: number) => luma[y * w + x]!;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const v = at(x - 1, y - 1) - 2 * at(x, y - 1) + at(x + 1, y - 1)
          - 2 * at(x - 1, y) + 4 * at(x, y) - 2 * at(x + 1, y)
          + at(x - 1, y + 1) - 2 * at(x, y + 1) + at(x + 1, y + 1);
        lap += Math.abs(v);
        const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
        const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
        grad += Math.sqrt(gx * gx + gy * gy) / 4;
      }
    }
    const inner = (w - 2) * (h - 2);
    lap = (Math.sqrt(Math.PI / 2) * lap) / (6 * inner);
    grad /= inner;
  }
  return {
    width: w, height: h,
    luma: {
      p1: round(percentile(sortedLuma, 1)), p5: round(percentile(sortedLuma, 5)), p50: round(percentile(sortedLuma, 50)),
      p95: round(percentile(sortedLuma, 95)), p99: round(percentile(sortedLuma, 99)),
      clip_shadows_pct: round((100 * clipLo) / n, 2), clip_highlights_pct: round((100 * clipHi) / n, 2),
    },
    zones: { shadows: zone(zoneSum[0]!), midtones: zone(zoneSum[1]!), highlights: zone(zoneSum[2]!) },
    white_balance: { temperature, tint, cast, neutral_share: round(neutral[3]! / n) },
    saturation: { mean: round(sortedSat.reduce((s, v) => s + v, 0) / n), p95: round(percentile(sortedSat, 95)) },
    contrast_rms: round(Math.sqrt(Math.max(0, lumaSq / n - meanL * meanL))),
    palette: palette(samples),
    noise_sigma: round(lap * 255, 2),
    sharpness: round(grad),
  };
}

/// The scalar fields a multi-frame answer summarises, by path.
const SCALARS: ReadonlyArray<readonly [string, (s: LookStats) => number]> = [
  ["luma.p1", (s) => s.luma.p1], ["luma.p5", (s) => s.luma.p5], ["luma.p50", (s) => s.luma.p50],
  ["luma.p95", (s) => s.luma.p95], ["luma.p99", (s) => s.luma.p99],
  ["luma.clip_shadows_pct", (s) => s.luma.clip_shadows_pct], ["luma.clip_highlights_pct", (s) => s.luma.clip_highlights_pct],
  ["white_balance.temperature", (s) => s.white_balance.temperature], ["white_balance.tint", (s) => s.white_balance.tint],
  ["saturation.mean", (s) => s.saturation.mean], ["saturation.p95", (s) => s.saturation.p95],
  ["contrast_rms", (s) => s.contrast_rms], ["noise_sigma", (s) => s.noise_sigma], ["sharpness", (s) => s.sharpness],
];

/// Several frames' stats in one answer: each field's mean, and its spread
/// (min and max) so a drifting look shows.
export function summarizeLooks(frames: readonly LookStats[]): Record<string, { mean: number; min: number; max: number }> {
  const out: Record<string, { mean: number; min: number; max: number }> = {};
  if (!frames.length) return out;
  for (const [key, get] of SCALARS) {
    const v = frames.map(get);
    out[key] = { mean: round(v.reduce((a, b) => a + b, 0) / v.length), min: Math.min(...v), max: Math.max(...v) };
  }
  return out;
}
