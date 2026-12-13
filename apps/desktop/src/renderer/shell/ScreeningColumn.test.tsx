// @vitest-environment jsdom
// Directing's right column on the unified RightPanel frame (ADR 0170): header
// title, WAI-ARIA pill tabs (Briefs / Versions / Activity), collapse rail
// persistence and preview relayout notification, compact numbered brief and
// question rows, the inline "Add a new brief…" action, and CSS token contracts.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import i18n from "../i18n";
import { useAgentActivity } from "../agent/activityStore";
import { onPreviewLayoutEpoch } from "../preview/layoutRectCache";
import { ShortcutBindingsProvider } from "../shortcuts/bindings-context";
import { closeBriefComposer, useBriefComposer } from "../state/briefComposerStore";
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
}));

vi.mock("../preview/PreviewSurface", async () => {
  const { forwardRef } = await import("react");
  return {
    PreviewSurface: forwardRef(function Stub() {
      return <canvas data-testid="player" />;
    }),
  };
});
vi.mock("../agent/AgentPanel", () => ({
  AgentPanel: () => <div data-testid="agent-panel" />,
}));
vi.mock("../agent/AgentConnectHint", () => ({
  AgentConnectBanner: () => null,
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

import { BriefColumn } from "./BriefColumn";
import { ScreeningMode } from "./ScreeningMode";
import {
  resetShellForTests,
  rightPanelCollapsedOf,
  SCREENING_RIGHT_PANEL_ZONE,
  SCREENING_TABPANEL_ID,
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

function question(id: string, over: Partial<TackView> = {}): TackView {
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
  mocks.shellGet.mockReset().mockResolvedValue(shellDocumentDefaults());
  mocks.shellSet.mockReset().mockImplementation(async (d) => d);
  act(() => {
    closeBriefComposer();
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
    closeBriefComposer();
    selectBrief(null);
    useBriefs.setState({ briefs: [], loaded: false });
    useAgentActivity.setState({ snapshot: null });
    useProjectStore.getState().apply(null);
    resetShellForTests();
  });
});

describe("ScreeningMode right column on RightPanel", () => {
  it("renders title, WAI-ARIA pill tabs wired to screening-tabpanel, and localizes in ru-RU", async () => {
    const { rerender } = render(<ScreeningMode hasContent />);

    const panel = screen.getByTestId("screening-column");
    expect(panel.classList.contains("right-panel")).toBe(true);
    expect(panel.getAttribute("aria-label")).toBe("Briefs, versions and activity");
    expect(within(panel).getByRole("heading", { level: 2, name: "Briefs" })).toBeTruthy();

    const tablist = within(panel).getByRole("tablist", {
      name: "Briefs, versions and activity",
    });
    expect(tablist.classList.contains("app-pill-tabs")).toBe(true);
    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs.map((tab) => tab.id)).toEqual([
      "screening-tab-briefs",
      "screening-tab-versions",
      "screening-tab-activity",
    ]);
    for (const tab of tabs) {
      expect(tab.getAttribute("aria-controls")).toBe(SCREENING_TABPANEL_ID);
    }

    const tabpanel = within(panel).getByRole("tabpanel");
    expect(tabpanel.id).toBe(SCREENING_TABPANEL_ID);
    expect(tabpanel.tabIndex).toBe(0);
    expect(tabpanel.getAttribute("aria-labelledby")).toBe("screening-tab-activity");

    await act(async () => {
      await i18n.changeLanguage("ru-RU");
    });
    rerender(<ScreeningMode hasContent />);
    expect(within(panel).getByRole("heading", { level: 2, name: "Задачи" })).toBeTruthy();
    expect(
      within(panel)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Задачи", "Версии", "Действия"]);
  });

  it("collapses to a rail, persists in shell.json, bumps preview layout epoch, and restores the active tab", () => {
    const epochBumps = vi.fn();
    const unsubscribe = onPreviewLayoutEpoch(epochBumps);
    try {
      act(() => setScreeningTab("briefs"));
      render(<ScreeningMode hasContent />);
      epochBumps.mockClear();

      const panel = screen.getByTestId("screening-column");
      const toggle = within(panel).getByTestId("right-panel-toggle");

      fireEvent.click(toggle, { detail: 0 });
      expect(panel.classList.contains("right-panel--collapsed")).toBe(true);
      expect(panel.hasAttribute("data-collapsed")).toBe(true);
      expect(
        rightPanelCollapsedOf(useShell.getState().doc, SCREENING_RIGHT_PANEL_ZONE),
      ).toBe(true);
      expect(mocks.shellSet).toHaveBeenCalledTimes(1);
      expect(epochBumps).toHaveBeenCalledTimes(1);
      expect(within(panel).queryByRole("tablist")).toBeNull();
      expect(within(panel).queryByRole("tabpanel")).toBeNull();

      fireEvent.click(toggle, { detail: 0 });
      expect(panel.hasAttribute("data-collapsed")).toBe(false);
      expect(
        rightPanelCollapsedOf(useShell.getState().doc, SCREENING_RIGHT_PANEL_ZONE),
      ).toBe(false);
      expect(epochBumps).toHaveBeenCalledTimes(2);
      expect(
        within(panel).getByRole("tab", { name: "Briefs" }).getAttribute("aria-selected"),
      ).toBe("true");
    } finally {
      unsubscribe();
    }
  });
});

describe("BriefColumn compact rows and inline add action", () => {
  it("lays out number badge, text, and status/place meta inside the row button, with muted closed badges", () => {
    act(() => {
      useBriefs.setState({
        briefs: [
          brief("a", frame(FRAME), { status: "done", text: "Enlarge the corner logo" }),
          brief("b", frame(2 * FRAME), { status: "closed", text: "Level the dialogue" }),
        ],
        loaded: true,
      });
      useAgentActivity.setState({
        snapshot: { tacks: [question("q1")] } as unknown as AgentActivitySnapshot,
      });
    });

    render(<BriefColumn />);

    // Agent question row: ? badge, question label, and agent status inside the row button;
    // empty body omits the nested reply block.
    const qCard = screen.getByTestId("question-card");
    const qHead = within(qCard).getByRole("button", { name: /^Agent question/ });
    expect(qHead.querySelector(".brief-card-number.is-question")?.textContent).toBe("?");
    expect(qHead.querySelector(".brief-card-text")?.textContent).toBe(
      "Keep the music under the last line?",
    );
    expect(qHead.querySelector(".brief-card-status")?.textContent).toBe(
      "Agent question · Test agent",
    );
    expect(qCard.querySelector(".brief-card-reply")).toBeNull();

    // Active brief row: numbered badge, brief text, and status/place inside the row button.
    const firstHead = screen.getByRole("button", { name: /^Brief 1,/ });
    expect(firstHead.querySelector(".brief-card-number")?.textContent).toBe("1");
    expect(
      firstHead.querySelector(".brief-card-number")?.getAttribute("data-status"),
    ).toBe("done");
    expect(firstHead.querySelector(".brief-card-text")?.textContent).toBe(
      "Enlarge the corner logo",
    );
    expect(firstHead.querySelector(".brief-card-status")?.textContent).toBe("Check it");

    // Closed brief row marks the number badge as closed so styling mutes it.
    const secondHead = screen.getByRole("button", { name: /^Brief 2,/ });
    expect(
      secondHead.querySelector(".brief-card-number")?.getAttribute("data-status"),
    ).toBe("closed");
    expect(secondHead.querySelector(".brief-card-text")?.textContent).toBe(
      "Level the dialogue",
    );
  });

  it("shows 'Add a new brief…' in both empty and populated lists, localizes it, and opens the composer", async () => {
    act(() => useBriefs.setState({ briefs: [], loaded: true }));

    const { rerender } = render(
      <ShortcutBindingsProvider overrides={{}}>
        <BriefColumn />
      </ShortcutBindingsProvider>,
    );

    const addButton = screen.getByTestId("brief-column-add");
    expect(addButton.textContent).toBe("Add a new brief…");
    expect(addButton.getAttribute("aria-keyshortcuts")).toBe("N");
    expect(addButton.getAttribute("title")).toBe("Add a new brief… (N)");
    expect(useBriefComposer.getState().open).toBe(false);

    fireEvent.click(addButton);
    expect(useBriefComposer.getState().open).toBe(true);
    act(() => closeBriefComposer());

    // Populated list keeps the add row below the list, localized in ru-RU.
    act(() => useBriefs.setState({ briefs: [brief("a", frame(0))], loaded: true }));
    await act(async () => {
      await i18n.changeLanguage("ru-RU");
    });
    rerender(
      <ShortcutBindingsProvider overrides={{}}>
        <BriefColumn />
      </ShortcutBindingsProvider>,
    );

    const list = screen.getByRole("list", { name: "Задачи и вопросы агента" });
    const addRu = screen.getByTestId("brief-column-add");
    expect(addRu.textContent).toBe("Поставить новую задачу…");
    expect(
      list.compareDocumentPosition(addRu) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    fireEvent.click(addRu);
    expect(useBriefComposer.getState().open).toBe(true);
  });
});

describe("Screening column CSS contracts", () => {
  it("removes legacy underlined screening tabs and styles compact rows with palette tokens", () => {
    const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");

    expect(shellCss).not.toMatch(/\.screening-tabs\s*\{/);
    expect(shellCss).not.toMatch(/\.screening-tab\s*\{/);

    const colRule = shellCss.match(/\.screening-column\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(colRule).toContain("var(--ui-px)");

    const collapsedColRule =
      shellCss.match(/\.screening-column\.right-panel--collapsed\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(collapsedColRule).toContain("var(--ui-px)");

    const doneStatusRule =
      shellCss.match(/\.brief-card-status\[data-status="done"\]\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(doneStatusRule).toContain("var(--success)");

    const closedNumRule =
      shellCss.match(/\.brief-card-number\[data-status="closed"\]\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(closedNumRule).toContain("var(--surface-raised)");
    expect(closedNumRule).toContain("var(--border)");

    const addRule = shellCss.match(/\.brief-column-add\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(addRule).toContain("var(--radius-control)");
    expect(addRule).toContain("var(--ui-px)");
  });
});
