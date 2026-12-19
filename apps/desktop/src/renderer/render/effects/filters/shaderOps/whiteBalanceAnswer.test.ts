// @vitest-environment node
// analyze_look answers a cast with a white_balance setting; applied through
// the effect's own reference, that setting must neutralise the cast.
import { expect, it } from "vitest";
import { analyzeLook, type RgbaImage } from "../../../../../shared/look/analyze";
import { shaderOpReference } from "./shaderOpReference";

function image(w: number, h: number, f: (x: number, y: number) => [number, number, number]): RgbaImage {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...f(x, y), 255], (y * w + x) * 4);
  return { width: w, height: h, data };
}

// [r, g, b] gains of the cast, each inside the effect's reach: warm, cool,
// none, magenta (green low), green high, and dark (where the effect's 2.2
// decode and sRGB part ways most).
it.each([[1.06, 1, 0.94], [0.95, 1, 1.05], [1, 1, 1], [1.04, 0.97, 1.04], [0.97, 1.05, 0.97], [1.08, 1, 0.92, 0.5]])("the white_balance answer neutralises a cast of r x%f, g x%f, b x%f", (kr, kg, kb, level = 1) => {
  const cast = image(32, 32, (x, y) => { const v = (80 + ((x + y) % 100)) * level; return [v * kr, v * kg, v * kb]; });
  const s = analyzeLook(cast);
  const p = { temperature: s.white_balance.temperature, tint: s.white_balance.tint };
  const fixed = image(32, 32, (x, y) => {
    const i = (y * 32 + x) * 4;
    const out = shaderOpReference("white_balance", p, [cast.data[i]! / 255, cast.data[i + 1]! / 255, cast.data[i + 2]! / 255, 1]);
    return [out[0]! * 255, out[1]! * 255, out[2]! * 255];
  });
  const after = analyzeLook(fixed).white_balance;
  expect(Math.abs(after.temperature)).toBeLessThanOrEqual(3);
  expect(Math.abs(after.tint)).toBeLessThanOrEqual(3);
  expect(after.cast).toBe("neutral");
});

it("answers a cast past the effect's reach with the strongest setting, and a green that setting leaves", () => {
  // Very warm: temperature clamps at -100; at that temperature red and blue
  // average above green, so green must be added (tint < 0), not cut.
  const s = analyzeLook(image(16, 16, () => [250, 120, 20]));
  expect(s.white_balance.temperature).toBe(-100);
  expect(s.white_balance.tint).toBeLessThan(0);
});

it("still answers when one channel is empty", () => {
  const s = analyzeLook(image(16, 16, () => [255, 128, 0]));
  expect(s.white_balance.temperature).toBe(-100);
});
