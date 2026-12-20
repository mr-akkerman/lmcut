// @vitest-environment jsdom
// The search palette in Screening (ADR 0169 § Keyboard): Screening does not
// edit the project, so a command the keyboard and the menus stand down there is
// listed greyed and does not run from the palette either, by Enter or by click.
// Undo stays global, and the same rows run again in Editing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  logEmit: vi.fn(() => Promise.resolve()),
}));
// "Crop in preview" runs the real `editCrop`, which no recorder below sees: a
// stand-in that says so if the grey row ran it.
const crop = vi.hoisted(() => ({ editCrop: vi.fn() }));
vi.mock("../commands/cropCommands", async (importActual) => ({
  ...(await importActual<typeof import("../commands/cropCommands")>()),
  editCrop: crop.editCrop,
}));

import i18n from "../i18n";
import { buildAppCommands } from "../commands/appCommands";
import { registerCommandProvider, type CommandDef } from "../commands/registry";
import { resetShellForTests, useShell } from "../shell/shellStore";
import type { ShellMode } from "../../shared/shell";
import { buildEntries } from "./buildEntries";
import { useSearchIndexStore } from "./searchIndexStore";
import { SearchPalette } from "./SearchPalette";

if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

const runs: string[] = [];
let unregister: (() => void) | undefined;

// Set the mode in the store only: `setShellMode` would persist through IPC.
function showMode(mode: ShellMode): void {
  useShell.setState((s) => ({ doc: { ...s.doc, mode }, loaded: true }));
}

// App's real catalogue, so the rows answer with the flags the app ships. Each
// handler records its id, and the edit gates are dropped: this file is about
// the mode, so every command reads as available outside Screening.
function provideApp(): void {
  const spy = (id: string) => () => {
    runs.push(id);
  };
  const handlers = {
    undo: spy("undo"),
    splitAtPlayhead: spy("splitAtPlayhead"),
    deleteSelected: spy("deleteSelected"),
  };
  const menu = {
    addColorLayer: spy("addColorLayer"),
    addTextLayer: spy("addTextLayer"), addAdjustmentLayer: spy("addAdjustmentLayer"),
    openMotifPicker: spy("openMotifPicker"),
    openAgentPanel: spy("openAgentPanel"),
    createCheckpoint: spy("createCheckpoint"),
    moveToNewTrack: spy("moveToNewTrack"),
    toggleMarkersVisible: spy("toggleMarkersVisible"),
    applyDefaultTransition: spy("applyDefaultTransition"),
    openVoiceoverDialog: spy("openVoiceoverDialog"),
  };
  const flags = { busy: false, canUndo: true, canRedo: false, exportLocked: false };
  const defs: CommandDef[] = buildAppCommands(handlers, menu, flags).map((d) => {
    const { enabled: _enabled, ...rest } = d;
    return rest;
  });
  unregister = registerCommandProvider(() => defs);
  const en = i18n.getFixedT("en-US");
  useSearchIndexStore.setState({
    entries: buildEntries(
      null,
      defs.map((d) => ({
        id: d.id,
        label: i18n.t(d.labelKey),
        enLabel: en(d.labelKey),
        ...(d.actionId ? { actionId: d.actionId } : {}),
      })),
      {
        t: (key, values) => i18n.t(key, values),
        tEn: (key, values) => en(key, values),
      },
    ),
    version: 1,
  });
}

function row(label: string): HTMLElement {
  const found = screen
    .getAllByRole("option")
    .find((el) => el.querySelector(".search-row-label")?.textContent === label);
  if (!found) throw new Error(`no palette row "${label}"`);
  return found;
}

beforeEach(() => {
  runs.length = 0;
  crop.editCrop.mockClear();
  provideApp();
});

afterEach(() => {
  cleanup();
  unregister?.();
  unregister = undefined;
  resetShellForTests();
});

describe("SearchPalette in Screening", () => {
  it("greys a timeline edit and does not run it on Enter", async () => {
    showMode("screening");
    const onClose = vi.fn();
    render(<SearchPalette onClose={onClose} />);
    await userEvent.keyboard("split at playhead");
    expect(row("Split at playhead").getAttribute("aria-disabled")).toBe("true");
    // Enter acts on the active row, so the grey row must be the one it reaches.
    expect(row("Split at playhead").getAttribute("aria-selected")).toBe("true");
    await userEvent.keyboard("{Enter}");
    expect(runs).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not run an insert or a canvas edit on click", async () => {
    showMode("screening");
    const onClose = vi.fn();
    render(<SearchPalette onClose={onClose} />);
    for (const [query, label] of [
      ["color clip", "Color clip"],
      ["crop in preview", "Crop in preview"],
    ] as const) {
      await userEvent.clear(screen.getByRole("searchbox"));
      await userEvent.type(screen.getByRole("searchbox"), query);
      const r = row(label);
      expect(r.getAttribute("aria-disabled"), label).toBe("true");
      fireEvent.click(r);
      expect(onClose, label).not.toHaveBeenCalled();
    }
    expect(runs).toEqual([]);
    expect(crop.editCrop).not.toHaveBeenCalled();
  });

  it("keeps Undo live", async () => {
    showMode("screening");
    const onClose = vi.fn();
    render(<SearchPalette onClose={onClose} />);
    await userEvent.keyboard("undo");
    expect(row("Undo").hasAttribute("aria-disabled")).toBe(false);
    await userEvent.keyboard("{Enter}");
    expect(runs).toEqual(["undo"]);
    expect(onClose).toHaveBeenCalled();
  });

  it("runs the same edit in Editing", async () => {
    showMode("editing");
    render(<SearchPalette onClose={vi.fn()} />);
    await userEvent.keyboard("split at playhead");
    expect(row("Split at playhead").hasAttribute("aria-disabled")).toBe(false);
    await userEvent.keyboard("{Enter}");
    expect(runs).toEqual(["splitAtPlayhead"]);
  });
});
