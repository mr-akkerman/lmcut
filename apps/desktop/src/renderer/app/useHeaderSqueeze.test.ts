import { describe, expect, it } from "vitest";
import { HEADER_SQUEEZE_STEPS, squeezeTokens } from "./useHeaderSqueeze";

describe("header squeeze steps", () => {
  it("each level keeps every step before it, in order", () => {
    expect(squeezeTokens(0)).toBe("");
    for (let level = 1; level <= HEADER_SQUEEZE_STEPS.length; level += 1) {
      const tokens = squeezeTokens(level).split(" ");
      expect(tokens).toEqual(HEADER_SQUEEZE_STEPS.slice(0, level));
    }
  });

  it("trims agent pill details, then action labels, then tight mode last, with no retired steps", () => {
    const order = [...HEADER_SQUEEZE_STEPS];
    expect(order).not.toContain("modes");
    expect(order).not.toContain("brand");
    expect(order).not.toContain("chevrons");
    expect(order).not.toContain("name");
    expect(order.indexOf("pill")).toBeLessThan(order.indexOf("labels"));
    expect(order.indexOf("labels")).toBeLessThan(order.indexOf("tight"));
    expect(order.at(-1)).toBe("tight");
  });
});
