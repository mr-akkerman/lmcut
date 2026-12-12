// @vitest-environment jsdom
// Quiet content header & sidebar search button (ADR 0170):
// - project name dropdown (Save, Save As, Export, Close project) via command registry
// - right-side order: AgentPill → AgentLinkButton → Export → WindowControls
// - retired chrome removed: brand, in-app menu bar, header search field, locale toggle
// - sidebar search icon button in `.shell-sidebar-topbar` (expanded & collapsed)
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";

import type { AgentPresence } from "../agent/presence";

const mocks = vi.hoisted(() => ({
  presence: null as AgentPresence | null,
  logEmit: vi.fn(() => Promise.resolve()),
}));

vi.mock("../agent/presence", async (importActual) => ({
  ...(await importActual<typeof import("../agent/presence")>()),
  useAgentPresence: () => mocks.presence,
}));
vi.mock("../state/briefsStore", async (importActual) => ({
  ...(await importActual<typeof import("../state/briefsStore")>()),
  useBriefsConsumer: () => {},
}));
vi.mock("../components/WindowControls", () => ({
  WindowControls: () => <div data-testid="mock-window-controls" />,
}));
vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  logEmit: mocks.logEmit,
}));

import { AppMenuBar } from "../app/AppMenuBar";
import {
  registerCommandProvider,
  subscribeCommandRegistry,
  useCommandProvider,
  type CommandDef,
} from "../commands/registry";
import i18n from "../i18n";
import enUS from "../i18n/locales/en-US";
import ruRU from "../i18n/locales/ru-RU";
import { FILE_MENU, PROJECT_MENU, type MenuSection } from "../menu/menuSpec";
import { ShortcutBindingsProvider } from "../shortcuts/bindings-context";
import { ariaKeyShortcut, resolveAccelerator } from "../shortcuts/match";
import type { OverrideMap } from "../shortcuts/useShortcuts";
import { useProjectStore } from "../state/projectStore";
import { summaryFixture } from "../testing/summaryFixture";
import { ShellFrame } from "./ShellFrame";
import { SidebarCollapseButton } from "./SidebarCollapseButton";
import { SidebarSearchButton } from "./SidebarSearchButton";
import { resetShellForTests, setShellMode } from "./shellStore";

const here = dirname(fileURLToPath(import.meta.url));
const unregisters: Array<() => void> = [];

const PROJECT_ID = "00000000-0000-4000-8000-000000000031";
const ROOT_ID = "00000000-0000-4000-8000-000000000032";

function provide(defs: CommandDef[]): void {
  unregisters.push(registerCommandProvider(() => defs));
}

function readRendererCss(relativePath: string): string {
  return readFileSync(resolve(here, relativePath), "utf8");
}

function seedProject(): void {
  useProjectStore.getState().apply(
    summaryFixture({
      project_id: PROJECT_ID,
      root: {
        id: ROOT_ID,
        fps_num: 30,
        fps_den: 1,
        duration_us: 10_000_000,
        tracks: [],
      },
    }),
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  resetShellForTests();
  mocks.presence = null;
  mocks.logEmit.mockClear();
  useProjectStore.getState().apply(null);
});

afterEach(() => {
  cleanup();
  for (const un of unregisters.splice(0)) un();
  resetShellForTests();
  useProjectStore.getState().apply(null);
});

describe("ContentHeader project name dropdown", () => {
  it("lists Save, Save As, Export and Close project in order, dispatches via registry, and localizes in Russian", async () => {
    const save = vi.fn();
    const saveAs = vi.fn();
    const runExport = vi.fn();
    const closeProject = vi.fn();
    provide([
      { id: "save", actionId: "save", labelKey: "actions.save", run: save },
      { id: "saveAs", actionId: "saveAs", labelKey: "actions.save_as", run: saveAs },
      { id: "export", actionId: "export", labelKey: "actions.export", run: runExport },
      {
        id: "closeProject",
        actionId: "closeProject",
        labelKey: "actions.save_and_close",
        run: closeProject,
      },
    ]);

    render(
      <ShortcutBindingsProvider overrides={{}}>
        <AppMenuBar pong="pong" projectName="Rough cut" />
      </ShortcutBindingsProvider>,
    );

    const header = document.querySelector(".app-header")!;
    expect(header.hasAttribute("data-drag-region")).toBe(true);
    expect(header.querySelector(".header-left")?.hasAttribute("data-drag-region")).toBe(true);

    const trigger = screen.getByTestId("header-project-menu");
    expect(trigger.hasAttribute("data-drag-region")).toBe(false);
    expect(trigger.getAttribute("title")).toBe("Project: Rough cut");
    expect(trigger.querySelector(".shell-project-name")?.textContent).toBe("Rough cut");

    fireEvent.click(trigger);
    const popup = await screen.findByTestId("header-project-menu-popup");
    const items = within(popup).getAllByRole("menuitem");
    const labels = items.map(
      (el) => el.querySelector(".app-menu-item-label")?.textContent,
    );
    expect(labels).toEqual(["Save", "Save as…", "Export…", "Save and Close"]);
    expect(within(popup).getAllByRole("separator")).toHaveLength(2);

    expect(items[0]!.textContent).toContain(resolveAccelerator("Mod+S"));
    expect(items[1]!.textContent).toContain(resolveAccelerator("Mod+Shift+S"));
    expect(items[2]!.textContent).toContain(resolveAccelerator("Mod+E"));
    expect(items[3]!.textContent).toContain(resolveAccelerator("Mod+W"));
    expect(items[3]!.getAttribute("title")).toBe(
      i18n.t("actions.save_and_close_hint"),
    );

    // Every entry invokes its registry command and logs a Shortcut row.
    fireEvent.click(items[0]!);
    expect(save).toHaveBeenCalledOnce();
    expect(mocks.logEmit).toHaveBeenCalledWith(
      expect.objectContaining({
        category: { kind: "Shortcut" },
        message: "Shortcut: save",
      }),
    );

    fireEvent.click(trigger);
    fireEvent.click(
      within(await screen.findByTestId("header-project-menu-popup")).getByRole(
        "menuitem",
        { name: /Save as/ },
      ),
    );
    expect(saveAs).toHaveBeenCalledOnce();

    fireEvent.click(trigger);
    fireEvent.click(
      within(await screen.findByTestId("header-project-menu-popup")).getByRole(
        "menuitem",
        { name: /Export/ },
      ),
    );
    expect(runExport).toHaveBeenCalledOnce();

    fireEvent.click(trigger);
    fireEvent.click(
      within(await screen.findByTestId("header-project-menu-popup")).getByRole(
        "menuitem",
        { name: /Save and Close/ },
      ),
    );
    expect(closeProject).toHaveBeenCalledOnce();

    // Russian localization.
    cleanup();
    await i18n.changeLanguage("ru-RU");
    render(
      <ShortcutBindingsProvider overrides={{}}>
        <AppMenuBar pong="pong" projectName="Черновик" />
      </ShortcutBindingsProvider>,
    );
    const ruTrigger = screen.getByTestId("header-project-menu");
    expect(ruTrigger.getAttribute("title")).toBe("Проект: Черновик");
    fireEvent.click(ruTrigger);
    const ruPopup = await screen.findByTestId("header-project-menu-popup");
    const ruLabels = within(ruPopup)
      .getAllByRole("menuitem")
      .map((el) => el.querySelector(".app-menu-item-label")?.textContent);
    expect(ruLabels).toEqual([
      "Сохранить",
      "Сохранить как…",
      "Экспорт…",
      "Сохранить и закрыть",
    ]);
  });

  it("honours command enabled gates, stays active in Directing mode, and omits the trigger without a project name", async () => {
    const save = vi.fn();
    const runExport = vi.fn();
    provide([
      {
        id: "save",
        actionId: "save",
        labelKey: "actions.save",
        enabled: () => false,
        run: save,
      },
      {
        id: "export",
        actionId: "export",
        labelKey: "actions.export",
        run: runExport,
      },
    ]);

    setShellMode("screening");
    const { rerender } = render(
      <ShortcutBindingsProvider overrides={{}}>
        <AppMenuBar pong="pong" projectName={null} />
      </ShortcutBindingsProvider>,
    );
    expect(screen.queryByTestId("header-project-menu")).toBeNull();

    rerender(
      <ShortcutBindingsProvider overrides={{}}>
        <AppMenuBar pong="pong" projectName="Film" />
      </ShortcutBindingsProvider>,
    );
    fireEvent.click(screen.getByTestId("header-project-menu"));
    const popup = await screen.findByTestId("header-project-menu-popup");
    const saveRow = within(popup).getByRole("menuitem", { name: /Save/ });
    const exportRow = within(popup).getByRole("menuitem", { name: /Export/ });
    expect(saveRow.getAttribute("aria-disabled")).toBe("true");
    expect(exportRow.getAttribute("aria-disabled")).not.toBe("true");

    fireEvent.click(saveRow);
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(exportRow);
    expect(runExport).toHaveBeenCalledOnce();
  });

  it("keeps PROJECT_MENU well-formed with valid i18n keys and commands drawn from FILE_MENU", () => {
    const resolveKey = (root: unknown, dotted: string): unknown =>
      dotted.split(".").reduce<unknown>(
        (acc, key) =>
          typeof acc === "object" && acc !== null
            ? (acc as Record<string, unknown>)[key]
            : undefined,
        root,
      );
    const idsOf = (section: MenuSection): string[] =>
      section.entries
        .filter((entry) => entry !== "---")
        .map((entry) => (typeof entry === "string" ? entry : entry.id));

    const entries = PROJECT_MENU.entries;
    expect(entries[0]).not.toBe("---");
    expect(entries[entries.length - 1]).not.toBe("---");
    entries.forEach((entry, i) => {
      if (entry === "---") expect(entries[i + 1]).not.toBe("---");
    });

    const projectIds = idsOf(PROJECT_MENU);
    const fileIds = new Set(idsOf(FILE_MENU));
    expect(new Set(projectIds).size).toBe(projectIds.length);
    for (const id of projectIds) {
      expect(fileIds.has(id), `${id} in FILE_MENU`).toBe(true);
    }

    for (const [locale, dict] of [
      ["en-US", enUS],
      ["ru-RU", ruRU],
    ] as const) {
      expect(typeof resolveKey(dict, PROJECT_MENU.titleKey), `${locale}:${PROJECT_MENU.titleKey}`).toBe("string");
      for (const entry of entries) {
        if (typeof entry === "object") {
          expect(typeof resolveKey(dict, entry.hintKey), `${locale}:${entry.hintKey}`).toBe("string");
        }
      }
    }
  });
});

describe("ContentHeader right group and Export action", () => {
  it("orders AgentPill, AgentLinkButton, Export and WindowControls on the right with retired chrome absent", () => {
    seedProject();
    mocks.presence = {
      state: "working",
      session_id: "s-1",
      client: "Test agent",
      connection_id: "c-1",
      place: null,
      step: "split_layer",
    };

    render(
      <ShortcutBindingsProvider overrides={{}}>
        <AppMenuBar
          pong="pong"
          projectName="Demo"
          onOpenAgent={() => {}}
          onExport={() => {}}
        />
      </ShortcutBindingsProvider>,
    );

    const header = document.querySelector(".app-header")!;
    expect(header.querySelector(".app-brand")).toBeNull();
    expect(header.querySelector("h1")).toBeNull();
    expect(header.querySelector(".menu-bar")).toBeNull();
    expect(header.querySelector(".header-search")).toBeNull();
    expect(header.querySelector(".locale-toggle")).toBeNull();
    expect(header.querySelector(".ping")).toBeNull();

    const pill = header.querySelector("button.agent-pill")!;
    const link = header.querySelector("button.header-agent-link")!;
    const exportBtn = screen.getByTestId("header-export-button");
    const controls = screen.getByTestId("mock-window-controls");

    expect(
      pill.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      link.compareDocumentPosition(exportBtn) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      exportBtn.compareDocumentPosition(controls) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
  });

  it("wires Export through the registry with fallback, live shortcuts, lock gating, focus release and localization", async () => {
    const cmdExport = vi.fn();
    const fallbackExport = vi.fn();

    // Without a registered command or fallback handler, Export is disabled.
    const { rerender } = render(
      <ShortcutBindingsProvider overrides={{}}>
        <AppMenuBar pong="pong" projectName="Demo" />
      </ShortcutBindingsProvider>,
    );
    const btn = screen.getByTestId("header-export-button") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute("aria-label")).toBe("Export");
    expect(btn.querySelector(".header-export-label")?.textContent).toBe("Export");
    const defaultKey = resolveAccelerator("Mod+E");
    expect(btn.getAttribute("title")).toBe(`Export… (${defaultKey})`);
    expect(btn.getAttribute("aria-keyshortcuts")).toBe(ariaKeyShortcut("Mod+E"));

    // Fallback handler works when no provider is registered yet.
    rerender(
      <ShortcutBindingsProvider overrides={{}}>
        <AppMenuBar pong="pong" projectName="Demo" onExport={fallbackExport} />
      </ShortcutBindingsProvider>,
    );
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(fallbackExport).toHaveBeenCalledOnce();

    // Once the registry command is registered, clicks dispatch through it.
    let cmdEnabled = true;
    provide([
      {
        id: "export",
        actionId: "export",
        labelKey: "actions.export",
        enabled: () => cmdEnabled,
        run: cmdExport,
      },
    ]);
    rerender(
      <ShortcutBindingsProvider overrides={{ export: ["Mod+Shift+E"] }}>
        <AppMenuBar pong="pong" projectName="Demo" onExport={fallbackExport} />
      </ShortcutBindingsProvider>,
    );
    expect(btn.getAttribute("title")).toBe(
      `Export… (${resolveAccelerator("Mod+Shift+E")})`,
    );
    expect(btn.getAttribute("aria-keyshortcuts")).toBe(
      ariaKeyShortcut("Mod+Shift+E"),
    );

    // Mouse activation releases focus; keyboard activation preserves it.
    btn.focus();
    fireEvent.click(btn, { detail: 1 });
    expect(document.activeElement).not.toBe(btn);
    expect(cmdExport).toHaveBeenCalledTimes(1);
    expect(fallbackExport).toHaveBeenCalledTimes(1);

    btn.focus();
    fireEvent.click(btn, { detail: 0 });
    expect(document.activeElement).toBe(btn);
    expect(cmdExport).toHaveBeenCalledTimes(2);

    // Synchronous exportDisabled prop disables immediately even while cmdEnabled is true.
    rerender(
      <ShortcutBindingsProvider overrides={{ export: [] }}>
        <AppMenuBar
          pong="pong"
          projectName="Demo"
          onExport={fallbackExport}
          exportDisabled
        />
      </ShortcutBindingsProvider>,
    );
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute("title")).toBe("Export…");
    expect(btn.hasAttribute("aria-keyshortcuts")).toBe(false);
    fireEvent.click(btn);
    expect(cmdExport).toHaveBeenCalledTimes(2);

    // Registry enabled gate also disables the button when exportDisabled is false.
    cmdEnabled = false;
    rerender(
      <ShortcutBindingsProvider overrides={{}}>
        <AppMenuBar
          pong="pong"
          projectName="Demo"
          onExport={fallbackExport}
          exportDisabled={false}
        />
      </ShortcutBindingsProvider>,
    );
    expect(btn.disabled).toBe(true);

    // Russian labels and core error pill visibility.
    cmdEnabled = true;
    await i18n.changeLanguage("ru-RU");
    rerender(
      <ShortcutBindingsProvider overrides={{}}>
        <AppMenuBar
          pong="error: disconnected"
          projectName="Demo"
          onExport={fallbackExport}
        />
      </ShortcutBindingsProvider>,
    );
    expect(btn.getAttribute("aria-label")).toBe("Экспорт");
    expect(btn.querySelector(".header-export-label")?.textContent).toBe("Экспорт");
    expect(btn.getAttribute("title")).toBe(`Экспорт… (${defaultKey})`);
    expect(document.querySelector(".app-header .ping")?.textContent).toContain(
      "disconnected",
    );
  });

  it("re-enables Export after a useCommandProvider lock cycle (false -> true -> false) without an unrelated rerender", () => {
    const runExport = vi.fn();
    const notifySpy = vi.fn();
    const unsub = subscribeCommandRegistry(notifySpy);

    function ExportHarness({
      exportLocked,
      unrelatedTick = 0,
    }: {
      exportLocked: boolean;
      unrelatedTick?: number;
    }) {
      useCommandProvider(
        () => [
          {
            id: "export",
            actionId: "export",
            labelKey: "actions.export",
            enabled: () => !exportLocked,
            run: runExport,
          },
        ],
        [exportLocked],
      );
      return (
        <ShortcutBindingsProvider overrides={{}}>
          <div data-tick={unrelatedTick}>
            <AppMenuBar
              pong="pong"
              projectName="Demo"
              exportDisabled={exportLocked}
            />
          </div>
        </ShortcutBindingsProvider>
      );
    }

    try {
      const { rerender } = render(<ExportHarness exportLocked={false} />);
      const btn = screen.getByTestId("header-export-button") as HTMLButtonElement;
      expect(btn.disabled).toBe(false);
      const callsAfterMount = notifySpy.mock.calls.length;

      // Unrelated parent renders must not churn the registry when notifyDeps stay equal.
      rerender(<ExportHarness exportLocked={false} unrelatedTick={1} />);
      expect(notifySpy).toHaveBeenCalledTimes(callsAfterMount);
      expect(btn.disabled).toBe(false);

      // Lock during Save or an active export.
      rerender(<ExportHarness exportLocked={true} unrelatedTick={1} />);
      expect(btn.disabled).toBe(true);
      fireEvent.click(btn);
      expect(runExport).not.toHaveBeenCalled();

      // Unlock: the provider notifies in its layout effect so HeaderExportButton
      // re-reads the updated closure and re-enables before paint.
      rerender(<ExportHarness exportLocked={false} unrelatedTick={1} />);
      expect(btn.disabled).toBe(false);
      fireEvent.click(btn);
      expect(runExport).toHaveBeenCalledOnce();
    } finally {
      unsub();
    }
  });
});

describe("SidebarSearchButton in the floating sidebar top bar", () => {
  function renderSidebar({
    collapsed = false,
    overrides = {},
    onOpenSearch = vi.fn(),
  }: {
    collapsed?: boolean;
    overrides?: OverrideMap;
    onOpenSearch?: () => void;
  } = {}) {
    const result = render(
      <ShortcutBindingsProvider overrides={overrides}>
        <ShellFrame
          sidebarLabel={i18n.t("shell.sidebar.label")}
          sidebarCollapsed={collapsed}
          sidebarTopBar={
            <>
              <SidebarCollapseButton />
              <SidebarSearchButton onOpenSearch={onOpenSearch} />
            </>
          }
        >
          <main>Stage</main>
        </ShellFrame>
      </ShortcutBindingsProvider>,
    );
    return { ...result, onOpenSearch };
  }

  it("sits after the collapse toggle in the sidebar top bar, opens search, and releases mouse focus to the sidebar region", async () => {
    const { onOpenSearch } = renderSidebar();
    const sidebar = screen.getByTestId("shell-sidebar");
    const topbar = screen.getByTestId("shell-sidebar-topbar");
    const collapseBtn = screen.getByTestId("shell-sidebar-toggle");
    const searchBtn = screen.getByTestId("shell-sidebar-search");
    const defaultKey = resolveAccelerator("Mod+K");

    expect(topbar.contains(searchBtn)).toBe(true);
    expect(
      collapseBtn.compareDocumentPosition(searchBtn) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(searchBtn.getAttribute("aria-label")).toBe("Search everything…");
    expect(searchBtn.getAttribute("title")).toBe(
      `Search everything… (${defaultKey})`,
    );
    expect(searchBtn.getAttribute("aria-keyshortcuts")).toBe(
      ariaKeyShortcut("Mod+K"),
    );

    // Mouse click moves focus to the sidebar region and invokes onOpenSearch.
    searchBtn.focus();
    fireEvent.click(searchBtn, { detail: 1 });
    expect(onOpenSearch).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(sidebar);

    // Keyboard activation preserves focus on the button.
    searchBtn.focus();
    fireEvent.click(searchBtn, { detail: 0 });
    expect(onOpenSearch).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(searchBtn);

    // Remains reachable when collapsed to the icon rail and localizes in Russian.
    cleanup();
    await i18n.changeLanguage("ru-RU");
    const { onOpenSearch: onRuSearch } = renderSidebar({ collapsed: true });
    const ruSearch = screen.getByTestId("shell-sidebar-search");
    expect(
      screen.getByTestId("shell-sidebar").classList.contains("shell-sidebar--collapsed"),
    ).toBe(true);
    expect(ruSearch.getAttribute("aria-label")).toBe("Искать везде…");
    expect(ruSearch.getAttribute("title")).toBe(
      `Искать везде… (${defaultKey})`,
    );
    fireEvent.click(ruSearch);
    expect(onRuSearch).toHaveBeenCalledOnce();
  });

  it("tracks keybinding overrides and drops shortcut hints when unbound", () => {
    const { rerender } = render(
      <ShortcutBindingsProvider overrides={{ openSearchPalette: ["Mod+P"] }}>
        <SidebarSearchButton onOpenSearch={() => {}} />
      </ShortcutBindingsProvider>,
    );
    const btn = screen.getByTestId("shell-sidebar-search");
    expect(btn.getAttribute("title")).toBe(
      `Search everything… (${resolveAccelerator("Mod+P")})`,
    );
    expect(btn.getAttribute("aria-keyshortcuts")).toBe(ariaKeyShortcut("Mod+P"));

    rerender(
      <ShortcutBindingsProvider overrides={{ openSearchPalette: [] }}>
        <SidebarSearchButton onOpenSearch={() => {}} />
      </ShortcutBindingsProvider>,
    );
    expect(btn.getAttribute("title")).toBe("Search everything…");
    expect(btn.hasAttribute("aria-keyshortcuts")).toBe(false);
  });
});

describe("ContentHeader CSS cleanup contracts", () => {
  it("removes retired header brand, search field and locale toggle rules while keeping new squeeze steps", () => {
    const appCss = readRendererCss("../styles/app.css");
    const miscCss = readRendererCss("../styles/misc.css");
    const shellCss = readRendererCss("../styles/shell.css");
    const startupCss = readRendererCss("../styles/startup.css");
    const themeCss = readRendererCss("../styles/layout-theme.css");
    const activityCss = readRendererCss("../agent/activity.css");

    expect(appCss).not.toContain(".app-header h1");
    expect(appCss).not.toContain(".app-brand");
    expect(appCss).toContain(".app-header-logo");

    expect(miscCss).not.toContain(".header-search");
    expect(miscCss).not.toContain('data-squeeze~="brand"');
    expect(miscCss).not.toContain('data-squeeze~="chevrons"');
    expect(miscCss).toContain('data-squeeze~="pill"');
    expect(miscCss).toContain('data-squeeze~="labels"');
    expect(miscCss).toContain('data-squeeze~="tight"');
    expect(miscCss).toContain(".header-export-button");
    expect(miscCss).toMatch(
      /\.header-left:not\(:empty\)\s*\{[^}]*min-width:\s*calc\(120 \* var\(--ui-px\)\)/,
    );
    expect(miscCss).toMatch(
      /\.app-header\[data-squeeze~="tight"\] \.header-left\s*\{[^}]*min-width:\s*0/,
    );
    expect(miscCss).toMatch(
      /\.header-agent-link\[data-copied\]\s*\{[^}]*border-color:\s*var\(--ring\)/,
    );
    expect(miscCss).toMatch(
      /\.header-agent-link\[data-copied\] svg\s*\{[^}]*color:\s*var\(--ring\)/,
    );

    expect(shellCss).toContain(".header-project-trigger");
    expect(shellCss).not.toContain('data-squeeze~="name"');
    expect(shellCss).not.toContain('data-squeeze~="brand"');
    expect(shellCss).toMatch(
      /\.app-header button\.agent-pill:focus-visible\s*\{[^}]*box-shadow:\s*var\(--focus-ring\)/,
    );

    expect(activityCss).toMatch(/\.agent-pill\s*\{[^}]*overflow:\s*hidden/);
    expect(activityCss).toMatch(
      /\.agent-pill-client\s*\{[^}]*text-overflow:\s*ellipsis/,
    );
    expect(activityCss).toMatch(
      /\.agent-pill-step,\s*\.agent-pill-brief-status\s*\{[^}]*text-overflow:\s*ellipsis/,
    );
    expect(activityCss).toMatch(/\.agent-pill-state\s*\{[^}]*flex-shrink:\s*0/);

    expect(startupCss).not.toMatch(/^\.locale-toggle(?![\w-])/m);
    expect(startupCss).not.toContain(".startup-locale-toggle");
    expect(startupCss).not.toContain(".locale-toggle-label");

    expect(themeCss).not.toContain("--header-search-width");
  });
});
