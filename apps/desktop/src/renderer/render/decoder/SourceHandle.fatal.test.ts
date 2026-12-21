// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../ipc", () => ({ logEmit: vi.fn(async () => {}) }));
vi.mock("../resourceClient", () => ({ acquireRenderResources: vi.fn(async () => () => {}) }));

import { SourceHandle, type SourceMedia } from "./SourceDecoderPool";

class FakeDecoder {
  static instances: FakeDecoder[] = [];
  state: CodecState = "unconfigured";
  decodeQueueSize = 0;
  constructor(readonly init: VideoDecoderInit) { FakeDecoder.instances.push(this); }
  configure(): void { this.state = "configured"; }
  close(): void { this.state = "closed"; }
  /// WebCodecs closes the codec before it reports the error.
  fail(message: string): void { this.state = "closed"; this.init.error(new DOMException(message)); }
}

const media = {
  mediaId: "m",
  ensureReady: async () => ({ codec: "avc1.640028", codedWidth: 64, codedHeight: 64 }),
  packetSink: {},
  decodeClock: { sourceUs: (t: number) => t },
} as unknown as SourceMedia;

describe("SourceHandle terminal errors", () => {
  afterEach(() => { vi.unstubAllGlobals(); FakeDecoder.instances = []; });

  it("downgrades a first-frame failure once, then reports the failure it cannot recover from", async () => {
    vi.stubGlobal("VideoDecoder", FakeDecoder);
    const handle = new SourceHandle("L", media);
    const fatal = vi.fn();
    handle.onFatalError(fatal);
    await handle.ensureReady();
    FakeDecoder.instances[0]!.fail("hardware decode failed");
    expect(fatal).not.toHaveBeenCalled();
    await handle.ensureReady();
    expect(FakeDecoder.instances).toHaveLength(2);
    FakeDecoder.instances[1]!.fail("software decode failed");
    FakeDecoder.instances[1]!.fail("software decode failed");
    expect(fatal).toHaveBeenCalledTimes(1);
    expect(fatal).toHaveBeenCalledWith(expect.stringContaining("software decode failed"));
    handle.dispose();
  });

  it("reports a failure that came before the subscription", async () => {
    vi.stubGlobal("VideoDecoder", FakeDecoder);
    const handle = new SourceHandle("L", media);
    await handle.ensureReady();
    FakeDecoder.instances[0]!.fail("hardware decode failed");
    await handle.ensureReady();
    FakeDecoder.instances[1]!.fail("software decode failed");
    const fatal = vi.fn();
    handle.onFatalError(fatal);
    expect(fatal).toHaveBeenCalledTimes(1);
    handle.dispose();
  });

  it("rebuilds a decoder Chrome reclaimed for inactivity without reporting it", async () => {
    vi.stubGlobal("VideoDecoder", FakeDecoder);
    const handle = new SourceHandle("L", media);
    const fatal = vi.fn();
    handle.onFatalError(fatal);
    await handle.ensureReady();
    FakeDecoder.instances[0]!.fail("Codec reclaimed due to inactivity");
    expect(fatal).not.toHaveBeenCalled();
    handle.dispose();
  });
});
