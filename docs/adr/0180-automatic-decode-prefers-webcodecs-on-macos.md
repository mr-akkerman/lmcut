---
status: proposed
---

# On macOS, the Automatic decode engine tries WebCodecs first

Date: 2026-12-21

## Context

`auto` resolved the Standard (ffmpeg) engine whenever its component loaded
([ADR 0030](0030-decode-engine-overlay-and-native-component.md)). The reason
was measured on Windows, where the d3d11va lane hands the compositor a shared
texture: Standard won sustained playback, and decode-bench gave it the seek
advantage. [preview.md](../preview.md#decode-engine) named the condition for
reopening: a machine where Standard loses both.

On macOS the Standard engine's hardware lane is VideoToolbox **copy-back**:
every decoded frame is copied to the CPU, shipped over IPC as NV12 or I420P10
bytes, and uploaded again (ADR 0029). On an M4 Max with camera-shaped 4K
([findings](../notes/playback-perf-macos-2026-12-21.md)):

- Max smooth tracks: one 4K60 HEVC 10-bit HLG clip on Standard (two drop 98 %
  of frames), at least four on WebCodecs. The same for 4K60 H.264; Sony XAVC
  4K25 holds two on Standard, at least four on WebCodecs.
- Far-forward seek p95: 664 / 511 / 172 ms on Standard against 86 / 90 / 50 ms
  on WebCodecs.

Chromium's own `VideoDecoder` uses VideoToolbox on macOS and keeps the frame on
the GPU.

## Decision

- `resolveDecodeEngine` takes `autoPrefers`, the engine `auto` tries first, from
  `autoPreferredEngine(isMac)`: WebCodecs on macOS, ffmpeg elsewhere. The
  resolver stays pure.
- With WebCodecs first, `auto` plays the original on WebCodecs once the
  import decodability sweep has decoded it (`ok`). An `untested` original is
  held on ffmpeg so it is never blank, and the verdict's arrival swaps the key
  once. A source WebCodecs cannot decode (`fail`) stays on ffmpeg. Without a
  usable ffmpeg, `auto` behaves as Lite.
- The pinned Standard and Lite settings, proxies and export routing are
  unchanged.

## Consequences

- SDR color on macOS previews through the WebCodecs chokepoint of ADR 0014
  instead of the owned NV12 ingest of ADR 0032. Measured on the color charts:
  the same matrix and range, no offset, but softer chroma at saturated edges
  ([findings](../notes/playback-perf-macos-2026-12-21.md#preview-color-standard-against-webcodecs)).
- Neither path has an owned HDR pipeline, and they differ: WebCodecs frames go
  through Chromium's implicit HDR→SDR tone map (the tolerated gap of
  ADR 0014), the Standard lane's 10-bit ingest applies no tone map at all.
- A runtime WebCodecs failure past its software downgrade marks the media
  WebCodecs-unusable (`onFatalError`), so `auto` falls back to Standard; a
  probe whose verdict would swap engines runs during playback; a failed swap
  backs off.
- WebCodecs-blind originals (ProRes, DNxHR, MPEG-2) still preview on Standard.
- Opening a project decodes each clip on ffmpeg until its sweep verdict lands,
  two probes at a time; a long project swaps engines clip by clip in the first
  seconds.
- Revisit if macOS gains a zero-copy Standard lane (IOSurface import), or if a
  base 8 GB machine shows WebCodecs losing either measurement.
