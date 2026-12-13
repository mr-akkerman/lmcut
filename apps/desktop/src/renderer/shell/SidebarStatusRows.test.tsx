// @vitest-environment jsdom
// Editor floating-sidebar footer status rows (`shell/SidebarStatusRows.tsx`
// and `app/UpdateButton.tsx`, ADR 0170): logged errors, System capability
// notices, app updates (including macOS Squirrel.Mac staged self-updates),
// screen-reader error live region outside `.shell-sidebar-footer`, collapsed
// icon-rail mode, and ADR 0041 focus return on unmount.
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
} from "@testing-library/react";

import type { AppNotice } from "../../shared/ipc";
import type { UpdateStatus } from "../../shared/updates";
import { UpdateButton } from "../app/UpdateButton";
import { registerCommandProvider } from "../commands/registry";
import i18n from "../i18n";
import type { LogEntry } from "../ipc";
import { useLogStore } from "../logs/store";
import { useAppSettingsStore } from "../settings/appSettingsStore";
import { ShellFrame } from "./ShellFrame";
import {
  LogErrorAnnouncer,
  SidebarErrorsRow,
  SidebarSystemStatusRow,
} from "./SidebarStatusRows";

// `getCommand(...).run()` emits a Shortcut log entry via `logEmit -> invoke`;
// stub the backend IPC bridge because this suite only populates `window.api.updates`.
vi.mock("@/bridge/ipc", () => ({
  invoke: vi.fn().mockResolvedValue(undefined),
}));

const here = dirname(fileURLToPath(import.meta.url));
const cleanups: Array<() => void> = [];

function makeLogEntry(patch: Partial<LogEntry> = {}): LogEntry {
  return {
    id: `log-${Math.random().toString(36).slice(2)}`,
    ts: "2026-12-12T12:00:00.000Z",
    level: "error",
    category: { kind: "Export" },
    source: { kind: "System" },
    message: "Export failed: disk full",
    ...patch,
  };
}

function setupUpdatesApi(status: UpdateStatus, skipped?: string) {
  useAppSettingsStore.setState((state) => {
    const { skipped_update_version: _, ...settings } = state.settings;
    return {
      settings: {
        ...settings,
        ...(skipped ? { skipped_update_version: skipped } : {}),
      },
    };
  });
  const api = {
    updates: {
      status: vi.fn().mockResolvedValue(status),
      check: vi.fn().mockResolvedValue(status),
      download: vi.fn().mockResolvedValue("ready"),
      restart: vi.fn().mockResolvedValue("restarting"),
    },
  };
  Object.assign(window, { api });
  return api.updates;
}

function renderFooterInShell({
  collapsed = false,
  notices = [],
  systemOpen = false,
  onOpenLogs,
  onToggleSystem,
  onOpenUpdates,
}: {
  collapsed?: boolean;
  notices?: readonly AppNotice[];
  systemOpen?: boolean;
  onOpenLogs?: () => void;
  onToggleSystem?: () => void;
  onOpenUpdates?: () => void;
} = {}) {
  return render(
    <ShellFrame
      sidebarLabel="Sidebar"
      sidebarCollapsed={collapsed}
      sidebarBody={<div data-testid="sidebar-body-stub" />}
      sidebarFooter={
        <>
          <SidebarErrorsRow collapsed={collapsed} onOpenLogs={onOpenLogs} />
          <SidebarSystemStatusRow
            notices={notices}
            open={systemOpen}
            collapsed={collapsed}
            onToggle={onToggleSystem}
          />
          <UpdateButton
            collapsed={collapsed}
            showWhenIdleInDev={false}
            className="shell-sidebar-update"
            testId="shell-sidebar-update"
            onOpen={onOpenUpdates}
          />
        </>
      }
      overlays={<LogErrorAnnouncer />}
    >
      <div data-testid="stage">Stage</div>
    </ShellFrame>,
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  useLogStore.getState().clear();
  setupUpdatesApi({ phase: "current" });
});

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  cleanup();
  useLogStore.getState().clear();
  vi.unstubAllEnvs();
});

describe("Sidebar status rows", () => {
  it("keeps .shell-sidebar-footer completely empty when idle even in DEV builds while LogErrorAnnouncer stays mounted in overlays", async () => {
    vi.stubEnv("DEV", true);
    const updates = setupUpdatesApi({ phase: "idle" });

    renderFooterInShell({
      onOpenLogs: vi.fn(),
      onToggleSystem: vi.fn(),
      onOpenUpdates: vi.fn(),
    });
    await waitFor(() => expect(updates.status).toHaveBeenCalled());

    const footer = document.querySelector(".shell-sidebar-footer");
    expect(footer?.children.length ?? 0).toBe(0);
    expect(screen.queryByTestId("shell-sidebar-errors")).toBeNull();
    expect(screen.queryByTestId("shell-sidebar-system-status")).toBeNull();
    expect(screen.queryByTestId("shell-sidebar-update")).toBeNull();

    // Live region sits outside the sidebar footer so `:empty` continues to hide it.
    const announcer = screen.getByTestId("log-error-announcer");
    expect(footer?.contains(announcer)).toBe(false);
    expect(announcer.getAttribute("role")).toBe("status");
    expect(announcer.getAttribute("aria-live")).toBe("polite");
    expect(announcer.textContent).toBe("");
  });

  it("renders SidebarErrorsRow on logged errors, announces them politely, opens logs, and returns focus on clear (ADR 0041)", async () => {
    const onOpenLogs = vi.fn();
    renderFooterInShell({ onOpenLogs });

    // Non-error entries do not surface the errors row or error live region.
    act(() => {
      useLogStore.getState().append(
        makeLogEntry({ level: "info", message: "Project saved" }),
      );
    });
    expect(screen.queryByTestId("shell-sidebar-errors")).toBeNull();
    expect(screen.getByTestId("log-error-announcer").textContent).toBe("");

    // First error surfaces the row and populates the polite live region.
    act(() => {
      useLogStore.getState().append(
        makeLogEntry({
          level: "error",
          message: "Export failed: disk full",
          i18n_key: "log.export_failed",
          i18n_args: { error: "disk full" },
        }),
      );
    });

    const row = screen.getByTestId("shell-sidebar-errors") as HTMLButtonElement;
    expect(row.getAttribute("data-count")).toBe("1");
    expect(row.querySelector(".app-sidebar-row-label")?.textContent).toBe(
      "1 error",
    );
    expect(row.querySelector(".app-sidebar-row-subtitle")?.textContent).toBe(
      "Export failed: disk full",
    );
    expect(row.querySelector(".app-sidebar-row-icon--error")).not.toBeNull();
    expect(
      row.querySelector(".app-sidebar-row-dot")?.getAttribute("data-dot-tone"),
    ).toBe("error");
    expect(screen.getByTestId("log-error-announcer").textContent).toBe(
      "Error: Export failed: disk full",
    );

    fireEvent.click(row);
    expect(onOpenLogs).toHaveBeenCalledTimes(1);

    // Clearing logs while focused returns focus to the sidebar focus region.
    const sidebar = screen.getByTestId("shell-sidebar");
    row.focus();
    expect(document.activeElement).toBe(row);
    act(() => {
      useLogStore.getState().clear();
    });
    expect(screen.queryByTestId("shell-sidebar-errors")).toBeNull();
    expect(document.activeElement).toBe(sidebar);
  });

  it("falls back to the toggleLog command when SidebarErrorsRow has no onOpenLogs prop", () => {
    const toggleLog = vi.fn();
    cleanups.push(
      registerCommandProvider(() => [
        { id: "toggleLog", run: toggleLog } as never,
      ]),
    );

    renderFooterInShell();
    act(() => {
      useLogStore.getState().append(makeLogEntry({ message: "Codec error" }));
    });

    fireEvent.click(screen.getByTestId("shell-sidebar-errors"));
    expect(toggleLog).toHaveBeenCalledTimes(1);
  });

  it("renders SidebarSystemStatusRow with severity tones, toggles panel state, supports collapsed mode, and returns focus when cleared", () => {
    const onToggleSystem = vi.fn();
    const notices: AppNotice[] = [
      { level: "info", code: "agent_skill_stale" },
      { level: "warn", code: "keyring_unavailable" },
    ];
    const { rerender } = renderFooterInShell({
      notices,
      systemOpen: false,
      onToggleSystem,
    });

    const row = screen.getByTestId(
      "shell-sidebar-system-status",
    ) as HTMLButtonElement;
    expect(row.getAttribute("data-level")).toBe("warn");
    expect(row.getAttribute("data-count")).toBe("2");
    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect(row.hasAttribute("data-active")).toBe(false);
    expect(row.querySelector(".app-sidebar-row-label")?.textContent).toBe(
      "System 2",
    );
    expect(row.querySelector(".app-sidebar-row-icon--warning")).not.toBeNull();
    expect(
      row.querySelector(".app-sidebar-row-dot")?.getAttribute("data-dot-tone"),
    ).toBe("warning");

    fireEvent.click(row);
    expect(onToggleSystem).toHaveBeenCalledTimes(1);

    // Active / expanded + collapsed icon-rail + error severity escalation.
    rerender(
      <ShellFrame
        sidebarLabel="Sidebar"
        sidebarCollapsed={true}
        sidebarBody={<div data-testid="sidebar-body-stub" />}
        sidebarFooter={
          <SidebarSystemStatusRow
            notices={[
              ...notices,
              { level: "error", code: "native_decode_unavailable" },
            ]}
            open={true}
            collapsed={true}
            onToggle={onToggleSystem}
          />
        }
      >
        <div data-testid="stage">Stage</div>
      </ShellFrame>,
    );

    const activeRow = screen.getByTestId(
      "shell-sidebar-system-status",
    ) as HTMLButtonElement;
    expect(activeRow.getAttribute("data-level")).toBe("error");
    expect(activeRow.getAttribute("aria-expanded")).toBe("true");
    expect(activeRow.hasAttribute("data-active")).toBe(true);
    expect(activeRow.hasAttribute("data-collapsed")).toBe(true);
    expect(activeRow.querySelector(".app-sidebar-row-icon--error")).not.toBeNull();

    // Notices clearing while focused returns focus to the sidebar region.
    const sidebar = screen.getByTestId("shell-sidebar");
    activeRow.focus();
    expect(document.activeElement).toBe(activeRow);

    rerender(
      <ShellFrame
        sidebarLabel="Sidebar"
        sidebarCollapsed={true}
        sidebarBody={<div data-testid="sidebar-body-stub" />}
        sidebarFooter={
          <SidebarSystemStatusRow
            notices={[]}
            open={false}
            collapsed={true}
            onToggle={onToggleSystem}
          />
        }
      >
        <div data-testid="stage">Stage</div>
      </ShellFrame>,
    );
    expect(screen.queryByTestId("shell-sidebar-system-status")).toBeNull();
    expect(document.activeElement).toBe(sidebar);
  });

  it("renders editor UpdateButton across downloading, error, and macOS staged self-update phases and delegates click to host onOpen", async () => {
    // 1. Downloading shows progress and pulsing accent dot.
    const downloadingApi = setupUpdatesApi({
      phase: "downloading",
      version: "2.1.0",
      percent: 65,
    });
    const onOpenUpdates = vi.fn();
    renderFooterInShell({ onOpenUpdates });

    const downloadRow = await screen.findByTestId("shell-sidebar-update");
    expect(downloadRow.getAttribute("data-phase")).toBe("downloading");
    expect(downloadRow.hasAttribute("data-staged")).toBe(false);
    expect(downloadRow.querySelector(".app-sidebar-row-subtitle")?.textContent).toBe(
      "Downloading 2.1.0… 65%",
    );
    expect(downloadRow.querySelector(".app-sidebar-row-dot--pulse")).not.toBeNull();

    fireEvent.click(downloadRow);
    expect(onOpenUpdates).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(downloadingApi.check).not.toHaveBeenCalled();
    expect(downloadingApi.download).not.toHaveBeenCalled();

    // 2. macOS Squirrel.Mac staged update stays visible even if skipped_update_version matches.
    cleanup();
    setupUpdatesApi({ phase: "ready", version: "2.1.0", staged: true }, "2.1.0");
    renderFooterInShell({ onOpenUpdates });

    const stagedRow = await screen.findByTestId("shell-sidebar-update");
    expect(stagedRow.getAttribute("data-phase")).toBe("ready");
    expect(stagedRow.getAttribute("data-staged")).toBe("true");
    expect(stagedRow.querySelector(".app-sidebar-row-subtitle")?.textContent).toBe(
      "2.1.0 installs on quit",
    );
    expect(stagedRow.querySelector(".app-sidebar-row-dot--pulse")).toBeNull();

    // 3. Download error uses error icon/subtitle/dot tones.
    cleanup();
    setupUpdatesApi({ phase: "error", version: "2.1.0" });
    renderFooterInShell({ onOpenUpdates });

    const errorRow = await screen.findByTestId("shell-sidebar-update");
    expect(errorRow.getAttribute("data-phase")).toBe("error");
    expect(errorRow.querySelector(".app-sidebar-row-icon--error")).not.toBeNull();
    expect(errorRow.querySelector(".app-sidebar-row-subtitle--error")).not.toBeNull();
    expect(
      errorRow.querySelector(".app-sidebar-row-dot")?.getAttribute("data-dot-tone"),
    ).toBe("error");
  });

  it("returns focus to the sidebar focus region when a non-staged update is skipped while focused (ADR 0041)", async () => {
    setupUpdatesApi({ phase: "available", version: "2.2.0" });
    renderFooterInShell({ onOpenUpdates: vi.fn() });

    const sidebar = screen.getByTestId("shell-sidebar");
    const row = (await screen.findByTestId(
      "shell-sidebar-update",
    )) as HTMLButtonElement;
    row.focus();
    expect(document.activeElement).toBe(row);

    act(() => {
      useAppSettingsStore.setState((state) => ({
        settings: { ...state.settings, skipped_update_version: "2.2.0" },
      }));
    });

    expect(screen.queryByTestId("shell-sidebar-update")).toBeNull();
    expect(document.activeElement).toBe(sidebar);
  });

  it("wires sidebar footer status rows, error announcer, and icon tones in App.tsx and controls.css", () => {
    const appTsx = readFileSync(resolve(here, "../App.tsx"), "utf8");
    const controlsCss = readFileSync(
      resolve(here, "../styles/controls.css"),
      "utf8",
    );

    expect(appTsx).toContain("<SidebarErrorsRow");
    expect(appTsx).toContain("<SidebarSystemStatusRow");
    expect(appTsx).toContain("<UpdateButton");
    expect(appTsx).toContain("showWhenIdleInDev={false}");
    expect(appTsx).toContain("<LogErrorAnnouncer />");
    expect(appTsx).toContain("onOpenLogs={openLogConsole}");
    expect(appTsx).toContain("<LogFeedbackNotice");
    expect(appTsx).toContain("onOpenChanges={openScreeningActivity}");
    expect(controlsCss).toContain(".app-sidebar-row-icon--warning");
    expect(controlsCss).toContain(".app-sidebar-row-icon--error");
  });

  it("does not close an already-open log console when SidebarErrorsRow uses the fallback handler", () => {
    const toggleLog = vi.fn();
    cleanups.push(
      registerCommandProvider(() => [
        { id: "toggleLog", run: toggleLog } as never,
      ]),
    );

    renderFooterInShell();
    act(() => {
      useLogStore.getState().append(makeLogEntry({ message: "Track locked" }));
      useLogStore.getState().setConsoleOpen(true);
    });

    fireEvent.click(screen.getByTestId("shell-sidebar-errors"));
    expect(toggleLog).not.toHaveBeenCalled();
    expect(useLogStore.getState().consoleOpen).toBe(true);
  });
});
