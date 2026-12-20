// Which commands run in Screening (ADR 0169 § Keyboard): `commandAvailable` is
// the one rule the menu bar and the palette apply, and App's catalogue carries
// the flags it reads. Screening edits nothing, undo stays global.
import { describe, expect, it } from "vitest";

import { buildAppCommands } from "./appCommands";
import { commandAvailable, type CommandDef } from "./registry";

const noop = () => {};

function catalogue(): Map<string, CommandDef> {
  const handlers = { undo: noop, redo: noop, save: noop, splitAtPlayhead: noop, markIn: noop, goToScreening: noop, goToEditing: noop };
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
  const flags = { busy: false, canUndo: true, canRedo: true, exportLocked: false };
  // The edit gates read stores this file does not populate; the mode is the
  // subject here, so drop them.
  return new Map(
    buildAppCommands(handlers, menu, flags).map((d) => {
      const { enabled: _enabled, ...rest } = d;
      return [d.id, rest];
    }),
  );
}

describe("commandAvailable", () => {
  it("follows the command's own gate in either mode", () => {
    const off: CommandDef = { id: "x", labelKey: "", enabled: () => false, run: noop };
    const on: CommandDef = { id: "x", labelKey: "", enabled: () => true, run: noop };
    expect(commandAvailable(off, false)).toBe(false);
    expect(commandAvailable(off, true)).toBe(false);
    expect(commandAvailable(on, false)).toBe(true);
    expect(commandAvailable(on, true)).toBe(true);
  });

  it("refuses a command that is not live in Screening only while Screening is shown", () => {
    const edit: CommandDef = { id: "x", labelKey: "", screening: false, run: noop };
    expect(commandAvailable(edit, true)).toBe(false);
    expect(commandAvailable(edit, false)).toBe(true);
  });
});

describe("App's catalogue in Screening", () => {
  it.each([
    "splitAtPlayhead",
    "addColorLayer",
    "addTextLayer",
    "openMotifPicker",
    "moveToNewTrack",
    "fitLayerToFrame",
    "fillLayerFrame",
    "restoreLayerSize",
    "editCrop",
    "resetCrop",
    "centerHorizontally",
    "centerVertically",
    "toggleTailSnap",
    "retimeSelected",
    // Acts on Editing's clip selection, which Screening does not show.
    "newBriefOnClip",
  ])("%s does not run", (id) => {
    const cmd = catalogue().get(id);
    expect(cmd, id).toBeDefined();
    expect(commandAvailable(cmd!, true)).toBe(false);
    expect(commandAvailable(cmd!, false)).toBe(true);
  });

  it.each([
    "undo",
    "redo",
    "save",
    "markIn",
    "createCheckpoint",
    "goToScreening",
    "goToEditing",
    "copyFramePointer",
    "copyHerePointer",
    "previewZoomIn",
    "setPlaybackResolutionHalf",
    "toggleSafeAreaGuides",
  ])("%s stays live", (id) => {
    const cmd = catalogue().get(id);
    expect(cmd, id).toBeDefined();
    expect(commandAvailable(cmd!, true)).toBe(true);
  });
});
