# playback-perf and proxy-perf on macOS — 2026-12-21

First macOS run of the [playback-perf](../playback-perf.md) matrix and of the
proxy build-time bench, on the camera-shaped fixtures. Point-in-time: re-measure
in one session before relying on absolute numbers.

**Environment.** Apple M4 Max (16 cores), 128 GB, 120 Hz display, Electron 44.9 /
Chromium 152, bundled ffmpeg 8.1. Commit `a718c0a6`. Proxies off,
`playback_resolution: full`, no effects, one media on N tracks, composition at
the fixture's size and rate.

## Max smooth tracks

| fixture | ffmpeg-vt (macOS default) | webcodecs |
|---|---|---|
| `hevc10-2160p60` (iPhone 4K60 HDR) | 1 | ≥ 4 (not reached) |
| `h264-2160p60` (iPhone 4K60 SDR) | 1 | ≥ 4 |
| `xavc-2160p25` (Sony XAVC S-like) | 2 | ≥ 4 |

- **`auto` on macOS resolves the Standard engine**, whose VideoToolbox lane
  copies every frame back to the CPU and ships it over IPC. Two 4K60 HEVC
  10-bit HLG clips drop 98 % of composition frames (decode 30 fps a clip); four
  drop 34 % at 25 presented fps, tick p99 96 ms. (An untagged first encode of
  the same fixture gave 92 % and 23 %; the HLG numbers are the ones above.) 4K60 H.264 holds its decode rate at
  two clips but presents 88 of 120 fps (tick p99 25 ms > 16.7 ms).
- **WebCodecs plays four 4K60 HEVC 10-bit HLG clips** at 0 % drops, tick p99
  11.1 ms: Chromium's own VideoToolbox decoder, with no frame copied through
  our IPC.
- The ffmpeg-vt wall is the delivery path, not the decoder: at four clips the
  frame fate shows half of H.264's pushed frames evicted unused (`evict✗`
  50 %), and the long frames carry no script — the renderer thread is busy
  outside our JS; the NV12 uploads are the likely cost, not yet attributed.

## Seek and cold start

[decode-bench](../decode-bench.md), one run each, `native-copyback`
(`--hw-lane videotoolbox`) against `webcodecs`.

| fixture | far-forward seek p95, VT copy-back | webcodecs | cold first frame, VT copy-back | webcodecs |
|---|---|---|---|---|
| `hevc10-2160p60` | 664 ms | 86 ms | 100 ms | 77 ms |
| `h264-2160p60` | 511 ms | 90 ms | 145 ms | 78 ms |
| `xavc-2160p25` | 172 ms | 50 ms | 255 ms | 94 ms |

On this machine the Standard engine loses both sustained playback and seek,
the condition [preview.md](../preview.md) names for reopening "Why `auto`
prefers Standard".

## Preview color, Standard against WebCodecs

The 1080p color charts (`test_1080p_color_{709,601}ltd.mp4`) previewed at full
resolution on each engine, the capture compared with ffmpeg's decode of the
same frame at the source matrix and range.

| chart | engine | mean offset in flat areas, R/G/B (of 255) | mean error at color edges |
|---|---|---|---|
| 709 limited | Standard (VideoToolbox) | 0.15 / 0.30 / 0.10 | 0.20 |
| 709 limited | WebCodecs | 0.15 / 0.30 / 0.10 | 3.46 |
| 601 limited | Standard | 0.10 / 0.25 / 0.00 | 0.13 |
| 601 limited | WebCodecs | 0.10 / 0.25 / 0.00 | 3.42 |

No color shift: the matrix and range are right on both. WebCodecs frames carry
softer chroma at saturated edges (its chroma upsampling, against the owned
ingest's point sampling); the chart's whole-frame PSNR drops from 53–58 dB to
37–46 dB on that alone.

## Sony XAVC on VideoToolbox

A 4K25 clip from a Sony camera (H.264 High L5.1, 100 Mbit/s, open GOP of 12).
Its `avcC` holds one SPS and six PPS; slices name PPS 0–3, changing within a
GOP. ffmpeg's VideoToolbox hwaccel puts only the active set in its session.

| decoder, first 20 s (500 frames) | frames out | speed |
|---|---|---|
| ffmpeg `-hwaccel videotoolbox` | 452, 41 "failed to decode picture" | 58 fps |
| ffmpeg software | 500 | 237 fps |
| AVFoundation (VideoToolbox, the file's own `avcC`) | 500 | 243 fps |

The lost frames are the pictures whose slices name a PPS other than the
session's, plus the pictures that reference them. A quick proxy built with
the hardware pass missed 82 of 1,308 frames, and ffmpeg exited 0. In the
preview bench the Standard VideoToolbox route dropped 6.4% of frames at one
track. WebCodecs and Standard software played smooth, and after the fix the
Standard route lands on software and plays smooth at one and two tracks. The
quick proxy of the same cut now has every frame. The synthetic `xavc-2160p25`
fixture cannot show this: x264 writes one PPS.

## Queue and claims

Six clips imported at once (the three fixtures and three 4K25 Sony clips),
M4 Max, balanced processing: `cpu_threads` 8, so background work may hold 7
threads. Every derivative claimed the task-thread limit (4), so only one ran at
a time beside the import's one-thread preparation, whatever `background_jobs`
said; the quick proxies waited 41–85 s each for 8–37 s of work.

Measured outside the app, four quick proxies of 4K sources:

| decode | four in a row, 4 threads each | four at once, 1 / 2 / 4 threads each |
|---|---|---|
| VideoToolbox | 57.6 s | 28.2 / 28.2 / 28.3 s |
| software | 53.6 s | 65.1 / 34.5 / 25.6 s |

One VideoToolbox quick proxy took as long on one thread as on four for H.264
(21.8 s), and 10-bit HEVC needed two (14.8 s on one, 8.2 s on two). So a
VideoToolbox quick proxy now claims 2 threads, thumbnails 2, and preview work
goes before full proxies. Time until each clip's quick proxy was ready, same
six clips:

| | ready, sorted (s) |
|---|---|
| before | 25, 55, 61, 77, 94, 131 |
| after | 29, 30, 38, 40, 53, 90 |

The last clip is a Sony one: its parameter-set switching keeps it off
VideoToolbox, so it decodes in software at 4 threads (37 s of work).
Thumbnails stay a 4K seek per frame: 0–5 s of work each, so building them from
the quick proxy would not pay for the wait on it.

## Quick proxy on the GPU

Tried and not shipped (task 24.9). VideoToolbox frames throughout: decode with
`-hwaccel_output_format videotoolbox_vld`, `scale_vt` to 720p,
`h264_videotoolbox`. Against today's hardware decode with swscale and x264
ultrafast (4 threads), one 60 s 4K60 clip:

| source | GPU path, wall / CPU | today's path, wall / CPU |
|---|---|---|
| H.264 8-bit | 21.9 s / 2.6 s | 21.9 s / 20.3 s |
| HEVC 10-bit | 11.4 s / 3.3 s | 8.2 s / 23.7 s |

Four at once (two of each): 34.2 s on the GPU path against 28 s today. Decode
alone on VideoToolbox takes 8.2 s for the HEVC clip and adding `scale_vt`
makes it 11.5 s; the encoder adds almost nothing. The hardware decoder bounds
both paths and `scale_vt` costs more than the CPU scale it replaces, so the
GPU path saves CPU but no time. Background work already pauses during
playback, so the saved CPU would not smooth playback either.

## Effects in the preview

`e2e/scripts/playback-perf.mjs --effects none|crop|look|both`, HEVC 10-bit
2160p60 through WebCodecs, 20 s per cell. `look` is an Adjustment layer over
the whole timeline with exposure, contrast, saturation, white balance and
vignette, each off its neutral value; `crop` crops every clip to 80 %. GPU
load is the mean of `ioreg` "Renderer Utilization %" sampled once a second
(CPU timers do not see GPU time on macOS). Every cell played at 120 fps with
no drops; the load is what is left for a slower GPU. "Unfused" draws each
effect as its own pass, "fused" draws the look's per-pixel run as one
(`FusedPointFilter`, [render.md](../render.md)); both builds are the same
commit with fusion switched off by hand for the first.

| Effects | 1 track unfused | 1 track fused | 3 tracks unfused | 3 tracks fused |
|---|---|---|---|---|
| none | 32 % | 34 % | 34 % | 34 % |
| look | 33 % | 37 % | 42 % | 41 % |
| look + crop | 34 % | 35 % | 43 % | 43 % |

On the M4 Max the look costs 0–8 points either way and fusing it changes
nothing measurable: repeat runs of one cell differ by up to 8 points (an
earlier session measured the look at 46 % unfused, with its grades at their
neutral values, and did not reproduce). The pass count is what fusion
removes: four full-frame passes over 4096² intermediates, about 0.5 GB of
memory traffic a frame, which this GPU's bandwidth hides and a base Apple
Silicon chip's would not. That machine was not measured. Crop costs 3–5
points per 4K clip; it stays a filter: its antialiased fractional edge is not
a texture frame, and a crop in the NV12 pass would not cover WebCodecs
frames.

## Proxy build time

Wall seconds from the import call to the proxy landing, 60 s of media.
`×realtime` is media seconds per wall second.

| mode | fixture | route | quick proxy, s | ×realtime | full proxy, s | ×realtime |
|---|---|---|---|---|---|---|
| single | `hevc10-2160p60` | proxied | 10.4 | 5.8 | 102.4 | 0.59 |
| single | `h264-2160p60` | direct-export | 24.4 | 2.5 | — | — |
| single | `xavc-2160p25` | direct-export | 20.0 | 3.0 | — | — |
| batch of 3 | `hevc10-2160p60` (untagged encode) | proxied | 17.1 | 3.5 | 152.1 | 0.39 |
| batch of 3 | `h264-2160p60` | direct-export | 39.7 | 1.5 | — | — |
| batch of 3 | `xavc-2160p25` | direct-export | 58.8 | 1.0 | — | — |

- The full (export) proxy of a 10-bit HEVC clip is slower than real time even
  on this machine: a libx264 `fast` / `crf 18` encode at full 4K.
- The HEVC quick proxy is the fastest of the three: its decode goes to
  VideoToolbox, while the H.264 rows decode in software.
- A batch of three stretches every job by 1.5–3×.

## Not measured here

A base Apple Silicon machine with 8 GB (and with it what fusing effects saves
there), spatial effects (blur, glow) and masks, the software route, and
proxied playback.
