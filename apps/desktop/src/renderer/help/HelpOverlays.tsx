// Mounts the tour and the guide over whatever the main window shows (ADR
// 0179), and opens the tour once on first run: past the splash and the
// previous session's report, on the startup screen, when the app settings
// record no tour at least as new as this one. A launch that reopens a project
// straight into the editor is an existing user's: the tour is recorded as
// seen without showing it.

import { useCallback, useEffect, useRef, useState } from "react";

import { usePreviousSessionReportState } from "../app/DiagnosticReport";
import { keybindingsGet, type KeybindingsMap } from "../ipc";
import { useAppSettingsStore } from "../settings/appSettingsStore";
import { useKeybindingsFromSettingsWindow } from "../settings/settingsWindowHost";
import { ShortcutBindingsProvider } from "../shortcuts/bindings-context";
import type { OverrideMap } from "../shortcuts/useShortcuts";
import { GuideDialog } from "./GuideDialog";
import { ONBOARDING_VERSION } from "./guideContent";
import { OnboardingTour } from "./OnboardingTour";
import { markTourSeen, openTour, useHelpStore } from "./helpStore";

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
    // An e2e run that did not ask for the tour (LMCUT_SUPPRESS_TOUR) skips
    // it without recording anything.
    if (seen >= ONBOARDING_VERSION || window.api?.app?.suppressTour === true) return;
    if (stage === "startup") openTour();
    else markTourSeen();
  }, [ready, loaded, stage, report, seen]);

  const open = tourOpen || guide !== null;
  return open ? (
    <HelpBindings>
      {tourOpen && <OnboardingTour />}
      {guide !== null && <GuideDialog scenario={guide} />}
    </HelpBindings>
  ) : null;
}

/** The overlays sit above the startup screen and the editor, outside their
 *  bindings: the user's key bindings are read when help opens and kept as the
 *  Settings window saves them, so every chord shown is the one that works. */
function HelpBindings({ children }: { children: React.ReactNode }) {
  const [keybindings, setKeybindings] = useState<KeybindingsMap>({});
  // A save from the Settings window outranks the first read still in flight.
  const saved = useRef(false);
  const onSaved = useCallback((next: KeybindingsMap) => { saved.current = true; setKeybindings(next); }, []);
  useEffect(() => {
    let alive = true;
    keybindingsGet().then((next) => { if (alive && !saved.current) setKeybindings(next); })
      .catch((error) => console.warn("[help] key bindings unavailable", error));
    return () => { alive = false; };
  }, []);
  useKeybindingsFromSettingsWindow(onSaved);
  return <ShortcutBindingsProvider overrides={keybindings as OverrideMap}>{children}</ShortcutBindingsProvider>;
}
