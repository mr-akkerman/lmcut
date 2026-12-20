// The first-run tour (ADR 0179): six short cards that say what LMCut is and
// where to begin. Finishing or skipping records the tour's number in the app
// settings, so it shows once.

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { AppDialog } from "../components/AppDialog";
import { setAppSettings } from "../settings/appSettingsStore";
import { openSettingsWindow } from "../settings/settingsWindowHost";
import { useEffectiveBindings } from "../shortcuts/bindings-context";
import { resolveAccelerator } from "../shortcuts/match";
import type { ActionId } from "../shortcuts/defs";
import { ONBOARDING_VERSION, TOUR_STEPS } from "./guideContent";
import { closeTour, openGuide } from "./helpStore";

function useChord(id: ActionId): string {
  const binding = useEffectiveBindings(id);
  return binding ? resolveAccelerator(binding) : "";
}

/** Records the tour as seen; a failed write only means it shows again. */
function markSeen(): void {
  void setAppSettings({ onboarding_version: ONBOARDING_VERSION }).catch((error) =>
    console.warn("[onboarding] could not record the tour", error));
}

export function OnboardingTour() {
  const { t } = useTranslation();
  const [step, setStep] = useState(1);
  const chords = {
    directing: useChord("goToScreening"),
    editing: useChord("goToEditing"),
    brief: useChord("newBrief"),
    search: useChord("openSearchPalette"),
    guide: useChord("openGuide"),
  };
  const last = step === TOUR_STEPS;
  const finish = (): void => { markSeen(); closeTour(); };

  return (
    <AppDialog
      title={t(`onboarding.step_${step}_title`)}
      onClose={finish}
      dismissOnPointerOutside={false}
      panelClassName="settings-panel settings-panel--dialog onboarding-panel"
    >
      <div className="dialog-body onboarding" data-testid="onboarding-tour" data-step={step}>
        <p className="onboarding-body">{t(`onboarding.step_${step}_body`, chords)}</p>
        {step === 5 && (
          <Button variant="secondary" size="sm" onClick={() => void openSettingsWindow("agent")}>
            {t("onboarding.open_agent_settings")}
          </Button>
        )}
        {last && (
          <Button variant="ghost" size="sm" className="onboarding-guide-link" onClick={() => { markSeen(); openGuide(); }}>
            {t("onboarding.open_guide")}
          </Button>
        )}
        <div className="onboarding-foot">
          <span className="onboarding-count" aria-live="polite">
            {t("onboarding.count", { step, total: TOUR_STEPS })}
          </span>
          <div className="onboarding-actions">
            {!last && <Button variant="ghost" size="sm" onClick={finish}>{t("onboarding.skip")}</Button>}
            {step > 1 && <Button variant="secondary" size="sm" onClick={() => setStep(step - 1)}>{t("onboarding.back")}</Button>}
            {last
              ? <Button size="sm" autoFocus onClick={finish}>{t("onboarding.done")}</Button>
              : <Button size="sm" autoFocus onClick={() => setStep(step + 1)}>{t("onboarding.next")}</Button>}
          </div>
        </div>
      </div>
    </AppDialog>
  );
}
