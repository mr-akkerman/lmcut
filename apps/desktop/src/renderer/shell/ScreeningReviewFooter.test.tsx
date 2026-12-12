// @vitest-environment jsdom
// Directing's pinned Approve all / Revert all footer (ADR 0170): visibility
// gated on `unreviewed > 0` across all right-panel tabs and collapse/expand,
// single-home replacement of `Activity ▸ Changes` toolbar actions, whole-review
// approval and revert with `HistoryLocked` and re-entrancy guards, stale-view
// notice routing without duplication, focus handoff (ADR 0041), en-US / ru-RU
// localization, and CSS token contracts.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

import i18n from "../i18n";
import type { AgentActivitySnapshot } from "../../shared/agent-activity";
import type { Change, ReviewView } from "../../shared/review";
import { shellDocumentDefaults, type ShellDocument } from "../../shared/shell";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listeners: new Map<string, (e: { payload: unknown }) => void>(),
  refreshBriefReview: vi.fn(async () => {}),
}));

vi.mock("@/bridge/ipc", () => ({ invoke: mocks.invoke }));
vi.mock("@/bridge/events", () => ({
  listen: vi.fn(
    async (name: string, fn: (e: { payload: unknown }) => void) => {
      mocks.listeners.set(name, fn);
      return () => {
        mocks.listeners.delete(name);
      };
    },
  ),
}));
vi.mock("../preview/PreviewSurface", async () => {
  const { forwardRef } = await import("react");
  return {
    PreviewSurface: forwardRef(function Stub() {
      return <canvas data-testid="player" />;
    }),
  };
});
vi.mock("../agent/AgentConnectHint", () => ({
  AgentConnectBanner: () => null,
  AgentConnectHint: () => null,
  AgentConnectDialog: () => null,
}));
vi.mock("../settings/AgentSection", () => ({ AgentSection: () => null }));
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, useBriefsConsumer: () => {} };
});
vi.mock("../state/briefReviewStore", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("../state/briefReviewStore")>();
  return {
    ...real,
    useBriefReviewConsumer: () => {},
    refreshBriefReview: mocks.refreshBriefReview,
  };
});
vi.mock("../state/historyStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/historyStore")>();
  return {
    ...real,
    wireHistoryStore: async () => () => {},
    refreshHistoryView: async () => {},
  };
});

import { useAgentActivity } from "../agent/activityStore";
import { resetReviewForTests, useReview } from "../agent/reviewStore";
import { useBriefs } from "../state/briefsStore";
import { useHistoryStore } from "../state/historyStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import { ScreeningMode } from "./ScreeningMode";
import {
  resetShellForTests,
  SCREENING_RIGHT_PANEL_ZONE,
  SCREENING_TABPANEL_ID,
  setRightPanelCollapsed,
  setScreeningTab,
} from "./shellStore";

const here = dirname(fileURLToPath(import.meta.url));
const S = 1_000_000;

function makeChange(
  id: Change["id"],
  cls: Change["class"] = "added",
): Change {
  return {
    id,
    class: cls,
    composition_id: ROOT_ID,
    details: [],
    ranges: [
      { composition_id: ROOT_ID, track_id: null, t_start_us: 0, t_end_us: S },
    ],
  };
}

function makeView(
  over: {
    session?: number;
    revision?: number;
    baseline?: number;
    unreviewed?: Change[];
    user?: Change[];
    hasBaseline?: boolean;
  } = {},
): ReviewView {
  const unreviewed = over.unreviewed ?? [makeChange("Layer:agent-1")];
  const user = over.user ?? [];
  return {
    version: {
      session: over.session ?? 1,
      revision: over.revision ?? 1,
      baseline_revision: over.baseline ?? 1,
    },
    content_revision: over.revision ?? 1,
    has_baseline: over.hasBaseline ?? true,
    unreviewed,
    user,
    user_count: user.length,
    decorations: [],
  };
}

function snapshotWithLock(lockReason: string | null): AgentActivitySnapshot {
  return {
    workspace_id: "ws-1",
    revision: 1,
    session: null,
    sessions: [],
    activities: [],
    evicted: 0,
    lock_reason: lockReason,
    checkpoints: [],
    tacks: [],
  };
}

function calls(channel: string): unknown[] {
  return mocks.invoke.mock.calls
    .filter(([c]) => c === channel)
    .map(([, args]) => args);
}

let currentView: ReviewView = makeView({ unreviewed: [] });

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  resetShellForTests();
  resetReviewForTests();
  mocks.listeners.clear();
  mocks.refreshBriefReview.mockReset().mockResolvedValue(undefined);
  currentView = makeView({ unreviewed: [] });
  mocks.invoke.mockReset().mockImplementation(
    async (channel: string, args?: { doc?: ShellDocument; include_user?: boolean }) => {
      if (channel === "review_view") {
        return args?.include_user
          ? currentView
          : { ...currentView, user: [] };
      }
      if (channel === "review_approve_all" || channel === "review_revert_all") {
        const next = makeView({
          revision: currentView.version.revision + 1,
          baseline:
            currentView.version.baseline_revision +
            (channel === "review_approve_all" ? 1 : 0),
          unreviewed: [],
          user: currentView.user,
        });
        currentView = next;
        return {
          applied: true,
          view: args?.include_user ? next : { ...next, user: [] },
        };
      }
      if (channel === "shell_get") return shellDocumentDefaults();
      if (channel === "shell_set") return args?.doc ?? shellDocumentDefaults();
      return { available: true, url: "", connections: [] };
    },
  );
  act(() => {
    useProjectStore.getState().apply(
      summaryFixture({
        root: { duration_us: 4 * S, fps_num: 25, fps_den: 1 },
      }),
    );
    useBriefs.setState({ briefs: [], loaded: true });
    useHistoryStore.setState({ ready: true, view: null });
    useAgentActivity.setState({
      snapshot: snapshotWithLock(null),
      ready: true,
      tab: "activity",
      expanded: {},
    });
  });
});

afterEach(() => {
  cleanup();
  act(() => {
    resetReviewForTests();
    resetShellForTests();
    useBriefs.setState({ briefs: [], loaded: false });
    useHistoryStore.setState({ ready: false, view: null });
    useAgentActivity.setState({ snapshot: null, ready: false, tab: "activity" });
    useProjectStore.getState().apply(null);
  });
});

describe("ScreeningMode pinned Approve all / Revert all footer", () => {
  it("omits the footer while unreviewed is 0, shows it pinned below the body across all tabs when unreviewed > 0 (even with no clips), and hides on collapse", async () => {
    act(() => setScreeningTab("briefs"));
    const { rerender } = render(<ScreeningMode hasContent={false} />);

    // No unreviewed changes -> RightPanel omits the footer wrapper entirely.
    await waitFor(() => expect(calls("review_view").length).toBeGreaterThan(0));
    expect(screen.queryByTestId("right-panel-footer")).toBeNull();
    expect(screen.queryByTestId("screening-review-footer")).toBeNull();

    // Unreviewed change lands (even with hasContent={false}, e.g. agent deleted the only clip).
    act(() => {
      useReview.getState().apply(
        makeView({ revision: 2, unreviewed: [makeChange("Layer:removed", "removed")] }),
      );
    });

    const panel = screen.getByTestId("screening-column");
    const tabpanel = document.getElementById(SCREENING_TABPANEL_ID)!;
    const footerSlot = within(panel).getByTestId("right-panel-footer");
    expect(
      tabpanel.compareDocumentPosition(footerSlot) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);

    const approveBtn = within(footerSlot).getByRole("button", {
      name: "Approve all",
    });
    const revertBtn = within(footerSlot).getByRole("button", {
      name: "Revert all",
    });
    expect(
      approveBtn.compareDocumentPosition(revertBtn) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);

    // Persists across Versions and Activity tabs.
    act(() => setScreeningTab("versions"));
    expect(within(panel).getByTestId("screening-review-footer")).toBeTruthy();

    act(() => setScreeningTab("activity"));
    expect(within(panel).getByTestId("screening-review-footer")).toBeTruthy();

    // Collapsing hides the footer; expanding restores it.
    act(() => setRightPanelCollapsed(SCREENING_RIGHT_PANEL_ZONE, true));
    expect(screen.queryByTestId("right-panel-footer")).toBeNull();

    act(() => setRightPanelCollapsed(SCREENING_RIGHT_PANEL_ZONE, false));
    rerender(<ScreeningMode hasContent={false} />);
    expect(within(panel).getByTestId("screening-review-footer")).toBeTruthy();
  });

  it("replaces whole-review buttons in Activity > Changes so only one Approve all and Revert all exist in Directing", async () => {
    currentView = makeView({
      revision: 2,
      unreviewed: [makeChange("Layer:a")],
      user: [makeChange("Layer:mine", "modified")],
    });
    act(() => {
      setScreeningTab("activity");
      useAgentActivity.setState({ tab: "changes" });
    });

    render(<ScreeningMode hasContent />);
    await waitFor(() =>
      expect(screen.getByTestId("screening-review-footer")).toBeTruthy(),
    );

    // Exactly one Approve all and one Revert all across the entire screen, both in the pinned footer.
    const approveButtons = screen.getAllByRole("button", { name: "Approve all" });
    const revertButtons = screen.getAllByRole("button", { name: "Revert all" });
    expect(approveButtons).toHaveLength(1);
    expect(revertButtons).toHaveLength(1);
    const footer = screen.getByTestId("right-panel-footer");
    expect(footer.contains(approveButtons[0]!)).toBe(true);
    expect(footer.contains(revertButtons[0]!)).toBe(true);

    // ChangesTab toolbar retains only the user-changes filter.
    const toolbar = document.querySelector(".agent-changes .agent-activity-toolbar")!;
    expect(toolbar.textContent).toBe("Show my changes (1)");

    // With no user changes and no stale notice, ChangesTab omits its toolbar altogether.
    act(() => {
      useReview
        .getState()
        .apply(makeView({ revision: 3, unreviewed: [makeChange("Layer:a")], user: [] }));
    });
    expect(document.querySelector(".agent-changes .agent-activity-toolbar")).toBeNull();
  });

  it("approves all and reverts all against the held view, respects HistoryLocked, and prevents concurrent submits", async () => {
    currentView = makeView({ revision: 2, baseline: 1 });
    act(() => setScreeningTab("briefs"));
    render(<ScreeningMode hasContent />);
    await waitFor(() =>
      expect(screen.getByTestId("screening-review-footer")).toBeTruthy(),
    );

    // HistoryLocked disables Revert all with accessible reason, while Approve all stays enabled.
    act(() => {
      useAgentActivity.setState({
        snapshot: snapshotWithLock("Agent working on brief"),
      });
    });
    const approveBtn = screen.getByTestId("screening-review-approve-all") as HTMLButtonElement;
    const revertBtn = screen.getByTestId("screening-review-revert-all") as HTMLButtonElement;
    expect(revertBtn.disabled).toBe(true);
    expect(revertBtn.title).toBe("History is locked — unlock it to revert");
    const describedBy = revertBtn.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)?.textContent).toBe(
      "History is locked — unlock it to revert",
    );
    expect(approveBtn.disabled).toBe(false);

    // Unlocking re-enables Revert all and clears the lock description.
    act(() => {
      useAgentActivity.setState({ snapshot: snapshotWithLock(null) });
    });
    expect(revertBtn.disabled).toBe(false);
    expect(revertBtn.hasAttribute("aria-describedby")).toBe(false);
    expect(revertBtn.title).toBe(
      "Restore the project to the review baseline, your own changes since included. Undo brings it all back.",
    );

    // Re-entrant clicks while in flight invoke review_revert_all only once.
    let resolveRevert!: (value: unknown) => void;
    mocks.invoke.mockImplementationOnce(
      () =>
        new Promise((res) => {
          resolveRevert = res;
        }),
    );
    fireEvent.click(revertBtn, { detail: 1 });
    fireEvent.click(revertBtn, { detail: 1 });
    fireEvent.click(approveBtn, { detail: 1 });
    expect(calls("review_revert_all")).toHaveLength(1);
    expect(calls("review_approve_all")).toHaveLength(0);
    expect(approveBtn.disabled).toBe(true);
    expect(revertBtn.disabled).toBe(true);

    const emptyAfterRevert = makeView({ revision: 3, baseline: 1, unreviewed: [] });
    currentView = emptyAfterRevert;
    await act(async () => {
      resolveRevert({ applied: true, view: emptyAfterRevert });
    });
    await waitFor(() =>
      expect(screen.queryByTestId("right-panel-footer")).toBeNull(),
    );
    expect(mocks.refreshBriefReview).toHaveBeenCalled();

    // New unreviewed change appears -> Approve all settles it and removes the footer.
    const nextPending = makeView({
      revision: 4,
      baseline: 1,
      unreviewed: [makeChange("Layer:agent-2")],
    });
    currentView = nextPending;
    act(() => {
      useReview.getState().apply(nextPending);
    });
    const approveAgain = screen.getByTestId("screening-review-approve-all");
    fireEvent.click(approveAgain, { detail: 1 });
    await waitFor(() =>
      expect(calls("review_approve_all")).toEqual([
        {
          version: { session: 1, revision: 4, baseline_revision: 1 },
          include_user: false,
        },
      ]),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("right-panel-footer")).toBeNull(),
    );
  });

  it("shows stale-view feedback in the footer off ChangesTab, avoids duplication on ChangesTab, and clears stale state when review empties", async () => {
    currentView = makeView({ revision: 2, baseline: 1 });
    act(() => setScreeningTab("briefs"));
    render(<ScreeningMode hasContent />);
    await waitFor(() =>
      expect(screen.getByTestId("screening-review-footer")).toBeTruthy(),
    );

    const movedView = makeView({
      revision: 3,
      baseline: 1,
      unreviewed: [makeChange("Layer:agent-1"), makeChange("Layer:agent-2")],
    });
    currentView = movedView;
    mocks.invoke.mockImplementationOnce(async () => ({
      applied: false,
      view: movedView,
    }));

    fireEvent.click(screen.getByTestId("screening-review-approve-all"), { detail: 1 });
    const footer = screen.getByTestId("screening-review-footer");
    const staleInFooter = await within(footer).findByRole("status");
    expect(staleInFooter.textContent).toBe("Nothing approved: the list changed");
    expect(staleInFooter.title).toBe(
      "The changes were updated — review again. Nothing was approved.",
    );

    // Switching to Activity > Changes hands the stale notice to ChangesTab without duplicating it in the footer.
    act(() => {
      setScreeningTab("activity");
      useAgentActivity.setState({ tab: "changes" });
    });
    expect(within(screen.getByTestId("screening-review-footer")).queryByRole("status")).toBeNull();
    const toolbarStale = document.querySelector<HTMLElement>(
      ".agent-changes .agent-changes-stale",
    );
    expect(toolbarStale?.textContent).toBe("Nothing approved: the list changed");

    // Once unreviewed drops to 0 (e.g. settled elsewhere), stale state clears and does not ghost onto later changes.
    act(() => {
      useReview.getState().apply(makeView({ revision: 4, baseline: 2, unreviewed: [] }));
    });
    expect(useReview.getState().actionStale).toBeNull();
    act(() => {
      setScreeningTab("briefs");
      useReview
        .getState()
        .apply(makeView({ revision: 5, baseline: 2, unreviewed: [makeChange("Layer:new")] }));
    });
    expect(within(screen.getByTestId("screening-review-footer")).queryByRole("status")).toBeNull();
  });

  it("releases focus on pointer click and returns focus to #screening-tabpanel after keyboard settlement unmounts the footer", async () => {
    currentView = makeView({ revision: 2, baseline: 1 });
    act(() => setScreeningTab("briefs"));
    render(<ScreeningMode hasContent />);
    await waitFor(() =>
      expect(screen.getByTestId("screening-review-footer")).toBeTruthy(),
    );

    // Pointer click blurs immediately so focus does not linger while settling or on stale refusal.
    const movedView = makeView({
      revision: 3,
      baseline: 1,
      unreviewed: [makeChange("Layer:agent-1")],
    });
    currentView = movedView;
    mocks.invoke.mockImplementationOnce(async () => ({
      applied: false,
      view: movedView,
    }));
    const approveBtn = screen.getByTestId(
      "screening-review-approve-all",
    ) as HTMLButtonElement;
    approveBtn.focus();
    expect(document.activeElement).toBe(approveBtn);
    fireEvent.click(approveBtn, { detail: 1 });
    expect(document.activeElement).not.toBe(approveBtn);
    await waitFor(() => {
      expect(
        within(screen.getByTestId("screening-review-footer")).getByRole("status"),
      ).toBeTruthy();
      expect(approveBtn.disabled).toBe(false);
    });

    // Keyboard activation that empties unreviewed hands dropped focus to #screening-tabpanel.
    approveBtn.focus();
    expect(document.activeElement).toBe(approveBtn);
    fireEvent.click(approveBtn, { detail: 0 });
    await waitFor(() =>
      expect(screen.queryByTestId("right-panel-footer")).toBeNull(),
    );
    expect(document.activeElement).toBe(document.getElementById(SCREENING_TABPANEL_ID));
  });

  it("localizes footer group and buttons in ru-RU and satisfies shell.css token contracts", async () => {
    currentView = makeView({ revision: 2, baseline: 1 });
    await i18n.changeLanguage("ru-RU");
    act(() => {
      setScreeningTab("briefs");
      useAgentActivity.setState({ snapshot: snapshotWithLock("Сессия агента") });
    });

    render(<ScreeningMode hasContent />);
    const footer = await screen.findByRole("group", { name: "Действия ревью" });
    expect(
      within(footer).getByRole("button", { name: "Принять всё" }),
    ).toBeTruthy();
    const revertRu = within(footer).getByRole("button", {
      name: "Откатить всё",
    }) as HTMLButtonElement;
    expect(revertRu.disabled).toBe(true);
    expect(revertRu.title).toBe(
      "История заблокирована — разблокируйте её, чтобы откатить",
    );

    // CSS contracts: equal-width flex buttons sized with --ui-px, no uppercase/--font-display.
    const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");
    const btnRule =
      shellCss.match(
        /\.screening-review-footer-actions\s*>\s*\.screening-review-footer-btn\s*\{[^}]*\}/s,
      )?.[0] ?? "";
    expect(btnRule).toContain("flex: 1 1 0;");
    expect(btnRule).toContain("var(--ui-px)");
    expect(btnRule).toContain("overflow: hidden;");
    expect(btnRule).not.toContain("--font-display");
    expect(btnRule).not.toContain("uppercase");
  });
});
