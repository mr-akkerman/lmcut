// @vitest-environment jsdom
// Regression coverage for Directing's right column review findings: accessible
// names of compact brief and question row buttons (including visible text and
// agent client), expanding a collapsed right panel when selecting lane tacks
// and changes, and CSS truncation for untrusted MCP client names.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import i18n from "../i18n";
import { useAgentActivity } from "../agent/activityStore";
import { releaseFocus } from "../agent/reviewFocus";
import { EMPTY_HIGHLIGHT } from "../agent/reviewHighlight";
import { resetReviewForTests, useReview } from "../agent/reviewStore";
import { ShortcutBindingsProvider } from "../shortcuts/bindings-context";
import { selectBrief } from "../state/briefSelectionStore";
import { useBriefs } from "../state/briefsStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type { AgentActivitySnapshot, TackView } from "../../shared/agent-activity";
import type { BriefPlace, BriefView } from "../../shared/brief";
import { shellDocumentDefaults, type ShellDocument } from "../../shared/shell";

const mocks = vi.hoisted(() => ({
  shellGet: vi.fn<() => Promise<ShellDocument>>(),
  shellSet: vi.fn<(doc: ShellDocument) => Promise<ShellDocument>>(async (d) => d),
  seekToClamped: vi.fn(),
}));

vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  shellGet: mocks.shellGet,
  shellSet: mocks.shellSet,
  reviewBriefScope: vi.fn(async (id: string) => ({
    brief_id: id,
    version: null,
    scope: "none",
  })),
}));
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, useBriefsConsumer: () => {} };
});
vi.mock("../agent/reviewStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../agent/reviewStore")>();
  return { ...real, useReviewConsumer: () => {} };
});
vi.mock("../state/navigation", () => ({
  seekToClamped: mocks.seekToClamped,
}));

import { BriefColumn } from "./BriefColumn";
import { ScreeningLanes } from "./ScreeningLanes";
import {
  resetShellForTests,
  rightPanelCollapsedOf,
  SCREENING_RIGHT_PANEL_ZONE,
  setRightPanelCollapsed,
  setScreeningTab,
  useShell,
} from "./shellStore";

const here = dirname(fileURLToPath(import.meta.url));
const FRAME = 40_000;

function brief(
  id: string,
  place: BriefPlace,
  over: Partial<BriefView> = {},
): BriefView {
  const t = "t_us" in place ? place.t_us : null;
  const end = place.kind === "range" ? place.end_t_us : null;
  return {
    id,
    text: `Brief text ${id}`,
    place,
    status: "open",
    revision: 1,
    reply: null,
    reply_to: null,
    reverts: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    placed: true,
    composition_id: place.composition_id,
    t_us: t,
    end_t_us: end,
    ...over,
  };
}

function tack(id: string, over: Partial<TackView> = {}): TackView {
  return {
    id,
    session_id: null,
    connection_id: "c",
    client: "Test agent",
    activity_id: "a",
    kind: "question",
    label: "Keep the music under the last line?",
    body: "",
    status: "open",
    range: { composition_id: ROOT_ID, t_us: 2 * FRAME, end_t_us: null },
    created_at: "2026-01-01T00:00:00Z",
    composition_id: ROOT_ID,
    t_us: 2 * FRAME,
    end_t_us: null,
    outdated: false,
    follows: null,
    answered_by: [],
    ...over,
  };
}

const frame = (t_us: number): BriefPlace => ({
  kind: "frame",
  composition_id: ROOT_ID,
  t_us,
  follow: null,
});

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  resetShellForTests();
  resetReviewForTests();
  mocks.shellGet.mockReset().mockResolvedValue(shellDocumentDefaults());
  mocks.shellSet.mockReset().mockImplementation(async (d) => d);
  mocks.seekToClamped.mockReset();
  act(() => {
    useShell.setState({
      doc: { ...shellDocumentDefaults(), mode: "screening" },
      loaded: true,
      screeningTab: "activity",
    });
    useProjectStore.getState().apply(
      summaryFixture({
        root: { duration_us: 100 * FRAME, fps_num: 25, fps_den: 1 },
      }),
    );
  });
});

afterEach(() => {
  cleanup();
  act(() => {
    releaseFocus();
    selectBrief(null);
    useBriefs.setState({ briefs: [], loaded: false });
    useAgentActivity.setState({ snapshot: null });
    resetReviewForTests();
    useProjectStore.getState().apply(null);
    resetShellForTests();
  });
});

describe("BriefColumn row accessible names", () => {
  it("keeps visible brief text, question label and agent client in the row button accessible name", async () => {
    act(() => {
      useBriefs.setState({
        briefs: [
          brief("a", frame(FRAME), { status: "done", text: "Enlarge the corner logo" }),
        ],
        loaded: true,
      });
      useAgentActivity.setState({
        snapshot: {
          tacks: [
            tack("q1", { client: "Demo assistant", label: "Keep the music under the last line?" }),
            tack("q2", { client: "Demo assistant", label: "" }),
          ],
        } as unknown as AgentActivitySnapshot,
      });
    });

    const { rerender } = render(<BriefColumn />);

    const briefHead = screen.getByRole("button", {
      name: "Brief 1, Check it, Frame 00:00:00:01: Enlarge the corner logo",
    });
    expect(briefHead.classList.contains("brief-card-head")).toBe(true);

    const [qWithLabel, qEmpty] = screen.getAllByTestId("question-card");
    expect(
      within(qWithLabel!).getByRole("button", {
        name: "Agent question · Demo assistant, Frame 00:00:00:02: Keep the music under the last line?",
      }),
    ).toBeTruthy();
    expect(
      within(qEmpty!).getByRole("button", {
        name: "Agent question · Demo assistant, Frame 00:00:00:02",
      }),
    ).toBeTruthy();

    // Entering inline edit removes the visible brief text from the row button,
    // so its accessible name drops the duplicate text while keeping the prefix.
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(
      screen.getByRole("button", { name: "Brief 1, Check it, Frame 00:00:00:01" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // Russian locale includes localized prefix, status, client and text.
    await act(async () => {
      await i18n.changeLanguage("ru-RU");
    });
    rerender(<BriefColumn />);
    expect(
      screen.getByRole("button", {
        name: "Задача 1, Проверь, Кадр 00:00:00:01: Enlarge the corner logo",
      }),
    ).toBeTruthy();
    expect(
      within(qWithLabel!).getByRole("button", {
        name: "Вопрос агента · Demo assistant, Кадр 00:00:00:02: Keep the music under the last line?",
      }),
    ).toBeTruthy();
  });
});

describe("ScreeningLanes expands a collapsed right panel on tack and change selection", () => {
  function setupMarks() {
    act(() => {
      useAgentActivity.setState({
        snapshot: {
          tacks: [
            tack("n1", { kind: "note", label: "Colour drifts here", t_us: 10 * FRAME }),
            tack("q1", { kind: "question", label: "Keep the breath?", t_us: 20 * FRAME }),
          ],
        } as unknown as AgentActivitySnapshot,
      });
      useReview.setState({
        highlight: {
          ...EMPTY_HIGHLIGHT,
          ranges: [
            {
              changeId: "Layer:c1",
              cls: "added",
              compositionId: ROOT_ID,
              tStartUs: 30 * FRAME,
              tEndUs: 40 * FRAME,
            },
          ],
        },
      });
    });
  }

  it("expands the collapsed column when clicking a note, a question (from either tab), or a change bar", () => {
    setupMarks();
    render(
      <ShortcutBindingsProvider overrides={{}}>
        <ScreeningLanes />
      </ShortcutBindingsProvider>,
    );

    const noteMark = screen.getByRole("button", { name: /^Agent note at / });
    const questionMark = screen.getByRole("button", { name: /^Agent question at / });
    const changeBar = screen.getByTestId("lane-change");

    // Note tack opens Activity and expands the collapsed right panel.
    act(() => {
      setScreeningTab("briefs");
      setRightPanelCollapsed(SCREENING_RIGHT_PANEL_ZONE, true);
    });
    mocks.shellSet.mockClear();
    fireEvent.click(noteMark);
    expect(rightPanelCollapsedOf(useShell.getState().doc, SCREENING_RIGHT_PANEL_ZONE)).toBe(false);
    expect(useShell.getState().screeningTab).toBe("activity");
    expect(mocks.shellSet).toHaveBeenCalledTimes(1);

    // Question tack while Activity is active still expands the collapsed right panel.
    act(() => {
      setScreeningTab("activity");
      setRightPanelCollapsed(SCREENING_RIGHT_PANEL_ZONE, true);
    });
    mocks.shellSet.mockClear();
    fireEvent.click(questionMark);
    expect(rightPanelCollapsedOf(useShell.getState().doc, SCREENING_RIGHT_PANEL_ZONE)).toBe(false);
    expect(useShell.getState().screeningTab).toBe("activity");
    expect(mocks.shellSet).toHaveBeenCalledTimes(1);

    // Question tack while Versions is active switches to Briefs and expands the panel.
    act(() => {
      setScreeningTab("versions");
      setRightPanelCollapsed(SCREENING_RIGHT_PANEL_ZONE, true);
    });
    mocks.shellSet.mockClear();
    fireEvent.click(questionMark);
    expect(rightPanelCollapsedOf(useShell.getState().doc, SCREENING_RIGHT_PANEL_ZONE)).toBe(false);
    expect(useShell.getState().screeningTab).toBe("briefs");
    expect(mocks.shellSet).toHaveBeenCalledTimes(1);

    // Change bar opens Activity and expands the collapsed right panel.
    act(() => {
      setScreeningTab("briefs");
      setRightPanelCollapsed(SCREENING_RIGHT_PANEL_ZONE, true);
    });
    mocks.shellSet.mockClear();
    fireEvent.click(changeBar);
    expect(rightPanelCollapsedOf(useShell.getState().doc, SCREENING_RIGHT_PANEL_ZONE)).toBe(false);
    expect(useShell.getState().screeningTab).toBe("activity");
    expect(mocks.shellSet).toHaveBeenCalledTimes(1);
  });

  it("switches tabs without writing shell.json when the right panel is already expanded", () => {
    setupMarks();
    render(
      <ShortcutBindingsProvider overrides={{}}>
        <ScreeningLanes />
      </ShortcutBindingsProvider>,
    );

    act(() => setScreeningTab("versions"));
    mocks.shellSet.mockClear();

    fireEvent.click(screen.getByRole("button", { name: /^Agent question at / }));
    expect(useShell.getState().screeningTab).toBe("briefs");
    expect(mocks.shellSet).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("lane-change"));
    expect(useShell.getState().screeningTab).toBe("activity");
    expect(mocks.shellSet).not.toHaveBeenCalled();
  });
});

describe("BriefCard status overflow CSS contract", () => {
  it("allows .brief-card-status to shrink and truncate long untrusted client names", () => {
    const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");
    const statusRule = shellCss.match(/\.brief-card-status\s*\{[^}]*\}/s)?.[0] ?? "";

    expect(statusRule).not.toMatch(/flex\s*:\s*none\b/);
    expect(statusRule).toMatch(/flex\s*:\s*0\s+1\s+auto/);
    expect(statusRule).toContain("min-width: 0");
    expect(statusRule).toContain("max-width: 100%");
    expect(statusRule).toContain("overflow: hidden");
    expect(statusRule).toContain("text-overflow: ellipsis");
    expect(statusRule).toContain("white-space: nowrap");
  });
});
