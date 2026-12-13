// Resets every module-global per-project renderer store when switching between
// projects or returning to the startup screen (ADR 0170). Centralizing this
// ensures nothing from the outgoing workspace survives an `<App>` remount,
// including when the incoming workspace shares the same `project_id` (such as
// a Save As copy).

import { dismissComputeJobNotice } from "../compute/computeJobNotices";
import { resetComputeJobs } from "../compute/computeJobsStore";
import { resetDescriptionsStore } from "../describe/descriptionsStore";
import { clearClipboard } from "../keyframe/clipboard";
import { clearKeyframeSelection } from "../keyframe/selectionStore";
import { useLogStore } from "../logs/store";
import { restoreMaximizedZone } from "../shell/editingZones";
import { resetTranscribeRun } from "../speech/transcribeRun";
import { clear as clearAudioFx } from "./audioFxStore";
import { clearPendingPoint } from "./briefAnchorStore";
import { closeBriefComposer } from "./briefComposerStore";
import { resetBriefSelection } from "./briefSelectionStore";
import { resetCompositionAnchors } from "./compositionAnchorStore";
import { resetDerivativeJobs } from "./derivativeJobsStore";
import { setLinkOverride } from "./linkOverrideStore";
import { setPlayheadTimeUs } from "./playheadStore";
import { resetPreviewView } from "./previewViewStore";
import { useProjectStore } from "./projectStore";
import { clearRange } from "./rangeStore";
import { setScreeningRange } from "./screeningRangeStore";
import { clearLayerSelection } from "./selectionStore";
import { setTool } from "./toolStore";

export function resetEditorSession(): void {
  setPlayheadTimeUs(0);
  clearLayerSelection();
  clearRange();
  clearKeyframeSelection();
  clearClipboard();
  setScreeningRange(null);
  resetBriefSelection();
  closeBriefComposer();
  clearPendingPoint();
  // `setTool("select")` also ends crop editing via `endCrop()`.
  setTool("select");
  resetPreviewView();
  setLinkOverride(false);
  useLogStore.getState().setConsoleOpen(false);
  restoreMaximizedZone();
  clearAudioFx();
  resetDerivativeJobs();
  resetComputeJobs();
  dismissComputeJobNotice();
  resetTranscribeRun();
  resetDescriptionsStore();
  resetCompositionAnchors();
  useProjectStore.getState().reset();
}
