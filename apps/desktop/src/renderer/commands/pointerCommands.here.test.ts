// The header's "Copy link for the agent": which place it names in each mode,
// and that the line it copies ends in a pointer that reads back as that place.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LayerSummary, ProjectSummary } from "../ipc";
import { parsePointer } from "../../shared/pointer";
import type { BriefView } from "../../shared/brief";
import i18n from "../i18n";
import type { HandlerMap } from "../shortcuts";
import { selectBrief } from "../state/briefSelectionStore";
import { resetBriefsForTests, useBriefs } from "../state/briefsStore";
import { setPlayheadTimeUs } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { setScreeningRange } from "../state/screeningRangeStore";
import { clearLayerSelection, setLayerSelection } from "../state/selectionStore";
import { resetShellForTests, useShell } from "../shell/shellStore";
import { summaryFixture } from "../testing/summaryFixture";
import { buildAppCommands } from "./appCommands";
import { copyHerePointer, herePointerTarget } from "./pointerCommands";

const PROJECT = "00000000-0000-4000-8000-000000000011";
const ROOT = "00000000-0000-4000-8000-000000000012";
const CLIP = "00000000-0000-4000-8000-000000000013";
const BRIEF = "00000000-0000-4000-8000-000000000014";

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
const command = () => buildAppCommands(handlers, menu, flags).find((d) => d.id === "copyHerePointer")!;

function fixture(): ProjectSummary {
  const layer = {
    id: CLIP, label: "Take", t_start_us: 1_000_000, t_end_us: 3_000_000, kind: "Color", color_hint: "",
    enabled: true, locked: false, effects: [], params: { kind: "Color" },
  } as unknown as LayerSummary;
  return summaryFixture({
    project_id: PROJECT,
    root: {
      id: ROOT, fps_num: 30, fps_den: 1, duration_us: 20_000_000,
      tracks: [{ id: "00000000-0000-4000-8000-0000000000b1", kind: "Video", label: null, enabled: true, locked: false,
        muted: false, solo: false, role: null, transient: false, layers: [layer] }],
    },
  });
}

function brief(): BriefView {
  return {
    id: BRIEF, text: "Warm this up", status: "open", place: { kind: "frame", composition_id: ROOT, t_us: 4_000_000, follow: null },
    placed: true, composition_id: ROOT, t_us: 4_000_000, end_t_us: null,
  } as unknown as BriefView;
}

const writeText = vi.fn(async (_text: string) => {});
const mode = (m: "screening" | "editing") => useShell.setState((s) => ({ doc: { ...s.doc, mode: m } }));
const pointerOf = (line: string) => {
  const parsed = parsePointer(line.slice(line.lastIndexOf(" ") + 1));
  if (!parsed.ok) throw new Error(`not a pointer: ${parsed.reason}`);
  return parsed.pointer;
};

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  writeText.mockClear();
  resetShellForTests();
  useProjectStore.getState().apply(fixture());
  setPlayheadTimeUs(2_010_000);
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearLayerSelection();
  selectBrief(null);
  setScreeningRange(null);
  resetBriefsForTests();
  useProjectStore.getState().apply(null);
});

describe("the place the header links in Screening", () => {
  beforeEach(() => mode("screening"));

  it("is the selected brief, ahead of a dragged range and a selected clip", () => {
    useBriefs.setState({ briefs: [brief()], loaded: true });
    selectBrief(BRIEF);
    setScreeningRange({ composition_id: ROOT, t_us: 1_000_000, end_t_us: 2_000_000 });
    setLayerSelection(CLIP, [CLIP]);
    expect(herePointerTarget()?.pointer).toEqual({ project_id: PROJECT, kind: "brief", brief_id: BRIEF });
  });

  it("is the dragged range when the selected brief is no longer listed", () => {
    selectBrief(BRIEF);
    setScreeningRange({ composition_id: ROOT, t_us: 1_000_000, end_t_us: 2_000_000 });
    expect(herePointerTarget()?.pointer).toEqual({
      project_id: PROJECT, kind: "range", composition_id: ROOT, t_us: 1_000_000, end_t_us: 2_000_000, placement: null,
    });
  });

  it("is the frame on the player with neither, never the clip Editing selected", () => {
    setLayerSelection(CLIP, [CLIP]);
    expect(herePointerTarget()?.pointer).toEqual({ project_id: PROJECT, kind: "frame", composition_id: ROOT, t_us: 2_000_000, placement: null });
  });
});

describe("the place the header links in Editing", () => {
  beforeEach(() => mode("editing"));

  it("is the selected clip, never Screening's brief or range", () => {
    useBriefs.setState({ briefs: [brief()], loaded: true });
    selectBrief(BRIEF);
    setScreeningRange({ composition_id: ROOT, t_us: 1_000_000, end_t_us: 2_000_000 });
    setLayerSelection(CLIP, [CLIP]);
    expect(herePointerTarget()?.pointer).toEqual({ project_id: PROJECT, kind: "clip", layer_id: CLIP });
  });

  it("is the frame in the preview with no clip selected", () => {
    expect(herePointerTarget()?.pointer.kind).toBe("frame");
  });
});

describe("copyHerePointer", () => {
  it("copies a line whose pointer reads back as the place, and says it did", async () => {
    mode("screening");
    useBriefs.setState({ briefs: [brief()], loaded: true });
    selectBrief(BRIEF);
    expect(await copyHerePointer()).toBe(true);
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(pointerOf(writeText.mock.calls[0]![0])).toEqual({ project_id: PROJECT, kind: "brief", brief_id: BRIEF });
  });

  it("copies nothing and says so with no project", async () => {
    useProjectStore.getState().apply(null);
    expect(await copyHerePointer()).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("is a palette command, enabled while a project is open", async () => {
    expect(command().enabled!()).toBe(true);
    await command().run();
    expect(pointerOf(writeText.mock.calls[0]![0]).kind).toBe("frame");
    useProjectStore.getState().apply(null);
    expect(command().enabled!()).toBe(false);
  });
});
