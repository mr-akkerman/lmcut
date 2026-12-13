// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import i18n from "../i18n";

const mocks = vi.hoisted(() => ({
  groupsRename: vi.fn(),
  logEmit: vi.fn(),
}));

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return {
    ...actual,
    groupsRename: mocks.groupsRename,
    logEmit: mocks.logEmit,
  };
});

import { RenameGroupDialog } from "./RenameGroupDialog";

describe("RenameGroupDialog", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en-US");
    mocks.groupsRename.mockReset().mockResolvedValue(undefined);
    mocks.logEmit.mockReset().mockResolvedValue(undefined);
  });

  afterEach(cleanup);

  it("renders on the shared CardGroup + pinned footer dialog shell with an explicit field label", () => {
    render(
      <RenameGroupDialog
        compositionId="comp-1"
        displayName="Group 1"
        storedLabel={null}
        onClose={vi.fn()}
        onMutated={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Rename Group" });
    expect(dialog.classList.contains("settings-panel--dialog")).toBe(true);
    expect(dialog.classList.contains("rename-group-dialog")).toBe(true);

    const body = dialog.querySelector(".settings-body.dialog-body");
    const card = body?.querySelector(".app-card-group");
    const row = card?.querySelector(".app-card-row.app-card-row--stacked");
    const footer = dialog.querySelector("footer.dialog-footer");
    expect(body).not.toBeNull();
    expect(card).not.toBeNull();
    expect(row).not.toBeNull();
    expect(footer).not.toBeNull();
    expect(body?.contains(footer!)).toBe(false);
    expect(dialog.querySelector(".export-actions")).toBeNull();

    const input = screen.getByLabelText("Group name") as HTMLInputElement;
    expect(input.value).toBe("");
    expect(input.placeholder).toBe("Group 1");
  });

  it("shows the translated Russian field label in ru-RU", async () => {
    await i18n.changeLanguage("ru-RU");
    render(
      <RenameGroupDialog
        compositionId="comp-1"
        displayName="Группа 1"
        storedLabel="Вступление"
        onClose={vi.fn()}
        onMutated={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const input = screen.getByLabelText("Название группы") as HTMLInputElement;
    expect(input.value).toBe("Вступление");
  });

  it("submits trimmed label on Enter, refreshes and closes", async () => {
    const onClose = vi.fn();
    const onMutated = vi.fn().mockResolvedValue(undefined);
    render(
      <RenameGroupDialog
        compositionId="comp-1"
        displayName="Group 1"
        storedLabel={null}
        onClose={onClose}
        onMutated={onMutated}
      />,
    );

    const input = screen.getByLabelText("Group name");
    fireEvent.change(input, { target: { value: "  Intro sequence  " } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(mocks.groupsRename).toHaveBeenCalledExactlyOnceWith("comp-1", "Intro sequence");
    expect(onMutated).toHaveBeenCalledOnce();
  });

  it("sends null when clearing a stored label back to its derived name", async () => {
    const onClose = vi.fn();
    const onMutated = vi.fn().mockResolvedValue(undefined);
    render(
      <RenameGroupDialog
        compositionId="comp-1"
        displayName="Intro"
        storedLabel="Intro"
        onClose={onClose}
        onMutated={onMutated}
      />,
    );

    fireEvent.change(screen.getByLabelText("Group name"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(mocks.groupsRename).toHaveBeenCalledExactlyOnceWith("comp-1", null);
  });

  it("closes without calling IPC when the label is unchanged", async () => {
    const onClose = vi.fn();
    const onMutated = vi.fn().mockResolvedValue(undefined);
    render(
      <RenameGroupDialog
        compositionId="comp-1"
        displayName="Intro"
        storedLabel="Intro"
        onClose={onClose}
        onMutated={onMutated}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(mocks.groupsRename).not.toHaveBeenCalled();
    expect(onMutated).not.toHaveBeenCalled();
  });

  it("locks buttons while saving and keeps the draft open after a refusal", async () => {
    let rejectRename!: (err: unknown) => void;
    mocks.groupsRename.mockImplementationOnce(
      () => new Promise<void>((_, reject) => { rejectRename = reject; }),
    );
    const onClose = vi.fn();
    render(
      <RenameGroupDialog
        compositionId="comp-1"
        displayName="Group 1"
        storedLabel={null}
        onClose={onClose}
        onMutated={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const input = screen.getByLabelText("Group name") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "B-Roll" } });
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));

    expect((screen.getByRole("button", { name: "Rename" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
    expect(input.disabled).toBe(true);

    rejectRename(new Error("CompositionNotFound"));
    await waitFor(() => {
      expect((screen.getByRole("button", { name: "Rename" }) as HTMLButtonElement).disabled).toBe(false);
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(input.value).toBe("B-Roll");
  });

  it("ignores Enter while IME composition is active", () => {
    const onClose = vi.fn();
    render(
      <RenameGroupDialog
        compositionId="comp-1"
        displayName="Group 1"
        storedLabel={null}
        onClose={onClose}
        onMutated={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const input = screen.getByLabelText("Group name");
    fireEvent.change(input, { target: { value: "Intro" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });

    expect(mocks.groupsRename).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
