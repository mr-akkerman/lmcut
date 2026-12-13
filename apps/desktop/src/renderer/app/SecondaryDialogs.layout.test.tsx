// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import i18n from "../i18n";
import type { DiagnosticSummary } from "../../shared/diagnostics";
import type { HistoryCheckpointSummary, HistoryStackView } from "../ipc";

const mocks = vi.hoisted(() => ({
  projectHistoryView: vi.fn(),
  projectCreateCheckpoint: vi.fn(),
  projectDeleteCheckpoint: vi.fn(),
  projectRestoreCheckpoint: vi.fn(),
  renameMarker: vi.fn(),
  appSettingsSet: vi.fn(),
  logEmit: vi.fn(),
}));

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return {
    ...actual,
    projectHistoryView: mocks.projectHistoryView,
    projectCreateCheckpoint: mocks.projectCreateCheckpoint,
    projectDeleteCheckpoint: mocks.projectDeleteCheckpoint,
    projectRestoreCheckpoint: mocks.projectRestoreCheckpoint,
    renameMarker: mocks.renameMarker,
    appSettingsSet: mocks.appSettingsSet,
    logEmit: mocks.logEmit,
  };
});

vi.mock("@/bridge/events", () => ({
  listen: vi.fn(async () => () => {}),
}));

import { CheckpointPromptDialog } from "../history/CheckpointPromptDialog";
import { closeCheckpointPrompt, openCheckpointPrompt } from "../history/checkpointPrompt";
import { CheckpointSection } from "../history/CheckpointSection";
import { VersionsColumn } from "../shell/VersionsColumn";
import { MarkerRenameDialog } from "../timeline/MarkerRenameDialog";
import { closeMarkerRenamePrompt, openMarkerRenamePrompt } from "../timeline/markerRenamePrompt";
import { AboutDialog } from "./AboutDialog";
import { UpdateDialog } from "./UpdateDialog";
import { DiagnosticReport } from "./DiagnosticReport";
import { useHistoryStore } from "../state/historyStore";
import { useProjectStore } from "../state/projectStore";
import { useAppSettingsStore } from "../settings/appSettingsStore";
import { summaryFixture } from "../testing/summaryFixture";

function expectSharedDialogShell(dialog: HTMLElement): {
  body: HTMLElement;
  footer: HTMLElement;
} {
  expect(dialog.classList.contains("settings-panel")).toBe(true);
  expect(dialog.classList.contains("settings-panel--dialog")).toBe(true);
  expect(dialog.classList.contains("new-project-panel")).toBe(false);
  expect(dialog.querySelector(".settings-card")).toBeNull();
  expect(dialog.querySelector(".export-actions")).toBeNull();
  expect(dialog.querySelector(".new-project-actions")).toBeNull();
  expect(dialog.querySelector(".diagnostic-footer")).toBeNull();

  const body = dialog.querySelector<HTMLElement>(".settings-body.dialog-body");
  const footer = dialog.querySelector<HTMLElement>("footer.dialog-footer");
  expect(body).not.toBeNull();
  expect(footer).not.toBeNull();
  // The footer must sit outside the scrolling body so actions stay pinned.
  expect(body!.contains(footer!)).toBe(false);
  expect(body!.querySelector(".app-card-group")).not.toBeNull();
  return { body: body!, footer: footer! };
}

const CHECKPOINT: HistoryCheckpointSummary = {
  id: "cp-1",
  label: "Before color pass",
  actor: { kind: "User" },
  created_at: "2026-01-01T10:00:00Z",
};

describe("compact secondary dialogs on shared CardGroup shell", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en-US");
    for (const fn of Object.values(mocks)) fn.mockReset();
    closeCheckpointPrompt();
    closeMarkerRenamePrompt();
    useHistoryStore.getState().reset();
    useProjectStore.getState().apply(null);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("renders CheckpointPromptDialog with CardGroupRow input, session note callout and pinned footer", () => {
    render(<CheckpointPromptDialog />);
    act(() => openCheckpointPrompt());

    const dialog = screen.getByRole("dialog", { name: "New Checkpoint" });
    const { body, footer } = expectSharedDialogShell(dialog);
    expect(dialog.classList.contains("checkpoint-prompt-dialog")).toBe(true);
    expect(body.querySelector(".app-card-row.app-card-row--stacked")).not.toBeNull();
    expect(body.querySelector(".dialog-card-callout .checkpoint-session-note")).not.toBeNull();
    expect(within(footer).getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(within(footer).getByRole("button", { name: "Create" })).toBeTruthy();
  });

  it("renders DeleteCheckpointDialog with CardGroup body, warning callout and pinned footer", () => {
    render(<CheckpointSection checkpoints={[CHECKPOINT]} lockReason={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    const dialog = screen.getByRole("dialog", { name: "Delete checkpoint" });
    const { body, footer } = expectSharedDialogShell(dialog);
    expect(dialog.classList.contains("checkpoint-delete-dialog")).toBe(true);
    expect(body.querySelector(".dialog-card-callout .settings-warn")).not.toBeNull();
    expect(within(footer).getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(within(footer).getByRole("button", { name: "Delete" })).toBeTruthy();
  });

  it("renders Versions RestoreDialog with CardGroup body and pinned footer", async () => {
    const view: HistoryStackView = {
      ops: [],
      cursor: 0,
      len: 1,
      window_start: 0,
      checkpoints: [CHECKPOINT],
      evicted: 0,
    };
    mocks.projectHistoryView.mockResolvedValue(view);
    act(() => useProjectStore.getState().apply(summaryFixture({ project_id: "project-1" })));

    render(<VersionsColumn />);
    await waitFor(() => expect(useHistoryStore.getState().ready).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: `Restore “${CHECKPOINT.label}”` }));
    const dialog = screen.getByRole("dialog", { name: `Restore “${CHECKPOINT.label}”?` });
    const { footer } = expectSharedDialogShell(dialog);
    expect(dialog.classList.contains("version-restore-dialog")).toBe(true);
    expect(within(footer).getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(within(footer).getByRole("button", { name: "Restore" })).toBeTruthy();
  });

  it("renders MarkerRenameDialog with CardGroupRow input and pinned footer", () => {
    useProjectStore.getState().apply(
      summaryFixture({
        root: {
          markers: [
            {
              id: "m-1",
              t_us: 100_000,
              end_t_us: null,
              label: "Intro hit",
              note: "",
              color_hint: "#0080ff",
              anchor_layer: null,
              anchor_src_us: null,
              hibernating: false,
            },
          ],
        },
      }),
    );
    render(<MarkerRenameDialog />);
    act(() => openMarkerRenamePrompt("m-1"));

    const dialog = screen.getByRole("dialog", { name: "Rename Marker" });
    const { body, footer } = expectSharedDialogShell(dialog);
    expect(dialog.classList.contains("marker-rename-dialog")).toBe(true);
    expect(body.querySelector(".app-card-row.app-card-row--stacked")).not.toBeNull();
    expect((screen.getByLabelText("Marker label") as HTMLInputElement).value).toBe("Intro hit");
    expect(within(footer).getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(within(footer).getByRole("button", { name: "Rename" })).toBeTruthy();
  });

  it("renders AboutDialog with hero, CardGroup credits/links and pinned Copy Version Info footer", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    Object.assign(window, {
      api: {
        app: {
          versions: vi.fn().mockResolvedValue({
            app: "1.2.3",
            electron: "39.0.0",
            chrome: "142.0.0",
            platform: "darwin",
            arch: "arm64",
          }),
        },
        shell: { open: vi.fn().mockResolvedValue(undefined) },
      },
    });

    render(<AboutDialog onClose={vi.fn()} />);
    expect(await screen.findByText("Version 1.2.3")).toBeTruthy();

    const dialog = screen.getByRole("dialog", { name: "About LMCut" });
    const { body, footer } = expectSharedDialogShell(dialog);
    expect(dialog.classList.contains("about-dialog-panel")).toBe(true);
    expect(body.querySelector(".about-hero")).not.toBeNull();
    expect(body.querySelector(".about-info-card")).not.toBeNull();
    expect(body.querySelector(".about-actions")).toBeNull();

    const copyBtn = within(footer).getByRole("button", { name: "Copy Version Info" });
    fireEvent.click(copyBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        "LMCut 1.2.3 | Electron 39.0.0 | Chrome 142.0.0 | darwin arm64",
      );
    });
    expect(await within(footer).findByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it("renders UpdateDialog with CardGroup status, pill progress track, error band and pinned footer", async () => {
    useAppSettingsStore.setState((state) => ({
      settings: { ...state.settings, auto_install_updates_on_quit: false },
    }));
    const downloading = { phase: "downloading", version: "1.3.0", percent: 55 };
    const restart = vi.fn().mockResolvedValue("save-failed");
    Object.assign(window, {
      api: {
        updates: {
          status: vi.fn().mockResolvedValue(downloading),
          check: vi.fn().mockResolvedValue(downloading),
          download: vi.fn().mockResolvedValue("ready"),
          restart,
        },
      },
    });

    render(<UpdateDialog onClose={vi.fn()} />);
    await screen.findByText("Downloading 1.3.0… 55%");

    const dialog = screen.getByRole("dialog", { name: "A new version is available" });
    const { body, footer } = expectSharedDialogShell(dialog);
    expect(dialog.classList.contains("update-dialog")).toBe(true);
    expect(body.querySelector(".progress-track.update-progress-track")).not.toBeNull();
    expect(within(footer).getByRole("button", { name: "Skip this version" })).toBeTruthy();
    expect(within(footer).getByRole("button", { name: "Later" })).toBeTruthy();

    // Verify the error alert band renders cleanly outside the body above the footer,
    // and that the nested restarting dialog also uses the shared CardGroup shell.
    const ready = { phase: "ready", version: "1.3.0" };
    restart.mockResolvedValueOnce("save-failed").mockResolvedValueOnce("restarting");
    Object.assign(window, {
      api: {
        updates: {
          status: vi.fn().mockResolvedValue(ready),
          check: vi.fn().mockResolvedValue(ready),
          download: vi.fn().mockResolvedValue("ready"),
          restart,
        },
      },
    });
    cleanup();
    render(<UpdateDialog onClose={vi.fn()} />);
    const restartBtn = await screen.findByRole("button", { name: "Update and restart app" });
    fireEvent.click(restartBtn);
    const alert = await screen.findByRole("alert");
    expect(alert.closest(".dialog-footer-alert")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Update and restart app" }));
    const savingDialog = await screen.findByRole("dialog", { name: "Saving and restarting…" });
    expect(savingDialog.classList.contains("settings-panel--dialog")).toBe(true);
    expect(savingDialog.querySelector(".settings-body.dialog-body .app-card-group")).not.toBeNull();
  });

  it("renders DiagnosticReport with two numbered steps inside CardGroup, privacy/env CardGroup and pinned footer", () => {
    const summary: DiagnosticSummary = {
      available: true,
      environment: "LMCut 1.2.3 | darwin arm64",
      previousSession: null,
    };
    Object.assign(window, {
      api: {
        diagnostics: {
          summary: vi.fn().mockResolvedValue(summary),
          dismissPrevious: vi.fn().mockResolvedValue(undefined),
          exportBundle: vi.fn().mockResolvedValue("/home/u/diagnostics.zip"),
        },
        shell: {
          open: vi.fn().mockResolvedValue(undefined),
          reveal: vi.fn().mockResolvedValue(undefined),
        },
      },
    });

    render(<DiagnosticReport initialSummary={summary} onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog", { name: "Report an Issue" });
    const { body, footer } = expectSharedDialogShell(dialog);
    expect(dialog.classList.contains("diagnostic-report-panel")).toBe(true);

    // Two numbered steps from the diagnostic flow remain intact inside the steps CardGroup.
    const stepsCard = body.querySelector(".diagnostic-steps-card");
    expect(stepsCard).not.toBeNull();
    const steps = stepsCard!.querySelectorAll("ol.diagnostic-steps > li.diagnostic-step");
    expect(steps).toHaveLength(2);
    expect(steps[0]!.querySelector(".diagnostic-step-mark")?.textContent).toBe("1");
    expect(steps[1]!.querySelector(".diagnostic-step-mark")?.textContent).toBe("2");

    // Privacy notice and environment string live together in the metadata CardGroup.
    const metaCard = body.querySelector(".diagnostic-meta-card");
    expect(metaCard).not.toBeNull();
    expect(metaCard!.querySelector("aside.diagnostic-privacy")).not.toBeNull();
    expect(metaCard!.querySelector(".diagnostic-env")?.textContent).toBe("LMCut 1.2.3 | darwin arm64");

    expect(within(footer).getByRole("button", { name: "Not Now" })).toBeTruthy();
  });

  it("still closes DiagnosticReport when dismissPrevious() rejects", async () => {
    const onClose = vi.fn();
    const summary: DiagnosticSummary = {
      available: true,
      environment: "LMCut 1.2.3 | darwin arm64",
      previousSession: {
        id: "incident-1",
        startedAt: "2026-12-12T10:00:00.000Z",
        version: "1.2.3",
        reason: "unclean-exit",
      },
    };
    const dismissPrevious = vi.fn().mockRejectedValue(new Error("EROFS"));
    Object.assign(window, {
      api: {
        diagnostics: {
          summary: vi.fn().mockResolvedValue(summary),
          dismissPrevious,
          exportBundle: vi.fn().mockResolvedValue("/home/u/diagnostics.zip"),
        },
        shell: {
          open: vi.fn().mockResolvedValue(undefined),
          reveal: vi.fn().mockResolvedValue(undefined),
        },
      },
    });

    render(<DiagnosticReport initialSummary={summary} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Not Now" }));

    await waitFor(() => expect(dismissPrevious).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("ignores Enter during IME composition in CheckpointPromptDialog and MarkerRenameDialog", () => {
    render(<CheckpointPromptDialog />);
    act(() => openCheckpointPrompt());
    const cpInput = screen.getByLabelText("Name");
    fireEvent.change(cpInput, { target: { value: "Draft" } });
    fireEvent.keyDown(cpInput, { key: "Enter", isComposing: true });
    expect(mocks.projectCreateCheckpoint).not.toHaveBeenCalled();

    cleanup();
    useProjectStore.getState().apply(
      summaryFixture({
        root: {
          markers: [
            {
              id: "m-ime",
              t_us: 100_000,
              end_t_us: null,
              label: "Beat",
              note: "",
              color_hint: "#0080ff",
              anchor_layer: null,
              anchor_src_us: null,
              hibernating: false,
            },
          ],
        },
      }),
    );
    render(<MarkerRenameDialog />);
    act(() => openMarkerRenamePrompt("m-ime"));
    const markerInput = screen.getByLabelText("Marker label");
    fireEvent.change(markerInput, { target: { value: "Beat 2" } });
    fireEvent.keyDown(markerInput, { key: "Enter", isComposing: true });
    expect(mocks.renameMarker).not.toHaveBeenCalled();
  });
});
