// A project filter as an inspector catalog entry (ADR 0174): named by the
// filter, its params stored per channel, a colour param picked as one colour.
import { describe, expect, it } from "vitest";
import { customCatalog } from "./effectCatalog";

describe("customCatalog", () => {
  it("groups a color3 param's channels under its own name", () => {
    const [entry] = customCatalog({
      f1: { name: "Tint", revision: 1, key: "k", category: "color", params: {
        tint: { kind: "color3", default: [1, 0.5, 0], range: [0, 1] },
        amount: { kind: "number", default: 0.5, range: [0, 1] },
      } },
    });
    expect(entry).toMatchObject({ kind: "custom.f1", label: "Tint", category: "color" });
    expect(Object.keys(entry!.params)).toEqual(["tint_r", "tint_g", "tint_b", "amount"]);
    expect(entry!.colorGroups).toEqual([{ params: ["tint_r", "tint_g", "tint_b"], label: "tint" }]);
  });

  it("files a filter with no known category under stylize", () => {
    const [entry] = customCatalog({ f2: { name: "X", revision: 1, key: "k", category: "audio", params: {} } });
    expect(entry!.category).toBe("stylize");
  });
});
