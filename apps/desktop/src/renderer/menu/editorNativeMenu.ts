// Editor-surface store adapter for `useNativeMenu` (macOS system menu bar,
// ADR 0170). Kept separate from `nativeMenu.ts` so StartupScreen and minimal
// surfaces do not pull in editor-only Zustand stores.
import { useAgentActivity } from "../agent/activityStore";
import { useDescriptionsStore } from "../describe/descriptionsStore";
import { useKeyframeSelectionStore } from "../keyframe/selectionStore";
import { useLogStore } from "../logs/store";
import {
  displayMode,
  followPlayheadEnabled,
  markersVisible,
  safeAreaGuidesVisible,
  useAppSettingsStore,
} from "../settings/appSettingsStore";
import { sidebarCollapsedOf, useShell } from "../shell/shellStore";
import { useTranscribeRunStore } from "../speech/transcribeRun";
import { useCompositionAnchorStore } from "../state/compositionAnchorStore";
import { useLinkOverrideStore } from "../state/linkOverrideStore";
import { useProjectStore } from "../state/projectStore";
import { useRangeStore } from "../state/rangeStore";
import { useScreeningRange } from "../state/screeningRangeStore";
import { useSelectionStore } from "../state/selectionStore";
import { useToolStore } from "../state/toolStore";
import type { ViewMenuLiveState } from "./nativeMenu";

/// Read the live View-menu store flags imperatively (no React subscription).
export function readEditorViewMenuState(): ViewMenuLiveState {
  const mode = displayMode();
  return {
    abRoll: mode === "AbRoll",
    allTracks: mode === "AllTracks",
    followPlayhead: followPlayheadEnabled(),
    markersVisible: markersVisible(),
    safeAreaGuides: safeAreaGuidesVisible(),
    reviewOverlay: useAgentActivity.getState().reviewOverlay,
    sidebarCollapsed: sidebarCollapsedOf(useShell.getState().doc),
  };
}

/// Subscribe to every editor store whose transitions can flip an Edit, View,
/// Insert or File menu item's `enabled`, `checked` or label state.
/// Notifications coalesce to at most one callback per animation frame so
/// multi-store updates and marquee-selection drags never rebuild the native
/// menu on intermediate states.
export function subscribeEditorMenuStores(onChange: () => void): () => void {
  let scheduled = false;
  let disposed = false;
  let rafId: number | null = null;

  const flush = () => {
    scheduled = false;
    rafId = null;
    if (!disposed) onChange();
  };

  const schedule = () => {
    if (disposed || scheduled) return;
    scheduled = true;
    if (typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(flush);
    } else {
      queueMicrotask(flush);
    }
  };

  const unsubs = [
    useSelectionStore.subscribe(schedule),
    useKeyframeSelectionStore.subscribe(schedule),
    useRangeStore.subscribe(schedule),
    useScreeningRange.subscribe(schedule),
    useToolStore.subscribe(schedule),
    useAppSettingsStore.subscribe(schedule),
    useLinkOverrideStore.subscribe(schedule),
    useAgentActivity.subscribe(schedule),
    useShell.subscribe(schedule),
    useProjectStore.subscribe(schedule),
    useCompositionAnchorStore.subscribe(schedule),
    useTranscribeRunStore.subscribe(schedule),
    useDescriptionsStore.subscribe(schedule),
    // Only resync when the console overlay opens or closes; never on log appends.
    useLogStore.subscribe((state, prev) => {
      if (state.consoleOpen !== prev.consoleOpen) schedule();
    }),
  ];
  return () => {
    disposed = true;
    if (rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    for (const un of unsubs) un();
  };
}
