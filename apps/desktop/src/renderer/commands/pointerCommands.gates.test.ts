// Copy for the agent: the frame named on a Group whose grid is not the root's,
// the gates for a place the pointer format cannot hold, and a clipboard that
// refuses the write.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LayerSummary, ProjectSummary, TrackSummary } from "../ipc";
import i18n from "../i18n";
import type { HandlerMap } from "../shortcuts";
import { setPreviewRenderTarget } from "../state/compositionAnchorStore";
import { setPlayheadTimeUs } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { groupLayerFixture, summaryFixture } from "../testing/summaryFixture";
import { buildAppCommands } from "./appCommands";

const PROJECT = "00000000-0000-4000-8000-000000000001";
const ROOT = "00000000-0000-4000-8000-000000000002";
const GROUP = "00000000-0000-4000-8000-000000000003";
const CLIP = "00000000-0000-4000-8000-000000000004";
const GROUP_LAYER = "00000000-0000-4000-8000-000000000005";
const INNER_CLIP = "00000000-0000-4000-8000-000000000006";

const noop = () => {};
const handlers: HandlerMap = {};
const menu = {
  addColorLayer: noop,
  addTextLayer: noop, addAdjustmentLayer: noop,
  openMotifPicker: noop,
  openAgentPanel: noop,
  createCheckpoint: noop,
  moveToNewTrack: noop,
  toggleMarkersVisible: noop,
  applyDefaultTransition: noop,
  openVoiceoverDialog: noop,
};
const flags = { busy: false, canUndo: false, canRedo: false, exportLocked: false };

const command = (id: string) =>
  buildAppCommands(handlers, menu, flags).find((d) => d.id === id)!;

function clip(id: string, tStartUs: number, tEndUs: number): LayerSummary {
  return {
    id,
    label: "Interview take 3",
    t_start_us: tStartUs,
    t_end_us: tEndUs,
    kind: "Color",
    color_hint: "",
    enabled: true,
    locked: false,
    effects: [],
    params: { kind: "Color" },
  } as unknown as LayerSummary;
}

function track(id: string, layers: LayerSummary[]): TrackSummary {
  return {
    id,
    kind: "Video",
    label: null,
    enabled: true,
    locked: false,
    muted: false,
    solo: false,
    role: null,
    transient: false,
    layers,
  };
}

/// Root at 30 fps: a clip on [1 s, 3 s) and a Group placed on [10 s, 14 s)
/// whose own timeline (25 fps) holds a clip on [0.4 s, 2 s).
function fixture(): ProjectSummary {
  return summaryFixture({
    project_id: PROJECT,
    root: {
      id: ROOT,
      fps_num: 30,
      fps_den: 1,
      duration_us: 20_000_000,
      tracks: [
        track("00000000-0000-4000-8000-0000000000a1", [
          clip(CLIP, 1_000_000, 3_000_000),
          groupLayerFixture({
            id: GROUP_LAYER,
            compositionId: GROUP,
            tStartUs: 10_000_000,
            tEndUs: 14_000_000,
            srcInUs: 0,
            srcOutUs: 4_000_000,
          }),
        ]),
      ],
    },
    groups: [
      {
        id: GROUP,
        label: null,
        ordinal: 1,
        width: 1920,
        height: 1080,
        fps_num: 25,
        fps_den: 1,
        duration_us: 4_000_000,
        duration_pinned: false,
        fps_locked: false,
        tracks: [track("00000000-0000-4000-8000-0000000000a2", [clip(INNER_CLIP, 400_000, 2_000_000)])],
        markers: [],
        transitions: [],
        links: [],
      },
    ],
  });
}



const writeText = vi.fn(async (_text: string) => {});

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  useProjectStore.getState().apply(fixture());
  setPlayheadTimeUs(0);
  writeText.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  setPreviewRenderTarget(null);
  useProjectStore.getState().apply(null);
});

describe("copyFramePointer on a Group whose grid differs from the root's", () => {
  it("names the frame on screen, the start of the Group frame holding the moment", async () => {
    // Root frame 301 at 30 fps sits 1/30 s into the Group, inside its first
    // 25 fps frame and past that frame's middle: the frame shown is frame 0.
    setPreviewRenderTarget(GROUP);
    setPlayheadTimeUs(10_033_333);
    await command("copyFramePointer").run();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]![0]).toBe(
      `Frame 00:00:00:00 · lmcut://${PROJECT}/frame/${GROUP}/0@${GROUP_LAYER}`,
    );
  });
});

describe("copy gates", () => {
  it("disables the frame row for a moment before the Group's own zero", () => {
    setPreviewRenderTarget(GROUP);
    setPlayheadTimeUs(5_000_000);
    expect(command("copyFramePointer").enabled!()).toBe(false);
    setPlayheadTimeUs(11_000_000);
    expect(command("copyFramePointer").enabled!()).toBe(true);
  });

  it("lets a clipboard refusal reach the caller, which logs the failed command", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    await expect(command("copyFramePointer").run()).rejects.toThrow("denied");
  });
});
