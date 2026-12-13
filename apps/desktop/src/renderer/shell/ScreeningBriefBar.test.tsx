// @vitest-environment jsdom
// Directing's persistent inline brief bar below the lane strip (ADR 0170):
// place pill auto-tracking and dropdown selection, point-picking arm/cancel,
// N and BriefColumn focus routing without opening Editing's popover, submit
// via Enter/Mod+Enter/button, one-level Esc, project-switch reset, ru-RU
// localization, and CSS/layout contracts.
import { useState } from "react";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import i18n from "../i18n";
import { registerCommandProvider } from "../commands/registry";
import { BriefMarks } from "../preview/BriefMarks";
import { buildEntries } from "../search/buildEntries";
import { SearchPalette } from "../search/SearchPalette";
import { useSearchIndexStore } from "../search/searchIndexStore";
import { ShortcutBindingsProvider } from "../shortcuts/bindings-context";
import type { OverrideMap } from "../shortcuts/useShortcuts";
import { armPointAnchor, clearPendingPoint, setPendingPoint, useBriefAnchor } from "../state/briefAnchorStore";
import { closeBriefComposer, openBriefComposer, useBriefComposer } from "../state/briefComposerStore";
import { selectBrief, selectedBriefId } from "../state/briefSelectionStore";
import { useBriefs } from "../state/briefsStore";
import { setPlayheadTimeUs } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { screeningRange, setScreeningRange } from "../state/screeningRangeStore";
import { setLayerSelection } from "../state/selectionStore";
import type { LayerSummary, TrackSummary } from "../ipc";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type { BriefPlaceInput, BriefView } from "../../shared/brief";
import { shellDocumentDefaults, type ShellDocument } from "../../shared/shell";

const mocks = vi.hoisted(() => ({ createBrief: vi.fn() }));
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, createBrief: mocks.createBrief, useBriefsConsumer: () => {} };
});
vi.mock("../agent/reviewStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../agent/reviewStore")>()),
  useReviewConsumer: () => {},
  useCompositionChangeRanges: () => [],
}));
vi.mock("../preview/PreviewSurface", async () => {
  const { forwardRef } = await import("react");
  return {
    PreviewSurface: forwardRef(function Stub() {
      return <canvas data-testid="player" />;
    }),
  };
});
vi.mock("../agent/AgentPanel", () => ({ AgentPanel: () => <div data-testid="agent-panel" /> }));
vi.mock("../agent/AgentConnectHint", () => ({ AgentConnectBanner: () => null }));
vi.mock("../ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ipc")>()),
  logEmit: vi.fn(() => Promise.resolve()),
  shellGet: vi.fn(async () => shellDocumentDefaults()),
  shellSet: vi.fn<(doc: ShellDocument) => Promise<ShellDocument>>(async (d) => d),
}));

import { ScreeningBriefBar } from "./ScreeningBriefBar";
import { ScreeningLanes } from "./ScreeningLanes";
import { ScreeningMode } from "./ScreeningMode";
import { resetShellForTests, setScreeningTab, useShell } from "./shellStore";

if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

const here = dirname(fileURLToPath(import.meta.url));
const RANGE = { composition_id: ROOT_ID, t_us: 1_000_000, end_t_us: 2_000_000 };

function written(input: { text: string; place: BriefPlaceInput }): BriefView {
  return {
    id: "brief-inline-1",
    text: input.text,
    status: "open",
    revision: 0,
    reply: null,
    reply_to: null,
    reverts: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    place: { ...input.place, follow: null } as BriefView["place"],
    placed: true,
    composition_id: ROOT_ID,
    t_us: 0,
    end_t_us: null,
  };
}

function trackWithClip(id: string): TrackSummary {
  const clip = {
    id,
    label: null,
    t_start_us: 0,
    t_end_us: 2_000_000,
    kind: "Color",
    color_hint: "",
    enabled: true,
    locked: false,
    effects: [],
    params: { kind: "Color" },
  } as unknown as LayerSummary;
  return {
    id: "track-v",
    kind: "Video",
    label: null,
    enabled: true,
    locked: false,
    muted: false,
    solo: false,
    role: "a-roll",
    transient: false,
    layers: [clip],
  };
}

function renderBar(overrides: OverrideMap = {}) {
  return render(
    <ShortcutBindingsProvider overrides={overrides}>
      <ScreeningBriefBar />
    </ShortcutBindingsProvider>,
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  mocks.createBrief.mockReset();
  mocks.createBrief.mockImplementation(async (input: { text: string; place: BriefPlaceInput }) => written(input));
  act(() => {
    resetShellForTests();
    useShell.setState((s) => ({ doc: { ...s.doc, mode: "screening" }, screeningTab: "briefs" }));
    useBriefs.setState({ briefs: [], loaded: true });
    useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 10_000_000 } }));
    setPlayheadTimeUs(0);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  act(() => {
    closeBriefComposer();
    armPointAnchor(false);
    clearPendingPoint();
    setScreeningRange(null);
    setLayerSelection(null, []);
    selectBrief(null);
    useBriefs.setState({ briefs: [], loaded: false });
    useSearchIndexStore.setState({ entries: [], version: 0 });
    useProjectStore.getState().apply(null);
    resetShellForTests();
  });
});

const placeButton = () => screen.getByTestId("screening-brief-place");
const inputBox = () => screen.getByTestId("screening-brief-input") as HTMLInputElement;
const submitButton = () => screen.getByTestId("screening-brief-submit") as HTMLButtonElement;

describe("ScreeningBriefBar", () => {
  it("tracks frame, dragged range, and pending point automatically, and lets the user override via the place pill", async () => {
    act(() => {
      useProjectStore.getState().apply(
        summaryFixture({ root: { duration_us: 10_000_000, tracks: [trackWithClip("layer-1")] } }),
      );
      setLayerSelection("layer-1", ["layer-1"]);
    });
    renderBar();

    // Default: frame under playhead.
    expect(placeButton().getAttribute("data-place-kind")).toBe("frame");
    expect(placeButton().textContent).toContain("Frame 00:00:00:00");

    // Re-selecting the already-active option from the place pill still focuses the input.
    placeButton().focus();
    fireEvent.click(placeButton());
    fireEvent.click(await screen.findByTestId("screening-brief-place-frame"));
    await waitFor(() => expect(document.activeElement).toBe(inputBox()));

    // Dragged range takes precedence automatically.
    act(() => setScreeningRange(RANGE));
    expect(placeButton().getAttribute("data-place-kind")).toBe("range");
    expect(placeButton().textContent).toContain("Range 00:00:01:00–00:00:02:00");

    // Explicit override to Clip through the place pill dropdown moves focus to the input.
    fireEvent.click(placeButton());
    const clipItem = await screen.findByTestId("screening-brief-place-clip");
    expect(clipItem.getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(clipItem);
    expect(placeButton().getAttribute("data-place-kind")).toBe("clip");
    expect(placeButton().textContent).toContain("Clip 00:00:00:00–00:00:02:00");
    await waitFor(() => expect(document.activeElement).toBe(inputBox()));

    // Setting a pending point switches the pill to Point even while a range exists.
    act(() => setPendingPoint({ composition_id: ROOT_ID, t_us: 500_000, x: 0.4, y: 0.6 }));
    expect(placeButton().getAttribute("data-place-kind")).toBe("point");
    expect(placeButton().textContent).toContain("Point 00:00:00:15");

    // Clearing the pending point falls back to the active range.
    act(() => clearPendingPoint());
    expect(placeButton().getAttribute("data-place-kind")).toBe("range");
  });

  it("arms the player when Point is chosen without a point, focuses input once set, and supports Cancel", async () => {
    act(() => {
      useProjectStore.getState().apply(
        summaryFixture({ root: { duration_us: 10_000_000, tracks: [trackWithClip("layer-1")] } }),
      );
      setScreeningRange(RANGE);
    });
    const { unmount } = renderBar();

    fireEvent.click(placeButton());
    fireEvent.click(await screen.findByTestId("screening-brief-place-point"));
    expect(useBriefAnchor.getState().armed).toBe(true);
    expect(screen.getByTestId("screening-brief-picking").textContent).toContain(
      "Click the frame on the player to set the point.",
    );
    expect(submitButton().disabled).toBe(true);

    // Cancel disarms and returns to the active range without dropping it.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(useBriefAnchor.getState().armed).toBe(false);
    expect(screen.queryByTestId("screening-brief-picking")).toBeNull();
    expect(placeButton().getAttribute("data-place-kind")).toBe("range");
    expect(screeningRange()).toEqual(RANGE);

    // Arm again, then simulate the player click setting a pending point.
    fireEvent.click(placeButton());
    fireEvent.click(await screen.findByTestId("screening-brief-place-point"));
    expect(useBriefAnchor.getState().armed).toBe(true);
    act(() => setPendingPoint({ composition_id: ROOT_ID, t_us: 0, x: 0.25, y: 0.75 }));
    expect(useBriefAnchor.getState().armed).toBe(false);
    expect(placeButton().getAttribute("data-place-kind")).toBe("point");
    expect(document.activeElement).toBe(inputBox());

    // Arming again and unmounting lowers the anchor state cleanly.
    act(() => clearPendingPoint());
    fireEvent.click(placeButton());
    fireEvent.click(await screen.findByTestId("screening-brief-place-point"));
    expect(useBriefAnchor.getState().armed).toBe(true);
    unmount();
    expect(useBriefAnchor.getState().armed).toBe(false);
  });

  it("focuses the input on openBriefComposer in Directing without opening Editing's popover", () => {
    act(() => setScreeningRange(RANGE));
    renderBar();

    // Default N request focuses input and keeps the current range anchor.
    act(() => openBriefComposer());
    expect(useBriefComposer.getState().open).toBe(false);
    expect(document.activeElement).toBe(inputBox());
    expect(placeButton().getAttribute("data-place-kind")).toBe("range");

    // Asking explicitly for Frame switches the pill to Frame and focuses input.
    inputBox().blur();
    act(() => openBriefComposer({ anchor: "frame" }));
    expect(useBriefComposer.getState().open).toBe(false);
    expect(placeButton().getAttribute("data-place-kind")).toBe("frame");
    expect(document.activeElement).toBe(inputBox());

    // In Editing mode, openBriefComposer opens the popover instead.
    act(() => useShell.setState((s) => ({ doc: { ...s.doc, mode: "editing" } })));
    act(() => openBriefComposer());
    expect(useBriefComposer.getState().open).toBe(true);
  });

  it("places briefs on Enter, Mod+Enter and button click, trims text, clears used anchors, and blurs", async () => {
    act(() => setScreeningRange(RANGE));
    renderBar();

    // Blank text cannot submit.
    fireEvent.change(inputBox(), { target: { value: "   " } });
    expect(submitButton().disabled).toBe(true);
    fireEvent.keyDown(inputBox(), { key: "Enter" });
    expect(mocks.createBrief).not.toHaveBeenCalled();

    // Shift+Enter and Alt+Enter cancel implicit form submit instead of placing.
    fireEvent.change(inputBox(), { target: { value: "Hold on" } });
    const shiftEnter = new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true });
    fireEvent(inputBox(), shiftEnter);
    expect(shiftEnter.defaultPrevented).toBe(true);
    const altEnter = new KeyboardEvent("keydown", { key: "Enter", altKey: true, bubbles: true, cancelable: true });
    fireEvent(inputBox(), altEnter);
    expect(altEnter.defaultPrevented).toBe(true);
    expect(mocks.createBrief).not.toHaveBeenCalled();

    // Enter submits the range brief and clears the range, text and focus.
    inputBox().focus();
    fireEvent.change(inputBox(), { target: { value: "  Tighten this cut  " } });
    fireEvent.keyDown(inputBox(), { key: "Enter" });
    await waitFor(() => expect(mocks.createBrief).toHaveBeenCalledTimes(1));
    expect(mocks.createBrief).toHaveBeenLastCalledWith({
      text: "Tighten this cut",
      place: { kind: "range", ...RANGE },
    });
    expect(selectedBriefId()).toBe("brief-inline-1");
    expect(screeningRange()).toBeNull();
    await waitFor(() => expect(inputBox().value).toBe(""));
    expect(document.activeElement).not.toBe(inputBox());

    // Mod+Enter submits a frame brief using live playhead time.
    act(() => setPlayheadTimeUs(3_000_000));
    fireEvent.change(inputBox(), { target: { value: "Warm up the colour" } });
    fireEvent.keyDown(inputBox(), { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(mocks.createBrief).toHaveBeenCalledTimes(2));
    expect(mocks.createBrief).toHaveBeenLastCalledWith({
      text: "Warm up the colour",
      place: { kind: "frame", composition_id: ROOT_ID, t_us: 3_000_000 },
    });
    await waitFor(() => expect(inputBox().value).toBe(""));

    // Clicking the submit button places a pending point brief and drops the point.
    const point = { composition_id: ROOT_ID, t_us: 0, x: 0.5, y: 0.25 };
    act(() => setPendingPoint(point));
    fireEvent.change(inputBox(), { target: { value: "Blur logo" } });
    fireEvent.click(submitButton());
    await waitFor(() => expect(mocks.createBrief).toHaveBeenCalledTimes(3));
    expect(mocks.createBrief).toHaveBeenLastCalledWith({
      text: "Blur logo",
      place: { kind: "point", ...point },
    });
    await waitFor(() => expect(useBriefAnchor.getState().pending).toBeNull());
  });

  it("keeps typed text and shows role=alert on refusal or failure", async () => {
    mocks.createBrief.mockRejectedValueOnce(
      new Error('Error invoking remote method: Error: {"error":"BriefLimit","message":"limit"}'),
    );
    renderBar();
    fireEvent.change(inputBox(), { target: { value: "One more" } });
    fireEvent.click(submitButton());
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The project holds as many briefs as it can. Delete one to write another.",
    );
    expect(inputBox().value).toBe("One more");

    mocks.createBrief.mockRejectedValueOnce(new Error("window closed"));
    fireEvent.click(submitButton());
    expect((await screen.findByRole("alert")).textContent).toContain("The brief could not be placed.");
  });

  it("Esc blurs the input without dropping range or pending point, and project switch resets draft state", async () => {
    const point = { composition_id: ROOT_ID, t_us: 0, x: 0.2, y: 0.2 };
    act(() => setScreeningRange(RANGE));
    renderBar();
    act(() => setPendingPoint(point));
    expect(placeButton().getAttribute("data-place-kind")).toBe("point");
    inputBox().focus();
    fireEvent.change(inputBox(), { target: { value: "Draft note" } });
    fireEvent.keyDown(inputBox(), { key: "Escape" });

    expect(document.activeElement).not.toBe(inputBox());
    expect(inputBox().value).toBe("Draft note");
    expect(screeningRange()).toEqual(RANGE);
    expect(useBriefAnchor.getState().pending).toEqual(point);
    expect(placeButton().getAttribute("data-place-kind")).toBe("point");

    // Switching projects clears draft text and disarms any armed point pick.
    act(() => {
      clearPendingPoint();
      useProjectStore.getState().apply(summaryFixture({ project_id: "project-2", root: { duration_us: 5_000_000 } }));
    });
    await waitFor(() => expect(inputBox().value).toBe(""));
  });

  it("Esc disarms an armed point pick before ScreeningLanes drops the selected range", async () => {
    act(() => {
      useProjectStore.getState().apply(
        summaryFixture({ root: { duration_us: 10_000_000, tracks: [trackWithClip("layer-1")] } }),
      );
      setScreeningRange(RANGE);
    });
    render(
      <ShortcutBindingsProvider overrides={{}}>
        <ScreeningLanes />
        <BriefMarks />
        <ScreeningBriefBar hasContent />
      </ShortcutBindingsProvider>,
    );

    fireEvent.click(placeButton());
    fireEvent.click(await screen.findByTestId("screening-brief-place-point"));
    expect(useBriefAnchor.getState().armed).toBe(true);
    expect(placeButton().getAttribute("data-place-kind")).toBe("point");

    // First Esc disarms point picking and preserves the selected range.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useBriefAnchor.getState().armed).toBe(false);
    expect(screeningRange()).toEqual(RANGE);
    expect(placeButton().getAttribute("data-place-kind")).toBe("range");

    // Second Esc drops the finished range.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screeningRange()).toBeNull();
  });

  it("disables Point picking when the project has no clips and disarms if the last clip disappears", async () => {
    renderBar();

    // Empty project: Point option is disabled and focusRequest cannot arm the player.
    fireEvent.click(placeButton());
    const disabledPoint = await screen.findByTestId("screening-brief-place-point");
    expect(disabledPoint.getAttribute("aria-disabled")).toBe("true");
    fireEvent.keyDown(screen.getByTestId("screening-brief-place-menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("screening-brief-place-menu")).toBeNull());

    act(() => openBriefComposer({ anchor: "point" }));
    expect(useBriefAnchor.getState().armed).toBe(false);
    expect(placeButton().getAttribute("data-place-kind")).toBe("frame");

    // With a clip present, Point arms normally; removing the last clip disarms cleanly.
    act(() => {
      useProjectStore.getState().apply(
        summaryFixture({ root: { duration_us: 10_000_000, tracks: [trackWithClip("layer-1")] } }),
      );
    });
    fireEvent.click(placeButton());
    fireEvent.click(await screen.findByTestId("screening-brief-place-point"));
    expect(useBriefAnchor.getState().armed).toBe(true);
    expect(screen.getByTestId("screening-brief-picking")).toBeTruthy();

    act(() => {
      useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 10_000_000 } }));
    });
    expect(useBriefAnchor.getState().armed).toBe(false);
    expect(screen.queryByTestId("screening-brief-picking")).toBeNull();
    expect(placeButton().getAttribute("data-place-kind")).toBe("frame");
  });

  it("keeps focus in the input when activated via New brief in SearchPalette", async () => {
    const summary = summaryFixture({ root: { duration_us: 10_000_000, tracks: [trackWithClip("layer-1")] } });
    const unregister = registerCommandProvider(() => [
      { id: "newBrief", labelKey: "actions.new_brief", actionId: "newBrief", run: () => openBriefComposer() },
    ]);
    act(() => {
      useProjectStore.getState().apply(summary);
      useSearchIndexStore.setState({
        entries: buildEntries(
          summary,
          [{ id: "newBrief", label: "New brief", enLabel: "New brief", actionId: "newBrief" }],
          {
            t: (key: string, values: Record<string, unknown>) => i18n.t(key, values),
            tEn: (key: string, values: Record<string, unknown>) => i18n.getFixedT("en-US")(key, values),
          },
        ),
        version: 1,
      });
    });

    function Harness() {
      const [paletteOpen, setPaletteOpen] = useState(false);
      return (
        <ShortcutBindingsProvider overrides={{}}>
          <button type="button" data-testid="prior-focus" onClick={() => setPaletteOpen(true)}>
            Search
          </button>
          {paletteOpen && <SearchPalette onClose={() => setPaletteOpen(false)} />}
          <ScreeningBriefBar />
        </ShortcutBindingsProvider>
      );
    }

    try {
      render(<Harness />);
      const trigger = screen.getByTestId("prior-focus");
      trigger.focus();
      expect(document.activeElement).toBe(trigger);

      fireEvent.click(trigger);
      const searchInput = await screen.findByRole("searchbox");
      searchInput.focus();
      fireEvent.change(searchInput, { target: { value: "New brief" } });
      fireEvent.keyDown(searchInput, { key: "Enter" });

      await waitFor(() => expect(screen.queryByRole("searchbox")).toBeNull());
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(document.activeElement).toBe(inputBox());
    } finally {
      unregister();
    }
  });

  it("localizes in ru-RU and reflects custom newBrief shortcut bindings", async () => {
    await i18n.changeLanguage("ru-RU");
    renderBar({ newBrief: ["B"] });

    expect(screen.getByRole("form", { name: "Новая задача" })).toBeTruthy();
    expect(placeButton().getAttribute("aria-label")).toBe("Место задачи: Кадр 00:00:00:00");
    expect(inputBox().getAttribute("aria-label")).toBe("Текст задачи");
    expect(submitButton().getAttribute("aria-label")).toBe("Поставить");
    expect(screen.getByTestId("screening-brief-bar").querySelector(".screening-brief-kbd")?.textContent).toBe("B");
  });

  it("mounts below the lane strip in ScreeningMode, replaces the lane corner button, and receives focus from BriefColumn", () => {
    act(() => setScreeningTab("briefs"));
    render(
      <ShortcutBindingsProvider overrides={{}}>
        <ScreeningMode hasContent />
      </ShortcutBindingsProvider>,
    );

    const lanes = screen.getByRole("region", { name: "Lanes" });
    const bar = screen.getByTestId("screening-brief-bar");
    const column = screen.getByTestId("screening-column");

    // Inline bar follows the lanes and precedes the right column in DOM / Tab order.
    expect(lanes.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(bar.compareDocumentPosition(column) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    // Legacy "+ Brief" corner button is removed from the lane strip.
    expect(lanes.querySelector(".screening-new-brief")).toBeNull();

    // Clicking "Add a new brief…" in the Briefs column focuses the inline bar without opening the popover.
    fireEvent.click(screen.getByTestId("brief-column-add"));
    expect(useBriefComposer.getState().open).toBe(false);
    expect(document.activeElement).toBe(inputBox());
  });
});

describe("ScreeningBriefBar CSS contracts", () => {
  it("removes legacy .screening-new-brief rules and styles the inline bar with palette and layout tokens", () => {
    const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");

    expect(shellCss).not.toMatch(/\.screening-new-brief\s*\{/);
    expect(shellCss).not.toMatch(/\.brief-composer-body\[data-picking\]/);

    const shellGrid = shellCss.match(/\.screening-shell\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(shellGrid).toContain('"composer column"');

    const barRule = shellCss.match(/\.screening-brief-bar\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(barRule).toContain("var(--surface-raised)");
    expect(barRule).toContain("var(--radius-panel)");
    expect(barRule).toContain("var(--ui-px)");

    const sendRule = shellCss.match(/\.screening-brief-send\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(sendRule).toContain("var(--primary)");
    expect(sendRule).toContain("border-radius: 50%");
  });
});
