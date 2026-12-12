// Shared decode-engine tier options (`Automatic` / `Standard` / `Lite`) for
// both Settings → General → Preview (`PreviewSection`) and Export → Video
// (`ExportSettingsDialog`), so wording, tooltips, and the disabled-with-reason
// pattern stay identical across both surfaces.
import type { TFunction } from "i18next";
import type { AppSettings } from "../../shared/app-settings";
import type { SegmentedControlOption } from "../components/SegmentedControl";

export type DecodeEngineTier = AppSettings["decode_engine"];

/// Per-engine one-line description shown as the active row hint and each
/// segment's tooltip.
export const DECODE_ENGINE_DESC_KEYS: Record<DecodeEngineTier, string> = {
  auto: "settings.decode_engine_auto_desc",
  ffmpeg: "settings.decode_engine_ffmpeg_desc",
  webcodecs: "settings.decode_engine_webcodecs_desc",
};

export function decodeEngineSegmentOptions(
  t: TFunction,
  componentAvailable: boolean,
  componentReason: string | null,
): SegmentedControlOption<DecodeEngineTier>[] {
  return [
    {
      value: "auto",
      label: t("settings.decode_engine_auto"),
      title: t("settings.decode_engine_auto_desc"),
    },
    {
      value: "ffmpeg",
      label: t("settings.decode_engine_ffmpeg"),
      disabled: !componentAvailable,
      title: componentAvailable
        ? t("settings.decode_engine_ffmpeg_desc")
        : t("settings.decode_engine_unavailable", {
            reason: componentReason ?? "",
          }),
    },
    {
      value: "webcodecs",
      label: t("settings.decode_engine_webcodecs"),
      title: t("settings.decode_engine_webcodecs_desc"),
    },
  ];
}
