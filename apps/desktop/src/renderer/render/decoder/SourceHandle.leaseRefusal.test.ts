// @vitest-environment jsdom
//
// A refused memory lease must not turn every preview tick into another IPC
// round trip and another unhandled rejection: the preview fires
// `requestFrameAt` without awaiting it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { acquire } = vi.hoisted(() => ({
  acquire: vi.fn(async (): Promise<() => void> => { throw new Error("resource capacity: memory"); }),
}));
vi.mock("../resourceClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../resourceClient")>()),
  acquireRenderResources: acquire,
}));
vi.mock("./transports/GpuTransport", () => ({ GpuTransport: class {} }));
vi.mock("../../ipc", () => ({ logEmit: vi.fn(async () => {}) }));
vi.mock("./mediaInput", () => ({
  openMediaInput: vi.fn(async () => ({
    dispose: vi.fn(),
    videoTrack: { getDecoderConfig: vi.fn(async () => ({ codec: "avc1.640033", codedWidth: 3840, codedHeight: 2160 })) },
    packetSink: { getFirstPacket: vi.fn(async () => null) },
  })),
}));

import { SourceMedia, SourceHandle } from "./SourceDecoderPool";

describe("SourceHandle under a refused lease", () => {
  beforeEach(() => { vi.useFakeTimers(); acquire.mockClear(); });
  afterEach(() => { vi.useRealTimers(); });

  it("resolves every request and asks main again only after the retry delay", async () => {
    const handle = new SourceHandle("clip", new SourceMedia("m", "lmcut-media://u/m.mp4"));
    await expect(handle.requestFrameAt(0)).resolves.toBeUndefined();
    expect(acquire).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(16);
      await expect(handle.requestFrameAt(i * 16_000)).resolves.toBeUndefined();
    }
    expect(acquire).toHaveBeenCalledTimes(1);
    await expect(handle.ensureReady()).rejects.toThrow(/capacity/);

    vi.advanceTimersByTime(1_000);
    await handle.requestFrameAt(0);
    expect(acquire).toHaveBeenCalledTimes(2);
    handle.dispose();
  });
});
