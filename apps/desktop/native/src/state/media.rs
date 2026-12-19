//! Imported source media. The media pool is content-addressed by blake3 so
//! relink-by-content works when files move.

use std::path::PathBuf;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use super::decode_route::DecodeRoute;
use super::ids::MediaId;
use super::time::TimeUs;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MediaItem {
    pub id: MediaId,
    pub label: Option<String>,
    pub path_abs: PathBuf,
    pub path_rel: Option<PathBuf>,
    pub kind: MediaKind,
    pub metadata: MediaMetadata,
    /// Where preview and export each decode this source from, plus the
    /// readiness of any proxy.
    pub decode_route: DecodeRoute,
    pub waveform_path: Option<PathBuf>,
    /// Canonical conformed PCM (VCONF; see `jobs::conform`). `None` until
    /// the conform job lands. Serde-defaulted so pre-conform projects load.
    #[serde(default)]
    pub conform_path: Option<PathBuf>,
    pub thumbnails_dir: Option<PathBuf>,
    pub file_hash_blake3: String,
    pub file_size: u64,
    pub file_mtime: u64,
    pub imported_at: DateTime<Utc>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum MediaKind {
    Video,
    Audio,
    Image,
    Subtitle,
    /// A `.ttf` / `.otf` font file a Text layer may name by family. Carries no
    /// picture or sound; its `metadata.font` is read from the file at import.
    Font,
    /// A 3D colour lookup table (`.cube`) an effect reads through its `asset`
    /// (schema 6, ADR 0175). No picture or sound of its own.
    Lut,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct MediaMetadata {
    /// Normalized content duration in microseconds. Timeline source windows
    /// (`src_in_us/src_out_us`) are expressed in this content-time domain where
    /// 0 means the visible/playable start of the source, not necessarily
    /// container PTS 0.
    pub duration_us: Option<TimeUs>,
    /// Container PTS that maps to normalized content-time 0. Diagnostic and
    /// decode-mapping metadata; older projects default to 0/None.
    #[serde(default)]
    pub start_pts_us: Option<TimeUs>,
    /// Raw ffprobe duration before subtracting any non-zero start offset. Kept
    /// for diagnostics/backwards reasoning; UI should use `duration_us`.
    #[serde(default)]
    pub container_duration_us: Option<TimeUs>,
    pub video: Option<VideoStreamMeta>,
    pub audio: Option<AudioStreamMeta>,
    /// ffprobe `format.format_name` — the demuxer/container (e.g. "gif",
    /// "webp_pipe", "mov,mp4,m4a,...", "avif"). `detect_kind` reads it to tell
    /// an animated still-image container (→ Image) from a movie that merely
    /// carries an image codec (motion-JPEG .avi → Video). `#[serde(default)]`
    /// keeps older `.vproj` files loadable.
    #[serde(default)]
    pub container_format: Option<String>,
    /// A `Font` item's faces as the file names them, read by the TS host at
    /// import (`main/fonts/fontFile.ts`); `None` for every other kind.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font: Option<FontMeta>,
    /// A `Lut` item's table shape (`dims`, `size`, `title`), parsed by the TS
    /// host at import (`shared/look/cube.ts`, ADR 0175). Opaque here: the
    /// native side never reads a LUT. `None` for every other kind.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lut: Option<serde_json::Value>,
}

/// What a font file draws: its family name, the weights it covers without
/// synthesis (`[w, w]` for a static face, the `wght` axis for a variable
/// one), and whether it is an italic face.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FontMeta {
    pub family: String,
    pub weight: [u16; 2],
    pub italic: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct VideoStreamMeta {
    pub width: u32,
    pub height: u32,
    pub fps_num: u32,
    pub fps_den: u32,
    pub codec: String,
    pub pix_fmt: String,
    /// Container PTS for this stream's first content sample, if ffprobe reports
    /// it. Video decoders use this to map normalized source time to packets.
    #[serde(default)]
    pub start_pts_us: Option<TimeUs>,
    /// Demuxer-reported frame count (ffprobe `nb_frames`), when the container
    /// carries one. `Some(1)` marks a single-frame stream — how `detect_kind`
    /// tells a still image from an animated GIF. `None` when the demuxer
    /// doesn't report it (common for png/webp pipes and many mp4s).
    #[serde(default)]
    pub nb_frames: Option<u64>,
    /// Color tags from the container/bitstream (ffprobe names). `color_matrix`
    /// corresponds to ffprobe's `color_space` key (YCbCr matrix coefficients,
    /// e.g. "bt709", "smpte170m") — named `matrix` here to avoid conflation with
    /// the broader "color space" concept; `color_range` is "tv"/"pc";
    /// `color_primaries`/`color_transfer` follow ffprobe naming directly. `None`
    /// when the source declares no value (or declares "unknown").
    #[serde(default)]
    pub color_matrix: Option<String>,
    #[serde(default)]
    pub color_range: Option<String>,
    #[serde(default)]
    pub color_primaries: Option<String>,
    #[serde(default)]
    pub color_transfer: Option<String>,
    /// Clockwise degrees (0, 90, 180 or 270) to turn decoded frames by for
    /// display: the container's display matrix, as phones and many cameras
    /// write for portrait video. `width`/`height` stay the coded size, which is
    /// what every decoder produces; `display_size` gives the size as seen.
    /// `None` on media probed before LMCut read it, so a reopened project can
    /// tell "upright" (`Some(0)`) from "not known yet".
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "quarter_turn"
    )]
    pub rotation: Option<u16>,
}

/// Reads `rotation` from a project file without trusting it: anything but a
/// quarter turn reads as unknown, so one malformed item cannot fail the
/// batch of media it travels with (and is probed again on the next open).
fn quarter_turn<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<u16>, D::Error> {
    let raw = <Option<serde_json::Value> as Deserialize>::deserialize(d)?;
    Ok(raw
        .and_then(|v| v.as_u64())
        .filter(|r| matches!(r, 0 | 90 | 180 | 270))
        .map(|r| r as u16))
}

impl VideoStreamMeta {
    /// Width and height as the picture is shown, after `rotation`.
    pub fn display_size(&self) -> (u32, u32) {
        match self.rotation {
            Some(90 | 270) => (self.height, self.width),
            _ => (self.width, self.height),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AudioStreamMeta {
    pub sample_rate: u32,
    pub channels: u8,
    pub codec: String,
    /// Container PTS for this stream's first content sample, if ffprobe reports
    /// it. Conformed audio is already written in normalized time today; this is
    /// persisted for diagnostics and future direct-audio decode paths.
    #[serde(default)]
    pub start_pts_us: Option<TimeUs>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn media_item_round_trips_decode_route() {
        let json = serde_json::json!({
            "id": "00000000-0000-0000-0000-000000000000",
            "label": null, "path_abs": "clip.mp4", "path_rel": null, "kind": "Video",
            "metadata": { "duration_us": null, "video": null, "audio": null },
            "decode_route": { "route": "direct-export", "quick_proxy": null },
            "waveform_path": null, "conform_path": null, "thumbnails_dir": null,
            "file_hash_blake3": "abc", "file_size": 1, "file_mtime": 0,
            "imported_at": "2026-05-29T00:00:00Z"
        });
        let item: MediaItem = serde_json::from_value(json).unwrap();
        assert_eq!(
            item.decode_route,
            DecodeRoute::DirectExport { quick_proxy: None }
        );
    }

    #[test]
    fn a_malformed_rotation_reads_as_unknown_instead_of_failing_the_item() {
        let video = |rotation: serde_json::Value| {
            let json = serde_json::json!({
                "width": 1920, "height": 1080, "fps_num": 30, "fps_den": 1,
                "codec": "h264", "pix_fmt": "yuv420p", "rotation": rotation
            });
            serde_json::from_value::<VideoStreamMeta>(json)
                .unwrap()
                .rotation
        };
        assert_eq!(video(serde_json::json!(90)), Some(90));
        assert_eq!(video(serde_json::json!(0)), Some(0));
        for bad in [
            serde_json::json!(-90),
            serde_json::json!(45),
            serde_json::json!("90"),
            serde_json::json!(90.5),
            serde_json::json!(70000),
            serde_json::Value::Null,
        ] {
            assert_eq!(video(bad.clone()), None, "{bad}");
        }
    }
}

#[cfg(test)]
mod font_meta_tests {
    use super::*;

    #[test]
    fn font_faces_round_trip_and_older_metadata_reads_none() {
        let meta = MediaMetadata {
            font: Some(FontMeta {
                family: "Example Sans".into(),
                weight: [100, 900],
                italic: false,
            }),
            ..Default::default()
        };
        let json = serde_json::to_value(&meta).unwrap();
        assert_eq!(
            json["font"],
            serde_json::json!({ "family": "Example Sans", "weight": [100, 900], "italic": false })
        );
        let back: MediaMetadata = serde_json::from_value(json).unwrap();
        assert_eq!(back.font, meta.font);
        // Every other kind leaves the field out, and metadata written before
        // fonts existed reads as no font.
        let plain = serde_json::to_value(MediaMetadata::default()).unwrap();
        assert!(plain.get("font").is_none());
        let old: MediaMetadata =
            serde_json::from_str(r#"{"duration_us":null,"video":null,"audio":null}"#).unwrap();
        assert_eq!(old.font, None);
        let kind: MediaKind = serde_json::from_str(r#""Font""#).unwrap();
        assert_eq!(kind, MediaKind::Font);
    }
}
