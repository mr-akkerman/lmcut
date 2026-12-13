import { ModelSection } from "./ModelSection";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { settingsGetVlmBackends, settingsSetVlmDescribe, type VlmDescribeFocus } from "../ipc";
import { VLM_DESCRIBE_FPS_MAX, VLM_DESCRIBE_FPS_MIN, VLM_DESCRIBE_FPS_STEP } from "../../shared/vlm-config";
import { AppNumberField } from "../components/AppNumberField";
import { CardGroup, CardGroupRow } from "../components/CardGroup";
import { SegmentedControl } from "../components/SegmentedControl";
import { onDescribeViewChanged } from "../search/searchIndexStore";

export function VlmSection({ onError }: { onError: (msg: string) => void }) {
  return <><ModelSection family="vlm" onError={onError} /><DescribeSettings onError={onError} /></>;
}

function DescribeSettings({ onError }: { onError(msg: string): void }) {
  const { t } = useTranslation();
  const [fps, setFps] = useState<number | null>(null);
  const [focus, setFocus] = useState<VlmDescribeFocus>("general");
  const [busy, setBusy] = useState(false);
  const confirmedRef = useRef<{ fps: number | null; focus: VlmDescribeFocus }>({
    fps: null,
    focus: "general",
  });
  const refresh = async () => {
    const view = await settingsGetVlmBackends();
    confirmedRef.current = { fps: view.describe_fps, focus: view.describe_focus };
    setFps(view.describe_fps);
    setFocus(view.describe_focus);
  };
  useEffect(() => { void refresh().catch(e => onError(String(e))); }, []);
  const save = async (patch: { fps?: number; focus?: VlmDescribeFocus }) => {
    setBusy(true);
    onError("");
    try {
      await settingsSetVlmDescribe(patch);
      await refresh();
      onDescribeViewChanged();
    } catch (e) {
      setFps(confirmedRef.current.fps);
      setFocus(confirmedRef.current.focus);
      onError(String(e));
    } finally {
      setBusy(false);
    }
  };
  return <CardGroup title={t("models.analysis_options")} className="settings-section settings-analysis-options">
    {/* Narrowed from the field's default full-row width so the unit lands next
        to the digits rather than at the far edge of the panel — a rate of at
        most 30 needs no more room than the export dialog's Mbps fields. */}
    <CardGroupRow
      label={t("settings.vlm_sampling")}
      hint={t("settings.vlm_sampling_hint")}
      disabled={busy}
      controlClassName="settings-vlm-sampling"
    >
      <AppNumberField value={fps} min={VLM_DESCRIBE_FPS_MIN} max={VLM_DESCRIBE_FPS_MAX} step={VLM_DESCRIBE_FPS_STEP}
        className="settings-input-narrow"
        disabled={busy} ariaLabel={t("settings.vlm_sampling")} onValueChange={setFps} onCommit={value => { void save({ fps: value }); }} />
      <span className="settings-slider-unit">{t("settings.vlm_sampling_unit")}</span>
    </CardGroupRow>
    <CardGroupRow
      label={t("settings.vlm_focus")}
      hint={t("settings.vlm_focus_hint")}
      disabled={busy}
    >
      <SegmentedControl<VlmDescribeFocus>
        value={focus}
        disabled={busy}
        ariaLabel={t("settings.vlm_focus")}
        options={[
          { value: "general", label: t("settings.vlm_focus_general") },
          { value: "shot-type", label: t("settings.vlm_focus_shot_type") },
        ]}
        onValueChange={value => void save({ focus: value })}
      />
    </CardGroupRow>
    {/* Without this, changing any input to the description cache reads as the
        old descriptions vanishing — they are kept, under another view. */}
    <p className="settings-card-note">{t("settings.vlm_view_note")}</p>
  </CardGroup>;
}
