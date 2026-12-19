// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUNDLED_FONT_FAMILIES,
  DEFAULT_CAPTION_FONT_FAMILY,
  libraryFontSources,
  pooledFontFamilies,
  pooledFontSources,
  resolveFontsForFamilies,
  unreadProjectFonts,
} from "./registry";

describe("font registry", () => {
  it("advertises Liberation Sans + Noto CJK and a fallback-chain default", () => {
    expect(BUNDLED_FONT_FAMILIES).toContain("Liberation Sans");
    expect(BUNDLED_FONT_FAMILIES).toContain("Noto Sans SC");
    expect(DEFAULT_CAPTION_FONT_FAMILY).toBe("Liberation Sans, Noto Sans SC");
  });
});

describe("resolveFontsForFamilies", () => {
  // The per-family cache is module-global (by design — session-stable verdicts),
  // so each test uses family names no other test touches.
  const mockResolve = (impl: (f: string) => Promise<Uint8Array | null>) => {
    const resolve = vi.fn(impl);
    (globalThis as Record<string, unknown>).window = { api: { font: { resolve } } };
    return resolve;
  };

  it("resolves non-bundled families and skips bundled + misses", async () => {
    mockResolve(async (f) => (f === "Impact" ? new Uint8Array([1, 2]) : null));
    const out = await resolveFontsForFamilies(["Impact", "Liberation Sans", "Nonexistent"]);
    expect(Object.keys(out)).toEqual(["Impact"]);
  });

  it("memoizes hits: one IPC resolve per family per session", async () => {
    const resolve = mockResolve(async () => new Uint8Array([7, 8, 9]));
    const a = await resolveFontsForFamilies(["MemoHitFont"]);
    const b = await resolveFontsForFamilies(["MemoHitFont"]);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(new Uint8Array(b.MemoHitFont!)).toEqual(new Uint8Array(a.MemoHitFont!));
  });

  it("hands out copies, never the cached buffer (transfer would detach it)", async () => {
    mockResolve(async () => new Uint8Array([4, 5]));
    const a = await resolveFontsForFamilies(["CopyFont"]);
    const b = await resolveFontsForFamilies(["CopyFont"]);
    expect(a.CopyFont).not.toBe(b.CopyFont);
    expect(new Uint8Array(a.CopyFont!)).toEqual(new Uint8Array([4, 5]));
  });

  it("caches misses: an absent family doesn't re-pay IPC every export", async () => {
    const resolve = mockResolve(async () => null);
    await resolveFontsForFamilies(["MissFont"]);
    const out = await resolveFontsForFamilies(["MissFont"]);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(out).toEqual({});
  });

  it("does not cache rejections: the next call retries and can succeed", async () => {
    let calls = 0;
    const resolve = mockResolve(async () => {
      calls += 1;
      if (calls === 1) throw new Error("ipc hiccup");
      return new Uint8Array([6]);
    });
    await expect(resolveFontsForFamilies(["RetryFont"])).rejects.toThrow("ipc hiccup");
    const out = await resolveFontsForFamilies(["RetryFont"]);
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(new Uint8Array(out.RetryFont!)).toEqual(new Uint8Array([6]));
  });
});

describe("libraryFontSources", () => {
  const savedWindow = (globalThis as Record<string, unknown>).window;
  afterEach(() => {
    vi.unstubAllGlobals();
    (globalThis as Record<string, unknown>).window = savedWindow;
  });

  it("fetches each face a chain names, with its weight descriptor, and skips the rest", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      fetched.push(url);
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
    }));
    const faces = await libraryFontSources(["PT Sans, Liberation Sans", "montserrat", "Impact"]);
    expect(faces.map((f) => [f.family, f.weight])).toEqual([["PT Sans", "400"], ["PT Sans", "700"], ["Montserrat", "100 900"]]);
    expect(fetched).toHaveLength(3);
    // Cached per file, and handed out as copies (the export transfers them).
    const again = await libraryFontSources(["Montserrat"]);
    expect(fetched).toHaveLength(3);
    expect(again[0]!.bytes).not.toBe(faces[2]!.bytes);
  });

  it("leaves library families to the library, never to the OS", async () => {
    const resolve = vi.fn(async () => new Uint8Array([1]));
    (globalThis as Record<string, unknown>).window = { api: { font: { resolve } } };
    expect(await resolveFontsForFamilies(["Oswald"])).toEqual({});
    expect(resolve).not.toHaveBeenCalled();
  });
});

describe("pooledFontSources", () => {
  const savedWindow = (globalThis as Record<string, unknown>).window;
  afterEach(() => { (globalThis as Record<string, unknown>).window = savedWindow; });

  it("registers a project font from its pooled file, and it shadows a library or installed font of its name", async () => {
    const readPooled = vi.fn(async () => new Uint8Array([9, 9]));
    const resolve = vi.fn(async () => new Uint8Array([1]));
    (globalThis as Record<string, unknown>).window = { api: { font: { readPooled, resolve } } };
    const media = [
      { id: "m-lobster", content_hash: "h1", available: true, font: { family: "Lobster", weight: [400, 400] as [number, number], italic: true } },
      { id: "m-brand", content_hash: "h2", available: true, font: { family: "Brand Sans", weight: [300, 800] as [number, number], italic: false } },
      { id: "m-gone", content_hash: "h3", available: false, font: { family: "Gone Sans", weight: [400, 400] as [number, number], italic: false } },
    ];
    const faces = await pooledFontSources(media, ["lobster, sans-serif"]);
    expect(faces.map((f) => [f.family, f.weight, f.style])).toEqual([["Lobster", "400", "italic"]]);
    expect(readPooled).toHaveBeenCalledWith("m-lobster");
    const all = await pooledFontSources(media);
    expect(all.map((f) => f.family)).toEqual(["Lobster", "Brand Sans"]);
    // Read once per file content; every caller gets its own copy.
    expect(readPooled).toHaveBeenCalledTimes(2);
    expect(all[0]!.bytes).not.toBe(faces[0]!.bytes);
    const pooled = pooledFontFamilies(media);
    expect([...pooled].sort()).toEqual(["brand sans", "lobster"]);
    expect(await libraryFontSources(["Lobster"], pooled)).toEqual([]);
    expect(await resolveFontsForFamilies(["Brand Sans"], pooled)).toEqual({});
    expect(resolve).not.toHaveBeenCalled();
  });
});

describe("unreadProjectFonts", () => {
  it("names a project font a layer uses whose file brought no face", () => {
    const media = [
      { id: "a", font: { family: "Brand Sans", weight: [400, 400] as [number, number], italic: false }, available: false },
      { id: "b", font: { family: "Lobster", weight: [400, 400] as [number, number], italic: false }, available: true },
    ];
    const lobster = [{ family: "Lobster", bytes: new ArrayBuffer(1) }];
    expect(unreadProjectFonts(media, ["brand sans, Liberation Sans", "Lobster"], lobster)).toEqual(["Brand Sans"]);
    // A core-named project font is never drawn, so it is never missed.
    const core = [{ id: "c", font: { family: "Liberation Sans", weight: [700, 700] as [number, number], italic: false }, available: true }];
    expect(unreadProjectFonts(core, ["Liberation Sans, Noto Sans SC"], [])).toEqual([]);
    // A project font no layer names never stops an export.
    expect(unreadProjectFonts(media, ["Lobster"], lobster)).toEqual([]);
  });
});
