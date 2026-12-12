// @vitest-environment jsdom
// Verifies ScreeningBriefBar's synchronous double-submit guard (including
// failure retry and mid-flight project switch), place-pill native tooltip, and
// narrow-window shrink/min-width CSS rules.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import i18n from "../i18n";
import { ShortcutBindingsProvider } from "../shortcuts/bindings-context";
import { armPointAnchor, clearPendingPoint, setPendingPoint } from "../state/briefAnchorStore";
import { closeBriefComposer } from "../state/briefComposerStore";
import { selectBrief, selectedBriefId } from "../state/briefSelectionStore";
import { useBriefs } from "../state/briefsStore";
import { setPlayheadTimeUs } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { setScreeningRange } from "../state/screeningRangeStore";
import { setLayerSelection } from "../state/selectionStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type { BriefPlaceInput, BriefView } from "../../shared/brief";

const mocks = vi.hoisted(() => ({ createBrief: vi.fn() }));
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, createBrief: mocks.createBrief, useBriefsConsumer: () => {} };
});

import { ScreeningBriefBar } from "./ScreeningBriefBar";

const here = dirname(fileURLToPath(import.meta.url));
const RANGE = { composition_id: ROOT_ID, t_us: 1_000_000, end_t_us: 2_000_000 };

function makeBrief(id: string, input: { text: string; place: BriefPlaceInput }): BriefView {
  return {
    id,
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderBar(hasContent = true) {
  return render(
    <ShortcutBindingsProvider overrides={{}}>
      <ScreeningBriefBar hasContent={hasContent} />
    </ShortcutBindingsProvider>,
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  mocks.createBrief.mockReset();
  act(() => {
    useBriefs.setState({ briefs: [], loaded: true });
    useProjectStore.getState().apply(
      summaryFixture({ project_id: "project-1", root: { duration_us: 10_000_000 } }),
    );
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
    useProjectStore.getState().apply(null);
  });
});

const placeButton = () => screen.getByTestId("screening-brief-place");
const inputBox = () => screen.getByTestId("screening-brief-input") as HTMLInputElement;
const formElement = () => screen.getByTestId("screening-brief-bar") as HTMLFormElement;

describe("ScreeningBriefBar synchronous double-submit guard", () => {
  it("ignores a second submit in the same tick before busy commits, and allows retry after failure", async () => {
    const first = deferred<BriefView>();
    mocks.createBrief.mockReturnValueOnce(first.promise);

    renderBar();
    fireEvent.change(inputBox(), { target: { value: "Tighten cut" } });

    // Dispatch Enter and form submit inside one act() batch so React has not
    // yet committed `busy = true` when the second submission triggers.
    act(() => {
      inputBox().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      formElement().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(mocks.createBrief).toHaveBeenCalledTimes(1);

    // Rejecting clears the ref guard so the user can retry immediately.
    await act(async () => {
      first.reject(new Error("transient failure"));
      await first.promise.catch(() => {});
    });
    expect(screen.getByRole("alert")).toBeTruthy();

    mocks.createBrief.mockImplementationOnce(async (input: { text: string; place: BriefPlaceInput }) =>
      makeBrief("brief-retry", input),
    );
    fireEvent.keyDown(inputBox(), { key: "Enter" });
    await waitFor(() => expect(mocks.createBrief).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(selectedBriefId()).toBe("brief-retry"));
  });

  it("resets the guard on project switch without letting a stale request unblock a new project's submit", async () => {
    const firstProjectReq = deferred<BriefView>();
    const secondProjectReq = deferred<BriefView>();
    mocks.createBrief
      .mockReturnValueOnce(firstProjectReq.promise)
      .mockReturnValueOnce(secondProjectReq.promise);

    renderBar();
    fireEvent.change(inputBox(), { target: { value: "First project brief" } });
    fireEvent.keyDown(inputBox(), { key: "Enter" });
    expect(mocks.createBrief).toHaveBeenCalledTimes(1);

    // Switch to project 2 while project 1's request is still pending.
    act(() => {
      useProjectStore.getState().apply(
        summaryFixture({ project_id: "project-2", root: { duration_us: 8_000_000 } }),
      );
    });
    await waitFor(() => expect(inputBox().value).toBe(""));

    fireEvent.change(inputBox(), { target: { value: "Second project brief" } });
    fireEvent.keyDown(inputBox(), { key: "Enter" });
    expect(mocks.createBrief).toHaveBeenCalledTimes(2);

    // Settling the stale project-1 request must not clear project-2's in-flight guard.
    await act(async () => {
      firstProjectReq.resolve(
        makeBrief("stale-1", {
          text: "First project brief",
          place: { kind: "frame", composition_id: ROOT_ID, t_us: 0 },
        }),
      );
      await firstProjectReq.promise;
    });

    act(() => {
      formElement().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(mocks.createBrief).toHaveBeenCalledTimes(2);

    await act(async () => {
      secondProjectReq.resolve(
        makeBrief("brief-p2", {
          text: "Second project brief",
          place: { kind: "frame", composition_id: ROOT_ID, t_us: 0 },
        }),
      );
      await secondProjectReq.promise;
    });
    await waitFor(() => expect(selectedBriefId()).toBe("brief-p2"));
    await waitFor(() => expect(inputBox().value).toBe(""));
  });
});

describe("ScreeningBriefBar place pill tooltip and narrow-window CSS contracts", () => {
  it("sets title to the full pill label across frame, range, point and armed states", async () => {
    renderBar(true);

    expect(placeButton().getAttribute("title")).toBe("Frame 00:00:00:00");

    act(() => setScreeningRange(RANGE));
    expect(placeButton().getAttribute("title")).toBe("Range 00:00:01:00–00:00:02:00");

    act(() => setPendingPoint({ composition_id: ROOT_ID, t_us: 500_000, x: 0.5, y: 0.5 }));
    expect(placeButton().getAttribute("title")).toBe("Point 00:00:00:15");

    act(() => clearPendingPoint());
    fireEvent.click(placeButton());
    fireEvent.click(await screen.findByTestId("screening-brief-place-point"));
    expect(placeButton().getAttribute("title")).toBe("Point · click frame");

    await act(async () => {
      await i18n.changeLanguage("ru-RU");
    });
    expect(placeButton().getAttribute("title")).toBe("Точка · клик по кадру");
  });

  it("allows .screening-brief-place to shrink cleanly and keeps a scaled minimum width on .screening-brief-input", () => {
    const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");

    const placeRule = shellCss.match(/\.screening-brief-place\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(placeRule).not.toMatch(/flex\s*:\s*none\b/);
    expect(placeRule).toMatch(/flex\s*:\s*0\s+1\s+auto/);
    expect(placeRule).toContain("min-width: 0");
    expect(placeRule).toContain("max-width: min(calc(220 * var(--ui-px)), 48%)");

    const iconRule = shellCss.match(/\.screening-brief-place\s*>\s*\.app-icon\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(iconRule).toContain("flex: none");

    const inputRule = shellCss.match(/\.screening-brief-input\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(inputRule).not.toMatch(/min-width\s*:\s*0\b/);
    expect(inputRule).toMatch(/min-width\s*:\s*calc\(\d+\s*\*\s*var\(--ui-px\)\)/);
  });
});
