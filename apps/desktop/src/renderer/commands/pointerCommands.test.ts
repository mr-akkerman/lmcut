// Copy for the agent, from the catalogue: the line each kind of place puts on
// the clipboard, the pointer in it reading back as the same place, and the
// gates. The format itself is `shared/pointer.test.ts`'s.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LayerSummary, ProjectSummary, TrackSummary } from "../ipc";
import { parsePointer } from "../../shared/pointer";
import i18n from "../i18n";
import type { HandlerMap } from "../shortcuts";
import { setPreviewRenderTarget } from "../state/compositionAnchorStore";
import { setPlayheadTimeUs } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { clearRange, setRangeIn, setRangeOut } from "../state/rangeStore";
import { clearLayerSelection, setLayerSelection } from "../state/selectionStore";
import { groupLayerFixture, summaryFixture } from "../testing/summaryFixture";
import { buildAppCommands } from "./appCommands";
import { briefPointerTarget, copyBriefPointer } from "./pointerCommands";

const PROJECT = "00000000-0000-4000-8000-000000000001";
const ROOT = "00000000-0000-4000-8000-000000000002";
const GROUP = "00000000-0000-4000-8000-000000000003";
const CLIP = "00000000-0000-4000-8000-000000000004";
const GROUP_LAYER = "00000000-0000-4000-8000-000000000005";
const INNER_CLIP = "00000000-0000-4000-8000-000000000006";
const BRIEF = "00000000-0000-4000-8000-000000000007";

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

/// Runs the command and answers the one line it copied.
async function copied(id: string): Promise<string> {
  writeText.mockClear();
  await command(id).run();
  expect(writeText).toHaveBeenCalledTimes(1);
  return writeText.mock.calls[0]![0];
}

/// The pointer at the end of a copied line, parsed.
function pointerOf(line: string) {
  const parsed = parsePointer(line.slice(line.lastIndexOf(" ") + 1));
  if (!parsed.ok) throw new Error(`not a pointer: ${parsed.reason}`);
  return parsed.pointer;
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  useProjectStore.getState().apply(fixture());
  setPlayheadTimeUs(0);
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearLayerSelection();
  clearRange();
  setPreviewRenderTarget(null);
  useProjectStore.getState().apply(null);
});

describe("copyClipPointer", () => {
  it("copies the clip's kind, timecodes and pointer, and no label", async () => {
    setLayerSelection(CLIP, [CLIP]);
    const line = await copied("copyClipPointer");
    expect(line).toBe(`Clip 00:00:01:00–00:00:03:00 · lmcut://${PROJECT}/clip/${CLIP}`);
    expect(line).not.toContain("Interview");
    expect(pointerOf(line)).toEqual({ project_id: PROJECT, kind: "clip", layer_id: CLIP });
  });

  it("describes a clip inside a Group on the Group's own clock", async () => {
    setLayerSelection(INNER_CLIP, [INNER_CLIP]);
    const line = await copied("copyClipPointer");
    expect(line).toBe(`Clip 00:00:00:10–00:00:02:00 · lmcut://${PROJECT}/clip/${INNER_CLIP}`);
  });

  it("is disabled with nothing selected", () => {
    expect(command("copyClipPointer").enabled!()).toBe(false);
  });
});

describe("copyRangePointer", () => {
  it("copies the marked range on the root, end exclusive", async () => {
    setRangeIn(10_800_000);
    setRangeOut(12_200_000);
    const line = await copied("copyRangePointer");
    expect(line).toBe(
      `Range 00:00:10:24–00:00:12:06 · lmcut://${PROJECT}/range/${ROOT}/10800000-12200000`,
    );
    expect(pointerOf(line)).toEqual({
      project_id: PROJECT,
      kind: "range",
      composition_id: ROOT,
      t_us: 10_800_000,
      end_t_us: 12_200_000,
      placement: null,
    });
  });

  it("is disabled until both ends are marked", () => {
    expect(command("copyRangePointer").enabled!()).toBe(false);
    setRangeIn(1_000_000);
    expect(command("copyRangePointer").enabled!()).toBe(false);
    setRangeOut(2_000_000);
    expect(command("copyRangePointer").enabled!()).toBe(true);
  });
});

describe("copyFramePointer", () => {
  it("copies the frame under the playhead, snapped to the grid", async () => {
    setPlayheadTimeUs(2_010_000);
    const line = await copied("copyFramePointer");
    expect(line).toBe(`Frame 00:00:02:00 · lmcut://${PROJECT}/frame/${ROOT}/2000000`);
    expect(pointerOf(line)).toEqual({
      project_id: PROJECT,
      kind: "frame",
      composition_id: ROOT,
      t_us: 2_000_000,
      placement: null,
    });
  });

  it("names the Group's composition, its own time, and the layer that places it", async () => {
    setPreviewRenderTarget(GROUP);
    setPlayheadTimeUs(11_000_000);
    const line = await copied("copyFramePointer");
    expect(line).toBe(`Frame 00:00:01:00 · lmcut://${PROJECT}/frame/${GROUP}/1000000@${GROUP_LAYER}`);
    expect(pointerOf(line)).toEqual({
      project_id: PROJECT,
      kind: "frame",
      composition_id: GROUP,
      t_us: 1_000_000,
      placement: GROUP_LAYER,
    });
  });

  it("copies nothing for a moment before the Group's own zero", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      setPreviewRenderTarget(GROUP);
      setPlayheadTimeUs(5_000_000);
      writeText.mockClear();
      await command("copyFramePointer").run();
      expect(writeText).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("is disabled with no project open", () => {
    useProjectStore.getState().apply(null);
    expect(command("copyFramePointer").enabled!()).toBe(false);
  });
});

describe("copyBriefPointer", () => {
  const brief = { id: BRIEF, placed: true, composition_id: GROUP, t_us: 400_000, end_t_us: 2_000_000 };

  it("describes a brief by where it stands now", async () => {
    writeText.mockClear();
    await copyBriefPointer(brief);
    const line = writeText.mock.calls[0]![0];
    expect(line).toBe(`Brief 00:00:00:10–00:00:02:00 · lmcut://${PROJECT}/brief/${BRIEF}`);
    expect(pointerOf(line)).toEqual({ project_id: PROJECT, kind: "brief", brief_id: BRIEF });
  });

  it("describes a frame brief by its one timecode", () => {
    const target = briefPointerTarget({ ...brief, end_t_us: null })!;
    expect(i18n.t(target.descriptionKey, target.values)).toBe("Brief 00:00:00:10");
  });

  it("describes a brief whose place is lost by its kind alone", async () => {
    writeText.mockClear();
    await copyBriefPointer({ ...brief, placed: false, composition_id: null, t_us: null, end_t_us: null });
    expect(writeText).toHaveBeenCalledWith(`Brief · lmcut://${PROJECT}/brief/${BRIEF}`);
  });

  it("has no target with no project open", () => {
    useProjectStore.getState().apply(null);
    expect(briefPointerTarget(brief)).toBeNull();
  });
});
