// One VideoDecoder + FrameRing per *clip* (per layerId). The shared
// mediabunny `Input` + `EncodedPacketSink` for a given source media is
// hoisted into a refcounted `SourceMedia` keyed by mediaId, so clips that
// reference the same source pay the open + parse cost once but each get
// their own decoder pipeline (a per-clip `PacketPump` driving WebCodecs).
//
// Per-CLIP (not per-source) decoders: overlapping clips of one source need
// independent anchors — a shared ring thrashes its anchor across disjoint
// source regions and resets every clip per tick (nothing stabilises). The
// cost is memory + decode slots: the WebCodecs lane absorbs a handful of
// overlapping clips, while native hardware sessions are capped by main's
// admission budget (`PREVIEW_GPU_MAX_SESSIONS`) — hence the retained-session
// reclaim this pool implements.
//
// See docs/render.md#decoder-pool (and #why-per-clip-decoders).

import type { EncodedPacketSink } from "mediabunny";
import { logEmit } from "../../ipc";
import { withDefaultColorSpace } from "./colorSpaceDefault";
import { DecodeClock } from "./decodeClock";
import { FrameRing } from "./FrameRing";
import { handleDecodeError } from "./decoderFallback";
import { openMediaInput, type OpenedMedia } from "./mediaInput";
import { PacketPump, type PumpDeps } from "./PacketPump";
import { FfmpegSource, type FfmpegSourceInit } from "./FfmpegSource";
import { resourcePressure } from "../resourceClient";
import type { SourceHandleInit, PreviewDecodeDevice } from "./session";

const IDLE_DISPOSE_MS = 5_000;
/// A WebCodecs handle the preview's demand plan no longer names is released
/// after this long without use, not `IDLE_DISPOSE_MS`: on an edited timeline a
/// clip leaves the plan at every cut, and five seconds of retired decoders,
/// rings and leases per cut is what starves the clips actually playing.
const RETIRED_DISPOSE_MS = 1_000;
const SWEEP_INTERVAL_MS = 250;
/// After a failed `ensureReady` (most often a refused memory lease) the handle
/// answers further requests with that failure for this long instead of asking
/// main again on every tick.
const READY_RETRY_MS = 1_000;
/// A parsed source no handle uses is kept this long (and at most this many),
/// so cutting back to a source (A-B-A) re-opens a decoder, not the container.
const PARKED_MEDIA_MS = 10_000;
const PARKED_MEDIA_MAX = 4;

/// Shared per-source state: the opened mediabunny `Input` (lazily-read
/// proxy) + its `EncodedPacketSink`, plus the once-per-source decoder
/// config readiness. Every `SourceHandle` for the same mediaId points at
/// the same `SourceMedia`, so the proxy is opened + parsed exactly once
/// regardless of how many overlapping clips reference it. Lifetime is
/// refcounted by the pool: when the last referencing handle goes away a ready
/// media is parked briefly for reuse (`MediaEntry`), any other is disposed.
function mediaIdentity(url: string, color: VideoColorSpaceInit | undefined, startPtsUs: number | null | undefined): string {
  return JSON.stringify([url, color ?? null, startPtsUs ?? null]);
}

export class SourceMedia {
  readonly mediaId: string;
  private readonly proxyAssetUrl: string;
  /// Source color tags (ffprobe-mapped), for original AND proxy decodes (a
  /// proxy preserves the source's colorimetry). Threaded into
  /// `withDefaultColorSpace` so 601/full-range sources preview with their
  /// real matrix/range from either URL. Undefined ⇒ untagged source.
  private readonly sourceColor: VideoColorSpaceInit | undefined;
  private readonly knownStartPtsUs: number | null;
  private opened: OpenedMedia | null = null;
  private config: VideoDecoderConfig | null = null;
  private clock = DecodeClock.fromOrigin(0);
  /// Cached in-flight `ensureReady` promise so concurrent handles share
  /// one open + getDecoderConfig. A disposed SourceMedia is never opened
  /// again: the pool makes a new one.
  private readyP: Promise<VideoDecoderConfig> | null = null;
  private _disposed = false;
  /// Aborted by `dispose`: closes an input still opening and its Range reads.
  private readonly opening = new AbortController();

  get disposed(): boolean {
    return this._disposed;
  }

  /// Opened and configured: only such a media is worth parking for reuse (a
  /// failed open keeps its rejection, so it must be rebuilt, not reused).
  get isReady(): boolean {
    return this.config !== null && !this._disposed;
  }

  /// What this media was opened as (URL, colour tags, start PTS), all fixed
  /// at creation: a parked media is reused only for the same identity.
  get identity(): string {
    return mediaIdentity(this.proxyAssetUrl, this.sourceColor, this.knownStartPtsUs);
  }

  /// The packet source for this media's primary video track. Throws if
  /// read before `ensureReady` has resolved.
  get packetSink(): EncodedPacketSink {
    if (!this.opened) {
      throw new Error(`SourceMedia ${this.mediaId}: packetSink before ready`);
    }
    return this.opened.packetSink;
  }

  /// Container PTS that represents source-time 0 for this media. Preview stores
  /// decoded frames in normalized source time so clip `src_in_us=0` means "the
  /// visible start of the source", even for edit-list / trimmed files whose
  /// first packet starts at a positive PTS.
  get sourceStartPtsUs(): number {
    return this.clock.containerUs(0);
  }

  get decodeClock(): DecodeClock {
    return this.clock;
  }

  constructor(
    mediaId: string,
    proxyAssetUrl: string,
    sourceColor?: VideoColorSpaceInit | undefined,
    sourceStartPtsUs?: number | null,
  ) {
    this.mediaId = mediaId;
    this.proxyAssetUrl = proxyAssetUrl;
    this.sourceColor = sourceColor;
    this.knownStartPtsUs = sourceStartPtsUs ?? null;
  }

  /// Open the proxy through mediabunny and resolve the WebCodecs decoder
  /// config from the primary video track. Idempotent across concurrent
  /// callers. `getDecoderConfig()` produces the WebCodecs `description`
  /// directly.
  async ensureReady(): Promise<VideoDecoderConfig> {
    if (this._disposed) throw new Error(`SourceMedia ${this.mediaId}: disposed`);
    if (this.config) return this.config;
    if (this.readyP) return this.readyP;
    this.readyP = (async () => {
      // Until the input is this media's, nothing else can close it: a dispose
      // aborts it through the signal, and a failure closes it here.
      const opened = await openMediaInput(this.proxyAssetUrl, this.opening.signal);
      let config: VideoDecoderConfig | null;
      try {
        if (this._disposed) throw new Error(`SourceMedia ${this.mediaId}: disposed while opening`);
        config = await opened.videoTrack.getDecoderConfig();
        if (this._disposed) throw new Error(`SourceMedia ${this.mediaId}: disposed while opening`);
        if (!config) throw new Error(`SourceMedia ${this.mediaId}: no decoder config`);
      } catch (e) {
        opened.dispose();
        throw e;
      }
      this.opened = opened;
      // Always derive the PTS offset from the file we are actually decoding.
      // Persisted metadata reflects the ORIGINAL container (ffprobe at import);
      // re-encoded proxies/quick transcodes start near PTS 0 even when the
      // source had a non-zero edit-list offset. Applying metadata here makes
      // getKeyPacket seek past EOF, the first-packet fallback decodes at PTS≈0,
      // normalized timestamps go negative, and lookbehind evicts every frame.
      const firstPacket = await opened.packetSink.getFirstPacket();
      if (this._disposed) throw new Error(`SourceMedia ${this.mediaId}: disposed while opening`);
      this.clock = DecodeClock.fromFirstPacket(firstPacket, this.knownStartPtsUs ?? 0);
      // Untagged sources get a resolution-keyed default matrix so preview decode
      // matches the rest of the toolchain (see colorSpaceDefault) — and stays
      // consistent with the export pool, which applies the same default.
      // `sourceColor` carries the source's ffprobe tags as the middle-priority
      // layer (below the decode target's own mediabunny colr tag, above the
      // resolution default) for original AND proxy decodes alike.
      this.config = withDefaultColorSpace(config, this.sourceColor);
      // eslint-disable-next-line no-console
      console.log(
        `[lmcut/pixi] source ${this.mediaId} ready: codec=${config.codec} ` +
          `${config.codedWidth ?? "?"}x${config.codedHeight ?? "?"} ` +
          `startPts=${this.sourceStartPtsUs}us ` +
          `desc=${config.description ? `${(config.description as { byteLength: number }).byteLength}B` : "none"}`,
      );
      return this.config;
    })();
    return this.readyP;
  }

  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this.opening.abort();
    this.opened?.dispose(); // disposes the Input + aborts in-flight Range reads
    this.opened = null;
    this.config = null;
    this.clock = DecodeClock.fromOrigin(0);
    this.readyP = null;
  }
}

export class SourceHandle {
  currentDecodeDevice(): PreviewDecodeDevice | null {
    return this.ready && !this._disposed && this.decoder?.state === 'configured'
      ? { kind: 'browser', backend: 'webcodecs', device: null } : null;
  }
  private releaseResources: (() => void) | null = null;
  private requestVersion = 0;
  readonly layerId: string;
  readonly media: SourceMedia;
  readonly ring: FrameRing;
  private decoder: VideoDecoder | null = null;
  /// The WebCodecs config from `SourceMedia.ensureReady`, cached so
  /// `buildConfig` can re-issue it on reset / software-downgrade rebuild.
  private config: VideoDecoderConfig | null = null;
  /// The async pump. Created once on first `ensureReady`; survives decoder
  /// rebuilds (its decoder adapter reads `this.decoder` live).
  private pump: PacketPump | null = null;
  /// In-flight `ensureReady` promise, cached so concurrent callers don't
  /// each build a fresh `VideoDecoder`. Cleared on dispose / rebuild.
  private readyP: Promise<void> | null = null;
  /// True once the decoder is built + configured for the current run.
  /// Cleared by `nullForRebuild` so the next `ensureReady` rebuilds.
  private ready = false;
  private lastUseMs = 0;
  /// Stands in for `lastUseMs` while no request has landed, so a handle that
  /// never became ready (a refused lease, a failed open) is swept too.
  private readonly createdMs = performance.now();
  /// The last `ensureReady` failure and when it happened (`READY_RETRY_MS`).
  private readyFailure: { error: unknown; atMs: number } | null = null;
  /// Notification fired after the first decoded frame lands in the
  /// ring. Lets the Compositor schedule a repaint even when the
  /// playhead is paused (otherwise the canvas stays blank because
  /// `compositeFrame` is never called).
  private onFirstFrameCb: (() => void) | null = null;
  private firedFirstFrame = false;
  /// Total frames the decoder has emitted since the last reset.
  /// Drives the first-frame software-fallback heuristic.
  private outputFrameCount = 0;
  /// True once we've reconfigured with `hardwareAcceleration:
  /// 'prefer-software'`. Prevents repeated downgrade attempts when
  /// the software path also errors.
  private downgraded = false;
  /// Terminal-failure subscriber (`onFatalError`), called at most once.
  private fatalCb: ((reason: string) => void) | null = null;
  private fatalReason: string | null = null;
  /// Diagnostic throughput counter: outputs in the current ~1s
  /// window. Logged + reset every 1000ms so we can read actual
  /// decoder fps from the console (vs reasoning about it from
  /// timing in user-visible behavior).
  private outputsInWindow = 0;
  private windowStartMs = 0;
  /// Diagnostic: VideoFrames decoded but not yet snapshotted to an
  /// ImageBitmap (`createImageBitmap` still in flight). Each such frame pins
  /// a HW-decoder pool slot (why that stalls decode: the snapshot comment in
  /// the output callback); the pump caps the INPUT queue (`decodeQueueSize`)
  /// but nothing caps this OUTPUT-side count. Surfaced in the throughput log
  /// (`inflight` = current, `peak` = window max) so a repro shows whether a
  /// stall is pool-pinning (high peak) vs. external GPU starvation (low
  /// peak, slow `createImageBitmap`).
  private conversionsInFlight = 0;
  private peakConversionsInWindow = 0;
  /// Bumped by every `decoder.reset()` and ring flush. The decoder-identity
  /// check below cannot see a `reset()` — the object survives it — so a
  /// conversion dispatched before a backward-seek reset+flush would land its
  /// bitmap in the just-flushed ring as a forward-region orphan (`push`'s
  /// stale guard only rejects frames BEHIND the window). Captured at output
  /// time, compared after the async hop.
  private conversionEpoch = 0;
  /// Same measurement as `peakConversionsInWindow` but NOT reset by the 1 s log
  /// window — the playback bench samples once per measured window, so a peak
  /// that resets every second would be whatever the last second happened to
  /// hold rather than the worst the run reached.
  private peakConversionsEver = 0;
  private _disposed = false;

  get disposed(): boolean {
    return this._disposed;
  }

  /// MediaId mirrors `this.media.mediaId`; kept on the handle for the
  /// `DecodeSession` interface (and for log lines that want to identify
  /// the source rather than the per-layer decoder instance).
  get mediaId(): string {
    return this.media.mediaId;
  }

  constructor(layerId: string, media: SourceMedia) {
    this.layerId = layerId;
    this.media = media;
    this.ring = new FrameRing();
  }

  /// Subscribe to "first frame decoded" notification. Fires exactly
  /// once per SourceHandle. If the first frame already landed before
  /// the caller subscribed, the callback fires synchronously.
  onFirstFrame(cb: () => void): void {
    if (this.firedFirstFrame) {
      cb();
      return;
    }
    this.onFirstFrameCb = cb;
  }

  /// A decoder error nothing here can recover from: the codec closed after the
  /// one software downgrade, or after frames had already been emitted. The
  /// Compositor wires it to `markWebcodecsUnusable`, so `auto` re-resolves the
  /// original onto ffmpeg instead of holding a frozen clip. A failure that
  /// came before the subscription is reported at once.
  onFatalError(cb: (reason: string) => void): void {
    this.fatalCb = cb;
    if (this.fatalReason !== null) cb(this.fatalReason);
  }

  /// Build this handle's decoder + pump on top of the shared media's
  /// readiness. Idempotent across concurrent callers. The heavy open +
  /// parse lives on `SourceMedia`, so extra handles only pay per-handle
  /// `VideoDecoder` construction. Returns void (see the `DecodeSession`
  /// interface note — the value is unused by the Compositor).
  async ensureReady(): Promise<void> {
    if (this.ready && this.decoder) return;
    if (this.readyP) return this.readyP;
    const failure = this.readyFailure;
    if (failure && performance.now() - failure.atMs < READY_RETRY_MS) throw failure.error;
    this.readyP = this._doEnsureReady().catch(error => {
      try { this.decoder?.close(); } catch { /* already closed */ }
      this.decoder = null;
      this.releaseResources?.(); this.releaseResources = null;
      this.readyP = null;
      this.readyFailure = { error, atMs: performance.now() };
      throw error;
    });
    return this.readyP;
  }

  private async _doEnsureReady(): Promise<void> {
    this.config = await this.media.ensureReady();
    if (this._disposed) return;
    if (!this.releaseResources) {
      const { acquireRenderResources } = await import('../resourceClient');
      const width = this.config.codedWidth ?? 1920, height = this.config.codedHeight ?? 1080;
      const release = await acquireRenderResources(64 + width * height * 64 / 1048576);
      if (this._disposed) { release(); return; }
      this.releaseResources = release;
    }
    // Capture the decoder identity so that stale error callbacks from
    // a decoder we've since replaced (via inactivity-rebuild) bail
    // before re-firing the recovery path. Chrome can deliver multiple
    // errors against a dying decoder; without this gate we'd log N
    // warnings per reclaim event and call rebuild recursively.
    let dec: VideoDecoder;
    dec = new VideoDecoder({
      output: (frame: VideoFrame) => {
        if (this.decoder !== dec) {
          frame.close();
          return;
        }
        // Snapshot pixels into an ImageBitmap so the source VideoFrame
        // can be closed immediately — this returns the hardware
        // decoder's buffer slot to its pool. Without this, the ring
        // pinned 8 + decoder reorder buffer ~5 = 13 buffers, hitting
        // the GPU decoder's pool ceiling (~13 on common desktop GPUs)
        // and stalling decode until eviction (`bitmap.close()` on
        // playback's anchor advance) freed a slot. The browser
        // optimizes `createImageBitmap(VideoFrame)` to keep pixels on
        // the GPU side; we pay a per-frame conversion but stop
        // holding the decoder's buffers across many ticks.
        const ptsUs = this.media.decodeClock.sourceUs(frame.timestamp);
        const durationUs = frame.duration ?? 0;
        // The GOP prefix before a mid-GOP target is decoded only to reach it;
        // a frame the ring would refuse is closed before its copy, not after.
        if (this.ring.rejectsStale(ptsUs, durationUs)) {
          frame.close();
          return;
        }
        const epoch = this.conversionEpoch;
        this.conversionsInFlight += 1;
        if (this.conversionsInFlight > this.peakConversionsInWindow) {
          this.peakConversionsInWindow = this.conversionsInFlight;
        }
        if (this.conversionsInFlight > this.peakConversionsEver) {
          this.peakConversionsEver = this.conversionsInFlight;
        }
        createImageBitmap(frame).then(
          (bitmap) => {
            this.conversionsInFlight -= 1;
            frame.close();
            // Re-check decoder identity after the async hop. An
            // inactivity-rebuild or software-downgrade between the
            // output() callback and `createImageBitmap` resolution
            // could have replaced `this.decoder`; pushing into the
            // new generation's ring would mix frames from a dead
            // decoder into the live store. The epoch check covers what
            // identity cannot: `reset()` keeps the same object.
            if (this.decoder !== dec || this.conversionEpoch !== epoch) {
              bitmap.close();
              return;
            }
            this.outputFrameCount += 1;
            this.ring.push(bitmap, ptsUs, durationUs);
            if (!this.firedFirstFrame) {
              this.firedFirstFrame = true;
              // eslint-disable-next-line no-console
              console.log(
                `[lmcut/pixi] layer ${this.layerId} (source ${this.mediaId}) first frame decoded`,
              );
              this.onFirstFrameCb?.();
              this.onFirstFrameCb = null;
            }
            // Throughput diagnostic: log decoder fps once per second (inside
            // the `.then`, so the ring/total fields reflect post-push state).
            const nowMs = performance.now();
            if (this.windowStartMs === 0) this.windowStartMs = nowMs;
            this.outputsInWindow += 1;
            if (nowMs - this.windowStartMs >= 1000) {
              const ringLastUs = this.ring.lastPtsUs();
              const ringLastMs =
                ringLastUs !== null ? (ringLastUs / 1000).toFixed(0) : "—";
              // eslint-disable-next-line no-console
              console.log(
                `[lmcut/pixi] decoder throughput: ${this.outputsInWindow} frames in ` +
                  `${(nowMs - this.windowStartMs).toFixed(0)}ms ` +
                  `(${((this.outputsInWindow * 1000) / (nowMs - this.windowStartMs)).toFixed(1)} fps) ` +
                  `[total=${this.outputFrameCount} queue=${dec.decodeQueueSize} ` +
                  `ring=${this.ring.size()}@${ringLastMs}ms ` +
                  `inflight=${this.conversionsInFlight} peak=${this.peakConversionsInWindow}]`,
              );
              this.outputsInWindow = 0;
              this.peakConversionsInWindow = this.conversionsInFlight;
              this.windowStartMs = nowMs;
            }
          },
          (err: unknown) => {
            // Conversion failed — release the source frame and log;
            // the decoder keeps running, we just drop this output.
            // Common cause: an unsupported pixel format reaching
            // `createImageBitmap`. Not fatal; the next output may
            // succeed (the decoder isn't required to emit identical
            // formats every chunk).
            this.conversionsInFlight -= 1;
            try {
              frame.close();
            } catch {
              // Already closed; ignore.
            }
            // eslint-disable-next-line no-console
            console.warn(
              `[lmcut/pixi] createImageBitmap failed for source ${this.mediaId} ` +
                `(pts=${ptsUs}us):`,
              err,
            );
          },
        );
      },
      error: (e: unknown) => {
        if (this.decoder !== dec) return;
        const err = e instanceof Error ? e : new Error(String(e));
        // eslint-disable-next-line no-console
        console.error(`[lmcut/pixi] decoder ${this.mediaId} error:`, err.message);
        const action = handleDecodeError({
          err,
          outputFrameCount: this.outputFrameCount,
          alreadyDowngraded: this.downgraded,
          mediaId: this.mediaId,
          log: (msg) => {
            void logEmit({
              level: "warn",
              category: { kind: "Other", name: "Render" },
              source: { kind: "System" },
              message: msg,
            });
          },
        });
        if (action.kind === "downgrade-to-software") {
          this.downgradeToSoftware();
        } else if (action.kind === "inactivity-rebuild") {
          this.rebuildAfterInactivity();
        } else if (dec.state === "closed" && this.fatalReason === null) {
          this.fatalReason = err.message;
          this.fatalCb?.(err.message);
        }
      },
    });
    this.decoder = dec;
    this.decoder.configure(this.buildConfig());
    if (!this.pump) this.pump = new PacketPump(this.makePumpDeps());
    this.ready = true;
    this.readyFailure = null;
    // Idle age starts at readiness: a slow open is not swept the moment it
    // lands.
    this.lastUseMs = performance.now();
  }

  /// Adapter wiring the live `VideoDecoder` + `FrameRing` + media
  /// packetSink into the pump's narrow deps. Reads `this.decoder` live so
  /// a rebuild (new VideoDecoder) is transparent to the pump.
  private makePumpDeps(): PumpDeps {
    const handle = this;
    return {
      decoder: {
        decode: (chunk: EncodedVideoChunk) => handle.decoder?.decode(chunk),
        reset: () => {
          // Every reset invalidates the conversions already in flight — see
          // `conversionEpoch`. Bumped here (the pump's seek path) as well as
          // in `flush()`, so both reset callers agree.
          handle.conversionEpoch += 1;
          handle.decoder?.reset();
        },
        configure: () => {
          if (handle.decoder) handle.decoder.configure(handle.buildConfig());
        },
        flush: () => handle.decoder?.flush() ?? Promise.resolve(),
        get decodeQueueSize() {
          return handle.decoder?.decodeQueueSize ?? 0;
        },
        get state(): CodecState {
          return handle.decoder?.state ?? "unconfigured";
        },
      },
      packetSink: handle.media.packetSink,
      ring: handle.ring,
      decodeClock: handle.media.decodeClock,
      log: (msg: string) => {
        // eslint-disable-next-line no-console
        console.warn(`[lmcut/pixi] pump ${handle.mediaId}: ${msg}`);
      },
    };
  }

  /// Build the decoder config, honoring `downgraded`. Spreads the full
  /// mediabunny config (preserving colorSpace etc.) and only overrides
  /// `hardwareAcceleration`.
  private buildConfig(): VideoDecoderConfig {
    if (!this.config) {
      throw new Error(`SourceHandle ${this.mediaId}: buildConfig before ready`);
    }
    return {
      ...this.config,
      hardwareAcceleration: this.downgraded ? "prefer-software" : "prefer-hardware",
    };
  }

  /// Tear down the dead decoder + clear readiness so the next
  /// `ensureReady` rebuilds a fresh `VideoDecoder`. WebCodecs moves the
  /// codec to "closed" BEFORE firing the error callback, so
  /// reset()/configure() on the errored decoder always throw — rebuilding
  /// is the only legitimate recovery. The pump survives (it reads
  /// `this.decoder` live), but its cursor must be invalidated so the fresh
  /// decoder restarts at a key packet, not mid-GOP. We don't reset
  /// `outputFrameCount`/`downgraded`: a source that needed software before
  /// still does, and the first-frame heuristic shouldn't re-arm.
  private nullForRebuild(): void {
    try {
      this.decoder?.close();
    } catch {
      // Decoder may already be closed.
    }
    this.decoder = null;
    this.readyP = null;
    this.ready = false;
    this.pump?.invalidateCursor();
  }

  /// Software-fallback path: flip the downgraded flag, then drop the
  /// dead decoder so the next `ensureReady` rebuilds with
  /// `prefer-software`. We can't reset+reconfigure the just-errored
  /// decoder — WebCodecs has already moved it to "closed" state by the
  /// time this fires (a prior version's `reset()` here is what produced
  /// the `InvalidStateError: Cannot call 'reset' on a closed codec`
  /// secondary log).
  private downgradeToSoftware(): void {
    if (this.downgraded) return;
    this.downgraded = true;
    this.nullForRebuild();
  }

  /// Inactivity recovery: same teardown — the codec slot Chrome
  /// reclaimed is already closed; only a fresh `VideoDecoder` is
  /// usable.
  private rebuildAfterInactivity(): void {
    this.nullForRebuild();
  }

  /// Nudge the decoder's lookahead toward `tUs`. Builds the pipeline lazily
  /// on first call, then delegates to the single-flight `PacketPump`.
  /// Never rejects: callers fire it every tick without awaiting, and a source
  /// that cannot open yet (its lease refused, its file unreadable) is reported
  /// by the `ensureReady` each acquire of the clip kicks off.
  async requestFrameAt(tUs: number): Promise<void> {
    const version = ++this.requestVersion;
    if (!this.ready || !this.decoder) {
      try {
        await this.ensureReady();
      } catch {
        return;
      }
    }
    if (this._disposed || !this.pump || version !== this.requestVersion) return;
    this.lastUseMs = performance.now();
    this.pump.requestFrameAt(tUs);
  }

  /// Holds a memory lease from main's resource authority.
  get holdsLease(): boolean {
    return this.releaseResources !== null;
  }

  /// Capacity was freed elsewhere: a refused lease may be asked for again now.
  clearReadyFailure(): void {
    this.readyFailure = null;
  }

  /// Source time where the clip stops showing this source (see
  /// `FrameRing.setEnd`).
  setSourceEnd(endUs: number | null): void {
    this.ring.setEnd(endUs);
  }

  /// Warming before its cut, or playing (see `FrameRing.setWarming`).
  setWarming(on: boolean): void {
    this.ring.setWarming(on);
  }

  /// `nowMs` from the pool's sweep tick. Returns true if this handle
  /// has been idle longer than `thresholdMs`. A handle still opening is never
  /// idle; one that never served a request counts from its creation.
  isIdle(nowMs: number, thresholdMs = IDLE_DISPOSE_MS): boolean {
    if (this.lastUseMs === 0 && this.readyP !== null && !this.ready) return false;
    const since = this.lastUseMs > 0 ? this.lastUseMs : this.createdMs;
    return nowMs - since > thresholdMs;
  }

  /// Live decoder queue depth — `VideoDecoder.decodeQueueSize`. Returns
  /// 0 when no decoder is active yet (or after dispose). Read by the
  /// dev `PerfHUD`; not on the playback hot path.
  decodeQueueSize(): number {
    return this.decoder?.decodeQueueSize ?? 0;
  }

  /// Cumulative decoded-frame count for the dev `PerfHUD`. The HUD diffs
  /// this across its poll interval to show a live decode fps.
  decodedFrameCount(): number {
    return this.outputFrameCount;
  }

  /// Whether this handle has fallen back to software decode. Dev `PerfHUD`.
  isDowngraded(): boolean {
    return this.downgraded;
  }

  /// Outputs awaiting `createImageBitmap`, each pinning a HW decode-pool slot —
  /// see `DecodeSession.conversionBacklog`. `peak` is the handle's lifetime max,
  /// deliberately not the 1 s log window's.
  conversionBacklog(): { inFlight: number; peak: number } {
    return { inFlight: this.conversionsInFlight, peak: this.peakConversionsEver };
  }

  /// Whether the ring's lookahead window is satisfied. Dev `PerfHUD`.
  isLookaheadFull(): boolean {
    return this.ring.isLookaheadFull();
  }

  /// Drop the decode pipeline + cached frames. Safe to re-init via
  /// `ensureReady()`.
  flush(): void {
    this.conversionEpoch += 1;
    try {
      this.decoder?.reset();
    } catch {
      // Decoder may be closed.
    }
    this.pump?.invalidateCursor();
    this.ring.flush();
  }

  dispose(): void {
    this.pump?.dispose();
    this.pump = null;
    if (this.decoder) {
      try {
        this.decoder.close();
      } catch {
        // Decoder may already be in a closed state; ignore.
      }
      this.decoder = null;
    }
    this.ring.dispose();
    this.releaseResources?.(); this.releaseResources = null;
    // The opened media lives on the shared `SourceMedia`; the pool releases
    // it (refcounted) when the last handle on this mediaId goes away. We
    // intentionally don't touch `this.media` here.
    this.config = null;
    this.readyP = null;
    this.ready = false;
    this.onFirstFrameCb = null;
    this.outputFrameCount = 0;
    this.downgraded = false;
    this._disposed = true;
  }
}

interface MediaEntry {
  media: SourceMedia;
  /// Number of live `SourceHandle`s currently referencing this media.
  /// Incremented on acquire, decremented when a handle is released
  /// (explicit release, idle sweep, or pool dispose). At 0 a ready media is
  /// parked (`parkedAtMs`) and freed by the sweep; any other is freed at once.
  refCount: number;
  parkedAtMs: number | null;
}

interface SourceDecoderPoolDeps {
  /// Internal constructor seam: production uses `FfmpegSource`; tests keep that
  /// deep module real while replacing only its native transport adapters.
  makeFfmpegSource?: (
    init: FfmpegSourceInit,
    reclaimRetainedCapacity: () => boolean | Promise<boolean>,
  ) => FfmpegSource;
}

/// Process-wide pool. One instance lives in the Compositor.
export class SourceDecoderPool {
  private handles = new Map<string, SourceHandle | FfmpegSource>();
  private medias = new Map<string, MediaEntry>();
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private priorityKeys = new Set<string>();
  private prioritySignature = "";
  /// Set once a demand plan is published (preview). A pool that never
  /// publishes one (the decode bench) keeps the plain idle rule.
  private prioritiesPublished = false;
  /// Current playback-resolution divisor (1 | 2 | 4), stamped onto every
  /// `FfmpegSource` this pool creates. 1 until the preview seeds it from the
  /// app setting. `SourceHandle` (Lite/WebCodecs) has no such knob — it decodes
  /// in the browser, with no IPC ship stage to shrink.
  private playbackScaleDiv = 1;

  constructor(private readonly deps: SourceDecoderPoolDeps = {}) {}

  /// Acquire (or create) a handle for `layerId`. Multiple layers may
  /// share the same `mediaId`; each gets a distinct handle (decoder +
  /// ring) but references a refcounted shared `SourceMedia`. The handle
  /// is initialised lazily by the first `await ensureReady()` call.
  ///
  /// `engine: 'ffmpeg'` routes to a `FfmpegSource`, decoding `sourcePath`
  /// directly (its own hardware/software lane selection happens internally,
  /// via `pickInitialLane`/`forceLane`). The engine resolver
  /// (`resolveDecodeEngine`) is the chooser in production. The ffmpeg branch
  /// skips `acquireMedia` entirely — there is no shared, proxy-backed
  /// `SourceMedia` for an ffmpeg session, so `mediaId` here is just a pool
  /// bookkeeping key (`releaseHandle` returns early for ffmpeg handles, so it
  /// never decrements a refcount they never took). `poolSize` is bench-only.
  acquire(init: SourceHandleInit): SourceHandle | FfmpegSource {
    if (init.engine === "ffmpeg") {
      const existingFfmpeg = this.handles.get(init.layerId);
      if (existingFfmpeg) return existingFfmpeg;
      const sourceInit: FfmpegSourceInit = {
        layerId: init.layerId,
        mediaId: init.mediaId,
        ...(init.hardwareEvidenceIdentity ? { hardwareEvidenceIdentity: init.hardwareEvidenceIdentity } : {}),
        sourcePath: init.sourcePath ?? "",
        componentAvailable: init.componentAvailable ?? false,
        // Pool-owned, not caller-supplied: the divisor is an app-level playback
        // preference, so it belongs to the pool rather than to each `ensureClip`
        // call site (and export's pool, which never sets one, can't inherit it).
        playbackScaleDiv: this.playbackScaleDiv,
        // Conditional spreads, not direct assignment — exactOptionalPropertyTypes
        // rejects an explicit `undefined` for `FfmpegSourceInit`'s optional
        // fields (same idiom `FfmpegSource.ts` itself uses).
        ...(init.sourceColor !== undefined ? { sourceColor: init.sourceColor } : {}),
        ...(init.codec !== undefined ? { codec: init.codec } : {}),
        ...(init.pixFmt !== undefined ? { pixFmt: init.pixFmt } : {}),
        ...(init.width !== undefined ? { width: init.width } : {}),
        ...(init.height !== undefined ? { height: init.height } : {}),
        ...(init.poolSize !== undefined ? { poolSize: init.poolSize } : {}),
        ...(init.forceLane !== undefined ? { forceLane: init.forceLane } : {}),
      };
      const reclaimRetainedCapacity = () =>
        this.reclaimRetainedHardwareCapacity(init.layerId);
      const ffmpegHandle = this.deps.makeFfmpegSource
        ? this.deps.makeFfmpegSource(sourceInit, reclaimRetainedCapacity)
        : new FfmpegSource(sourceInit, { reclaimRetainedCapacity });
      this.handles.set(init.layerId, ffmpegHandle);
      this.startSweeperIfNeeded();
      return ffmpegHandle;
    }
    const existing = this.handles.get(init.layerId);
    if (existing) return existing;
    const media = this.acquireMedia(
      init.mediaId,
      init.proxyAssetUrl,
      init.sourceColor,
      init.sourceStartPtsUs,
    );
    const h = new SourceHandle(init.layerId, media);
    this.handles.set(init.layerId, h);
    this.startSweeperIfNeeded();
    return h;
  }

  /// Preview declares the decode sessions that own the current frame or the
  /// bounded upcoming cut window. The pool keeps the lane/capacity mechanics
  /// private: a priority source rejected by main may evict only retained
  /// FFmpeg hardware sessions, never another active/upcoming source.
  setPriorityKeys(keys: readonly string[]): boolean | Promise<boolean> {
    this.prioritiesPublished = true;
    const next = new Set(keys);
    const signature = JSON.stringify([...next].sort());
    const changed = signature !== this.prioritySignature;
    this.priorityKeys = next;
    this.prioritySignature = signature;
    if (!changed) return false;

    // A prewarm source may already have accepted a temporary software spill
    // when every session in the old priority set was genuinely needed. Once
    // the boundary moves, the former active source becomes retained: close it
    // first, then upgrade the spilled transport while retaining its ready ring.
    // One attempt per priority epoch avoids retry
    // churn when the priority set itself exceeds the physical budget.
    const spilled: Array<[string, FfmpegSource]> = [];
    for (const [key, handle] of this.handles) {
      if (
        next.has(key)
        && handle instanceof FfmpegSource
        && handle.isBudgetSpill()
      ) {
        spilled.push([key, handle]);
      }
    }
    if (spilled.length === 0) return false;
    return this.recyclePrioritySpills(spilled);
  }

  /// Adopt a new playback-resolution divisor (1 | 2 | 4): future sources are
  /// created with it, and every live `FfmpegSource` re-opens its transport in
  /// place so the change lands without a reload (see
  /// `FfmpegSource.setPlaybackScaleDiv`). `SourceHandle` is skipped — the Lite
  /// engine has no equivalent knob.
  setPlaybackScaleDiv(div: number): void {
    if (div === this.playbackScaleDiv) return;
    this.playbackScaleDiv = div;
    for (const h of this.handles.values()) {
      if (h instanceof FfmpegSource) h.setPlaybackScaleDiv(div);
    }
  }

  /// Public alias for `releaseHandle`.
  release(layerId: string): void {
    this.releaseHandle(layerId);
  }

  dispose(): void {
    this.priorityKeys = new Set();
    this.prioritySignature = "";
    this.prioritiesPublished = false;
    if (this.sweepTimer !== null) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    for (const h of this.handles.values()) h.dispose();
    this.handles.clear();
    for (const e of this.medias.values()) e.media.dispose();
    this.medias.clear();
  }

  /// Get-or-create a shared `SourceMedia` for `mediaId` and bump its
  /// refcount. The pool owns lifetime; callers (handles) hold a borrow.
  private acquireMedia(
    mediaId: string,
    proxyAssetUrl: string,
    sourceColor?: VideoColorSpaceInit | undefined,
    sourceStartPtsUs?: number | null,
  ): SourceMedia {
    let entry = this.medias.get(mediaId);
    if (entry && entry.refCount === 0 && entry.media.identity !== mediaIdentity(proxyAssetUrl, sourceColor, sourceStartPtsUs)) {
      // Parked for another target (a proxy landed, a probe backfilled the
      // colour tags): not reusable.
      entry.media.dispose();
      this.medias.delete(mediaId);
      entry = undefined;
    }
    if (!entry) {
      // `sourceColor` is honored only on create; reuse by a live handle keeps
      // the first entry's color. Per real mediaId the color is deterministic
      // (URL resolution doesn't vary by layer), so handles sharing a media
      // resolve the same color — no stale-color hazard; a parked one is
      // checked against its identity above. The swap path
      // acquires under a synthetic mediaId, so a decodability flip over
      // time gets a fresh SourceMedia rather than reusing a stale one.
      entry = { media: new SourceMedia(mediaId, proxyAssetUrl, sourceColor, sourceStartPtsUs), refCount: 0, parkedAtMs: null };
      this.medias.set(mediaId, entry);
    }
    entry.refCount += 1;
    entry.parkedAtMs = null;
    return entry.media;
  }

  /// Dispose the handle for `layerId` (if present) and drop the
  /// matching media-refcount. At refcount 0 a ready `SourceMedia` is parked
  /// (`MediaEntry`); any other is disposed and removed from the pool,
  /// releasing the mediabunny `Input`, its sample table, and any in-flight
  /// Range reads.
  private releaseHandle(layerId: string): void {
    const h = this.handles.get(layerId);
    if (!h) return;
    const isFfmpeg = h instanceof FfmpegSource;
    const mediaId = h.mediaId;
    const freedLease = h instanceof SourceHandle && h.holdsLease;
    h.dispose();
    this.handles.delete(layerId);
    // A clip refused at a cut usually waits on the lease this one just gave
    // back: let it ask again on its next request.
    if (freedLease) {
      for (const other of this.handles.values()) if (other instanceof SourceHandle) other.clearReadyFailure();
    }

    // FFmpeg handles never took a `medias` refcount (acquire's ffmpeg branch
    // returns before `acquireMedia`), so they must not put one back. With two
    // engines resolving against ONE mediaId (an engine flip between two
    // acquires), decrementing here drops the count the WebCodecs handle paid
    // for and disposes a `SourceMedia` that handle is still decoding from —
    // its pump holds the dead packetSink and the clip freezes for good.
    if (isFfmpeg) return;
    const entry = this.medias.get(mediaId);
    if (!entry) return;
    entry.refCount -= 1;
    if (entry.refCount > 0) return;
    // Swap media (synthetic `#swap` ids) are rarely reused, and under memory
    // pressure retention yields first (ADR 0101).
    if (entry.media.isReady && !mediaId.includes("#swap") && !resourcePressure()) {
      entry.parkedAtMs = performance.now();
      this.trimParkedMedia(entry.parkedAtMs);
    } else {
      entry.media.dispose();
      this.medias.delete(mediaId);
    }
  }

  /// Free parked media past `PARKED_MEDIA_MS`, then the oldest beyond
  /// `PARKED_MEDIA_MAX`.
  private trimParkedMedia(nowMs: number): void {
    const parked: Array<[string, MediaEntry]> = [];
    for (const [mediaId, entry] of this.medias) {
      if (entry.parkedAtMs === null) continue;
      if (nowMs - entry.parkedAtMs > PARKED_MEDIA_MS) {
        entry.media.dispose();
        this.medias.delete(mediaId);
      } else {
        parked.push([mediaId, entry]);
      }
    }
    parked.sort((a, b) => a[1].parkedAtMs! - b[1].parkedAtMs!);
    for (let i = 0; i < parked.length - PARKED_MEDIA_MAX; i++) {
      const [mediaId, entry] = parked[i]!;
      entry.media.dispose();
      this.medias.delete(mediaId);
    }
  }

  private hasParkedMedia(): boolean {
    for (const entry of this.medias.values()) if (entry.parkedAtMs !== null) return true;
    return false;
  }

  /// Release lower-priority native hardware sessions and wait until main has
  /// closed each one (therefore released its admission lease). Called only
  /// from a priority FfmpegSource after authoritative `previewGpu:open`
  /// returned `hw-budget-exceeded`.
  private async reclaimRetainedHardwareCapacity(requesterKey: string): Promise<boolean> {
    if (!this.priorityKeys.has(requesterKey)) return false;
    const retained: Array<[string, FfmpegSource]> = [];
    for (const [key, handle] of this.handles) {
      if (
        key !== requesterKey
        && !this.priorityKeys.has(key)
        && handle instanceof FfmpegSource
        // Lease holders only, not "lane says hardware": mid-fallback the lane
        // name survives a nulled transport, and the copy-back lanes hold no
        // previewGpu lease at all. Reclaiming either tears down a live clip,
        // frees nothing, and reports success — so the requester retries into
        // the same full budget and spills anyway.
        && handle.holdsHwSessionLease()
      ) {
        retained.push([key, handle]);
      }
    }
    if (retained.length === 0) return false;
    // True only if a release actually happened: a victim that lost an identity
    // race (already released elsewhere) must not count as freed capacity.
    const released = await Promise.all(retained.map(async ([key, handle]) => {
      return this.releaseFfmpegHandleAndWait(key, handle);
    }));
    return released.some(Boolean);
  }

  private async recyclePrioritySpills(
    spilled: Array<[string, FfmpegSource]>,
  ): Promise<boolean> {
    const reclaimed = await this.reclaimRetainedHardwareCapacity(spilled[0]![0]);
    if (!reclaimed) return false;
    await Promise.all(spilled.map(async ([key, handle]) => {
      // Priority may change while main joins the old decode threads. Never
      // resurrect a released source or upgrade one that is no longer needed.
      if (this.handles.get(key) !== handle || !this.priorityKeys.has(key)) return;
      await handle.retryHardwareAfterReclaim();
    }));
    return true;
  }

  private async releaseFfmpegHandleAndWait(
    key: string,
    handle: FfmpegSource,
  ): Promise<boolean> {
    if (this.handles.get(key) !== handle) return false;
    // Remove before awaiting so a concurrent acquire cannot receive the
    // disposed handle. FFmpeg sources have no `medias` refcount entry.
    this.handles.delete(key);
    await handle.disposeAndWait();
    return true;
  }

  private startSweeperIfNeeded(): void {
    if (this.sweepTimer !== null) return;
    this.sweepTimer = setInterval(() => {
      const now = performance.now();
      // Collect first — `releaseHandle` mutates the map.
      const idle: string[] = [];
      for (const [layerId, h] of this.handles) {
        const retired = this.prioritiesPublished
          && h instanceof SourceHandle
          && !this.priorityKeys.has(layerId);
        if (retired ? h.isIdle(now, RETIRED_DISPOSE_MS) : h.isIdle(now)) idle.push(layerId);
      }
      for (const layerId of idle) this.releaseHandle(layerId);
      this.trimParkedMedia(now);
      if (this.handles.size === 0 && !this.hasParkedMedia() && this.sweepTimer !== null) {
        clearInterval(this.sweepTimer);
        this.sweepTimer = null;
      }
    }, SWEEP_INTERVAL_MS);
  }
}
