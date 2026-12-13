// @vitest-environment jsdom
// VlmSection (`settings/VlmSection.tsx`): clears stale errors before saving and
// rolls back the local `fps` field to the last confirmed value when IPC rejects.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import i18n from "../i18n";

const mocks = vi.hoisted(() => ({
  settingsGetVlmBackends: vi.fn(),
  settingsSetVlmDescribe: vi.fn(),
  onDescribeViewChanged: vi.fn(),
}));

vi.mock("./ModelSection", () => ({
  ModelSection: () => null,
}));

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return {
    ...actual,
    settingsGetVlmBackends: mocks.settingsGetVlmBackends,
    settingsSetVlmDescribe: mocks.settingsSetVlmDescribe,
  };
});

vi.mock("../search/searchIndexStore", () => ({
  onDescribeViewChanged: mocks.onDescribeViewChanged,
}));

import { VlmSection } from "./VlmSection";

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  mocks.settingsGetVlmBackends.mockReset().mockResolvedValue({
    preferred_engine: "auto",
    describe_fps: 2,
    describe_focus: "general",
    backends: [],
  });
  mocks.settingsSetVlmDescribe.mockReset().mockResolvedValue(undefined);
  mocks.onDescribeViewChanged.mockReset();
});

afterEach(cleanup);

describe("VlmSection DescribeSettings", () => {
  it("rolls back fps on save failure and clears the error banner on a subsequent save", async () => {
    const onError = vi.fn();
    mocks.settingsSetVlmDescribe
      .mockRejectedValueOnce(new Error("disk full"))
      .mockResolvedValueOnce(undefined);

    render(<VlmSection onError={onError} />);

    const input = (await screen.findByLabelText("Sample")) as HTMLInputElement;
    await waitFor(() => expect(input.value).toBe("2"));

    // Edit fps and commit -> IPC fails -> error reported and input rolls back to 2.
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "5" } });
    fireEvent.blur(input);

    await waitFor(() => expect(onError).toHaveBeenCalledWith("Error: disk full"));
    await waitFor(() => expect(input.value).toBe("2"));
    expect(mocks.onDescribeViewChanged).not.toHaveBeenCalled();

    // Next save clears stale error before sending IPC and updates on success.
    onError.mockClear();
    mocks.settingsGetVlmBackends.mockResolvedValueOnce({
      preferred_engine: "auto",
      describe_fps: 2,
      describe_focus: "shot-type",
      backends: [],
    });
    fireEvent.click(screen.getByRole("radio", { name: "Shot type and camera" }));

    await waitFor(() => expect(mocks.onDescribeViewChanged).toHaveBeenCalledTimes(1));
    expect(onError).toHaveBeenCalledWith("");
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
