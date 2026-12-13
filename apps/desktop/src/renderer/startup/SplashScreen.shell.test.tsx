// @vitest-environment jsdom
//
// SplashScreen on the shared floating-sidebar shell (ADR 0170): mirrors the
// floating sidebar (expanded and collapsed icon-rail states) and quiet content
// header band without duplicating interactive landmarks/focus regions over the
// mounted destination underneath, releases drag regions during exit, and keeps
// the status live region separate from caption controls.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  SHELL_SIDEBAR_ZONE,
  shellDocumentDefaults,
  type ShellDocument,
} from "../../shared/shell";

const mocks = vi.hoisted(() => ({
  shellGet: vi.fn<() => Promise<ShellDocument>>(),
  shellSet: vi.fn<(doc: ShellDocument) => Promise<ShellDocument>>(),
}));

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return {
    ...actual,
    shellGet: mocks.shellGet,
    shellSet: mocks.shellSet,
  };
});

import i18n from "../i18n";
import { ShellFrame } from "../shell/ShellFrame";
import {
  loadShell,
  resetShellForTests,
  seedSidebarCollapsed,
  setSidebarCollapsed,
  useShell,
} from "../shell/shellStore";
import { SplashScreen } from "./SplashScreen";
import type { StartupProgress } from "./initializeRenderer";

const here = dirname(fileURLToPath(import.meta.url));

const READY_PROGRESS: StartupProgress = {
  pending: [],
  completed: 4,
  total: 4,
};

const READY_STATUS_PROPS = {
  startupProgress: READY_PROGRESS,
  routePending: false,
};

function stubWindowControlsApi() {
  const isMaximized = vi.fn(async () => false);
  const minimize = vi.fn(async () => {});
  const toggleMaximize = vi.fn(async () => {});
  const close = vi.fn(async () => {});
  const on = vi.fn(() => () => {});
  Object.defineProperty(window, "api", {
    configurable: true,
    writable: true,
    value: {
      window: { isMaximized, minimize, toggleMaximize, close },
      on,
    },
  });
  return { isMaximized, minimize, toggleMaximize, close, on };
}

function clearWindowApi() {
  Reflect.deleteProperty(window as unknown as Record<string, unknown>, "api");
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
  stubWindowControlsApi();
  resetShellForTests();
  mocks.shellGet.mockReset().mockResolvedValue(shellDocumentDefaults());
  mocks.shellSet.mockReset().mockImplementation(async (doc) => doc);
  await i18n.changeLanguage("en-US");
});

afterEach(() => {
  cleanup();
  clearWindowApi();
  resetShellForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SplashScreen on the floating-sidebar shell", () => {
  it("renders the floating sidebar and quiet content header without duplicating interactive shell landmarks", () => {
    render(
      <>
        <ShellFrame
          className="startup-shell"
          sidebarLabel="Sidebar"
          header={<header className="startup-header" data-drag-region />}
        >
          <main>Destination</main>
        </ShellFrame>
        <SplashScreen {...READY_STATUS_PROPS} ready={false} onComplete={() => {}} />
      </>,
    );

    // Interactive destination keeps the sole landmark, focus region, id and shell-* testids.
    expect(screen.getAllByRole("complementary", { name: "Sidebar" })).toHaveLength(1);
    expect(screen.getAllByTestId("shell-sidebar")).toHaveLength(1);
    expect(screen.getAllByTestId("shell-sidebar-topbar")).toHaveLength(1);
    expect(screen.getAllByTestId("shell-content")).toHaveLength(1);
    expect(document.querySelectorAll("#shell-sidebar")).toHaveLength(1);
    expect(document.querySelectorAll("[data-focus-region]")).toHaveLength(1);

    // Splash renders its own decorative floating sidebar + content header + stage.
    const splash = document.querySelector<HTMLElement>(".splash-screen")!;
    const frame = splash.querySelector<HTMLElement>(".shell-frame.splash-shell")!;
    const sidebar = splash.querySelector<HTMLElement>(".shell-sidebar.splash-sidebar")!;
    const topbar = sidebar.querySelector<HTMLElement>(".shell-sidebar-topbar")!;
    const content = splash.querySelector<HTMLElement>(".shell-content.splash-content")!;
    const header = within(splash).getByTestId("splash-header");
    const stage = splash.querySelector<HTMLElement>(".splash-stage")!;

    expect(frame).not.toBeNull();
    expect(sidebar.tagName).toBe("DIV");
    expect(sidebar.getAttribute("aria-hidden")).toBe("true");
    expect(sidebar.hasAttribute("id")).toBe(false);
    expect(sidebar.hasAttribute("tabindex")).toBe(false);
    expect(sidebar.hasAttribute("data-focus-region")).toBe(false);
    expect(
      sidebar.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(topbar.hasAttribute("data-drag-region")).toBe(true);
    expect(content.contains(header)).toBe(true);
    expect(content.contains(stage)).toBe(true);
    expect(header.hasAttribute("data-drag-region")).toBe(true);
    expect(stage.getAttribute("role")).toBe("status");
    expect(stage.getAttribute("aria-atomic")).toBe("true");
  });

  it("mirrors persisted and live sidebar collapsed state from shellStore without a frame jump", async () => {
    seedSidebarCollapsed(true);
    expect(useShell.getState().loaded).toBe(false);

    render(<SplashScreen {...READY_STATUS_PROPS} ready={false} onComplete={() => {}} />);
    const sidebar = document.querySelector<HTMLElement>(".splash-sidebar")!;
    expect(sidebar.classList.contains("shell-sidebar--collapsed")).toBe(true);
    expect(sidebar.hasAttribute("data-collapsed")).toBe(true);

    // Authoritative shell.json hydration overrides a stale launch seed (e.g. after reload).
    mocks.shellGet.mockResolvedValue({
      ...shellDocumentDefaults(),
      zones: { [SHELL_SIDEBAR_ZONE]: { collapsed: false } },
    });
    await act(async () => {
      await loadShell();
    });
    expect(useShell.getState().loaded).toBe(true);
    expect(sidebar.classList.contains("shell-sidebar--collapsed")).toBe(false);
    expect(sidebar.hasAttribute("data-collapsed")).toBe(false);

    // Once hydrated, a late launch seed cannot overwrite the live state.
    act(() => {
      seedSidebarCollapsed(true);
    });
    expect(sidebar.classList.contains("shell-sidebar--collapsed")).toBe(false);

    // Live collapse toggles (e.g. dev splash replay) stay in sync.
    act(() => {
      setSidebarCollapsed(true);
    });
    expect(sidebar.classList.contains("shell-sidebar--collapsed")).toBe(true);
    expect(sidebar.hasAttribute("data-collapsed")).toBe(true);
  });

  it("releases drag-region attributes on sidebar topbar and content header during exit fade", () => {
    const { container } = render(
      <SplashScreen {...READY_STATUS_PROPS} ready onComplete={() => {}} />,
    );

    const topbar = container.querySelector<HTMLElement>(".splash-sidebar .shell-sidebar-topbar")!;
    const header = screen.getByTestId("splash-header");
    const headerRight = header.querySelector<HTMLElement>(".header-right")!;

    expect(topbar.hasAttribute("data-drag-region")).toBe(true);
    expect(header.hasAttribute("data-drag-region")).toBe(true);
    expect(headerRight.hasAttribute("data-drag-region")).toBe(true);

    act(() => vi.advanceTimersByTime(2500));

    expect(container.firstElementChild?.classList.contains("splash-screen-exiting")).toBe(true);
    expect(topbar.hasAttribute("data-drag-region")).toBe(false);
    expect(header.hasAttribute("data-drag-region")).toBe(false);
    expect(headerRight.hasAttribute("data-drag-region")).toBe(false);
  });

  it("mounts WindowControls inside .splash-header outside the status live region", async () => {
    const windowApi = stubWindowControlsApi();

    render(<SplashScreen {...READY_STATUS_PROPS} ready={false} onComplete={() => {}} />);
    await act(async () => {
      await Promise.resolve();
    });

    const header = screen.getByTestId("splash-header");
    const stage = document.querySelector<HTMLElement>(".splash-stage")!;
    const minimizeBtn = within(header).getByRole("button", { name: "Minimize" });
    const closeBtn = within(header).getByRole("button", { name: "Close" });

    expect(header.contains(minimizeBtn)).toBe(true);
    expect(header.contains(closeBtn)).toBe(true);
    // Caption controls must not sit inside role="status" aria-atomic="true".
    expect(stage.contains(minimizeBtn)).toBe(false);

    fireEvent.click(minimizeBtn);
    fireEvent.click(closeBtn);
    expect(windowApi.minimize).toHaveBeenCalledOnce();
    expect(windowApi.close).toHaveBeenCalledOnce();

    // Localized status copy updates inside the live region in both locales.
    expect(within(stage).getByText("Ready")).toBeTruthy();
    await act(async () => {
      await i18n.changeLanguage("ru-RU");
    });
    expect(within(stage).getByText("Готово")).toBeTruthy();
  });

  it("replaces the retired .splash-screen::before band with the shared shell surfaces in CSS", () => {
    const startupCss = readFileSync(resolve(here, "../styles/startup.css"), "utf8");
    const shellCss = readFileSync(resolve(here, "../styles/shell.css"), "utf8");

    expect(startupCss).not.toContain(".splash-screen::before");
    expect(startupCss).toMatch(/\.splash-screen\s*\{[^}]*background:\s*var\(--background\)/s);
    expect(startupCss).toMatch(/\.splash-stage\s*\{[^}]*background:\s*var\(--background\)/s);
    expect(startupCss).toMatch(
      /\.splash-header\s*\{[^}]*min-height:\s*var\(--app-chrome-height\)/s,
    );
    expect(startupCss).toMatch(
      /\.splash-header\s*\{[^}]*border-bottom:\s*1px solid var\(--border-soft\)/s,
    );
    expect(startupCss).toMatch(/\.splash-screen-exiting\s*\{[^}]*pointer-events:\s*none/s);
    expect(shellCss).toMatch(/\.shell-frame\s*\{[^}]*background:\s*var\(--background\)/s);
  });
});
