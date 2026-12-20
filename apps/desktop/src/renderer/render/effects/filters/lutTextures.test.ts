// The renderer's LUT cache (ADR 0175): tables by media id, fetched once,
// waited on by export, and dropped when the pool item moves, changes or goes.
import { afterEach, describe, expect, it } from "vitest";
import { parseCube, writeCube, type CubeLut } from "../../../../shared/look/cube";
import { ensureLutTextures, lutTexture, onLutChange, setLutLoader, syncLutMedia, toHalf } from "./lutTextures";

const table = (): CubeLut => {
  const r = parseCube(writeCube(3, (x, y, z) => [x, y, z]));
  if (!r.ok) throw new Error("parse");
  return r.lut;
};
const item = (id: string, path: string, hash = "h", available = true) => ({ id, kind: "Lut", path, content_hash: hash, available });

afterEach(() => setLutLoader(null));

describe("toHalf", () => {
  it("encodes the values a table holds exactly where half floats can", () => {
    expect(toHalf(0)).toBe(0);
    expect(toHalf(1)).toBe(0x3c00);
    expect(toHalf(0.5)).toBe(0x3800);
    expect(toHalf(-2)).toBe(0xc000);
    expect(toHalf(65504)).toBe(0x7bff);
    expect(toHalf(1e6)).toBe(0x7c00);
    expect(toHalf(Number.NaN) & 0x7c00).toBe(0x7c00);
    expect(toHalf(2 ** -24)).toBe(1);
  });
});

describe("the LUT cache", () => {
  it("fetches a table once, then serves it; export waits and names what is missing", async () => {
    const asked: string[] = [];
    setLutLoader(async (id) => { asked.push(id); return id === "a" ? table() : null; });
    expect(lutTexture("a")).toBeNull();
    expect(await ensureLutTextures(["a", "b", "a"])).toEqual(["b"]);
    expect(lutTexture("a")).toMatchObject({ dims: 3, size: 3, cols: expect.any(Number) });
    expect(asked).toEqual(["a", "b"]);
  });

  it("drops a table when its item is relinked or leaves the pool, and says so", async () => {
    setLutLoader(async () => table());
    await ensureLutTextures(["a"]);
    const changed: string[] = [];
    const stop = onLutChange((id) => changed.push(id));
    syncLutMedia([item("a", "/home/u/a.cube")]);
    expect(changed).toEqual([]);
    syncLutMedia([item("a", "/home/u/moved.cube")]);
    expect(changed).toEqual(["a"]);
    expect(lutTexture("a")).toBeNull();
    await ensureLutTextures(["a"]);
    syncLutMedia([item("a", "/home/u/moved.cube")]);
    syncLutMedia([]);
    expect(changed).toEqual(["a", "a", "a"]);
    stop();
  });

  it("reads a table again once its missing file comes back, when preview synced the pool before the first frame", async () => {
    let present = false;
    setLutLoader(async () => (present ? table() : null));
    syncLutMedia([item("a", "/home/u/a.cube", "h", false)]);
    expect(await ensureLutTextures(["a"])).toEqual(["a"]);
    present = true;
    syncLutMedia([item("a", "/home/u/a.cube", "h", true)]);
    expect(await ensureLutTextures(["a"])).toEqual([]);
  });

  it("keeps the tables an export loaded before its first sync, and reads a failed one again", async () => {
    let fail = true;
    setLutLoader(async (id) => (id === "b" && fail ? null : table()));
    expect(await ensureLutTextures(["a", "b"])).toEqual(["b"]);
    fail = false;
    syncLutMedia([item("a", "/home/u/a.cube"), item("b", "/home/u/b.cube")]);
    expect(lutTexture("a")).not.toBeNull();
    expect(await ensureLutTextures(["b"])).toEqual([]);
    syncLutMedia([]);
    expect(lutTexture("a")).toBeNull();
  });
});
