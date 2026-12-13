// @vitest-environment jsdom
// ViewMenuItems honours `keepWhenUnregistered` independently of `checkedFrom`,
// staying in lockstep with `nativeMenu.ts`.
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
import { ViewMenuItems } from "./ViewMenu";

const unregisters: Array<() => void> = [];

function provide(defs: CommandDef[]): void {
  unregisters.push(registerCommandProvider(() => defs));
}

afterEach(() => {
  cleanup();
  for (const un of unregisters.splice(0)) un();
});

const SYNTHETIC_ENTRIES: readonly ViewMenuSpecEntry[] = [
  {
    kind: "command",
    id: "plainOmitWhenMissing",
    labelKey: "test.plain_omit",
    defaultLabel: "Plain omit",
  },
  {
    kind: "command",
    id: "commandKeepWhenMissing",
    labelKey: "test.cmd_keep",
    defaultLabel: "Command keep",
    checkedFrom: "command",
    keepWhenUnregistered: true,
  },
  {
    kind: "command",
    id: "settingOmitWhenMissing",
    labelKey: "test.setting_omit",
    defaultLabel: "Setting omit",
    checkedFrom: "markersVisible",
  },
];

describe("ViewMenuItems keepWhenUnregistered contract", () => {
  it("omits unregistered rows unless keepWhenUnregistered is true, regardless of checkedFrom", async () => {
    render(
      <Menu label="View">
        <ViewMenuItems entries={SYNTHETIC_ENTRIES} />
      </Menu>,
    );

    fireEvent.click(screen.getByRole("button", { name: /View/ }));
    const kept = await screen.findByRole("menuitem", { name: "Command keep" });
    expect(kept.querySelector(".app-menu-item-check svg")).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Plain omit" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Setting omit" })).toBeNull();
  });

  it("renders omitted rows once registered and reads checked state from command or setting", async () => {
    const runPlain = vi.fn();
    const runCmd = vi.fn();
    const runSetting = vi.fn();
    provide([
      { id: "plainOmitWhenMissing", labelKey: "test.plain_omit", run: runPlain },
      {
        id: "commandKeepWhenMissing",
        labelKey: "test.cmd_keep",
        checked: () => true,
        run: runCmd,
      },
      {
        id: "settingOmitWhenMissing",
        labelKey: "test.setting_omit",
        run: runSetting,
      },
    ]);

    render(
      <Menu label="View">
        <ViewMenuItems entries={SYNTHETIC_ENTRIES} />
      </Menu>,
    );

    fireEvent.click(screen.getByRole("button", { name: /View/ }));
    const plain = await screen.findByRole("menuitem", { name: "Plain omit" });
    const cmd = screen.getByRole("menuitem", { name: "Command keep" });
    const setting = screen.getByRole("menuitem", { name: "Setting omit" });

    expect(plain.querySelector(".app-menu-item-check svg")).toBeNull();
    expect(cmd.querySelector(".app-menu-item-check svg")).not.toBeNull();
    expect(setting.querySelector(".app-menu-item-check svg")).not.toBeNull();

    fireEvent.click(plain);
    expect(runPlain).toHaveBeenCalledOnce();
  });
});
