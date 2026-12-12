// @vitest-environment jsdom
// Screening's Briefs tab: a card per brief with its status word, place, text
// and the agent's reply marked as the agent's; a card press selects the brief
// and seeks to it, a selection made elsewhere scrolls its card into view; the
// user's writes go to the store and a refusal shows on the card; an agent
// question is answered at its place and lists its answers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import i18n from "../i18n";
import { useAgentActivity } from "../agent/activityStore";
import { selectBrief, selectedBriefId } from "../state/briefSelectionStore";
import { useBriefs } from "../state/briefsStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type { AgentActivitySnapshot, TackView } from "../../shared/agent-activity";
import type { BriefPlace, BriefView } from "../../shared/brief";
import { BriefColumn } from "./BriefColumn";

const mocks = vi.hoisted(() => ({
  editBrief: vi.fn(),
  setBriefStatus: vi.fn(),
  deleteBrief: vi.fn(),
  answerTack: vi.fn(),
  seekToClamped: vi.fn(),
  copyBriefPointer: vi.fn(),
}));
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return {
    ...real,
    useBriefsConsumer: () => {},
    editBrief: mocks.editBrief,
    setBriefStatus: mocks.setBriefStatus,
    deleteBrief: mocks.deleteBrief,
    answerTack: mocks.answerTack,
  };
});
vi.mock("../state/navigation", () => ({ seekToClamped: mocks.seekToClamped }));
vi.mock("../commands/pointerCommands", async (importOriginal) => {
  const real = await importOriginal<typeof import("../commands/pointerCommands")>();
  return { ...real, copyBriefPointer: mocks.copyBriefPointer };
});

const FRAME = 40_000;

function brief(id: string, place: BriefPlace, over: Partial<BriefView> = {}): BriefView {
  const t = "t_us" in place ? place.t_us : null;
  const end = place.kind === "range" ? place.end_t_us : null;
  return {
    id, text: `text ${id}`, place, status: "open", revision: 1, reply: null, reply_to: null, reverts: null,
    created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
    placed: true, composition_id: place.composition_id, t_us: t, end_t_us: end,
    ...over,
  };
}

const frame = (t_us: number): BriefPlace => ({ kind: "frame", composition_id: ROOT_ID, t_us, follow: null });

function question(id: string, over: Partial<TackView> = {}): TackView {
  return {
    id, session_id: null, connection_id: "c", client: "Test agent", activity_id: "a", kind: "question",
    label: "Keep the breath?", body: "The pause runs long.", status: "open",
    range: { composition_id: ROOT_ID, t_us: 2 * FRAME, end_t_us: null },
    created_at: "2026-01-01T00:00:00Z", composition_id: ROOT_ID, t_us: 2 * FRAME, end_t_us: null, outdated: false, follows: null,
    answered_by: [],
    ...over,
  };
}

function setBriefs(briefs: BriefView[]) {
  act(() => useBriefs.setState({ briefs, loaded: true }));
}

function setTacks(tacks: TackView[]) {
  act(() => useAgentActivity.setState({ snapshot: { tacks } as unknown as AgentActivitySnapshot }));
}

const card = (n: number) => screen.getByRole("button", { name: new RegExp(`^Brief ${n},`) }).closest("li")!;

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  for (const m of Object.values(mocks)) m.mockReset();
  act(() => useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 100 * FRAME, fps_num: 25, fps_den: 1 } })));
});

afterEach(() => {
  cleanup();
  act(() => {
    selectBrief(null);
    useBriefs.setState({ briefs: [], loaded: false });
    useAgentActivity.setState({ snapshot: null });
    useProjectStore.getState().apply(null);
  });
});

describe("the brief column", () => {
  it("shows an empty state that points at the new-brief key and inline bar", () => {
    setBriefs([]);
    render(<BriefColumn />);
    expect(screen.getByText("No briefs yet")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/brief bar below the lane strip/);
  });

  it("shows each brief's number, status word, place, text and the agent's reply as the agent's", () => {
    setBriefs([
      brief("a", frame(FRAME), { status: "taken" }),
      brief("b", frame(2 * FRAME), {
        status: "done",
        reply: { text: "Warmed it up.", by: { session_id: "s", connection_id: "c", client: "Test agent" }, at: "x", stale: true },
      }),
      brief("c", frame(0), { status: "closed", placed: false }),
    ]);
    render(<BriefColumn />);
    expect(screen.getByRole("list", { name: "Briefs and agent questions" })).toBeTruthy();
    expect(within(card(1)).getByText("Agent working")).toBeTruthy();
    const second = card(2);
    expect(within(second).getByText("Check it")).toBeTruthy();
    expect(within(second).getByText("text b")).toBeTruthy();
    expect(within(second).getByText("Agent reply · Test agent")).toBeTruthy();
    expect(within(second).getByText("Warmed it up.")).toBeTruthy();
    expect(within(second).getByText(/Out of date/)).toBeTruthy();
    const third = card(3);
    expect(within(third).getByText("Closed")).toBeTruthy();
    expect(within(third).getByText("Place lost")).toBeTruthy();
    // No list of changes: the brief-changes source does not exist yet.
    expect(second.querySelector(".brief-card-changes")).toBeNull();
  });

  it("selects the brief and seeks to its place on a card press; a lost place selects without seeking", () => {
    setBriefs([brief("a", frame(3 * FRAME)), brief("lost", frame(FRAME), { placed: false })]);
    render(<BriefColumn />);
    fireEvent.click(screen.getByRole("button", { name: /^Brief 1,/ }));
    expect(selectedBriefId()).toBe("a");
    expect(mocks.seekToClamped).toHaveBeenCalledWith(3 * FRAME);
    expect(screen.getByRole("button", { name: /^Brief 1,/ }).getAttribute("aria-pressed")).toBe("true");
    mocks.seekToClamped.mockClear();
    fireEvent.click(screen.getByRole("button", { name: /^Brief 2,/ }));
    expect(selectedBriefId()).toBe("lost");
    expect(mocks.seekToClamped).not.toHaveBeenCalled();
  });

  it("brings the card of a brief selected elsewhere into view and marks it, without seeking", () => {
    setBriefs([brief("a", frame(0)), brief("b", frame(FRAME))]);
    const scrolled: Element[] = [];
    const proto = HTMLElement.prototype as HTMLElement & { scrollIntoView?: (arg?: unknown) => void };
    const before = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element) { scrolled.push(this); };
    try {
      render(<BriefColumn />);
      act(() => selectBrief("b"));
      expect(scrolled.at(-1)).toBe(card(2));
      expect(card(2).hasAttribute("data-selected")).toBe(true);
      expect(card(1).hasAttribute("data-selected")).toBe(false);
      expect(mocks.seekToClamped).not.toHaveBeenCalled();
    } finally {
      proto.scrollIntoView = before;
    }
  });

  it("edits the text, closes and reopens through the store, and shows a refusal on the card", async () => {
    setBriefs([brief("a", frame(0), { status: "done" })]);
    mocks.editBrief.mockResolvedValue(undefined);
    mocks.setBriefStatus.mockResolvedValue(undefined);
    render(<BriefColumn />);
    fireEvent.click(within(card(1)).getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Brief text" }), { target: { value: "  New words  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.editBrief).toHaveBeenCalledWith("a", { text: "New words" }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Brief text" })).toBeNull());

    fireEvent.click(within(card(1)).getByRole("button", { name: "Reopen" }));
    await waitFor(() => expect(mocks.setBriefStatus).toHaveBeenCalledWith("a", "open"));
    mocks.setBriefStatus.mockRejectedValueOnce(new Error('Error invoking: {"error":"ProjectSwitching","message":"A project is being opened."}'));
    fireEvent.click(within(card(1)).getByRole("button", { name: "Close" }));
    expect(mocks.setBriefStatus).toHaveBeenLastCalledWith("a", "closed");
    expect((await screen.findByRole("alert")).textContent).toBe("A project is being opened or closed. Try again once it is open.");
  });

  it("deletes only after the confirmation", async () => {
    setBriefs([brief("a", frame(0))]);
    mocks.deleteBrief.mockResolvedValue(undefined);
    render(<BriefColumn />);
    fireEvent.click(within(card(1)).getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete brief 1?" });
    expect(mocks.deleteBrief).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.deleteBrief).not.toHaveBeenCalled();

    fireEvent.click(within(card(1)).getByRole("button", { name: "Delete" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete brief" }));
    await waitFor(() => expect(mocks.deleteBrief).toHaveBeenCalledWith("a"));
  });

  it("copies the brief's link", async () => {
    // A pointer names ids that are UUIDs, as main mints them.
    const id = "4b1c2d3e-0000-4000-8000-000000000001";
    act(() => useProjectStore.getState().apply(summaryFixture({ project_id: "4b1c2d3e-0000-4000-8000-0000000000aa", root: { duration_us: FRAME } })));
    setBriefs([brief(id, frame(0))]);
    mocks.copyBriefPointer.mockResolvedValue(undefined);
    render(<BriefColumn />);
    fireEvent.click(within(card(1)).getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(mocks.copyBriefPointer).toHaveBeenCalledWith(expect.objectContaining({ id })));
    expect((await screen.findByRole("status")).textContent).toBe("Link copied.");
  });
});

describe("agent questions in the column", () => {
  it("answers a question at its place and selects the answer", async () => {
    setBriefs([brief("a", frame(0))]);
    const q = question("q1");
    setTacks([q]);
    mocks.answerTack.mockResolvedValue(brief("answer", frame(2 * FRAME), { reply_to: "q1" }));
    render(<BriefColumn />);
    const items = screen.getAllByRole("listitem");
    // The question waits on the user: it stands above the briefs.
    expect(items[0]!.getAttribute("data-testid")).toBe("question-card");
    const qCard = within(items[0]!);
    expect(qCard.getByText("Agent question · Test agent")).toBeTruthy();
    expect(qCard.getByText("Keep the breath?")).toBeTruthy();
    fireEvent.click(qCard.getByRole("button", { name: "Answer" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Your answer" }), { target: { value: "Keep it" } });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(mocks.answerTack).toHaveBeenCalledWith("q1", "Keep it", q));
    await waitFor(() => expect(selectedBriefId()).toBe("answer"));
  });

  it("says the question is gone when it was removed before the answer landed", async () => {
    setTacks([question("q1")]);
    mocks.answerTack.mockRejectedValueOnce(new Error('Error invoking: {"error":"TackNotFound","message":"reply_to: no tack q1 in this project opening"}'));
    render(<BriefColumn />);
    const qCard = within(screen.getByTestId("question-card"));
    fireEvent.click(qCard.getByRole("button", { name: "Answer" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Your answer" }), { target: { value: "Keep it" } });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    const alert = await qCard.findByRole("alert");
    expect(alert.textContent).toBe("This question is no longer there: it was removed in the meantime.");
    expect(alert.textContent).not.toBe("The brief could not be written as given.");
  });

  it("lists the briefs answering a question, and offers no answer where its place is gone", () => {
    setBriefs([brief("a", frame(0)), brief("answer", frame(2 * FRAME), { reply_to: "q1" })]);
    setTacks([question("q1", { answered_by: ["answer"] }), question("q2", { composition_id: null, t_us: null })]);
    render(<BriefColumn />);
    const [first, second] = screen.getAllByTestId("question-card");
    fireEvent.click(within(first!).getByRole("button", { name: "Brief 2" }));
    expect(selectedBriefId()).toBe("answer");
    expect(within(second!).queryByRole("button", { name: "Answer" })).toBeNull();
    expect(within(second!).getByText("Place lost")).toBeTruthy();
    expect(within(card(2)).getByText("Your answer to an agent question")).toBeTruthy();
  });
});
