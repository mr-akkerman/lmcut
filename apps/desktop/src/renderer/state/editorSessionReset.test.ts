// @vitest-environment jsdom
//
// Verifies that `resetEditorSession()` clears every module-global per-project
// renderer store on project switch or close, including when the incoming
// workspace carries the same `project_id` (a Save As copy), while keeping
// mounted Screening root-holds intact.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
  viewStateGet: vi.fn<() => Promise<ViewState>>(),
  viewStateSet: vi.fn<(state: ViewState) => Promise<void>>(),
}));

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return { ...actual, ...ipc };
});

import { viewStateDefaults, type ViewState } from "../../shared/view-state";
import type { ProjectSummary } from "../ipc";
import { copyLayer, clipboardSlot } from "../keyframe/clipboard";
import { getSelectedKeyframes, selectKeyframe } from "../keyframe/selectionStore";
import { useMaximizedZone } from "../shell/editingZones";
import { hydrate as hydrateAudioFx, useAudioFxStore } from "./audioFxStore";
import { armPointAnchor, pendingPoint, setPendingPoint, useBriefAnchor } from "./briefAnchorStore";
import { openBriefComposer, useBriefComposer } from "./briefComposerStore";
import { hoverBrief, selectBrief, useBriefSelection } from "./briefSelectionStore";
import {
  holdPreviewOnRoot,
  openComposition,
  reconcileCompositionAnchors,
  restoreCompositionTabs,
  setPreviewRenderTarget,
  useCompositionAnchorStore,
} from "./compositionAnchorStore";
import { resetEditorSession } from "./editorSessionReset";
import { linkOverrideOn, setLinkOverride } from "./linkOverrideStore";
import { playheadTimeUs, setPlayheadTimeUs } from "./playheadStore";
import { setPreviewView, usePreviewViewStore } from "./previewViewStore";
import { useProjectStore } from "./projectStore";
import { rangeInUs, rangeOutUs, setRangeIn, setRangeOut } from "./rangeStore";
import { screeningRange, setScreeningRange } from "./screeningRangeStore";
import { currentSelection, setLayerSelection } from "./selectionStore";
import { activeTool, setTool } from "./toolStore";
import { compositionTabIntent, loadViewState, noteTabZoom } from "./viewState";

function makeSummary(projectId: string, name: string): ProjectSummary {
  const rootId = "comp-root";
  const groupId = "comp-group";
  return {
    project_id: projectId,
    name,
    root_id: rootId,
    compositions: {
      [rootId]: {
        id: rootId,
        label: null,
        width: 1920,
        height: 1080,
        fps_num: 30,
        fps_den: 1,
        duration_us: 10_000_000,
        duration_pinned: false,
        fps_locked: false,
        tracks: [
          {
            id: "track-1",
            kind: "Video",
            role: "Main",
            label: null,
            visible: true,
            muted: false,
            locked: false,
            solo: false,
            layers: [
              {
                id: "layer-1",
                label: null,
                t_start_us: 0,
                t_end_us: 5_000_000,
                locked: false,
                visible: true,
                params: {
                  kind: "CompositionRef",
                  composition_id: groupId,
                  src_in_us: 0,
                  src_out_us: 5_000_000,
                  x: 0,
                  y: 0,
                  scale_x: 1,
                  scale_y: 1,
                  rotation_deg: 0,
                  opacity: 1,
                  fade_in_us: 0,
                  fade_out_us: 0,
                  effects: [],
                },
                anim: {},
              },
            ],
          },
        ],
        links: [],
        transitions: [],
        markers: [],
      },
      [groupId]: {
        id: groupId,
        label: "Group 1",
        width: 1920,
        height: 1080,
        fps_num: 30,
        fps_den: 1,
        duration_us: 5_000_000,
        duration_pinned: false,
        fps_locked: false,
        tracks: [],
        links: [],
        transitions: [],
        markers: [],
      },
    },
    media: [],
    audio_roles: [],
    layer_count: 1,
    history: {
      can_undo: false,
      can_redo: false,
      cursor: 0,
      len: 1,
    },
  } as unknown as ProjectSummary;
}

beforeEach(() => {
  ipc.viewStateGet.mockReset().mockResolvedValue(viewStateDefaults());
  ipc.viewStateSet.mockReset().mockResolvedValue(undefined);
  resetEditorSession();
});

afterEach(() => {
  resetEditorSession();
});

describe("resetEditorSession", () => {
  it("clears all session-scoped module stores without dropping Screening rootHolds", () => {
    const summary = makeSummary("proj-1", "Alpha");
    useProjectStore.getState().apply(summary);

    const releaseHold = holdPreviewOnRoot();
    try {
      setPlayheadTimeUs(4_500_000);
      setLayerSelection("layer-1", ["layer-1"]);
      setRangeIn(1_000_000);
      setRangeOut(3_000_000);
      selectKeyframe({ layerId: "layer-1", paramKey: "opacity", kfId: "kf-1" });
      copyLayer("layer-1");
      setScreeningRange({ composition_id: "comp-root", t_us: 0, end_t_us: 1_000_000 });
      selectBrief("brief-1");
      hoverBrief("brief-2");
      openBriefComposer();
      setPendingPoint({ composition_id: "comp-root", t_us: 0, x: 0.5, y: 0.5 });
      armPointAnchor(true);
      setTool("blade");
      setPreviewView(2, { x: 40, y: -20 });
      setLinkOverride(true);
      useMaximizedZone.setState({ region: "preview" });
      hydrateAudioFx({
        "layer-1": {
          desired_sig: "sig",
          ready: null,
          pending: null,
          error: null,
        },
      });
      openComposition("comp-group", "layer-1");
      setPreviewRenderTarget("comp-group");

      resetEditorSession();

      expect(playheadTimeUs()).toBe(0);
      expect(currentSelection()).toEqual({ kind: "none" });
      expect(rangeInUs()).toBeNull();
      expect(rangeOutUs()).toBeNull();
      expect(getSelectedKeyframes()).toEqual([]);
      expect(clipboardSlot()).toBeNull();
      expect(screeningRange()).toBeNull();
      expect(useBriefSelection.getState().selectedId).toBeNull();
      expect(useBriefSelection.getState().hoveredId).toBeNull();
      expect(useBriefComposer.getState().open).toBe(false);
      expect(pendingPoint()).toBeNull();
      expect(useBriefAnchor.getState().armed).toBe(false);
      expect(activeTool()).toBe("select");
      expect(usePreviewViewStore.getState().zoom).toBe("fit");
      expect(usePreviewViewStore.getState().pan).toEqual({ x: 0, y: 0 });
      expect(linkOverrideOn()).toBe(false);
      expect(useMaximizedZone.getState().region).toBeNull();
      expect(useAudioFxStore.getState().layers).toEqual({});
      expect(useCompositionAnchorStore.getState().projectId).toBeNull();
      expect(useCompositionAnchorStore.getState().focusedId).toBeNull();
      expect(useCompositionAnchorStore.getState().previewTargetId).toBeNull();
      expect(useCompositionAnchorStore.getState().anchors.size).toBe(0);
      expect(useCompositionAnchorStore.getState().rootHolds).toBe(1);
      expect(useProjectStore.getState().summary).toBeNull();
      expect(useProjectStore.getState().ready).toBe(false);
    } finally {
      releaseHold();
    }
  });

  it("forces view.json reload when switching to a Save As copy sharing the same project_id", async () => {
    const projectA = makeSummary("shared-project-id", "Original");
    useProjectStore.getState().apply(projectA);

    ipc.viewStateGet.mockResolvedValueOnce({
      ...viewStateDefaults(),
      composition_tabs: [
        { composition_id: "comp-root", anchor_layer_id: null, px_per_sec: 120, scroll_left_px: 50 },
      ],
      active_composition_id: "comp-root",
    });
    await loadViewState();
    noteTabZoom("comp-root", 300);
    expect(compositionTabIntent()[0]?.px_per_sec).toBe(300);

    // Switch to a Save As copy with the exact same `project_id`.
    resetEditorSession();
    const projectBCopy = makeSummary("shared-project-id", "Copy");
    useProjectStore.getState().apply(projectBCopy);
    reconcileCompositionAnchors(projectBCopy);

    ipc.viewStateGet.mockResolvedValueOnce({
      ...viewStateDefaults(),
      composition_tabs: [
        { composition_id: "comp-root", anchor_layer_id: null, px_per_sec: 45, scroll_left_px: 10 },
      ],
      active_composition_id: "comp-root",
    });
    await restoreCompositionTabs();

    expect(ipc.viewStateGet).toHaveBeenCalledTimes(2);
    expect(compositionTabIntent()[0]?.px_per_sec).toBe(45);
  });
});
