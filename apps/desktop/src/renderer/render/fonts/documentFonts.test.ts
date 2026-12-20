// @vitest-environment jsdom
// The preview's document holds the project's own fonts as the pool does: a
// project face shadows the library face of its family, and a font removed or
// replaced leaves the document. docs/captions.md § Fonts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadFontsIntoFaceSet } from "./loadFontsIntoFaceSet";
import { loadLibraryFamilyIntoDocument, settleShadowedLibraryFaces, syncPooledFontsIntoDocument } from "./registry";

class FakeFace {
  constructor(public family: string, public bytes: ArrayBuffer, public descriptors: FontFaceDescriptors = {}) {}
  load() { return Promise.resolve(this); }
}
const face = (family: string, id: string, hash: string, weight: [number, number] = [400, 400]) =>
  ({ id, content_hash: hash, available: true, font: { family, weight, italic: false } });
const families = (set: Set<FakeFace>) => [...set].map((f) => `${f.family}:${new Uint8Array(f.bytes)[0]}`).sort();

describe("syncPooledFontsIntoDocument", () => {
  const savedFonts = Object.getOwnPropertyDescriptor(document, "fonts");
  let fonts: Set<FakeFace>;
  let byId: Record<string, number>;

  beforeEach(() => {
    fonts = new Set();
    byId = { a: 1, b: 2, c: 3 };
    Object.defineProperty(document, "fonts", { configurable: true, value: fonts });
    vi.stubGlobal("FontFace", FakeFace);
    (window as unknown as { api: unknown }).api = { font: { readPooled: vi.fn(async (id: string) => new Uint8Array([byId[id] ?? 0])) } };
  });
  afterEach(async () => {
    await syncPooledFontsIntoDocument([]);
    vi.unstubAllGlobals();
    if (savedFonts) Object.defineProperty(document, "fonts", savedFonts); else delete (document as { fonts?: unknown }).fonts;
  });

  it("loads one family's library faces for a closed picker, and none a project font shadows", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([5]))));
    await loadLibraryFamilyIntoDocument("Nowhere Grotesk");
    expect(families(fonts)).toEqual([]);
    await loadLibraryFamilyIntoDocument('"pacifico", sans-serif');
    expect(families(fonts)).toEqual(["Pacifico:5"]);
    await syncPooledFontsIntoDocument([face("Neucha", "a", "h1")]);
    await loadLibraryFamilyIntoDocument("Neucha");
    expect(families(fonts)).toEqual(["Neucha:1", "Pacifico:5"]);
  });

  it("shadows the library face of a project font's family, also when the library lands later", async () => {
    await loadFontsIntoFaceSet(document.fonts, [{ family: "Lobster", bytes: new Uint8Array([9]).buffer, weight: "400" }]);
    expect(await syncPooledFontsIntoDocument([face("Lobster", "a", "h1")])).toBe(true);
    expect(families(fonts)).toEqual(["Lobster:1"]);
    // The font picker loads the whole library after the project font is in.
    await loadFontsIntoFaceSet(document.fonts, [{ family: "Lobster", bytes: new Uint8Array([9]).buffer, weight: "400" }]);
    settleShadowedLibraryFaces();
    expect(families(fonts)).toEqual(["Lobster:1"]);
  });

  it("takes a removed font out, so the library face of its family can come back", async () => {
    await syncPooledFontsIntoDocument([face("Lobster", "a", "h1"), face("Brand Sans", "b", "h2")]);
    expect(await syncPooledFontsIntoDocument([face("Brand Sans", "b", "h2")])).toBe(true);
    expect(families(fonts)).toEqual(["Brand Sans:2"]);
    await loadFontsIntoFaceSet(document.fonts, [{ family: "Lobster", bytes: new Uint8Array([9]).buffer, weight: "400" }]);
    settleShadowedLibraryFaces();
    expect(families(fonts)).toEqual(["Brand Sans:2", "Lobster:9"]);
  });

  it("swaps a replaced file's face, and draws two files of one face name both", async () => {
    await syncPooledFontsIntoDocument([face("Brand Sans", "a", "v1")]);
    byId.a = 7;
    await syncPooledFontsIntoDocument([face("Brand Sans", "a", "v2"), face("Brand Sans", "c", "h3")]);
    expect(families(fonts)).toEqual(["Brand Sans:3", "Brand Sans:7"]);
    // Nothing changed: nothing read again.
    const reads = (window.api.font.readPooled as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(await syncPooledFontsIntoDocument([face("Brand Sans", "a", "v2"), face("Brand Sans", "c", "h3")])).toBe(false);
    expect((window.api.font.readPooled as ReturnType<typeof vi.fn>).mock.calls.length).toBe(reads);
  });

  it("leaves a core family to the core face", async () => {
    expect(await syncPooledFontsIntoDocument([face("Liberation Sans", "a", "h1")])).toBe(false);
    expect(fonts.size).toBe(0);
  });
});
