import { describe, expect, it } from "vitest";
import { analyzeLook, isNormRect, rectBox, summarizeLooks, type RgbaImage } from "./analyze";

function image(w: number, h: number, f: (x: number, y: number) => [number, number, number]): RgbaImage {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = f(x, y);
    data.set([r, g, b, 255], (y * w + x) * 4);
  }
  return { width: w, height: h, data };
}
let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

describe("analyzeLook", () => {
  it("reads tone percentiles and clipping from a ramp", () => {
    const s = analyzeLook(image(256, 4, (x) => [x, x, x]));
    expect(s.luma.p50).toBeCloseTo(0.5, 1);
    expect(s.luma.p1).toBeLessThan(0.02);
    expect(s.luma.p99).toBeGreaterThan(0.98);
    expect(s.luma.clip_shadows_pct).toBeCloseTo((3 / 256) * 100, 1);
    expect(s.luma.clip_highlights_pct).toBeCloseTo((3 / 256) * 100, 1);
    expect(s.zones.shadows.share + s.zones.midtones.share + s.zones.highlights.share).toBeCloseTo(1, 2);
    expect(s.saturation.mean).toBe(0);
  });

  it("names a warm cast and the white_balance setting that removes it", () => {
    const warm = image(32, 32, (x, y) => { const v = 80 + ((x + y) % 100); return [v * 1.06, v, v * 0.94]; });
    const s = analyzeLook(warm);
    expect(s.white_balance.cast).toBe("warm");
    expect(s.white_balance.temperature).toBeLessThan(0);
    expect(analyzeLook(image(16, 16, () => [128, 128, 128])).white_balance.cast).toBe("neutral");
  });

  it("finds a two-colour palette with its shares", () => {
    const s = analyzeLook(image(40, 40, (x) => (x < 30 ? [200, 30, 30] : [20, 40, 200])));
    expect(s.palette[0]).toEqual({ hex: "#c81e1e", share: 0.75 });
    expect(s.palette[1]).toEqual({ hex: "#1428c8", share: 0.25 });
    expect(s.palette.reduce((a, p) => a + p.share, 0)).toBeCloseTo(1, 2);
  });

  it("measures noise and sharpness so they order pictures correctly", () => {
    seed = 7;
    const flat = analyzeLook(image(64, 64, () => [120, 120, 120]));
    const noisy = analyzeLook(image(64, 64, () => { const v = 120 + (rand() - 0.5) * 40; return [v, v, v]; }));
    expect(flat.noise_sigma).toBe(0);
    expect(noisy.noise_sigma).toBeGreaterThan(5);
    const soft = analyzeLook(image(64, 64, (x) => { const v = 60 + x * 2; return [v, v, v]; }));
    const edges = analyzeLook(image(64, 64, (x) => (x % 8 < 4 ? [30, 30, 30] : [220, 220, 220])));
    expect(edges.sharpness).toBeGreaterThan(soft.sharpness * 5);
    expect(edges.contrast_rms).toBeGreaterThan(soft.contrast_rms);
  });

  it("analyses only the rect when given one", () => {
    const img = image(100, 50, (x) => (x < 50 ? [10, 10, 10] : [240, 240, 240]));
    expect(analyzeLook(img, { x: 0.5, y: 0, w: 0.5, h: 1 }).luma.p1).toBeGreaterThan(0.9);
    expect(analyzeLook(img, { x: 0, y: 0, w: 0.5, h: 1 }).luma.p99).toBeLessThan(0.05);
    expect(rectBox(100, 50, { x: 0.999, y: 0.999, w: 0.001, h: 0.001 })).toEqual({ x0: 99, y0: 49, x1: 100, y1: 50 });
  });

  it("checks rects and summarises several frames with their spread", () => {
    expect(isNormRect({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 })).toBe(true);
    for (const bad of [null, {}, { x: 0, y: 0, w: 0, h: 1 }, { x: 0.6, y: 0, w: 0.5, h: 1 }, { x: -0.1, y: 0, w: 0.5, h: 0.5 }, { x: 0, y: 0, w: NaN, h: 1 }]) expect(isNormRect(bad)).toBe(false);
    const dark = analyzeLook(image(8, 8, () => [40, 40, 40]));
    const bright = analyzeLook(image(8, 8, () => [200, 200, 200]));
    const sum = summarizeLooks([dark, bright]);
    expect(sum["luma.p50"]!.min).toBe(dark.luma.p50);
    expect(sum["luma.p50"]!.max).toBe(bright.luma.p50);
    expect(sum["luma.p50"]!.mean).toBeCloseTo((dark.luma.p50 + bright.luma.p50) / 2, 3);
    expect(summarizeLooks([])).toEqual({});
  });
});
