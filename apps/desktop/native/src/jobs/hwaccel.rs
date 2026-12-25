//! Platform hardware decode helpers for ffmpeg proxy jobs: the per-OS
//! `-hwaccel` selection and the runner that falls back to software decode.

use std::path::Path;
use std::process::{Output, Stdio};

use anyhow::{Context, Result};
use tracing::{info, warn};

use crate::ffmpeg::{Bound, FfmpegCommand};

/// What libavcodec logs for each picture a hardware decoder drops. ffmpeg
/// still exits 0, so a transcode that printed it is missing frames.
const HW_PICTURE_FAILED: &str = "hardware accelerator failed to decode picture";

/// SPS and PPS counts of an `avcC` record, or `None` for anything else. Twin of
/// `avcc_parameter_set_counts` in the decode crate (`preview_sw/decoder.rs`),
/// which owns the reason it matters; keep the two parsing alike.
fn avcc_parameter_set_counts(avcc: &[u8]) -> Option<(usize, usize)> {
    if avcc.len() < 7 || avcc[0] != 1 {
        return None;
    }
    let sps = usize::from(avcc[5] & 0x1f);
    let mut at = 6;
    for _ in 0..sps {
        let len = u16::from_be_bytes([*avcc.get(at)?, *avcc.get(at + 1)?]);
        at += 2 + usize::from(len);
    }
    let pps = usize::from(*avcc.get(at)?);
    at += 1;
    for _ in 0..pps {
        let len = u16::from_be_bytes([*avcc.get(at)?, *avcc.get(at + 1)?]);
        at += 2 + usize::from(len);
    }
    (at <= avcc.len()).then_some((sps, pps))
}

/// The bytes of ffprobe's `-show_data` hex dump (`00000000: 0164 0033 ...  .d.3`).
fn parse_hex_dump(text: &str) -> Vec<u8> {
    let mut bytes = Vec::new();
    for line in text.lines() {
        let Some((offset, rest)) = line.trim_start().split_once(": ") else {
            continue;
        };
        if offset.len() != 8 || !offset.bytes().all(|b| b.is_ascii_hexdigit()) {
            continue;
        }
        let hex: String = rest
            .split("  ")
            .next()
            .unwrap_or("")
            .split_whitespace()
            .collect();
        for pair in hex.as_bytes().chunks(2) {
            match std::str::from_utf8(pair)
                .ok()
                .and_then(|p| u8::from_str_radix(p, 16).ok())
            {
                Some(b) if pair.len() == 2 => bytes.push(b),
                _ => break,
            }
        }
    }
    bytes
}

/// Whether a hardware pass can be trusted to have kept every picture: it
/// exited 0, logged no failed picture, and its stderr was not cut off at the
/// capture cap, past which a failed picture could hide.
fn hw_pass_is_whole(output: &Output) -> bool {
    output.status.success()
        && output.stderr.len() < crate::cache::STDERR_CAP
        && !String::from_utf8_lossy(&output.stderr).contains(HW_PICTURE_FAILED)
}

enum VtProfile {
    H264,
    Hevc,
}

/// The 4:2:0 profiles VideoToolbox decodes: 8-bit H.264, 8- and 10-bit HEVC.
fn videotoolbox_profile(media: &crate::state::MediaItem) -> Option<VtProfile> {
    let video = media.metadata.video.as_ref()?;
    let eight_bit = matches!(video.pix_fmt.as_str(), "yuv420p" | "yuvj420p" | "nv12");
    let ten_bit = matches!(video.pix_fmt.as_str(), "yuv420p10le" | "p010le");
    let hevc = video.codec.eq_ignore_ascii_case("hevc") || video.codec.eq_ignore_ascii_case("hvc1");
    if hevc && (eight_bit || ten_bit) {
        Some(VtProfile::Hevc)
    } else if super::proxy_decision::codec_is_h264(&video.codec) && eight_bit {
        Some(VtProfile::H264)
    } else {
        None
    }
}

/// CPU threads a quick proxy needs when VideoToolbox decodes it. Measured on
/// an M4 Max (docs/notes/playback-perf-macos-2026-12-21.md#queue-and-claims):
/// 4K H.264 ran as fast on one thread as on four, and 10-bit HEVC needed two
/// for its pixel-format conversion. Four such jobs side by side took half the
/// time of four in a row at four threads each.
const VIDEOTOOLBOX_PROXY_THREADS: u32 = 2;

/// The thread claim of a quick proxy of `media` when the hardware decodes it:
/// `Some` only for VideoToolbox, the one hardware path measured, and only for
/// the codecs and profiles it decodes. `None` claims the task-thread limit, as software
/// needs.
///
/// An H.264 source must first pass the parameter-set check, which runs ffprobe
/// on it: that runs on the admitted preparation lane, and only on the file the
/// item recorded, so neither an unadmitted process nor a path the project
/// merely names reaches ffprobe before the job's own admission and check.
pub async fn quick_proxy_hardware_threads(
    cache: &crate::cache::CacheLayout,
    media: &crate::state::MediaItem,
) -> anyhow::Result<Option<u32>> {
    if preferred_hwaccel() != Some("videotoolbox") {
        return Ok(None);
    }
    match videotoolbox_profile(media) {
        Some(VtProfile::Hevc) => Ok(Some(VIDEOTOOLBOX_PROXY_THREADS)),
        Some(VtProfile::H264) => {
            let recorded = (media.file_size, media.file_mtime);
            if crate::io::probe::stat_file(&media.path_abs).ok() != Some(recorded) {
                return Ok(None);
            }
            let _lane = tokio::select! {
                permit = crate::resources::import_preparation() => permit?,
                _ = cache.cancelled() => anyhow::bail!("workspace cancelled"),
            };
            Ok((!videotoolbox_loses_pictures(cache, &media.path_abs).await)
                .then_some(VIDEOTOOLBOX_PROXY_THREADS))
        }
        _ => Ok(None),
    }
}

/// A file's path and its (size, mtime) state.
type FileState = (std::path::PathBuf, (u64, u64));

/// Whether ffmpeg's VideoToolbox hwaccel would drop pictures of `input`: an
/// H.264 stream whose `avcC` carries more than one SPS or PPS (see the decode
/// crate's `videotoolbox_loses_pictures` for why). Unknown reads as `false`;
/// the stderr check in the runner still catches a lossy hardware pass.
async fn videotoolbox_loses_pictures(cache: &crate::cache::CacheLayout, input: &Path) -> bool {
    // One answer per file state: a quick proxy asks before its admission and
    // again in the transcode runner.
    static SEEN: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<FileState, bool>>> =
        std::sync::LazyLock::new(Default::default);
    let key = crate::io::probe::stat_file(input)
        .ok()
        .map(|stat| (input.to_path_buf(), stat));
    if let Some(seen) = key.as_ref().and_then(|k| {
        SEEN.lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get(k)
            .copied()
    }) {
        return seen;
    }
    let Some(verdict) = probe_loses_pictures(cache, input).await else {
        return false;
    };
    if let Some(key) = key {
        SEEN.lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(key, verdict);
    }
    verdict
}

/// `videotoolbox_loses_pictures` without the memo; `None` when ffprobe gave no
/// answer, which is not remembered.
async fn probe_loses_pictures(cache: &crate::cache::CacheLayout, input: &Path) -> Option<bool> {
    let mut command = FfmpegCommand::ffprobe(Bound::Timeout(std::time::Duration::from_secs(30)));
    command
        .args([
            "-threads",
            "1",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_data",
        ])
        .args([
            "-show_entries",
            "stream=codec_name,extradata",
            "-of",
            "default=nw=1",
        ])
        .arg("-i")
        .arg(input)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let output = cache.command_output(&mut command).await.ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    if !text.lines().any(|l| l == "codec_name=h264") {
        return Some(false);
    }
    Some(
        avcc_parameter_set_counts(&parse_hex_dump(&text))
            .is_some_and(|(sps, pps)| sps > 1 || pps > 1),
    )
}

/// Native ffmpeg `-hwaccel` name for the current OS, if any.
pub fn preferred_hwaccel() -> Option<&'static str> {
    #[cfg(target_os = "windows")]
    {
        Some("d3d11va")
    }
    #[cfg(target_os = "macos")]
    {
        Some("videotoolbox")
    }
    #[cfg(target_os = "linux")]
    {
        Some("vaapi")
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        None
    }
}

/// Append hardware-decode flags immediately before `-i`.
pub fn push_hwaccel_args(cmd: &mut FfmpegCommand) {
    let Some(accel) = preferred_hwaccel() else {
        return;
    };
    cmd.args(["-hwaccel", accel]);
    #[cfg(target_os = "linux")]
    {
        cmd.args(["-vaapi_device", "/dev/dri/renderD128"]);
    }
}

/// Run an ffmpeg transcode of `input`, trying hardware decode first when
/// available. `build` receives `use_hw=true` for the first attempt. A hardware
/// pass that dropped pictures counts as failed: its output is missing frames.
pub async fn output_with_hw_decode_fallback_scoped<F>(
    cache: &crate::cache::CacheLayout,
    label: &str,
    input: &Path,
    mut build: F,
) -> Result<Output>
where
    F: FnMut(bool, &mut FfmpegCommand),
{
    let skip_hw = preferred_hwaccel() == Some("videotoolbox")
        && videotoolbox_loses_pictures(cache, input).await;
    if skip_hw {
        info!("{label}: source switches H.264 parameter sets, decoding in software");
    }
    if preferred_hwaccel().is_some() && !skip_hw {
        let mut cmd = crate::ffmpeg::command(Bound::watchdog());
        cmd.yield_to_playback();
        build(true, &mut cmd);
        match cache.command_output(&mut cmd).await {
            Ok(output) if hw_pass_is_whole(&output) => {
                info!("{label}: hardware decode succeeded");
                return Ok(output);
            }
            Ok(output) => {
                let stderr = String::from_utf8_lossy(&output.stderr);
                warn!(
                    "{label}: hardware decode failed, retrying with software decode: {}",
                    stderr.trim()
                );
            }
            // A hardware session that stopped answering is what the software
            // retry is for.
            Err(error)
                if error
                    .downcast_ref::<std::io::Error>()
                    .is_some_and(crate::ffmpeg::is_stalled) =>
            {
                warn!("{label}: hardware decode stalled, retrying with software decode: {error:#}");
            }
            Err(error) => {
                return Err(error.context(format!("spawn ffmpeg for {label} (hw decode)")));
            }
        }
    }

    let mut cmd = crate::ffmpeg::command(Bound::watchdog());
    cmd.yield_to_playback();
    build(false, &mut cmd);
    if preferred_hwaccel().is_none() {
        info!("{label}: software decode (no hwaccel on this platform)");
    } else if !skip_hw {
        info!("{label}: software decode fallback");
    }
    cache
        .command_output(&mut cmd)
        .await
        .with_context(|| format!("spawn ffmpeg for {label} (sw decode)"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn video(codec: &str, pix_fmt: &str) -> crate::state::MediaItem {
        use crate::state::{DecodeRoute, MediaItem, MediaKind, MediaMetadata, VideoStreamMeta};
        MediaItem {
            id: uuid::Uuid::nil(),
            label: None,
            path_abs: std::path::PathBuf::from("/home/u/clip.mov"),
            path_rel: None,
            kind: MediaKind::Video,
            metadata: MediaMetadata {
                video: Some(VideoStreamMeta {
                    rotation: None,
                    width: 3840,
                    height: 2160,
                    fps_num: 60,
                    fps_den: 1,
                    codec: codec.into(),
                    pix_fmt: pix_fmt.into(),
                    start_pts_us: None,
                    nb_frames: None,
                    color_matrix: None,
                    color_range: None,
                    color_primaries: None,
                    color_transfer: None,
                }),
                ..MediaMetadata::default()
            },
            decode_route: DecodeRoute::Bypass,
            waveform_path: None,
            conform_path: None,
            thumbnails_dir: None,
            file_hash_blake3: "ab".repeat(32),
            file_size: 0,
            file_mtime: 0,
            imported_at: chrono::Utc::now(),
        }
    }

    #[test]
    fn videotoolbox_takes_only_the_4_2_0_profiles_it_decodes() {
        let profile = |codec, pix| videotoolbox_profile(&video(codec, pix));
        assert!(matches!(profile("h264", "yuv420p"), Some(VtProfile::H264)));
        assert!(matches!(profile("hevc", "yuv420p"), Some(VtProfile::Hevc)));
        assert!(matches!(
            profile("hvc1", "yuv420p10le"),
            Some(VtProfile::Hevc)
        ));
        // No measured claim for 10-bit H.264, 4:2:2 or other codecs: their
        // proxy claims the task-thread limit.
        assert!(profile("h264", "yuv420p10le").is_none());
        assert!(profile("hevc", "yuv422p10le").is_none());
        assert!(profile("prores", "yuv422p10le").is_none());
        assert!(profile("vp9", "yuv420p").is_none());
        let mut audio_only = video("h264", "yuv420p");
        audio_only.metadata.video = None;
        assert!(videotoolbox_profile(&audio_only).is_none());
    }

    #[test]
    fn parses_an_ffprobe_hex_dump_into_avcc_parameter_set_counts() {
        // One 4-byte SPS and three 2-byte PPS, as ffprobe prints it.
        let dump = "codec_name=h264\nextradata=\n\
            00000000: 0164 0033 ffe1 0004 6701 0203 0300 0268  .d.3....g......h\n\
            00000010: 0000 0268 0100 0268 02                   ...h...h.\n";
        let bytes = parse_hex_dump(dump);
        assert_eq!(bytes.len(), 25);
        assert_eq!(avcc_parameter_set_counts(&bytes), Some((1, 3)));
        assert_eq!(avcc_parameter_set_counts(&bytes[..9]), None);
        assert_eq!(
            avcc_parameter_set_counts(&[0, 0, 0, 1, 0x67, 0x64, 0]),
            None
        );
        let two = [
            1, 0x64, 0, 0x33, 0xff, 0xe2, 0, 2, 0x67, 1, 0, 3, 0x67, 2, 3, 1, 0, 1, 0x68,
        ];
        assert_eq!(avcc_parameter_set_counts(&two), Some((2, 1)));
    }

    #[cfg(unix)]
    #[test]
    fn a_hardware_pass_that_dropped_pictures_or_lost_its_log_is_not_whole() {
        use std::os::unix::process::ExitStatusExt;
        let pass = |code: i32, stderr: Vec<u8>| Output {
            status: std::process::ExitStatus::from_raw(code << 8),
            stdout: Vec::new(),
            stderr,
        };
        assert!(hw_pass_is_whole(&pass(0, Vec::new())));
        let dropped = format!("[h264 @ 0x1] {HW_PICTURE_FAILED}\n").into_bytes();
        assert!(!hw_pass_is_whole(&pass(0, dropped)));
        assert!(!hw_pass_is_whole(&pass(
            0,
            vec![b'x'; crate::cache::STDERR_CAP]
        )));
        assert!(!hw_pass_is_whole(&pass(1, Vec::new())));
    }

    #[test]
    fn preferred_hwaccel_is_set_on_supported_platforms() {
        #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
        assert!(preferred_hwaccel().is_some());
    }
}
