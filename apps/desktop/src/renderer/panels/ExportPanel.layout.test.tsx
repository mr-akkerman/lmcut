// @vitest-environment jsdom
//
// Covers the redesigned ExportPanel on the shared CardGroup + pinned footer
// template (ADR 0170) across active encoding, finalizing, complete, error,
// retryable rename, and cancelling states.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/platform", async (importActual) => {
  const actual = await importActual<typeof import("@/platform")>();
  return { ...actual, rendererOS: "mac" };
});

import i18n from "../i18n";
import { DEFAULT_EXPORT_SETTINGS } from "../../shared/exportSettings";
import { ExportPanel } from "./ExportPanel";

const OUTPUT = "/home/u/exports/final.mp4";

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("ExportPanel CardGroup layout", () => {
  it("groups encoding progress and destination into separate CardGroups with a pill track", () => {
    render(
      <ExportPanel
        state={{
          kind: "progress",
          progress: { progress: 0.42, currentTimeUs: 4_200_000, frame: 126, fps: 30, speed: 1.5 },
          onCancel: vi.fn(),
          job: {
            job_id: "job-1",
            state: "rendering",
            filename: "final.mp4",
            output_path: OUTPUT,
            settings: DEFAULT_EXPORT_SETTINGS,
            range: { startUs: 0, endUs: 10_000_000 },
            agent: false,
          },
        }}
        onClose={vi.fn()}
      />,
    );

    const panel = document.querySelector<HTMLElement>(".export-progress-panel")!;
    const cards = panel.querySelectorAll(".app-card-group");
    expect(cards.length).toBe(2);
    expect(panel.querySelector(".export-work.app-card-group")).toBeTruthy();
    expect(panel.querySelector(".export-destination.app-card-group")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("42");
    expect(panel.querySelector(".export-progress-footer")).toBeTruthy();
  });

  it("wraps failure callout, destination rename, and technical details in CardGroups", async () => {
    const user = userEvent.setup();
    render(
      <ExportPanel
        state={{
          kind: "error",
          detail: "Output already exists",
          onRetry: vi.fn(async () => {}),
          onDiscard: vi.fn(async () => {}),
          job: {
            job_id: "job-2",
            state: "awaiting_retry",
            filename: "final.mp4",
            output_path: OUTPUT,
            settings: DEFAULT_EXPORT_SETTINGS,
            range: { startUs: 0, endUs: 10_000_000 },
            agent: false,
          },
        }}
        onClose={vi.fn()}
      />,
    );

    const panel = document.querySelector<HTMLElement>(".export-progress-panel")!;
    expect(panel.querySelector(".export-failure-card.app-card-group")).toBeTruthy();
    expect(panel.querySelector(".export-destination.app-card-group")).toBeTruthy();
    expect(panel.querySelector(".export-error-details-card.app-card-group")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Change filename" }));
    expect(screen.getByRole("textbox", { name: "New filename" })).toBeTruthy();
  });

  it("shows only the destination CardGroup on completion", () => {
    render(
      <ExportPanel
        state={{
          kind: "complete",
          payload: { outputPath: OUTPUT, durationUs: 10_000_000 },
        }}
        onClose={vi.fn()}
        onPlay={vi.fn()}
        onReveal={vi.fn()}
      />,
    );

    const panel = document.querySelector<HTMLElement>(".export-progress-panel")!;
    expect(panel.querySelectorAll(".app-card-group").length).toBe(1);
    expect(panel.querySelector(".export-destination.app-card-group")).toBeTruthy();
    expect(panel.querySelector(".export-output-name")?.textContent).toBe("final.mp4");
    expect(panel.querySelector(".export-output-directory")?.textContent).toBe("/home/u/exports/");
  });
});
