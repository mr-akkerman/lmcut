// @vitest-environment jsdom
// The menu bar in Screening (ADR 0169 § Keyboard): Screening does not edit the
// timeline, so a row the keyboard stands down there is greyed in the in-app
// menus too, and comes back in Editing. The In/Out rows stay live: in
// Screening they mark the lane strip's range.

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  logEmit: vi.fn(() => Promise.resolve()),
}));

import "../i18n";
import {
  commandLiveInScreening,
  registerCommandProvider,
  type CommandDef,
} from "../commands/registry";
import { buildAppCommands } from "../commands/appCommands";
import { resetShellForTests, useShell } from "../shell/shellStore";
import { clearRange as clearMarkedRange, setRangeIn } from "../state/rangeStore";
import { setScreeningRange } from "../state/screeningRangeStore";
import type { ShellMode } from "../../shared/shell";
import { CommandMenu } from "./CommandMenu";
import { EDIT_MENU, INSERT_MENU, type MenuSection } from "./menuSpec";

const unregisters: Array<() => void> = [];

afterEach(() => {
  cleanup();
  for (const un of unregisters.splice(0)) un();
  resetShellForTests();
});

// Set the mode in the store only: `setShellMode` would persist through IPC.
function showMode(mode: ShellMode): void {
  useShell.setState((s) => ({ doc: { ...s.doc, mode }, loaded: true }));
}

const noop = () => {};

// App's real command catalogue, so the rows below answer with the flags the
// app ships rather than ones written for this test.
function provideApp(): void {
  const handlers = {
    undo: noop,
    splitAtPlayhead: noop,
    deleteSelected: noop,
    markIn: noop,
    markOut: noop,
    clearRange: noop,
    addMarkerAtPlayhead: noop,
    groupSelected: noop,
  };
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
  const flags = { busy: false, canUndo: true, canRedo: false, exportLocked: false };
  // Edit gates aside: this file is about the mode, so every command that
  // would otherwise be greyed for an empty project reads as available.
  const defs: CommandDef[] = buildAppCommands(handlers, menu, flags).map((d) => {
    const { enabled: _enabled, ...rest } = d;
    return rest;
  });
  unregisters.push(registerCommandProvider(() => defs));
}

async function openMenu(section: MenuSection, title: RegExp): Promise<void> {
  render(<CommandMenu section={section} />);
  fireEvent.click(screen.getByRole("button", { name: title }));
  await screen.findByRole("menu");
}

const disabled = (label: string): boolean =>
  screen.getByText(label).closest('[role="menuitem"]')!.getAttribute("aria-disabled") === "true";

describe("CommandMenu in Screening", () => {
  it("greys Edit's timeline edits and the marker, keeps the way back and the range", async () => {
    provideApp();
    showMode("screening");
    await openMenu(EDIT_MENU, /Edit/);

    for (const label of ["Split at playhead", "Delete selected clip", "Add marker at playhead", "Move to a new track"]) {
      expect(disabled(label), label).toBe(true);
    }
    for (const label of ["Undo", "Create Checkpoint…", "Mark in point", "Mark out point", "Clear in/out points"]) {
      expect(disabled(label), label).toBe(false);
    }
  });

  it("greys Insert's new layers", async () => {
    provideApp();
    showMode("screening");
    await openMenu(INSERT_MENU, /Insert/);
    for (const label of ["Color clip", "Text", "Motifs…"]) {
      expect(disabled(label), label).toBe(true);
    }
  });

  it("brings the rows back in Editing", async () => {
    provideApp();
    showMode("editing");
    await openMenu(EDIT_MENU, /Edit/);
    for (const label of ["Split at playhead", "Add marker at playhead", "Move to a new track"]) {
      expect(disabled(label), label).toBe(false);
    }
  });
});

describe("commandLiveInScreening", () => {
  it("answers a shortcut-backed command from its catalogue entry", () => {
    expect(commandLiveInScreening({ id: "x", actionId: "splitAtPlayhead", labelKey: "", run: noop })).toBe(false);
    expect(commandLiveInScreening({ id: "x", actionId: "markIn", labelKey: "", run: noop })).toBe(true);
  });

  it("answers any other command from its own flag, live when it has none", () => {
    expect(commandLiveInScreening({ id: "x", labelKey: "", screening: false, run: noop })).toBe(false);
    expect(commandLiveInScreening({ id: "x", labelKey: "", run: noop })).toBe(true);
  });
});

// Clear in/out clears the lane strip's range in Screening (App's handler), so
// its gate follows the range that row would clear, not the timeline's.
describe("Clear in/out by mode", () => {
  afterEach(() => {
    clearMarkedRange();
    setScreeningRange(null);
  });

  const clear = () =>
    buildAppCommands({ clearRange: noop }, {} as never, {
      busy: false,
      canUndo: false,
      canRedo: false,
      exportLocked: false,
    }).find((d) => d.id === "clearRange")!;

  it("in Screening, is available with a lane range and not with only a timeline range", () => {
    showMode("screening");
    setRangeIn(1_000_000);
    expect(clear().enabled!()).toBe(false);
    setScreeningRange({ composition_id: "c", t_us: 0, end_t_us: 1_000_000 });
    expect(clear().enabled!()).toBe(true);
  });

  it("in Editing, follows the timeline's range", () => {
    showMode("editing");
    setScreeningRange({ composition_id: "c", t_us: 0, end_t_us: 1_000_000 });
    expect(clear().enabled!()).toBe(false);
    setRangeIn(1_000_000);
    expect(clear().enabled!()).toBe(true);
  });
});
