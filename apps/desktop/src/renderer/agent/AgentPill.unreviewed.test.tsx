// @vitest-environment jsdom
// Unreviewed agent changes on the header's agent pill and inside its popover
// (ADR 0115, ADR 0169, ADR 0170): live review-store subscription, compact badge
// across absent/ready/working/offline states, tooltip count, popover "Review
// changes" action jumping to Directing → Activity → Changes, fallback routing,
// Russian localization, and narrow-header squeeze guard.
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
  within,
} from "@testing-library/react";

import type { AgentConnectionSnapshot } from "../../shared/agent-activity";
import type { Change, ReviewView } from "../../shared/review";
import { registerCommandProvider } from "../commands/registry";
import i18n from "../i18n";
import type { AgentPresence } from "./presence";

const mocks = vi.hoisted(() => ({
  presence: null as AgentPresence | null,
  invoke: vi.fn(),
}));

vi.mock("@/bridge/ipc", () => ({ invoke: mocks.invoke }));
vi.mock("@/bridge/events", () => ({
  listen: vi.fn(async () => () => {}),
}));
vi.mock("./presence", async (importActual) => ({
  ...(await importActual<typeof import("./presence")>()),
  useAgentPresence: () => mocks.presence,
}));
vi.mock("../state/briefsStore", async (importActual) => ({
  ...(await importActual<typeof import("../state/briefsStore")>()),
  useBriefsConsumer: () => {},
}));
vi.mock("../components/WindowControls", () => ({ WindowControls: () => null }));

import { AppMenuBar } from "../app/AppMenuBar";
import { useAgentActivity } from "./activityStore";
import { AgentPill } from "./AgentPill";
import { resetReviewForTests, useReview } from "./reviewStore";

const here = dirname(fileURLToPath(import.meta.url));
const cleanups: Array<() => void> = [];

const READY_EMPTY: AgentConnectionSnapshot = {
  available: true,
  url: "http://127.0.0.1:4711/mcp",
  connections: [],
};

const READY_ONE: AgentConnectionSnapshot = {
  available: true,
  url: "http://127.0.0.1:4711/mcp",
  connections: [
    {
      id: "conn-1",
      client: "Agent Alpha",
      version: "2.1",
      connected_at: "2026-12-12T08:00:00Z",
      last_activity_at: "2026-12-12T08:15:30Z",
    },
  ],
};

const OFFLINE: AgentConnectionSnapshot = {
  available: false,
  url: "",
  connections: [],
};

let baselineRevision = 0;

function makeChange(id: `Layer:${string}`): Change {
  return {
    id,
    class: "modified",
    composition_id: "root",
    details: [],
    ranges: [],
  };
}

function makeReviewView(count: number): ReviewView {
  const unreviewed = Array.from({ length: count }, (_, index) =>
    makeChange(`Layer:clip-${index + 1}`),
  );
  return {
    version: { session: 1, revision: 1, baseline_revision: ++baselineRevision },
    content_revision: baselineRevision,
    has_baseline: true,
    unreviewed,
    user: [],
    user_count: 0,
    decorations: [],
  };
}

function seedUnreviewed(count: number): void {
  act(() => {
    useReview.getState().apply(makeReviewView(count));
  });
}

const settle = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  baselineRevision = 0;
  resetReviewForTests();
  mocks.presence = null;
  mocks.invoke.mockReset().mockImplementation((channel: string) => {
    if (channel === "agent_connections") return Promise.resolve(READY_EMPTY);
    if (channel === "review_view") return Promise.resolve(makeReviewView(0));
    return Promise.resolve(null);
  });
  useAgentActivity.setState({
    snapshot: null,
    ready: false,
    expanded: {},
    filter: "all",
    anchor: null,
    following: true,
    tab: "activity",
  });
});

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  cleanup();
  resetReviewForTests();
});

describe("AgentPill unreviewed changes", () => {
  it("subscribes to review_view on mount and surfaces the unreviewed badge across absent, ready, working, and offline states", async () => {
    render(
      <AppMenuBar
        pong="pong"
        projectName="Rough cut"
        onOpenAgent={() => {}}
        onOpenChanges={() => {}}
        onOpenAgentSettings={() => {}}
      />,
    );
    await settle();

    // Mounting the header pill subscribes to review_view directly so the count
    // stays live independently of any bottom bar.
    expect(mocks.invoke).toHaveBeenCalledWith(
      "review_view",
      expect.objectContaining({ include_user: false }),
    );

    const pill = screen.getByTestId("agent-pill");
    expect(pill.hasAttribute("data-unreviewed")).toBe(false);
    expect(screen.queryByTestId("agent-pill-review")).toBeNull();

    // Absent state + 1 unreviewed change.
    seedUnreviewed(1);
    expect(pill.dataset.state).toBe("absent");
    expect(pill.getAttribute("data-unreviewed")).toBe("1");
    expect(screen.getByTestId("agent-pill-review").textContent).toBe(
      "1 to review",
    );
    expect(pill.getAttribute("title")).toContain("1 unreviewed agent change");

    // Ready state + 2 unreviewed changes.
    cleanup();
    mocks.invoke.mockImplementation((channel: string) => {
      if (channel === "agent_connections") return Promise.resolve(READY_ONE);
      if (channel === "review_view") return Promise.resolve(makeReviewView(2));
      return Promise.resolve(null);
    });
    render(<AgentPill onOpenSettings={() => {}} />);
    await settle();
    expect(screen.getByTestId("agent-pill").dataset.state).toBe("ready");
    expect(screen.getByTestId("agent-pill-review").textContent).toBe(
      "2 to review",
    );
    expect(screen.getByTestId("agent-pill").getAttribute("title")).toContain(
      "2 unreviewed agent changes",
    );

    // Working state preserves the badge alongside session details.
    cleanup();
    mocks.presence = {
      state: "working",
      session_id: "session-1",
      client: "Agent Alpha",
      connection_id: "conn-1",
      place: null,
      step: "split_layer",
    };
    render(<AgentPill onOpenSettings={() => {}} />);
    await settle();
    expect(screen.getByTestId("agent-pill").dataset.state).toBe("working");
    expect(screen.getByTestId("agent-pill-review").textContent).toBe(
      "2 to review",
    );

    // Offline state still surfaces unreviewed changes waiting for review.
    cleanup();
    mocks.presence = null;
    mocks.invoke.mockImplementation((channel: string) => {
      if (channel === "agent_connections") return Promise.resolve(OFFLINE);
      if (channel === "review_view") return Promise.resolve(makeReviewView(2));
      return Promise.resolve(null);
    });
    render(<AgentPill onOpenSettings={() => {}} />);
    await settle();
    expect(screen.getByTestId("agent-pill").dataset.state).toBe("offline");
    expect(screen.getByTestId("agent-pill-review").textContent).toBe(
      "2 to review",
    );

    // Clearing unreviewed changes removes the badge and data attribute.
    seedUnreviewed(0);
    expect(screen.getByTestId("agent-pill").hasAttribute("data-unreviewed")).toBe(
      false,
    );
    expect(screen.queryByTestId("agent-pill-review")).toBeNull();
  });

  it("shows the unreviewed review section inside AgentPillPopover and opens Changes on click", async () => {
    const onOpen = vi.fn();
    const onOpenChanges = vi.fn();
    render(
      <AgentPill
        onOpen={onOpen}
        onOpenChanges={onOpenChanges}
        onOpenSettings={() => {}}
      />,
    );
    await settle();

    // Popover omits the review section when nothing awaits review.
    fireEvent.click(screen.getByTestId("agent-pill"));
    let popover = await screen.findByTestId("agent-pill-popover");
    expect(within(popover).queryByTestId("agent-popover-review")).toBeNull();

    // Unreviewed changes appear live while the popover is open.
    seedUnreviewed(3);
    const reviewSection = within(popover).getByTestId("agent-popover-review");
    expect(within(reviewSection).getByText("3 to review")).toBeTruthy();
    expect(
      within(reviewSection).getByText(
        "What agents changed since you last approved",
      ),
    ).toBeTruthy();

    fireEvent.click(within(reviewSection).getByTestId("agent-popover-review-button"));
    expect(useAgentActivity.getState().tab).toBe("changes");
    expect(onOpenChanges).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.queryByTestId("agent-pill-popover")).toBeNull();

    // Reopening after unreviewed drops to 0 hides the review section again.
    seedUnreviewed(0);
    fireEvent.click(screen.getByTestId("agent-pill"));
    popover = await screen.findByTestId("agent-pill-popover");
    expect(within(popover).queryByTestId("agent-popover-review")).toBeNull();
  });

  it("falls back from onOpenChanges to onOpen and then to the openAgentPanel command", async () => {
    // 1. Falls back to `onOpen` when `onOpenChanges` is omitted.
    const onOpen = vi.fn();
    render(<AgentPill onOpen={onOpen} onOpenSettings={() => {}} />);
    await settle();
    seedUnreviewed(1);

    fireEvent.click(screen.getByTestId("agent-pill"));
    let popover = await screen.findByTestId("agent-pill-popover");
    fireEvent.click(within(popover).getByTestId("agent-popover-review-button"));
    expect(useAgentActivity.getState().tab).toBe("changes");
    expect(onOpen).toHaveBeenCalledTimes(1);

    // 2. Falls back to `openAgentPanel` when both callbacks are omitted.
    cleanup();
    useAgentActivity.setState({ tab: "activity" });
    const openAgentPanel = vi.fn();
    cleanups.push(
      registerCommandProvider(() => [
        { id: "openAgentPanel", run: openAgentPanel } as never,
      ]),
    );

    render(<AgentPill onOpenSettings={() => {}} />);
    await settle();
    seedUnreviewed(2);

    fireEvent.click(screen.getByTestId("agent-pill"));
    popover = await screen.findByTestId("agent-pill-popover");
    fireEvent.click(within(popover).getByTestId("agent-popover-review-button"));
    expect(useAgentActivity.getState().tab).toBe("changes");
    expect(openAgentPanel).toHaveBeenCalledTimes(1);
  });

  it("localizes unreviewed badge, tooltip, and popover button in Russian", async () => {
    await i18n.changeLanguage("ru-RU");
    render(<AgentPill onOpenChanges={() => {}} onOpenSettings={() => {}} />);
    await settle();
    seedUnreviewed(2);

    const pill = screen.getByTestId("agent-pill");
    expect(screen.getByTestId("agent-pill-review").textContent).toBe(
      "На проверку: 2",
    );
    expect(pill.getAttribute("title")).toContain(
      "2 непроверенных изменения агента",
    );

    fireEvent.click(pill);
    const popover = await screen.findByTestId("agent-pill-popover");
    const reviewButton = within(popover).getByTestId(
      "agent-popover-review-button",
    );
    expect(reviewButton.textContent).toBe("Проверить");
  });

  it("guards the expanded unreviewed pill width against tight header squeeze in shell.css", () => {
    const shellCss = readFileSync(
      resolve(here, "../styles/shell.css"),
      "utf8",
    );
    expect(shellCss).toContain(
      '.app-header:not([data-squeeze~="tight"]) .agent-pill[data-unreviewed]',
    );
  });
});
