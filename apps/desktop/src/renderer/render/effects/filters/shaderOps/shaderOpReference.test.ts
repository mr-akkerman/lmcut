// @vitest-environment node
import { describe, expect, it } from "vitest";
import { VISUAL_EFFECT_PARAMS } from "../../../../../shared/effects/params";
import { shaderOpReference } from "./shaderOpReference";
import { SHADER_OPS } from "./shaderOpSources";

const defaults = (kind: string) => Object.fromEntries(Object.entries(VISUAL_EFFECT_PARAMS[kind]!).map(([k, s]) => [k, s.default]));
const run = (kind: string, over: Record<string, number>, rgb: number[], a = 1) =>
  shaderOpReference(kind, { ...defaults(kind), ...over }, [rgb[0]! * a, rgb[1]! * a, rgb[2]! * a, a]);
const luma = (c: number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
const SAMPLES = [[0, 0, 0], [1, 1, 1], [0.5, 0.5, 0.5], [0.9, 0.2, 0.1], [0.1, 0.6, 0.3], [0.2, 0.3, 0.9], [0.8, 0.7, 0.6]];

/// A non-neutral setting per kind: every param moved inside its range.
function pushed(kind: string): Record<string, number> {
  return Object.fromEntries(Object.entries(VISUAL_EFFECT_PARAMS[kind]!).map(([k, s], i) => {
    const [lo, hi] = s.range;
    return [k, i % 2 ? lo + (hi - lo) * 0.3 : lo + (hi - lo) * 0.8];
  }));
}

const PER_PIXEL = Object.keys(SHADER_OPS).filter((k) => SHADER_OPS[k]!.mode !== "premultiplied");

describe("shader-op reference, per pixel", () => {
  it("passes the source through exactly at neutral values", () => {
    for (const kind of PER_PIXEL) {
      if (kind === "black_white") continue;
      for (const s of [[0.8, 0.7, 0.6, 1], [0.15, 0.1, 0.05, 0.25], [0.1, 0.2, 0.3, 0]]) {
        expect(shaderOpReference(kind, defaults(kind), s), kind).toEqual(s);
      }
    }
  });

  it("stays in gamut, keeps alpha, and scales with partial alpha", () => {
    for (const kind of PER_PIXEL) {
      const p = { ...defaults(kind), ...pushed(kind) };
      for (const rgb of SAMPLES) {
        const full = shaderOpReference(kind, p, [...rgb, 1]);
        const half = shaderOpReference(kind, p, [rgb[0]! / 2, rgb[1]! / 2, rgb[2]! / 2, 0.5]);
        for (let i = 0; i < 3; i++) {
          expect(full[i], `${kind} ${rgb}`).toBeGreaterThanOrEqual(0);
          expect(full[i], `${kind} ${rgb}`).toBeLessThanOrEqual(1);
          expect(half[i], `${kind} ${rgb}`).toBeCloseTo(full[i]! / 2, 9);
        }
        expect(full[3]).toBe(1);
        expect(half[3]).toBe(0.5);
      }
    }
  });

  it("exposure: one stop up doubles linear light", () => {
    const out = run("exposure", { stops: 1 }, [0.4, 0.4, 0.4]);
    expect(Math.pow(out[0]!, 2.2)).toBeCloseTo(2 * Math.pow(0.4, 2.2), 9);
    expect(run("exposure", { stops: -1 }, [0.4, 0.4, 0.4])[0]).toBeLessThan(0.4);
  });

  it("white balance: warmer raises red over blue and keeps grey's luminance", () => {
    const out = run("white_balance", { temperature: 60 }, [0.5, 0.5, 0.5]);
    expect(out[0]).toBeGreaterThan(out[2]!);
    expect(Math.pow(luma(out.map((v) => Math.pow(v, 2.2))), 1)).toBeCloseTo(Math.pow(0.5, 2.2), 2);
    const magenta = run("white_balance", { tint: 60 }, [0.5, 0.5, 0.5]);
    expect(magenta[1]).toBeLessThan(magenta[0]!);
  });

  it("lift, gamma and gain move black, mid and white", () => {
    expect(run("lift_gamma_gain", { lift_r: 0.2, lift_g: 0.2, lift_b: 0.2 }, [0, 0, 0])[0]).toBeCloseTo(0.2, 9);
    expect(run("lift_gamma_gain", { gamma_r: 2, gamma_g: 2, gamma_b: 2 }, [0.25, 0.25, 0.25])[0]).toBeCloseTo(0.5, 9);
    expect(run("lift_gamma_gain", { gain_r: 0.5, gain_g: 0.5, gain_b: 0.5 }, [1, 1, 1])[0]).toBeCloseTo(0.5, 9);
    const blue = run("lift_gamma_gain", { offset_b: 0.1 }, [0.5, 0.5, 0.5]);
    expect(blue[2]).toBeCloseTo(0.6, 9);
    expect(blue[0]).toBeCloseTo(0.5, 9);
  });

  it("curves keep black and white fixed and never reverse tone order", () => {
    const failures: string[] = [];
    const patterns = [[100, -100, 100, -100], [-100, 100, -100, 100], [100, 100, 100, 100], [-100, -100, -100, -100]];
    for (const [a, b, c, d] of patterns) {
      const p = { master_shadows: a!, master_darks: b!, master_lights: c!, master_highlights: d! };
      expect(run("curves", p, [0, 0, 0])[0]).toBe(0);
      expect(run("curves", p, [1, 1, 1])[0]).toBe(1);
      let last = -1;
      for (let i = 0; i <= 2048; i++) {
        const v = run("curves", p, [i / 2048, i / 2048, i / 2048])[0]!;
        if (!(v >= last) && failures.length < 10) failures.push(`${[a, b, c, d]} at ${i / 2048}: ${v} < ${last}`);
        last = v;
      }
    }
    expect(failures).toEqual([]);
    expect(run("curves", { master_shadows: 100 }, [0.2, 0.2, 0.2])[0]).toBeGreaterThan(0.3);
    const red = run("curves", { red_lights: 100 }, [0.6, 0.6, 0.6]);
    expect(red[0]).toBeGreaterThan(0.6);
    expect(red[1]).toBeCloseTo(0.6, 9);
  });

  it("hsl leaves greys alone and moves only the targeted band", () => {
    const every = Object.fromEntries(Object.keys(VISUAL_EFFECT_PARAMS.hsl!).map((k) => [k, 80]));
    for (const g of [0, 0.3, 0.7, 1]) {
      const out = run("hsl", every, [g, g, g]);
      for (let i = 0; i < 3; i++) expect(out[i]).toBeCloseTo(g, 9);
    }
    const red = [0.9, 0.1, 0.1];
    const unchanged = run("hsl", { green_sat: -100, blue_hue: 100 }, red);
    for (let i = 0; i < 3; i++) expect(unchanged[i]).toBeCloseTo(red[i]!, 6);
    const desat = run("hsl", { red_sat: -100 }, red);
    expect(Math.max(...desat.slice(0, 3)) - Math.min(...desat.slice(0, 3))).toBeLessThan(1e-6);
    const shifted = run("hsl", { red_hue: 100 }, red);
    expect(shifted[1]).toBeGreaterThan(red[1]!);
  });

  it("hsl luminance fades out toward black and white instead of jumping", () => {
    const nearBlack = run("hsl", { red_lum: 100 }, [1 / 255, 0, 0]);
    expect(Math.max(...nearBlack.slice(0, 3))).toBeLessThan(2 / 255);
    const nearWhite = run("hsl", { red_lum: -100 }, [1, 254 / 255, 254 / 255]);
    expect(Math.min(...nearWhite.slice(0, 3))).toBeGreaterThan(252 / 255);
  });

  it("stays finite far outside the catalog range", () => {
    const wild: Record<string, Record<string, number>> = {
      exposure: { stops: 500 }, white_balance: { temperature: 0, tint: 559.284 },
      lift_gamma_gain: { gamma_r: 1e30, gamma_g: 1e30, gamma_b: 1e30 },
    };
    for (const [kind, p] of Object.entries(wild)) {
      for (const rgb of SAMPLES) for (const v of run(kind, p, rgb)) expect(Number.isFinite(v), `${kind} ${rgb}`).toBe(true);
    }
  });

  it("vibrance lifts muted colours more than saturated ones and leaves greys", () => {
    const muted = [0.55, 0.5, 0.45], vivid = [0.95, 0.1, 0.05];
    const spread = (c: number[]) => Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3));
    const gainMuted = spread(run("vibrance", { amount: 80 }, muted)) / spread(muted);
    const gainVivid = spread(run("vibrance", { amount: 80 }, vivid)) / spread([0.95, 0.1, 0.05]);
    expect(gainMuted).toBeGreaterThan(gainVivid);
    expect(run("vibrance", { amount: 80 }, [0.4, 0.4, 0.4])[0]).toBeCloseTo(0.4, 9);
  });

  it("fade lifts black and keeps tone order", () => {
    expect(run("fade", { amount: 100 }, [0, 0, 0])[0]).toBeCloseTo(0.25, 9);
    expect(run("fade", { amount: 100 }, [1, 1, 1])[0]).toBeCloseTo(0.95, 9);
  });

  it("split toning tints shadows and highlights apart, near luma-neutral", () => {
    const p = { shadows_hue: 210, shadows_strength: 80, highlights_hue: 30, highlights_strength: 80 };
    const dark = run("split_toning", p, [0.15, 0.15, 0.15]);
    const bright = run("split_toning", p, [0.85, 0.85, 0.85]);
    expect(dark[2]).toBeGreaterThan(dark[0]!);
    expect(bright[0]).toBeGreaterThan(bright[2]!);
    expect(luma(dark)).toBeCloseTo(0.15, 6);
    expect(luma(bright)).toBeCloseTo(0.85, 6);
  });

  it("black & white is grey and its defaults weigh the channels like luma", () => {
    const out = run("black_white", {}, [0.9, 0.2, 0.1]);
    expect(out[0]).toBe(out[1]);
    expect(out[1]).toBe(out[2]);
    expect(out[0]).toBeCloseTo(0.3 * 0.9 + 0.59 * 0.2 + 0.11 * 0.1, 9);
    expect(run("black_white", { red: 100, green: 0, blue: 0 }, [0.9, 0.2, 0.1])[0]).toBeCloseTo(0.9, 9);
  });
});
