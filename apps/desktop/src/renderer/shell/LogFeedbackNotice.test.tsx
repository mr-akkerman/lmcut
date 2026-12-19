// @vitest-environment jsdom
// Non-modal log feedback notices (`shell/LogFeedbackNotice.tsx`, ADR 0170):
// surfaces project-open warnings, user warn/info command refusals, and
// collapsed-sidebar errors while filtering out raw shortcut/import-timing noise.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/bridge/ipc", () => ({
  invoke: vi.fn().mockResolvedValue(undefined),
}));

import i18n from "../i18n";
import type { LogEntry } from "../ipc";
import { useLogStore } from "../logs/store";
import { FEEDBACK_NOTICE_MS, LogFeedbackNotice } from "./LogFeedbackNotice";

let seq = 0;

function makeEntry(patch: Partial<LogEntry> = {}): LogEntry {
  seq += 1;
  return {
    id: `feedback-${seq}`,
    ts: `2026-12-13T12:00:${String(seq % 60).padStart(2, "0")}.000Z`,
    level: "info",
    category: { kind: "Project" },
    source: { kind: "User" },
    message: "Notice",
    ...patch,
  };
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  useLogStore.getState().reset();
});

afterEach(() => {
  cleanup();
  useLogStore.getState().reset();
  vi.useRealTimers();
});

describe("LogFeedbackNotice", () => {
  it("surfaces seeded project-open warnings as sticky notices with +N count and opens logs on click", () => {
    vi.useFakeTimers();
    const onOpenLogs = vi.fn();

    render(
      <LogFeedbackNotice sidebarCollapsed={false} onOpenLogs={onOpenLogs} />,
    );
    expect(screen.queryByTestId("log-feedback-notice")).toBeNull();

    // Backend seeds oldest-first: schema upgrade + missing media + noise.
    act(() => {
      useLogStore.getState().seed([
        makeEntry({
          level: "warn",
          category: { kind: "Project" },
          source: { kind: "System" },
          message: "Project upgraded from schema v4 to v5; the original is kept as project.v4.json",
          details: { kind: "SchemaUpgrade", from: 4, to: 5 },
        }),
        makeEntry({
          level: "warn",
          category: { kind: "Project" },
          source: { kind: "System" },
          message: "2 media file(s) missing from the workspace",
          details: { kind: "Relink", missing: ["a.mp4", "b.mp4"] },
        }),
        makeEntry({
          level: "info",
          category: { kind: "Shortcut" },
          source: { kind: "User" },
          message: "Shortcut: goToScreening",
        }),
      ]);
    });

    const notice = screen.getByTestId("log-feedback-notice");
    expect(notice.getAttribute("data-level")).toBe("warn");
    expect(notice.textContent).toContain("2 media file(s) missing from the workspace");
    expect(notice.textContent).toContain("+1 more in activity log");

    // Seeded project-open warnings stay visible past the transient timer.
    act(() => {
      vi.advanceTimersByTime(FEEDBACK_NOTICE_MS * 2);
    });
    expect(screen.getByTestId("log-feedback-notice")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Open activity log" }));
    expect(onOpenLogs).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("log-feedback-notice")).toBeNull();
  });

  it("surfaces live warn and info command refusals, ignores raw noise, and auto-dismisses after FEEDBACK_NOTICE_MS", () => {
    vi.useFakeTimers();
    const onOpenLogs = vi.fn();
    useLogStore.getState().seed([]);

    render(
      <LogFeedbackNotice sidebarCollapsed={false} onOpenLogs={onOpenLogs} />,
    );

    // Shortcut, import-timing and decoder-diagnostic noise must stay silent.
    act(() => {
      useLogStore.getState().append(
        makeEntry({
          level: "info",
          category: { kind: "Shortcut" },
          source: { kind: "User" },
          message: "Shortcut: goToScreening",
        }),
      );
      useLogStore.getState().append(
        makeEntry({
          level: "info",
          category: { kind: "Import" },
          source: { kind: "System" },
          message: "Import timing: background_settled",
        }),
      );
      useLogStore.getState().append(
        makeEntry({
          level: "warn",
          category: { kind: "Other", name: "decode-lane" },
          source: { kind: "System" },
          message: "hardware decode selection: layer a media b software (failed: no device)",
        }),
      );
    });
    expect(screen.queryByTestId("log-feedback-notice")).toBeNull();

    // User warn refusal (`paste_keyframes_no_target`) surfaces immediately.
    act(() => {
      useLogStore.getState().append(
        makeEntry({
          level: "warn",
          category: { kind: "Project" },
          source: { kind: "User" },
          message: "Select a clip to paste keyframes onto",
          i18n_key: "log.paste_keyframes_no_target",
        }),
      );
    });
    expect(screen.getByTestId("log-feedback-notice").textContent).toContain(
      "Select a clip to paste keyframes onto",
    );

    act(() => {
      vi.advanceTimersByTime(FEEDBACK_NOTICE_MS);
    });
    expect(screen.queryByTestId("log-feedback-notice")).toBeNull();

    // User info partial-skip refusal (`paste_keyframes_skipped`) also surfaces.
    act(() => {
      useLogStore.getState().append(
        makeEntry({
          level: "info",
          category: { kind: "Project" },
          source: { kind: "User" },
          message: "Skipped opacity — the selected clips do not carry it",
          i18n_key: "log.paste_keyframes_skipped",
          i18n_args: { params: "opacity" },
        }),
      );
    });
    const infoNotice = screen.getByTestId("log-feedback-notice");
    expect(infoNotice.getAttribute("data-level")).toBe("info");
    expect(infoNotice.textContent).toContain(
      "Skipped opacity — the selected clips do not carry it",
    );
  });

  it("surfaces command errors when the sidebar is collapsed and hides when expanded or when LogConsole opens", () => {
    const onOpenLogs = vi.fn();
    useLogStore.getState().seed([]);

    const { rerender } = render(
      <LogFeedbackNotice sidebarCollapsed={false} onOpenLogs={onOpenLogs} />,
    );

    // Expanded sidebar already shows error text in SidebarErrorsRow.
    act(() => {
      useLogStore.getState().append(
        makeEntry({
          level: "error",
          category: { kind: "Project" },
          source: { kind: "User" },
          message: "Track 1 is locked.",
        }),
      );
    });
    expect(screen.queryByTestId("log-feedback-notice")).toBeNull();

    // Collapsed icon-rail hides SidebarErrorsRow text, so the error surfaces here.
    rerender(
      <LogFeedbackNotice sidebarCollapsed={true} onOpenLogs={onOpenLogs} />,
    );
    act(() => {
      useLogStore.getState().append(
        makeEntry({
          level: "error",
          category: { kind: "Project" },
          source: { kind: "User" },
          message: "Track 2 is locked.",
        }),
      );
    });
    const errNotice = screen.getByTestId("log-feedback-notice");
    expect(errNotice.getAttribute("data-level")).toBe("error");
    expect(errNotice.textContent).toContain("Track 2 is locked.");

    // Opening LogConsole dismisses the corner notice automatically.
    act(() => {
      useLogStore.getState().setConsoleOpen(true);
    });
    expect(screen.queryByTestId("log-feedback-notice")).toBeNull();
  });
});
