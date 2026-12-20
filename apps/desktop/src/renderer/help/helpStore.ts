// What help is on screen (ADR 0179): the first-run tour and the guide. One
// store so the Help menu, F1, the sidebar's ? and the tour itself open the same
// overlays, on the startup screen and in the editor alike.

import { create } from "zustand";

interface HelpState {
  tourOpen: boolean;
  /** The guide's chosen scenario, or null while it is closed. */
  guide: string | null;
}

export const useHelpStore = create<HelpState>(() => ({ tourOpen: false, guide: null }));

export function openTour(): void {
  useHelpStore.setState({ tourOpen: true, guide: null });
}

export function closeTour(): void {
  useHelpStore.setState({ tourOpen: false });
}

export function openGuide(scenario = "start"): void {
  useHelpStore.setState({ guide: scenario, tourOpen: false });
}

export function closeGuide(): void {
  useHelpStore.setState({ guide: null });
}
