import { useTranslation } from "react-i18next";
import type { AppSettings } from "../../shared/app-settings";
import { CardGroupRow } from "../components/CardGroup";
import { SegmentedControl } from "../components/SegmentedControl";
import {
  setAppSettings,
  useDecodeEngine,
  usePlaybackResolution,
} from "./appSettingsStore";
import {
  useDecodeComponentAvailable,
  useDecodeComponentReason,
} from "./decodeComponentStore";
import {
  DECODE_ENGINE_DESC_KEYS,
  decodeEngineSegmentOptions,
  type DecodeEngineTier,
} from "./decodeEngineOptions";

type PlaybackResolution = AppSettings["playback_resolution"];

/// "Preview" section of the General settings pane — the two dials that
/// describe how THIS machine plays back: which engine decodes preview media,
/// and at what resolution. Applying either is a plain app-settings patch —
/// `PixiPreview` subscribes to the store and re-opens the live decode
/// transports in place, so the change is visible without a reload.
export function PreviewSection({
  onError,
}: {
  onError: (msg: string) => void;
}) {
  return (
    <>
      <DecodeEngineControl onError={onError} />
      <PlaybackResolutionControl onError={onError} />
    </>
  );
}

/// Decode engine single-select: Automatic / Standard / Lite. Disables Standard
/// with the reason shown underneath when its native component isn't installed.
function DecodeEngineControl({ onError }: { onError: (msg: string) => void }) {
  const { t } = useTranslation();
  const engine = useDecodeEngine();
  const componentAvailable = useDecodeComponentAvailable();
  const componentReason = useDecodeComponentReason();

  const hint = (
    <>
      <span>{t(DECODE_ENGINE_DESC_KEYS[engine])}</span>
      {!componentAvailable && (
        <span className="settings-row-subnote">
          {t("settings.decode_engine_unavailable", {
            reason: componentReason ?? "",
          })}
        </span>
      )}
    </>
  );

  return (
    <CardGroupRow label={t("settings.decode_engine")} hint={hint}>
      <SegmentedControl<DecodeEngineTier>
        value={engine}
        ariaLabel={t("settings.decode_engine")}
        onValueChange={async (next) => {
          onError("");
          try {
            await setAppSettings({ decode_engine: next });
          } catch (err) {
            onError(String(err));
          }
        }}
        options={decodeEngineSegmentOptions(t, componentAvailable, componentReason)}
      />
    </CardGroupRow>
  );
}

/// Resolution steps in smooth → sharp order (`1/4` / `1/2` / `Full`).
const RESOLUTION_OPTIONS: ReadonlyArray<{
  value: PlaybackResolution;
  labelKey: string;
}> = [
  { value: "quarter", labelKey: "settings.playback_resolution_quarter" },
  { value: "half", labelKey: "settings.playback_resolution_half" },
  { value: "full", labelKey: "settings.playback_resolution_full" },
];

/// Preview playback resolution single-select (`1/4` / `1/2` / `Full`).
function PlaybackResolutionControl({
  onError,
}: {
  onError: (msg: string) => void;
}) {
  const { t } = useTranslation();
  const resolution = usePlaybackResolution();

  return (
    <CardGroupRow
      label={t("settings.playback_resolution")}
      hint={t("settings.playback_resolution_export_note")}
    >
      <SegmentedControl<PlaybackResolution>
        value={resolution}
        ariaLabel={t("settings.playback_resolution")}
        onValueChange={async (next) => {
          if (next === resolution) return;
          onError("");
          try {
            await setAppSettings({ playback_resolution: next });
          } catch (err) {
            onError(String(err));
          }
        }}
        options={RESOLUTION_OPTIONS.map((opt) => ({
          value: opt.value,
          label: t(opt.labelKey),
        }))}
      />
    </CardGroupRow>
  );
}
