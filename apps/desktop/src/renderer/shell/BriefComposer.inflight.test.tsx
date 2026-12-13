// @vitest-environment jsdom
// A create the popover sent answers later than the user moves on: it hands
// back only the anchor it used, in the project it wrote to, and closes only
// the opening that sent it. Two presses send one create.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import i18n from "../i18n";
import { clearPendingPoint } from "../state/briefAnchorStore";
import { closeBriefComposer, openBriefComposer, useBriefComposer } from "../state/briefComposerStore";
import { selectBrief, selectedBriefId } from "../state/briefSelectionStore";
import { setPlayheadTimeUs } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { screeningRange, setScreeningRange } from "../state/screeningRangeStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type { BriefPlaceInput, BriefView } from "../../shared/brief";
import { BriefComposer } from "./BriefComposer";
import { useShell } from "./shellStore";

const mocks = vi.hoisted(() => ({ createBrief: vi.fn() }));
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, createBrief: mocks.createBrief };
});

function written(input: { text: string; place: BriefPlaceInput }): BriefView {
  return {
    id: "brief-new", text: input.text, status: "open", revision: 0, reply: null, reply_to: null, reverts: null,
    created_at: "a", updated_at: "a", place: { ...input.place, follow: null } as BriefView["place"],
    placed: true, composition_id: ROOT_ID, t_us: 0, end_t_us: null,
  };
}

/** A create that answers when the test says so. */
function heldCreate(): () => void {
  let answer: (() => void) | null = null;
  mocks.createBrief.mockImplementationOnce(
    (input: { text: string; place: BriefPlaceInput }) =>
      new Promise<BriefView>((resolve) => {
        answer = () => resolve(written(input));
      }),
  );
  return () => answer?.();
}

const FIRST = { composition_id: ROOT_ID, t_us: 1_000_000, end_t_us: 2_000_000 };
const SECOND = { composition_id: ROOT_ID, t_us: 3_000_000, end_t_us: 4_000_000 };

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  mocks.createBrief.mockReset();
  mocks.createBrief.mockImplementation(async (input: { text: string; place: BriefPlaceInput }) => written(input));
  act(() => {
    useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 10_000_000 } }));
    useShell.setState((s) => ({ doc: { ...s.doc, mode: "editing" } }));
    setPlayheadTimeUs(0);
  });
});

afterEach(() => {
  cleanup();
  act(() => {
    closeBriefComposer();
    clearPendingPoint();
    setScreeningRange(null);
    selectBrief(null);
    useProjectStore.getState().apply(null);
  });
});

const textBox = () => screen.getByRole("textbox", { name: "Brief text" });

function writeAndPlace(text: string) {
  fireEvent.change(textBox(), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Place" }));
}

describe("a create that answers late", () => {
  it("leaves a later opening and the range it holds alone", async () => {
    render(<BriefComposer />);
    act(() => setScreeningRange(FIRST));
    act(() => openBriefComposer());
    const answer = heldCreate();
    writeAndPlace("First");
    fireEvent.keyDown(textBox(), { key: "Escape" });
    await waitFor(() => expect(useBriefComposer.getState().open).toBe(false));

    act(() => setScreeningRange(SECOND));
    act(() => openBriefComposer());
    await act(async () => answer());

    expect(useBriefComposer.getState().open).toBe(true);
    expect(screeningRange()).toEqual(SECOND);
  });

  it("touches nothing in the project opened meanwhile", async () => {
    render(<BriefComposer />);
    act(() => setScreeningRange(FIRST));
    act(() => openBriefComposer());
    const answer = heldCreate();
    writeAndPlace("First");

    act(() => useProjectStore.getState().apply(summaryFixture({ project_id: "project-2", root: { duration_us: 10_000_000 } })));
    act(() => setScreeningRange(SECOND));
    await act(async () => answer());

    expect(selectedBriefId()).toBeNull();
    expect(screeningRange()).toEqual(SECOND);
  });

  it("sends one create for two presses", async () => {
    render(<BriefComposer />);
    act(() => openBriefComposer());
    const answer = heldCreate();
    writeAndPlace("Once");
    fireEvent.click(screen.getByRole("button", { name: "Place" }));
    fireEvent.keyDown(textBox(), { key: "Enter", ctrlKey: true });
    await act(async () => answer());
    expect(mocks.createBrief).toHaveBeenCalledTimes(1);
  });
});
