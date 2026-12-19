// @vitest-environment node
// The spatial and blur kinds, against the CPU reference on small images.
import { describe, expect, it } from "vitest";
import { VISUAL_EFFECT_PARAMS } from "../../../../../shared/effects/params";
import { type RefImage, shaderOpReferenceAt } from "./shaderOpReference";
import { DISC_MAX_RADIUS } from "./shaderOpSources";

const defaults = (kind: string) => Object.fromEntries(Object.entries(VISUAL_EFFECT_PARAMS[kind]!).map(([k, s]) => [k, s.default]));
const params = (kind: string, over: Record<string, number>) => ({ ...defaults(kind), ...over });

function image(w: number, h: number, f: (x: number, y: number) => number[]): RefImage {
  const data: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.push(...f(x, y));
  return { width: w, height: h, data };
}
const flat = (w: number, h: number, v: number) => image(w, h, () => [v, v, v, 1]);
const render = (kind: string, p: Record<string, number>, img: RefImage, time?: { seed: number; tick: number }) =>
  Array.from({ length: img.height }, (_, y) => Array.from({ length: img.width }, (_, x) => shaderOpReferenceAt(kind, p, img, x, y, time)));

describe("spatial shader ops", () => {
  it("vignette darkens the corners and leaves the centre", () => {
    const img = flat(64, 36, 0.6);
    const out = render("vignette", params("vignette", { amount: -80 }), img);
    expect(out[18]![32]![0]).toBeCloseTo(0.6, 9);
    expect(out[0]![0]![0]).toBeLessThan(0.3);
    const light = render("vignette", params("vignette", { amount: 80 }), img);
    expect(light[0]![0]![0]).toBeGreaterThan(0.8);
  });

  it("film grain keeps the mean, moves pixels, and repeats for the same seed and time", () => {
    const img = flat(64, 64, 0.5);
    const p = params("film_grain", { amount: 60 });
    const a = render("film_grain", p, img, { seed: 3, tick: 100 }).flat().map((c) => c[0]!);
    const again = render("film_grain", p, img, { seed: 3, tick: 100 }).flat().map((c) => c[0]!);
    const later = render("film_grain", p, img, { seed: 3, tick: 140 }).flat().map((c) => c[0]!);
    const mean = a.reduce((s, v) => s + v, 0) / a.length;
    const sd = Math.sqrt(a.reduce((s, v) => s + (v - mean) ** 2, 0) / a.length);
    expect(Math.abs(mean - 0.5)).toBeLessThan(0.02);
    expect(sd).toBeGreaterThan(0.03);
    expect(again).toEqual(a);
    expect(later).not.toEqual(a);
  });

  it("chromatic aberration leaves the centre and splits red and blue toward the edges", () => {
    const img = image(41, 41, (x) => (x < 30 ? [0.2, 0.2, 0.2, 1] : [0.9, 0.9, 0.9, 1]));
    const out = render("chromatic_aberration", params("chromatic_aberration", { amount: 10 }), img);
    expect(out[20]![20]).toEqual(Array.from(img.data).slice((20 * 41 + 20) * 4, (20 * 41 + 20) * 4 + 4));
    const nearEdge = out[20]![28]!;
    expect(nearEdge[0]).toBeGreaterThan(0.5);
    expect(nearEdge[2]).toBeCloseTo(0.2, 6);
  });

  it("pixelate fills each cell with one colour", () => {
    const img = image(32, 32, (x, y) => [x / 31, y / 31, 0.5, 1]);
    const out = render("pixelate", params("pixelate", { size: 8 }), img);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) expect(out[y]![x]).toEqual(out[0]![0]);
    expect(out[0]![8]).not.toEqual(out[0]![0]);
  });

  it("posterize and dither reduce each channel to the asked levels", () => {
    const ramp = image(64, 4, (x) => [x / 63, x / 63, x / 63, 1]);
    const poster = render("posterize", params("posterize", { levels: 2 }), ramp).flat();
    for (const c of poster) expect([0, 1]).toContain(c[0]);
    const grey = flat(16, 16, 0.4);
    const dith = render("dither", params("dither", { levels: 2, amount: 100 }), grey).flat().map((c) => c[0]!);
    for (const v of dith) expect([0, 1]).toContain(v);
    const mean = dith.reduce((s, v) => s + v, 0) / dith.length;
    expect(Math.abs(mean - 0.4)).toBeLessThan(0.07);
  });

  it("lens blur keeps a flat field and softens a step", () => {
    const f = flat(24, 24, 0.3);
    for (const c of render("lens_blur", params("lens_blur", { radius: 6 }), f).flat()) expect(c[0]).toBeCloseTo(0.3, 9);
    const step = image(40, 8, (x) => (x < 20 ? [0, 0, 0, 1] : [1, 1, 1, 1]));
    const out = render("lens_blur", params("lens_blur", { radius: 6 }), step);
    expect(out[4]![19]![0]).toBeGreaterThan(0.2);
    expect(out[4]![20]![0]).toBeLessThan(0.8);
    expect(out[4]![2]![0]).toBe(0);
  });

  it("tilt-shift keeps its band sharp and blurs above and below", () => {
    const stripes = image(16, 64, (x) => (x % 2 ? [1, 1, 1, 1] : [0, 0, 0, 1]));
    const out = render("tilt_shift", params("tilt_shift", { radius: 6, center: 0.5, width: 0.2, feather: 0.1 }), stripes);
    expect(out[32]![4]![0]).toBe(0);
    expect(out[32]![5]![0]).toBe(1);
    expect(out[2]![4]![0]).toBeGreaterThan(0.2);
    expect(out[2]![4]![0]).toBeLessThan(0.8);
  });

  it("a blur radius at or below zero, or past the ceiling, stays bounded", () => {
    const img = image(16, 16, (x, y) => [x / 15, y / 15, 0.5, 1]);
    const neg = render("lens_blur", params("lens_blur", { radius: -5 }), img);
    expect(neg.flat().flat()).toEqual(Array.from(img.data));
    const huge = render("lens_blur", params("lens_blur", { radius: 1e6 }), img);
    const ceiling = render("lens_blur", params("lens_blur", { radius: DISC_MAX_RADIUS }), img);
    expect(huge).toEqual(ceiling);
  });

  it("every kind passes the source through at its neutral values", () => {
    const img = image(16, 16, (x, y) => [x / 15 * 0.5, y / 15 * 0.5, 0.25, 0.5]);
    for (const kind of ["vignette", "film_grain", "chromatic_aberration", "pixelate", "posterize", "dither", "lens_blur", "tilt_shift"]) {
      const out = render(kind, defaults(kind), img, { seed: 1, tick: 1 });
      expect(out.flat().flat(), kind).toEqual(Array.from(img.data));
    }
  });
});
