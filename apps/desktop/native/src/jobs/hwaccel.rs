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

/// CPU threads a quick proxy needs when VideoToolbox decodes it. Measured on
/// an M4 Max (docs/notes/playback-perf-macos-2026-12-21.md#quick-proxy-concurrency):
/// 4K H.264 ran as fast on one thread as on four, and 10-bit HEVC needed two
/// for its pixel-format conversion. Four such jobs side by side took half the
/// time of four in a row at four threads each.
const VIDEOTOOLBOX_PROXY_THREADS: u32 = 2;

/// The thread claim of a quick proxy of `input` when the hardware decodes it:
/// `Some` only for VideoToolbox, the one hardware path measured, on a source
/// it keeps whole. `None` claims the task-thread limit, as software needs.
pub async fn quick_proxy_hardware_threads(
    cache: &crate::cache::CacheLayout,
    input: &Path,
) -> Option<u32> {
    (preferred_hwaccel() == Some("videotoolbox")
        && !videotoolbox_loses_pictures(cache, input).await)
        .then_some(VIDEOTOOLBOX_PROXY_THREADS)
}

/// Whether ffmpeg's VideoToolbox hwaccel would drop pictures of `input`: an
/// H.264 stream whose `avcC` carries more than one SPS or PPS (see the decode
/// crate's `videotoolbox_loses_pictures` for why). Unknown reads as `false`;
/// the stderr check in the runner still catches a lossy hardware pass.
async fn videotoolbox_loses_pictures(cache: &crate::cache::CacheLayout, input: &Path) -> bool {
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
    let Ok(output) = cache.command_output(&mut command).await else {
        return false;
    };
    let text = String::from_utf8_lossy(&output.stdout);
    if !output.status.success() || !text.lines().any(|l| l == "codec_name=h264") {
        return false;
    }
    avcc_parameter_set_counts(&parse_hex_dump(&text)).is_some_and(|(sps, pps)| sps > 1 || pps > 1)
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
