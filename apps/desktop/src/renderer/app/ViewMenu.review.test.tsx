// @vitest-environment jsdom
// Unregistered `keepWhenUnregistered` ViewMenu rows render disabled (`aria-disabled="true"`),
// matching `menuSpec.ts` and the macOS native menu projection in `nativeMenu.ts`.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key,
  }),
}));

vi.mock("../settings/appSettingsStore", () => ({
  useDisplayMode: () => "AbRoll",
  useFollowPlayheadEnabled: () => true,
  useMarkersVisible: () => true,
  useSafeAreaGuidesVisible: () => false,
}));

vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  logEmit: vi.fn(() => Promise.resolve()),
}));

import { registerCommandProvider, type CommandDef } from "../commands/registry";
import { Menu } from "../menu/Menu";
import type { ViewMenuSpecEntry } from "../menu/menuSpec";
import { ViewMenu, ViewMenuItems } from "./ViewMenu";

const unregisters: Array<() => void> = [];

function provide(defs: CommandDef[]): void {
  unregisters.push(registerCommandProvider(() => defs));
}

afterEach(() => {
  cleanup();
  for (const un of unregisters.splice(0)) un();
});

const KEPT_UNREGISTERED_ENTRIES: readonly ViewMenuSpecEntry[] = [
  {
    kind: "command",
    id: "commandKeepWhenMissing",
    labelKey: "test.cmd_keep",
    defaultLabel: "Command keep",
    checkedFrom: "command",
    keepWhenUnregistered: true,
  },
];

describe("ViewMenu disabled state for unregistered keepWhenUnregistered rows", () => {
  it("renders unregistered keepWhenUnregistered entries with aria-disabled=true", async () => {
    render(
      <Menu label="View">
        <ViewMenuItems entries={KEPT_UNREGISTERED_ENTRIES} />
      </Menu>,
    );

    fireEvent.click(screen.getByRole("button", { name: /View/ }));
    const kept = await screen.findByRole("menuitem", { name: "Command keep" });
    expect(kept.getAttribute("aria-disabled")).toBe("true");
  });

  it("disables default ViewMenu keepWhenUnregistered items until their command is registered", async () => {
    render(<ViewMenu />);
    fireEvent.click(screen.getByRole("button", { name: /View/ }));
    const unregisteredMarkers = await screen.findByRole("menuitem", {
      name: "Show markers",
    });
    expect(unregisteredMarkers.getAttribute("aria-disabled")).toBe("true");

    cleanup();
    const run = vi.fn();
    provide([
      {
        id: "toggleMarkersVisible",
        labelKey: "view.show_markers",
        run,
      },
    ]);

    render(<ViewMenu />);
    fireEvent.click(screen.getByRole("button", { name: /View/ }));
    const registeredMarkers = await screen.findByRole("menuitem", {
      name: "Show markers",
    });
    expect(registeredMarkers.getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(registeredMarkers);
    expect(run).toHaveBeenCalledOnce();
  });
});
