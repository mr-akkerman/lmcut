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

it.each([[1.06, 0.94], [0.95, 1.05], [1.0, 1.0]])("the white_balance answer neutralises a cast of r x%f, b x%f", (kr, kb) => {
  const cast = image(32, 32, (x, y) => { const v = 80 + ((x + y) % 100); return [v * kr, v, v * kb]; });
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
