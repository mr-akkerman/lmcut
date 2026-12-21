---
status: accepted
---

# Export master vs. preview proxy: two derivatives, two roles

Date: 2026-05-31; revised 2026-12-21 (the master is built on demand)

## Context

Some sources cannot be exported from the original by the export decode path:
ProRes, MPEG-2, and 10-bit/HDR footage that WebCodecs cannot decode.
Those sources need a transcoded intermediate. A single proxy capped at 1080p
served both preview and export, and it silently downscaled 4K exports. Raising
the cap would make preview scrub a 4K stream, which is the throughput problem a
proxy exists to avoid. A 4K master encode is also slow. If editing waited for
it, a large import would block the timeline for minutes. Built at import, it
was still 80–90 % of the import's work for HEVC and 10-bit footage (iPhone by
default), and since ADR 0033 an export with the Standard engine reads those
originals itself, so most masters were never read.

## Decision

- **Quick proxy = preview only.** `jobs/quick_proxy.rs` writes a ≤720p H.264
  file with a short fixed GOP (`PROXY_GOP_FRAMES`). It remuxes when the source
  is already friendly H.264 with a short GOP, and otherwise uses a libx264
  ultrafast transcode. It lands first, so the clip becomes editable within
  seconds. Export never reads it.
- **Full proxy = export master only.** `jobs/proxy.rs` writes source-resolution
  H.264 (`scale=-2:'min(ih,2160)'`, High, CRF 18, `-bf 0`). Preview never reads
  it.
- **Import builds only the quick proxy** (`ProxyJob::QuickMasterOnDemand`).
  The master is built when an export reads the source through it: under the
  `webcodecs` decode engine, or without the native component
  (`ensure_full_proxy`, single-flight per source). Under `auto` and `ffmpeg`
  with the component, export decodes the original instead (ADR 0033). The
  quick proxy is kept after the master lands.
- While the master builds, export reports which sources it waits for. It does
  not fall back to the quick proxy. A failed master fails that export; the next
  export asks for it again.

## Consequences

- A clip can be editable (quick proxy ready) but not yet exportable through
  the master (master pending or failed). This asymmetry is intentional.
- The first `webcodecs`-engine export of such a source waits for its master;
  later ones reuse it.
- Local cache use is higher only where a master was asked for.
- The master is a lossy CRF-18 intermediate, so its exports are not
  original quality. HDR stays 8-bit in the master. When the Standard engine
  is available, export decodes these originals natively instead (ADR 0033).
- A master format change bumps `FULL_PROXY_FORMAT_VERSION`. Stale masters are
  invalidated on open and rebuilt when the next export needs one.

Rejected: one proxy for both roles (either a 1080p cap degrades exports, or a
4K cap makes scrubbing heavy); exporting from the quick proxy when the master
is missing (silently lowers output quality); building the master at import
(most were never read, and they held the import for minutes).
