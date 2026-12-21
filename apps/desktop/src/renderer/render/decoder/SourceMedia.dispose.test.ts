// A SourceMedia disposed while its input opens must close that input: nothing
// else holds it once `dispose` has run.
import { describe, expect, it, vi } from "vitest";

const opened = {
  dispose: vi.fn(),
  videoTrack: { getDecoderConfig: vi.fn(async () => ({ codec: "avc1.640033" })) },
  packetSink: { getFirstPacket: vi.fn(async () => null) },
};
let release: () => void = () => {};
vi.mock("./transports/GpuTransport", () => ({ GpuTransport: class {} }));
vi.mock("../../ipc", () => ({ logEmit: vi.fn(async () => {}) }));
vi.mock("./mediaInput", () => ({
  openMediaInput: vi.fn(() => new Promise((resolve) => { release = () => resolve(opened); })),
}));

import { SourceMedia } from "./SourceDecoderPool";

describe("SourceMedia.ensureReady", () => {
  it("closes an input that finishes opening after dispose", async () => {
    const media = new SourceMedia("m1", "lmcut-media://u/clip.mp4");
    const ready = media.ensureReady();
    media.dispose();
    release();
    await expect(ready).rejects.toThrow(/disposed/);
    expect(opened.dispose).toHaveBeenCalledTimes(1);
    expect(opened.videoTrack.getDecoderConfig).not.toHaveBeenCalled();
    // Disposed, it never opens again.
    await expect(media.ensureReady()).rejects.toThrow(/disposed/);
  });

  it("closes the input when reading its decoder config fails", async () => {
    opened.dispose.mockClear();
    opened.videoTrack.getDecoderConfig.mockRejectedValueOnce(new Error("bad header"));
    const media = new SourceMedia("m2", "lmcut-media://u/clip.mp4");
    const ready = media.ensureReady();
    release();
    await expect(ready).rejects.toThrow(/bad header/);
    expect(opened.dispose).toHaveBeenCalledTimes(1);
  });
});
