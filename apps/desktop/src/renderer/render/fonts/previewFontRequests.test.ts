import { describe, expect, it } from "vitest";
import { PreviewFontRequests } from "./previewFontRequests";

const NONE = new Set<string>();

describe("PreviewFontRequests", () => {
  it("asks for each library family once, by its catalog name, whatever the spelling or chain", () => {
    const r = new PreviewFontRequests(1000, () => 0);
    expect(r.take(["lobster", '"Oswald", sans-serif', "Nowhere Grotesk"], NONE)).toEqual(["Lobster", "Oswald"]);
    expect(r.take(["Lobster", " OSWALD "], NONE)).toEqual([]);
  });

  it("holds back only the family that failed, until its wait is over", () => {
    let now = 0;
    const r = new PreviewFontRequests(1000, () => now);
    expect(r.take(["Lobster"], NONE)).toEqual(["Lobster"]);
    r.failed(["Lobster"]);
    now = 500;
    // Another family is asked for at once; the failed one waits.
    expect(r.take(["Lobster", "Oswald"], NONE)).toEqual(["Oswald"]);
    now = 1000;
    expect(r.take(["Lobster", "Oswald"], NONE)).toEqual(["Lobster"]);
  });

  it("skips a family a project font shadows, and asks afresh when the shadowed set changes", () => {
    let now = 0;
    const r = new PreviewFontRequests(1000, () => now);
    expect(r.take(["Lobster", "Oswald"], new Set(["lobster"]))).toEqual(["Oswald"]);
    r.failed(["Oswald"]);
    // The project font went away: Lobster is the library's again, and the
    // change forgets the wait too.
    expect(r.take(["Lobster", "Oswald"], NONE)).toEqual(["Lobster", "Oswald"]);
  });
});
