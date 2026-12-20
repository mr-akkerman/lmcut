// Mounts the tour and the guide over whatever the main window shows (ADR
// 0179), and opens the tour once on first run: past the splash and the
// previous session's report, on the startup screen, when the app settings
// record no tour at least as new as this one. A launch that reopens a project
// straight into the editor is an existing user's: the tour is recorded as
// seen without showing it.

import { useEffect, useRef } from "react";

import { usePreviousSessionReportState } from "../app/DiagnosticReport";
import { setAppSettings, useAppSettingsStore } from "../settings/appSettingsStore";
import { GuideDialog } from "./GuideDialog";
import { ONBOARDING_VERSION } from "./guideContent";
import { OnboardingTour } from "./OnboardingTour";
import { openTour, useHelpStore } from "./helpStore";

/** `ready`: past the splash; `stage`: what the window shows. */
export function HelpOverlays({ ready, stage }: { ready: boolean; stage: "boot" | "startup" | "editor" }) {
  const tourOpen = useHelpStore((s) => s.tourOpen);
  const guide = useHelpStore((s) => s.guide);
  const loaded = useAppSettingsStore((s) => s.loaded);
  const seen = useAppSettingsStore((s) => s.settings.onboarding_version ?? 0);
  const report = usePreviousSessionReportState((s) => s.state);
  const offered = useRef(false);

  useEffect(() => {
    if (!ready || !loaded || stage === "boot" || report !== "done" || offered.current) return;
    offered.current = true;
    if (seen >= ONBOARDING_VERSION) return;
    if (stage === "startup") openTour();
    else void setAppSettings({ onboarding_version: ONBOARDING_VERSION }).catch(() => {});
  }, [ready, loaded, stage, report, seen]);

  return (
    <>
      {tourOpen && <OnboardingTour />}
      {guide !== null && <GuideDialog scenario={guide} />}
    </>
  );
}
