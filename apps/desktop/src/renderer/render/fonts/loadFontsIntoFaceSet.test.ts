// @vitest-environment jsdom
// apps/desktop/src/renderer/render/fonts/loadFontsIntoFaceSet.test.ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasTextMetrics } from "pixi.js";
import { fontGeneration, loadFontsIntoFaceSet } from "./loadFontsIntoFaceSet";

describe("loadFontsIntoFaceSet", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("constructs and adds one FontFace per family", async () => {
    const added: string[] = [];
    const fakeSet = { add: (f: { family: string }) => added.push(f.family) } as unknown as FontFaceSet;
    // jsdom lacks FontFace; stub a minimal one that resolves load().
    vi.stubGlobal("FontFace", class {
      family: string;
      constructor(family: string) { this.family = family; }
      load() { return Promise.resolve(this); }
    });
    await loadFontsIntoFaceSet(fakeSet, [
      { family: "Liberation Sans", bytes: new ArrayBuffer(4) },
      { family: "Noto Sans SC", bytes: new ArrayBuffer(4) },
    ]);
    expect(added.sort()).toEqual(["Liberation Sans", "Noto Sans SC"]);
  });

  it("shares font registration across repeated and concurrent preview mounts", async () => {
    const faces = new Set<FontFace>();
    const construct = vi.fn();
    let finish!: () => void;
    const loading = new Promise<void>(resolve => { finish = resolve; });
    vi.stubGlobal("FontFace", class {
      constructor(family: string) { construct(family); }
      async load() { await loading; return this; }
    });
    const faceSet = faces as unknown as FontFaceSet;
    // Each caller gets fresh byte copies, just like loadBundledFontBytes().
    const first = loadFontsIntoFaceSet(faceSet, [{ family: "Preview Font", bytes: new ArrayBuffer(4) }]);
    const second = loadFontsIntoFaceSet(faceSet, [{ family: "Preview Font", bytes: new ArrayBuffer(4) }]);
    finish();
    await Promise.all([first, second]);
    await loadFontsIntoFaceSet(faceSet, [{ family: "Preview Font", bytes: new ArrayBuffer(4) }]);
    expect(construct).toHaveBeenCalledTimes(1);
    expect(faces.size).toBe(1);
  });

  it("registers the same family separately in independent font sets", async () => {
    vi.stubGlobal("FontFace", class { async load() { return this; } });
    const preview = new Set<FontFace>(), worker = new Set<FontFace>();
    const fonts = [{ family: "Shared Family", bytes: new ArrayBuffer(4) }];
    await loadFontsIntoFaceSet(preview as unknown as FontFaceSet, fonts);
    await loadFontsIntoFaceSet(worker as unknown as FontFaceSet, fonts);
    expect(preview.size).toBe(1);
    expect(worker.size).toBe(1);
    expect([...preview][0]).not.toBe([...worker][0]);
  });

  it("retries failed families without registering successful siblings again", async () => {
    const attempts: string[] = [];
    vi.stubGlobal("FontFace", class {
      constructor(readonly family: string) {}
      async load() {
        attempts.push(this.family);
        if (this.family === "Retry" && attempts.filter(f => f === "Retry").length === 1) {
          throw new Error("font load failed");
        }
        return this;
      }
    });
    const faces = new Set<FontFace>();
    const fonts = [{ family: "Ready", bytes: new ArrayBuffer(4) }, { family: "Retry", bytes: new ArrayBuffer(4) }];
    await expect(loadFontsIntoFaceSet(faces as unknown as FontFaceSet, fonts)).rejects.toThrow("font load failed");
    await loadFontsIntoFaceSet(faces as unknown as FontFaceSet, fonts);
    expect(attempts.filter(f => f === "Ready")).toHaveLength(1);
    expect(attempts.filter(f => f === "Retry")).toHaveLength(2);
    expect(faces.size).toBe(2);
  });

  it("registers each weight of a family as its own face and counts every landing", async () => {
    const made: Array<[string, string | undefined]> = [];
    vi.stubGlobal("FontFace", class {
      constructor(family: string, _b: ArrayBuffer, d?: { weight?: string }) { made.push([family, d?.weight]); }
      async load() { return this; }
    });
    const faces = new Set<FontFace>();
    const clear = vi.spyOn(CanvasTextMetrics, "clearMetrics");
    const before = fontGeneration();
    await loadFontsIntoFaceSet(faces as unknown as FontFaceSet, [
      { family: "PT Sans", bytes: new ArrayBuffer(4), weight: "400" },
      { family: "PT Sans", bytes: new ArrayBuffer(4), weight: "700" },
    ]);
    expect(made).toEqual([["PT Sans", "400"], ["PT Sans", "700"]]);
    expect(fontGeneration()).toBe(before + 2);
    // Line metrics measured in a fallback are dropped, so the face's own are read.
    expect(clear).toHaveBeenCalledTimes(2);
    // Registered already: nothing lands, so nothing needs laying out again.
    await loadFontsIntoFaceSet(faces as unknown as FontFaceSet, [{ family: "PT Sans", bytes: new ArrayBuffer(4), weight: "700" }]);
    expect(fontGeneration()).toBe(before + 2);
  });
});
