// @vitest-environment jsdom
// Cancel gives up the brief and the point picked for it; Esc keeps the point
// (`BriefComposer.test.tsx`).
import { afterEach, beforeEach, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import i18n from "../i18n";
import { clearPendingPoint, setPendingPoint, useBriefAnchor } from "../state/briefAnchorStore";
import { closeBriefComposer, openBriefComposer, useBriefComposer } from "../state/briefComposerStore";
import { setPlayheadTimeUs } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import { BriefComposer } from "./BriefComposer";
import { useShell } from "./shellStore";

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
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
    useProjectStore.getState().apply(null);
  });
});

it("drops the picked point on Cancel", async () => {
  act(() => setPendingPoint({ composition_id: ROOT_ID, t_us: 0, x: 0.2, y: 0.2 }));
  render(<BriefComposer />);
  act(() => openBriefComposer());
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(useBriefComposer.getState().open).toBe(false));
  expect(useBriefAnchor.getState()).toMatchObject({ pending: null, armed: false });
});

it("keeps a point on Cancel when the brief was being written at another place", async () => {
  act(() => setPendingPoint({ composition_id: ROOT_ID, t_us: 0, x: 0.2, y: 0.2 }));
  render(<BriefComposer />);
  act(() => openBriefComposer({ anchor: "frame" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(useBriefComposer.getState().open).toBe(false));
  expect(useBriefAnchor.getState().pending).not.toBeNull();
});
