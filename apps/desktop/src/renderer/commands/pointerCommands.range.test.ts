// "Copy range for the agent" in each mode: the range it names is the one the
// mode on screen shows (Screening's lane strip, Editing's in/out), and with
// none there the row is greyed whatever the other mode holds.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProjectSummary } from "../ipc";
import { parsePointer } from "../../shared/pointer";
import i18n from "../i18n";
import type { HandlerMap } from "../shortcuts";
import { useProjectStore } from "../state/projectStore";
import { clearRange, setRangeIn, setRangeOut } from "../state/rangeStore";
import { setScreeningRange } from "../state/screeningRangeStore";
import { resetShellForTests, useShell } from "../shell/shellStore";
import { summaryFixture } from "../testing/summaryFixture";
import { buildAppCommands } from "./appCommands";
import { commandAvailable } from "./registry";

const PROJECT = "00000000-0000-4000-8000-000000000021";
const ROOT = "00000000-0000-4000-8000-000000000022";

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
const command = () => buildAppCommands(handlers, menu, flags).find((d) => d.id === "copyRangePointer")!;

function fixture(): ProjectSummary {
  return summaryFixture({
    project_id: PROJECT,
    root: { id: ROOT, fps_num: 30, fps_den: 1, duration_us: 20_000_000, tracks: [] },
  });
}

const writeText = vi.fn(async (_text: string) => {});
const mode = (m: "screening" | "editing") => useShell.setState((s) => ({ doc: { ...s.doc, mode: m } }));

/// Runs the command and answers the pointer of the one line it copied.
async function copiedPointer() {
  writeText.mockClear();
  await command().run();
  expect(writeText).toHaveBeenCalledTimes(1);
  const line = writeText.mock.calls[0]![0];
  const parsed = parsePointer(line.slice(line.lastIndexOf(" ") + 1));
  if (!parsed.ok) throw new Error(`not a pointer: ${parsed.reason}`);
  return { line, pointer: parsed.pointer };
}

const LANE = { composition_id: ROOT, t_us: 1_000_000, end_t_us: 2_000_000 };

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  resetShellForTests();
  useProjectStore.getState().apply(fixture());
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearRange();
  setScreeningRange(null);
  useProjectStore.getState().apply(null);
});

describe("copyRangePointer in Screening", () => {
  beforeEach(() => mode("screening"));

  it("copies the lane strip's range, not the timeline's in/out", async () => {
    setRangeIn(5_000_000);
    setRangeOut(6_000_000);
    setScreeningRange(LANE);
    const { line, pointer } = await copiedPointer();
    expect(line).toBe(`Range 00:00:01:00–00:00:02:00 · lmcut://${PROJECT}/range/${ROOT}/1000000-2000000`);
    expect(pointer).toEqual({ project_id: PROJECT, kind: "range", ...LANE, placement: null });
  });

  it("runs there, and is greyed with no lane range even when the timeline has one", () => {
    setRangeIn(5_000_000);
    setRangeOut(6_000_000);
    expect(commandAvailable(command(), true)).toBe(false);
    setScreeningRange(LANE);
    expect(commandAvailable(command(), true)).toBe(true);
  });

  it("copies nothing with no lane range", async () => {
    writeText.mockClear();
    await command().run();
    expect(writeText).not.toHaveBeenCalled();
  });
});

describe("copyRangePointer in Editing", () => {
  beforeEach(() => mode("editing"));

  it("copies the timeline's in/out, not the lane strip's range", async () => {
    setScreeningRange(LANE);
    setRangeIn(5_000_000);
    setRangeOut(6_000_000);
    const { pointer } = await copiedPointer();
    expect(pointer).toEqual({
      project_id: PROJECT, kind: "range", composition_id: ROOT, t_us: 5_000_000, end_t_us: 6_000_000, placement: null,
    });
  });

  it("is greyed with no in/out even when the lane strip has a range", () => {
    setScreeningRange(LANE);
    expect(commandAvailable(command(), false)).toBe(false);
  });
});
