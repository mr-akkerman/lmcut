// What help is on screen (ADR 0179): the first-run tour and the guide. One
// store so the Help menu, F1, the sidebar's Guide row and the tour itself
// open the same overlays, on the startup screen and in the editor alike.

import { create } from "zustand";

import { setAppSettings, useAppSettingsStore } from "../settings/appSettingsStore";
import { ONBOARDING_VERSION } from "./guideContent";

interface HelpState {
  tourOpen: boolean;
  /** The guide's chosen scenario, or null while it is closed. */
  guide: string | null;
}

export const useHelpStore = create<HelpState>(() => ({ tourOpen: false, guide: null }));

/** Records this tour as seen. A newer tour already recorded is kept, and a
 *  failed write only means the tour shows again. */
export function markTourSeen(): void {
  // Before the settings load the stored version is unknown, and a write could
  // lower a newer one; the tour then simply shows again next time.
  const { loaded, settings } = useAppSettingsStore.getState();
  if (!loaded || (settings.onboarding_version ?? 0) >= ONBOARDING_VERSION) return;
  void setAppSettings({ onboarding_version: ONBOARDING_VERSION }).catch((error) =>
    console.warn("[onboarding] could not record the tour", error));
}

export function openTour(): void {
  useHelpStore.setState({ tourOpen: true, guide: null });
}

/** Finishing, skipping or leaving the tour for the guide all count as seen. */
export function closeTour(): void {
  if (useHelpStore.getState().tourOpen) markTourSeen();
  useHelpStore.setState({ tourOpen: false });
}

export function openGuide(scenario = "start"): void {
  closeTour();
  useHelpStore.setState({ guide: scenario });
}

export function closeGuide(): void {
  useHelpStore.setState({ guide: null });
}
