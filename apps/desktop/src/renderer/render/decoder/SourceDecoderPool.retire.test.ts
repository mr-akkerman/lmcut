// @vitest-environment jsdom
//
// On an edited timeline a clip leaves the preview's demand plan at every cut.
// Its decoder, ring and lease must go soon after, not after the plain idle
// timeout, while the parsed container is kept briefly for a cut back to it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./transports/GpuTransport", () => ({ GpuTransport: class {} }));
vi.mock("../../ipc", () => ({ logEmit: vi.fn(async () => {}) }));
vi.mock("./mediaInput", () => ({
  openMediaInput: vi.fn(async () => ({
    dispose: vi.fn(),
    videoTrack: { getDecoderConfig: vi.fn(async () => ({ codec: "avc1.640033", codedWidth: 64, codedHeight: 64 })) },
    packetSink: { getFirstPacket: vi.fn(async () => null) },
  })),
}));

import { SourceDecoderPool, type SourceHandle } from "./SourceDecoderPool";

function webcodecs(pool: SourceDecoderPool, layerId: string, mediaId = layerId, url = `lmcut-media://u/${mediaId}.mp4`): SourceHandle {
  return pool.acquire({ layerId, mediaId, proxyAssetUrl: url, engine: "webcodecs" } as never) as SourceHandle;
}

describe("SourceDecoderPool retirement", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("releases a handle the demand plan dropped well before the plain idle timeout", () => {
    const pool = new SourceDecoderPool();
    const kept = webcodecs(pool, "active");
    const dropped = webcodecs(pool, "previous");
    pool.setPriorityKeys(["active"]);

    vi.advanceTimersByTime(2_000);
    expect(dropped.disposed).toBe(true);
    // Never-used handles count from creation; one the plan names keeps the
    // plain idle rule.
    expect(kept.disposed).toBe(false);
    vi.advanceTimersByTime(4_000);
    expect(kept.disposed).toBe(true);
    pool.dispose();
  });

  it("keeps the plain idle rule in a pool that never publishes a plan (the decode bench)", () => {
    const pool = new SourceDecoderPool();
    const handle = webcodecs(pool, "export-clip");
    vi.advanceTimersByTime(2_000);
    expect(handle.disposed).toBe(false);
    vi.advanceTimersByTime(4_000);
    expect(handle.disposed).toBe(true);
    pool.dispose();
  });

  it("never sweeps a handle while it is still opening", async () => {
    const pool = new SourceDecoderPool();
    const handle = webcodecs(pool, "slow");
    pool.setPriorityKeys([]);
    // Opening: `ensureReady` is in flight until the lease resolves.
    void handle.ensureReady().catch(() => {});
    expect(handle.isIdle(performance.now() + 60_000, 1_000)).toBe(false);
    pool.dispose();
  });

  it("parks a ready source for a cut back to it, then frees it", async () => {
    const pool = new SourceDecoderPool();
    const first = webcodecs(pool, "a1", "A");
    await first.media.ensureReady();
    pool.release("a1");
    expect(first.media.disposed).toBe(false);

    const again = webcodecs(pool, "a2", "A");
    expect(again.media).toBe(first.media);
    pool.release("a2");

    vi.advanceTimersByTime(11_000);
    expect(first.media.disposed).toBe(true);
    pool.dispose();
  });

  it("does not reuse a parked source for another URL, and parks only a few", async () => {
    const pool = new SourceDecoderPool();
    const original = webcodecs(pool, "o", "M", "lmcut-media://u/original.mp4");
    await original.media.ensureReady();
    pool.release("o");
    const proxy = webcodecs(pool, "p", "M", "lmcut-media://u/proxy.mp4");
    expect(proxy.media).not.toBe(original.media);
    expect(original.media.disposed).toBe(true);
    pool.release("p");

    const parked: SourceHandle[] = [];
    for (let i = 0; i < 6; i++) {
      const h = webcodecs(pool, `l${i}`, `S${i}`);
      await h.media.ensureReady();
      parked.push(h);
    }
    for (let i = 0; i < 6; i++) pool.release(`l${i}`);
    expect(parked.filter(h => !h.media.disposed).length).toBe(4);
    expect(parked[0]!.media.disposed).toBe(true);
    pool.dispose();
    expect(parked.every(h => h.media.disposed)).toBe(true);
  });

  it("parks neither swap media nor a source opened with other colour tags", async () => {
    const pool = new SourceDecoderPool();
    const swap = webcodecs(pool, "s#swap", "M#swap");
    await swap.media.ensureReady();
    pool.release("s#swap");
    expect(swap.media.disposed).toBe(true);

    const tagged = pool.acquire({ layerId: "t", mediaId: "T", proxyAssetUrl: "lmcut-media://u/T.mp4", engine: "webcodecs",
      sourceColor: { matrix: "bt709" } } as never) as SourceHandle;
    await tagged.media.ensureReady();
    pool.release("t");
    const retagged = pool.acquire({ layerId: "t2", mediaId: "T", proxyAssetUrl: "lmcut-media://u/T.mp4", engine: "webcodecs",
      sourceColor: { matrix: "smpte170m" } } as never) as SourceHandle;
    expect(retagged.media).not.toBe(tagged.media);
    pool.dispose();
  });
});
